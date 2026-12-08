/**
 * SafeTensors：8 字节的头部长度、JSON 头部、张量数据。
 * 头部边读边校验，不整体缓冲也不建对象树；各张量的数据区间必须恰好铺满数据区（与官方实现一致）。
 */
import { BaseInspector, Failure, type Details, type Verdict } from './base';
import { JsonDocument, unescapeJsonString, type JsonHandler } from './json-scanner';
import type { InspectionContext } from './types';
import { MIB, displayText, u64le } from './util';

const MAX_HEADER_BYTES = 100 * MIB;

const DTYPE_BYTES = new Map<string, number>([
  ['BOOL', 1], ['U8', 1], ['I8', 1],
  ['I16', 2], ['U16', 2], ['F16', 2], ['BF16', 2],
  ['I32', 4], ['U32', 4], ['F32', 4],
  ['I64', 8], ['U64', 8], ['F64', 8],
]);
// 不认识的 dtype 放行（格式以后可能新增），但名字得像个标识符。
const DTYPE_PATTERN = /^[A-Za-z][A-Za-z0-9_]{0,31}$/;
const MAX_DTYPES_SHOWN = 16;
/** 元素个数的上限（2^64）：官方实现用 64 位无符号整数计算，溢出即拒绝。 */
const MAX_ELEMENTS = 2 ** 64;

/** 张量名原文最多保留的字节数；更长的名字按无效处理。 */
const NAME_KEEP = 65_535;
/** 条目里的键名（dtype、shape、data_offsets）即使全写成 \uXXXX 也不会超过这个长度。 */
const FIELD_KEEP = 128;
const DTYPE_KEEP = 64;
const FORMAT_KEEP = 1024;

// 处理器所在的位置。
const C_START = 0; // 等顶层的 `{`
const C_TOP = 1; // 顶层对象里
const C_META_VALUE = 2; // __metadata__ 的值
const C_META = 3; // __metadata__ 对象里
const C_META_ITEM = 4; // __metadata__ 里某个键的值
const C_ENTRY_VALUE = 5; // 张量名之后，应为对象
const C_ENTRY = 6; // 张量条目里
const C_DTYPE = 7;
const C_SHAPE = 8;
const C_SHAPE_ITEMS = 9;
const C_OFFSETS = 10;
const C_OFFSET_ITEMS = 11;
const C_OTHER = 12; // 条目里不认识的键，值任意
const C_SKIP = 13; // 正在跳过不认识的键的值（对象或数组）
const C_END = 14;

/** 只接受写成纯数字的非负整数（官方实现同样不接受 1.0、1e3 这类写法）；否则返回 -1。 */
function plainInteger(text: string | null): number {
  if (text === null || !/^[0-9]+$/.test(text)) return -1;
  const value = Number(text);
  return Number.isSafeInteger(value) ? value : -1;
}

/**
 * 按头部的结构消费 JSON 事件。发现问题只记下第一个、不抛出：
 * 要等整个头部确认是合法的 JSON 之后，才按「结构无效」报告。
 */
class HeaderHandler implements JsonHandler {
  problem: Failure | null = null;
  readonly begins: number[] = [];
  readonly ends: number[] = [];
  readonly dtypes = new Set<string>();
  /** 元素总数；超出安全整数范围后记 -1。 */
  parameters = 0;
  format: string | undefined;

  private readonly dataBytes: number;
  private readonly names = new Set<string>();
  private nameBytes = 0;
  private context = C_START;
  private skipDepth = 0;
  private metaSeen = false;
  private formatKey = false;

  // 当前张量条目。
  private name = '';
  private dtype: string | null = null;
  private shapeSeen = false;
  private offsetsSeen = false;
  private hasZeroDim = false;
  private product = 1;
  private offsetCount = 0;
  private begin = 0;
  private end = 0;

  constructor(dataBytes: number) {
    this.dataBytes = dataBytes;
  }

  get tensorCount(): number {
    return this.names.size;
  }

  /** 留在内存里的张量名和数据区间大约占的字节数。 */
  retained(): number {
    return this.nameBytes + 16 * this.begins.length;
  }

  capture(isKey: boolean): number {
    if (this.problem !== null) return 0;
    switch (this.context) {
      case C_TOP:
        return isKey ? NAME_KEEP : 0;
      case C_META:
      case C_ENTRY:
        return isKey ? FIELD_KEEP : 0;
      case C_META_ITEM:
        return this.formatKey ? FORMAT_KEEP : 0;
      case C_DTYPE:
        return DTYPE_KEEP;
      default:
        return 0;
    }
  }

  startObject(): void {
    if (this.problem !== null) return;
    switch (this.context) {
      case C_START:
        this.context = C_TOP;
        return;
      case C_META_VALUE:
        this.context = C_META;
        return;
      case C_ENTRY_VALUE:
        this.dtype = null;
        this.shapeSeen = false;
        this.offsetsSeen = false;
        this.context = C_ENTRY;
        return;
      case C_OTHER:
        this.skipDepth = 1;
        this.context = C_SKIP;
        return;
      case C_SKIP:
        this.skipDepth += 1;
        return;
      default:
        this.wrongValue();
    }
  }

  endObject(): void {
    if (this.problem !== null) return;
    switch (this.context) {
      case C_SKIP:
        this.skipDepth -= 1;
        if (this.skipDepth === 0) this.context = C_ENTRY;
        return;
      case C_META:
        this.context = C_TOP;
        return;
      case C_ENTRY:
        this.finishEntry();
        this.context = C_TOP;
        return;
      default:
        this.context = C_END;
    }
  }

  startArray(): void {
    if (this.problem !== null) return;
    switch (this.context) {
      case C_SHAPE:
        this.hasZeroDim = false;
        this.product = 1;
        this.context = C_SHAPE_ITEMS;
        return;
      case C_OFFSETS:
        this.offsetCount = 0;
        this.context = C_OFFSET_ITEMS;
        return;
      case C_OTHER:
        this.skipDepth = 1;
        this.context = C_SKIP;
        return;
      case C_SKIP:
        this.skipDepth += 1;
        return;
      default:
        this.wrongValue();
    }
  }

  endArray(): void {
    if (this.problem !== null) return;
    switch (this.context) {
      case C_SKIP:
        this.skipDepth -= 1;
        if (this.skipDepth === 0) this.context = C_ENTRY;
        return;
      case C_SHAPE_ITEMS:
        this.shapeSeen = true;
        this.context = C_ENTRY;
        return;
      default:
        // C_OFFSET_ITEMS
        if (this.offsetCount !== 2) {
          this.fail(`${this.subject()}的 data_offsets 必须恰好是两个整数。`);
          return;
        }
        this.offsetsSeen = true;
        this.context = C_ENTRY;
    }
  }

  key(raw: Uint8Array | null): void {
    if (this.problem !== null) return;
    if (this.context === C_TOP) {
      if (raw === null) {
        this.fail(`SafeTensors 头部里有张量名超过了 ${NAME_KEEP} 字节。`);
        return;
      }
      const name = unescapeJsonString(raw);
      if (name === '__metadata__') {
        if (this.metaSeen) this.fail('SafeTensors 头部里 __metadata__ 出现了不止一次。');
        this.metaSeen = true;
        this.context = C_META_VALUE;
      } else {
        this.name = name;
        // 同名键在不同的解析器里取舍不同，会让同一个文件读出不同的内容。
        if (this.names.has(name)) this.fail(`SafeTensors 头部里${this.subject()}出现了不止一次。`);
        this.names.add(name);
        this.nameBytes += name.length;
        this.context = C_ENTRY_VALUE;
      }
    } else if (this.context === C_META) {
      this.formatKey = raw !== null && unescapeJsonString(raw) === 'format';
      this.context = C_META_ITEM;
    } else if (this.context === C_ENTRY) {
      const field = raw === null ? '' : unescapeJsonString(raw);
      if (field === 'dtype') {
        if (this.dtype !== null) this.duplicated(field);
        this.context = C_DTYPE;
      } else if (field === 'shape') {
        if (this.shapeSeen) this.duplicated(field);
        this.context = C_SHAPE;
      } else if (field === 'data_offsets') {
        if (this.offsetsSeen) this.duplicated(field);
        this.context = C_OFFSETS;
      } else {
        this.context = C_OTHER;
      }
    }
  }

  string(raw: Uint8Array | null): void {
    if (this.problem !== null) return;
    switch (this.context) {
      case C_META_ITEM:
        if (this.formatKey) this.format = raw === null ? undefined : displayText(unescapeJsonString(raw));
        this.context = C_META;
        return;
      case C_DTYPE: {
        const dtype = raw === null ? '' : unescapeJsonString(raw);
        if (!DTYPE_PATTERN.test(dtype)) {
          this.fail(`${this.subject()}的 dtype 不是有效的类型名。`);
          return;
        }
        this.dtype = dtype;
        this.context = C_ENTRY;
        return;
      }
      default:
        this.scalar();
    }
  }

  number(text: string | null): void {
    if (this.problem !== null) return;
    if (this.context === C_SHAPE_ITEMS) {
      const dim = plainInteger(text);
      if (dim < 0) {
        this.fail(`${this.subject()}的 shape 里只能是非负整数。`);
      } else if (dim === 0) {
        this.hasZeroDim = true;
      } else if (!this.hasZeroDim) {
        // 和官方实现一样按顺序连乘：乘到 0 之前就超出 64 位也算无效。超过 2^53 后不再精确，只用来判断不相等。
        this.product *= dim;
        if (this.product >= MAX_ELEMENTS) this.fail(`${this.subject()}的 shape 表示的元素个数超出了可表示的范围。`);
      }
    } else if (this.context === C_OFFSET_ITEMS) {
      const offset = plainInteger(text);
      if (offset < 0) this.fail(`${this.subject()}的 data_offsets 里只能是非负整数。`);
      else if (this.offsetCount === 0) this.begin = offset;
      else this.end = offset;
      this.offsetCount += 1;
    } else {
      this.scalar();
    }
  }

  literal(value: boolean | null): void {
    if (this.problem !== null) return;
    // 官方实现把 `"__metadata__": null` 当作没有元数据。
    if (this.context === C_META_VALUE && value === null) this.context = C_TOP;
    else this.scalar();
  }

  /** 出现在「不认识的键」之后的标量直接放过，其余位置都不该出现。 */
  private scalar(): void {
    if (this.context === C_OTHER) this.context = C_ENTRY;
    else if (this.context !== C_SKIP) this.wrongValue();
  }

  private wrongValue(): void {
    switch (this.context) {
      case C_START:
        this.fail('SafeTensors 头部必须是一个 JSON 对象。');
        return;
      case C_META_VALUE:
        this.fail('SafeTensors 头部的 __metadata__ 必须是一个对象。');
        return;
      case C_META_ITEM:
        this.fail('SafeTensors 头部的 __metadata__ 里，每个值都必须是字符串。');
        return;
      case C_ENTRY_VALUE:
        this.fail(`SafeTensors 头部里${this.subject()}的条目必须是一个对象。`);
        return;
      case C_DTYPE:
        this.fail(`${this.subject()}的 dtype 必须是字符串。`);
        return;
      case C_SHAPE:
      case C_SHAPE_ITEMS:
        this.fail(`${this.subject()}的 shape 必须是由非负整数组成的数组。`);
        return;
      default:
        this.fail(`${this.subject()}的 data_offsets 必须是由两个整数组成的数组。`);
    }
  }

  private finishEntry(): void {
    const dtype = this.dtype;
    if (dtype === null || !this.shapeSeen || !this.offsetsSeen) {
      this.fail(`${this.subject()}的条目缺少 dtype、shape 或 data_offsets。`);
      return;
    }
    if (this.begin > this.end) {
      this.fail(`${this.subject()}的 data_offsets 起点大于终点。`);
      return;
    }
    if (this.end > this.dataBytes) {
      // 头部没有问题而数据不够：文件在数据区被截断了。
      this.problem ??= new Failure('truncated', `文件不完整：${this.subject()}的数据超出了文件末尾。`);
      return;
    }
    const elements = this.hasZeroDim ? 0 : this.product;
    const width = DTYPE_BYTES.get(dtype);
    if (width !== undefined && elements * width !== this.end - this.begin) {
      this.fail(`${this.subject()}的数据长度与它的 dtype（${dtype}）和 shape 不符。`);
      return;
    }
    this.begins.push(this.begin);
    this.ends.push(this.end);
    this.dtypes.add(dtype);
    if (this.parameters >= 0) {
      const total = this.parameters + elements;
      this.parameters = Number.isSafeInteger(total) ? total : -1;
    }
  }

  private duplicated(field: string): void {
    this.fail(`${this.subject()}的条目里 ${field} 出现了不止一次。`);
  }

  private subject(): string {
    return `张量「${displayText(this.name, 80)}」`;
  }

  private fail(message: string): void {
    this.problem ??= new Failure('invalid_structure', message);
  }
}

const P_LENGTH = 0;
const P_HEADER = 1;
const P_DATA = 2;

export class SafetensorsInspector extends BaseInspector {
  private phase = P_LENGTH;
  private readonly prefix = new Uint8Array(8);
  private prefixLength = 0;
  private headerBytes = 0;
  private headerLeft = 0;
  private handler: HeaderHandler | null = null;
  private document: JsonDocument | null = null;
  private verdict: Verdict | null = null;

  constructor(ctx: InspectionContext) {
    super(ctx, 'SafeTensors', true);
  }

  protected override buffered(): number {
    // 张量名和数据区间要留到头部读完（查重、核对是否铺满），所以随张量个数增长。
    return this.prefix.length + (this.document?.retained() ?? 0) + (this.handler?.retained() ?? 0);
  }

  protected override consume(chunk: Uint8Array): void {
    let pos = 0;
    if (this.phase === P_LENGTH) {
      pos = Math.min(8 - this.prefixLength, chunk.length);
      this.prefix.set(chunk.subarray(0, pos), this.prefixLength);
      this.prefixLength += pos;
      if (this.prefixLength < 8) return;
      this.beginHeader();
    }
    if (this.phase !== P_HEADER || pos === chunk.length) return;

    if (this.headerLeft === this.headerBytes && chunk[pos] !== 0x7b) {
      throw new Failure('invalid_structure', 'SafeTensors 头部必须是以 { 开头的 JSON 对象。');
    }
    const take = Math.min(this.headerLeft, chunk.length - pos);
    this.document!.write(chunk.subarray(pos, pos + take));
    this.headerLeft -= take;
    if (this.headerLeft === 0) this.endHeader();
  }

  protected override finish(): Verdict {
    if (this.verdict === null) {
      // 头部长度核对过不超出文件大小，所以走到这里只可能是连 8 字节都不够。
      throw new Failure('truncated', '文件不足 8 字节，读不到 SafeTensors 的头部长度。');
    }
    return this.verdict;
  }

  private beginHeader(): void {
    const length = u64le(this.prefix, 0);
    if (length < 0 || length > MAX_HEADER_BYTES) {
      throw new Failure(
        'invalid_structure',
        `SafeTensors 头部长度超过了上限（${MAX_HEADER_BYTES / MIB} MiB），这不是有效的 SafeTensors 文件。`,
      );
    }
    if (length < 2) {
      throw new Failure('invalid_structure', 'SafeTensors 头部长度过小，这不是有效的 SafeTensors 文件。');
    }
    if (8 + length > this.size) {
      throw new Failure(
        'invalid_structure',
        `SafeTensors 头部声明的长度（${length} 字节）超出了文件大小，文件可能已损坏或不完整。`,
      );
    }
    this.headerBytes = length;
    this.headerLeft = length;
    this.handler = new HeaderHandler(this.size - 8 - length);
    this.document = new JsonDocument(this.handler, 'SafeTensors 头部', false);
    this.phase = P_HEADER;
  }

  private endHeader(): void {
    const handler = this.handler!;
    const document = this.document!;
    this.handler = null;
    this.document = null;
    this.phase = P_DATA;
    document.end();
    // 头部是一份合法的 JSON 对象：确实是 SafeTensors，之后的问题都算普通损坏。
    this.confirmed = true;
    if (handler.problem !== null) throw handler.problem;

    const dataBytes = this.size - 8 - this.headerBytes;
    checkCoverage(handler.begins, handler.ends, dataBytes);

    const details: Details = { tensorCount: handler.tensorCount };
    if (handler.parameters >= 0) details.parameterCount = handler.parameters;
    details.headerBytes = this.headerBytes;
    const dtypes = [...handler.dtypes].sort();
    details.dtypes =
      dtypes.length > MAX_DTYPES_SHOWN ? `${dtypes.slice(0, MAX_DTYPES_SHOWN).join(',')},…` : dtypes.join(',');
    if (handler.format !== undefined && handler.format.length > 0) details.format = handler.format;
    this.verdict = { details };
  }
}

/** 按起点排序后，各区间必须首尾相接、从 0 铺到数据区末尾。 */
function checkCoverage(begins: readonly number[], ends: readonly number[], dataBytes: number): void {
  const count = begins.length;
  // 头部里的顺序通常已经按偏移排好，这时不必另建索引。
  let sorted = true;
  for (let i = 1; i < count && sorted; i += 1) {
    sorted = begins[i] > begins[i - 1] || (begins[i] === begins[i - 1] && ends[i] >= ends[i - 1]);
  }
  const order = sorted
    ? null
    : Array.from({ length: count }, (_, i) => i).sort((a, b) => begins[a] - begins[b] || ends[a] - ends[b]);

  let expected = 0;
  for (let i = 0; i < count; i += 1) {
    const k = order === null ? i : order[i];
    if (begins[k] > expected) {
      throw new Failure(
        'invalid_structure',
        `SafeTensors 数据区有空洞：偏移 ${expected} 起的 ${begins[k] - expected} 字节不属于任何张量。`,
      );
    }
    if (begins[k] < expected) {
      throw new Failure('invalid_structure', `SafeTensors 里有张量的数据区间互相重叠（数据区偏移 ${begins[k]}）。`);
    }
    expected = ends[k];
  }
  if (expected !== dataBytes) {
    throw new Failure(
      'invalid_structure',
      `SafeTensors 数据区末尾多出 ${dataBytes - expected} 字节，不属于任何张量。`,
    );
  }
}
