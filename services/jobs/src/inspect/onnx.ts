/**
 * ONNX（protobuf，没有魔数）：按 wire format 流式遍历，只进入需要的子消息，
 * 张量内容和不关心的字段按字节数跳过。内存只随嵌套深度增长。
 *
 * 顶层字段伸出文件末尾（文件被截断时一定是这种情况）报 truncated；
 * 嵌套消息里的字段伸出它所在的消息是结构错误，报 invalid_structure。
 */
import { BaseInspector, Failure, type Details, type Verdict } from './base';
import type { FileReference, InspectionContext } from './types';
import {
  MAX_REFERENCES,
  REFERENCE_RULE,
  decodeLenient,
  decodeStrict,
  displayText,
  parseDecimal,
  referenceProblem,
} from './util';

// 要进入的消息种类。
const K_MODEL = 0;
const K_GRAPH = 1;
const K_NODE = 2;
const K_ATTRIBUTE = 3;
const K_TENSOR = 4;
const K_SPARSE = 5;
const K_OPSET = 6;
const K_ENTRY = 7; // StringStringEntryProto
const K_FUNCTION = 8;
const K_TRAINING = 9; // TrainingInfoProto

const ST_VARINT = 0;
const ST_SKIP = 1;
const ST_CAPTURE = 2;

// 正在读的 varint 是什么。
const P_TAG = 0;
const P_VALUE = 1;
const P_LENGTH = 2;

// 读下来的字符串交给谁。
const C_PRODUCER_NAME = 0;
const C_PRODUCER_VERSION = 1;
const C_GRAPH_NAME = 2;
const C_DOMAIN = 3;
const C_KEY = 4;
const C_VALUE = 5;

/** protobuf 各实现默认的递归上限；更深的文件官方工具也读不了。 */
const MAX_DEPTH = 100;
/** 只把不超过这个长度的字符串读进内存。 */
const STRING_KEEP = 4096;
const MAX_IR_VERSION = 1000;
/** TensorProto.DataLocation.EXTERNAL */
const EXTERNAL = 1;

const ABSENT = -2;
const INVALID = -1;
const EMPTY = new Uint8Array(0);

class Frame {
  kind = K_MODEL;
  /** 这条消息结束处在文件里的偏移。 */
  end = 0;

  // TensorProto：外部数据的描述先收着，等消息结束、确认 data_location 是 EXTERNAL 时再处理。
  external = false;
  hasLocation = false;
  location: Uint8Array | null = null;
  externalOffset = 0;
  externalLength = ABSENT;

  // StringStringEntryProto；value 为 null 表示太长没有保留。
  key: string | null = null;
  value: Uint8Array | null = EMPTY;

  // OperatorSetIdProto
  defaultDomain = true;
  version = ABSENT;

  reset(kind: number, end: number): void {
    this.kind = kind;
    this.end = end;
    this.external = false;
    this.hasLocation = false;
    this.location = null;
    this.externalOffset = 0;
    this.externalLength = ABSENT;
    this.key = null;
    this.value = EMPTY;
    this.defaultDomain = true;
    this.version = ABSENT;
  }
}

function invalid(detail: string): Failure {
  return new Failure('invalid_structure', `ONNX 文件结构无效：${detail}`);
}

function incomplete(detail: string): Failure {
  return new Failure('truncated', `ONNX 文件不完整：${detail}文件可能没有上传完整。`);
}

export class OnnxInspector extends BaseInspector {
  private state = ST_VARINT;
  private purpose = P_TAG;
  /** 当前字段的编号。 */
  private field = 0;
  /** 还要跳过或读入的字节数。 */
  private pending = 0;
  private target = C_KEY;
  private readonly scratch = new Uint8Array(STRING_KEEP);
  private fill = 0;

  // 正在读的 varint：低 28 位、其上的 28 位，以及是否超出了能精确表示的范围。
  private low = 0;
  private high = 0;
  private huge = false;
  private count = 0;

  private depth = 0;
  private readonly frames: Frame[] = [new Frame()];

  private irVersion: number | undefined;
  private producerName: string | undefined;
  private producerVersion: string | undefined;
  private graphName: string | undefined;
  private opset: number | undefined;
  private graphSeen = false;
  private nodeCount = 0;
  private initializerCount = 0;
  /** 外部数据文件 → 至少应有的大小；不知道时为 ABSENT。 */
  private readonly externals = new Map<string, number>();
  /** externals 里文件名的字符总数。 */
  private externalBytes = 0;

  constructor(ctx: InspectionContext) {
    super(ctx, 'ONNX', true);
    this.frames[0].reset(K_MODEL, this.size);
  }

  protected override buffered(): number {
    let kept = this.scratch.length + this.externalBytes;
    for (const frame of this.frames) kept += (frame.location?.length ?? 0) + (frame.value?.length ?? 0);
    return kept;
  }

  protected override consume(chunk: Uint8Array, offset: number): void {
    const n = chunk.length;
    let pos = 0;
    for (;;) {
      if (this.state === ST_SKIP) {
        if (pos === n) return;
        const step = Math.min(this.pending, n - pos);
        pos += step;
        this.pending -= step;
        if (this.pending > 0) return;
        this.state = ST_VARINT;
        continue;
      }

      if (this.state === ST_CAPTURE) {
        if (pos === n) return;
        if (this.fill === 0 && n - pos >= this.pending) {
          // 整个字符串都在这一块里：直接取，不经过暂存区。
          const from = pos;
          pos += this.pending;
          this.pending = 0;
          this.deliver(this.target, chunk.subarray(from, pos));
        } else {
          const step = Math.min(this.pending, n - pos);
          this.scratch.set(chunk.subarray(pos, pos + step), this.fill);
          this.fill += step;
          pos += step;
          this.pending -= step;
          if (this.pending > 0) return;
          this.deliver(this.target, this.scratch.subarray(0, this.fill));
          this.fill = 0;
        }
        this.state = ST_VARINT;
        continue;
      }

      // 站在字段边界上：先把已经读完的消息收尾。
      if (this.purpose === P_TAG && this.count === 0) {
        const at = offset + pos;
        while (this.depth > 0 && this.frames[this.depth].end === at) this.pop();
      }
      const limit = this.frames[this.depth].end;

      let complete = false;
      while (pos < n) {
        if (offset + pos >= limit) this.overrun(offset + pos);
        const byte = chunk[pos];
        pos += 1;
        const bits = byte & 0x7f;
        if (this.count < 4) {
          this.low |= bits << (7 * this.count);
        } else if (this.count < 8) {
          this.high |= bits << (7 * (this.count - 4));
        } else {
          // 第 10 个字节只剩 1 位可用，也不能再有后续字节。
          if (this.count === 9 && byte > 1) throw invalid(`偏移 ${offset + pos - 1} 处的 varint 超过了 64 位。`);
          if (bits !== 0) this.huge = true;
        }
        this.count += 1;
        if (byte < 0x80) {
          complete = true;
          break;
        }
      }
      if (!complete) {
        // 这一块用完了。如果已经顶到所在消息的末尾，后面不可能再有属于它的字节。
        if (this.count > 0 && offset + pos >= limit) this.overrun(offset + pos);
        return;
      }

      const value = this.huge || this.high >= 0x2000000 ? Infinity : this.high * 0x10000000 + this.low;
      this.low = 0;
      this.high = 0;
      this.huge = false;
      this.count = 0;

      const at = offset + pos;
      if (this.purpose === P_TAG) {
        this.onTag(value, at, limit);
      } else if (this.purpose === P_VALUE) {
        this.purpose = P_TAG;
        this.onVarint(value);
      } else {
        this.purpose = P_TAG;
        if (value > limit - at) this.overrun(at);
        this.onLength(value, at);
      }
    }
  }

  protected override finish(): Verdict {
    // 字段长度都核对过不超出文件，所以此时要么停在顶层的字段边界上，
    // 要么是顶层的一个字段只有标签、还没有值。
    if (this.depth !== 0 || this.state !== ST_VARINT || this.purpose !== P_TAG || this.count !== 0) {
      throw incomplete('文件在一个字段中间结束。');
    }
    const irVersion = this.irVersion;
    if (irVersion === undefined) throw invalid('没有 ir_version，这不是 ONNX 模型。');
    if (!(irVersion >= 1 && irVersion <= MAX_IR_VERSION)) {
      throw invalid(`ir_version 不在合理范围内（应为 1–${MAX_IR_VERSION}）。`);
    }
    if (!this.graphSeen) throw invalid('没有计算图（graph），这不是完整的 ONNX 模型。');

    const details: Details = { irVersion };
    if (this.producerName) details.producerName = this.producerName;
    if (this.producerVersion) details.producerVersion = this.producerVersion;
    if (this.opset !== undefined) details.opset = this.opset;
    if (this.graphName) details.graphName = this.graphName;
    details.nodeCount = this.nodeCount;
    details.initializerCount = this.initializerCount;
    details.externalDataFiles = this.externals.size;

    const references: FileReference[] = [...this.externals.keys()].sort().map((path) => {
      const minSizeBytes = this.externals.get(path)!;
      return minSizeBytes >= 0 ? { path, minSizeBytes } : { path };
    });
    return { details, references };
  }

  /** 字段伸出了所在消息之外；顶层消息的边界就是文件末尾，伸出去说明文件不完整。 */
  private overrun(at: number): never {
    if (this.depth === 0) throw incomplete(`偏移 ${at} 处的字段超出了文件末尾。`);
    throw invalid(`偏移 ${at} 处的字段超出了它所在消息的范围。`);
  }

  private onTag(tag: number, at: number, limit: number): void {
    if (!(tag <= 0xffffffff)) throw invalid(`偏移 ${at} 之前的字段标签超出了范围。`);
    const field = tag >>> 3;
    const wire = tag & 7;
    if (field === 0) throw invalid(`偏移 ${at} 之前的字段编号为 0。`);
    this.field = field;
    switch (wire) {
      case 0:
        this.purpose = P_VALUE;
        return;
      case 2:
        this.purpose = P_LENGTH;
        return;
      case 1:
      case 5: {
        const width = wire === 1 ? 8 : 4;
        if (width > limit - at) this.overrun(at);
        this.state = ST_SKIP;
        this.pending = width;
        return;
      }
      default:
        throw invalid(`偏移 ${at} 之前出现了不支持的 wire type ${wire}。`);
    }
  }

  private onVarint(value: number): void {
    const frame = this.frames[this.depth];
    if (frame.kind === K_MODEL && this.field === 1) this.irVersion = value;
    else if (frame.kind === K_OPSET && this.field === 2) frame.version = Number.isSafeInteger(value) ? value : ABSENT;
    else if (frame.kind === K_TENSOR && this.field === 14) frame.external = value === EXTERNAL;
  }

  /** 一个长度前缀字段：按所在消息的种类决定进入、读入还是跳过。at 是内容开始处的偏移。 */
  private onLength(length: number, at: number): void {
    const field = this.field;
    const end = at + length;
    switch (this.frames[this.depth].kind) {
      case K_MODEL:
        if (field === 2) return this.capture(C_PRODUCER_NAME, length);
        if (field === 3) return this.capture(C_PRODUCER_VERSION, length);
        if (field === 8) return this.push(K_OPSET, end);
        if (field === 7) {
          this.graphSeen = true;
          return this.push(K_GRAPH, end);
        }
        // 模型自带的函数和训练信息里也可能有引用外部数据的张量。
        if (field === 20) return this.push(K_TRAINING, end);
        if (field === 25) return this.push(K_FUNCTION, end);
        break;
      case K_GRAPH: {
        // 顶层计算图紧挨在模型之下；子图的节点和权重不计入统计。
        const top = this.depth === 1;
        if (field === 1) {
          if (top) this.nodeCount += 1;
          return this.push(K_NODE, end);
        }
        if (field === 5) {
          if (top) this.initializerCount += 1;
          return this.push(K_TENSOR, end);
        }
        if (field === 15) return this.push(K_SPARSE, end);
        if (field === 2 && top) return this.capture(C_GRAPH_NAME, length);
        break;
      }
      case K_NODE:
        if (field === 5) return this.push(K_ATTRIBUTE, end);
        break;
      case K_ATTRIBUTE:
        if (field === 5 || field === 10) return this.push(K_TENSOR, end);
        if (field === 6 || field === 11) return this.push(K_GRAPH, end);
        if (field === 22 || field === 23) return this.push(K_SPARSE, end);
        break;
      case K_TENSOR:
        if (field === 13) return this.push(K_ENTRY, end);
        break;
      case K_SPARSE:
        if (field === 1 || field === 2) return this.push(K_TENSOR, end);
        break;
      case K_OPSET:
        if (field === 1) return this.capture(C_DOMAIN, length);
        break;
      case K_ENTRY:
        if (field === 1) return this.capture(C_KEY, length);
        if (field === 2) return this.capture(C_VALUE, length);
        break;
      case K_FUNCTION:
        // FunctionProto：node = 7，attribute_proto = 11（带默认值的函数属性）。
        if (field === 7) return this.push(K_NODE, end);
        if (field === 11) return this.push(K_ATTRIBUTE, end);
        break;
      default:
        // K_TRAINING：initialization = 1、algorithm = 2，都是计算图。
        if (field === 1 || field === 2) return this.push(K_GRAPH, end);
    }
    // 其余字段（包括 raw_data）不看内容。长度为 0 时没有可跳的，直接等下一个字段。
    if (length > 0) {
      this.state = ST_SKIP;
      this.pending = length;
    }
  }

  private push(kind: number, end: number): void {
    if (this.depth === MAX_DEPTH) throw invalid(`消息嵌套超过了 ${MAX_DEPTH} 层。`);
    this.depth += 1;
    if (this.depth === this.frames.length) this.frames.push(new Frame());
    this.frames[this.depth].reset(kind, end);
  }

  private pop(): void {
    const frame = this.frames[this.depth];
    this.depth -= 1;
    if (frame.kind === K_ENTRY) {
      const tensor = this.frames[this.depth];
      if (frame.key === 'location') {
        tensor.hasLocation = true;
        tensor.location = frame.value;
      } else if (frame.key === 'offset') {
        tensor.externalOffset = frame.value === null ? INVALID : parseDecimal(frame.value);
      } else if (frame.key === 'length') {
        tensor.externalLength = frame.value === null ? INVALID : parseDecimal(frame.value);
      }
    } else if (frame.kind === K_TENSOR) {
      if (frame.external) this.addExternal(frame);
    } else if (frame.kind === K_OPSET) {
      if (frame.defaultDomain && frame.version !== ABSENT && this.opset === undefined) this.opset = frame.version;
    }
  }

  private capture(target: number, length: number): void {
    if (length > STRING_KEEP) {
      this.deliver(target, null);
      this.state = ST_SKIP;
      this.pending = length;
    } else if (length === 0) {
      this.deliver(target, EMPTY);
    } else {
      this.target = target;
      this.pending = length;
      this.state = ST_CAPTURE;
    }
  }

  /** bytes 只在调用期间有效；null 表示字符串太长没有读入。同一字段多次出现时以最后一次为准。 */
  private deliver(target: number, bytes: Uint8Array | null): void {
    const frame = this.frames[this.depth];
    switch (target) {
      case C_PRODUCER_NAME:
        this.producerName = bytes === null ? undefined : displayText(decodeLenient(bytes));
        return;
      case C_PRODUCER_VERSION:
        this.producerVersion = bytes === null ? undefined : displayText(decodeLenient(bytes));
        return;
      case C_GRAPH_NAME:
        this.graphName = bytes === null ? undefined : displayText(decodeLenient(bytes));
        return;
      case C_DOMAIN: {
        // 空域名和 ai.onnx 都指默认算子集。
        const domain = bytes === null ? null : decodeLenient(bytes);
        frame.defaultDomain = domain === '' || domain === 'ai.onnx';
        return;
      }
      case C_KEY:
        frame.key = bytes === null ? null : decodeLenient(bytes);
        return;
      default:
        frame.value = bytes === null ? null : bytes.slice();
    }
  }

  private addExternal(tensor: Frame): void {
    if (!tensor.hasLocation) throw invalid('有张量标记为使用外部数据，却没有写明数据文件（location）。');
    if (tensor.location === null) throw invalid(`外部数据的文件名超过了 ${STRING_KEEP} 字节。`);
    const path = decodeStrict(tensor.location);
    if (path === null) throw new Failure('invalid_encoding', 'ONNX 文件里外部数据的文件名不是合法的 UTF-8。');
    const shown = `外部数据文件「${displayText(path, 80)}」`;
    const problem = referenceProblem(path);
    if (problem !== null) throw invalid(`引用的${shown}的文件名${problem}。${REFERENCE_RULE}`);
    if (tensor.externalOffset === INVALID || tensor.externalLength === INVALID) {
      throw invalid(`${shown}的 offset 或 length 不是有效的十进制整数。`);
    }

    let minSize = this.externals.get(path);
    if (minSize === undefined) {
      if (this.externals.size === MAX_REFERENCES) throw invalid(`引用的外部数据文件超过了 ${MAX_REFERENCES} 个。`);
      this.externalBytes += path.length;
      minSize = ABSENT;
    }
    if (tensor.externalLength !== ABSENT) {
      const end = tensor.externalOffset + tensor.externalLength;
      if (!Number.isSafeInteger(end)) throw invalid(`${shown}的 offset 与 length 之和超出了可表示的范围。`);
      minSize = Math.max(minSize, end);
    }
    this.externals.set(path, minSize);
  }
}
