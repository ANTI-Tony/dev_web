/**
 * GGUF：用流式状态机解析整个头部（元数据键值对与张量信息）；张量数据不看内容，
 * 只按头部里的偏移和大小核对它没有被截断。
 * 词表数组可能有几十 MB：数组内容和长字符串按字节数跳过，不放进内存。
 */
import { BaseInspector, Failure, type Details, type Verdict } from './base';
import type { InspectionContext } from './types';
import { decodeLenient, displayText, u32le, u64le } from './util';

// 元数据值类型：0–7 与 10–12 是定长标量，8 是字符串，9 是数组。
const T_STRING = 8;
const T_ARRAY = 9;
const T_MAX = 12;
/** 各类型的定长字节数；字符串与数组不定长，记 0。 */
const FIXED_SIZE = [1, 1, 2, 2, 4, 4, 4, 1, 0, 0, 8, 8, 8];

const MAX_KEY_BYTES = 65_535;
const MAX_KV_COUNT = 1_000_000;
const MAX_TENSOR_COUNT = 10_000_000;
const MAX_DIMS = 4;
/** 数组可以嵌套，但实际文件里只有一层；限制层数以保证内存有界。 */
const MAX_ARRAY_DEPTH = 8;
/** split.no / split.count 在 llama.cpp 里是 16 位无符号数。 */
const MAX_SPLIT_COUNT = 65_535;

/** 更长的键不可能是要上报的键，跳过即可。 */
const KEY_KEEP = 256;
/** 要上报的字符串值超过这个长度就不保留。 */
const VALUE_KEEP = 1024;

const ALIGNMENT_KEY = 'general.alignment';
const STRING_KEYS = new Set(['general.architecture', 'general.name', 'general.size_label']);
const NUMBER_KEYS = new Set([
  'general.file_type',
  'general.quantization_version',
  ALIGNMENT_KEY,
  'split.no',
  'split.count',
]);
// `<架构>.context_length`：架构名可能写在它后面，所以先按后缀收下，最后再对。
const CONTEXT_SUFFIX = '.context_length';
const MAX_CONTEXT_KEYS = 32;

/** 张量数据区的对齐，文件里没有 `general.alignment` 时的缺省值。 */
const DEFAULT_ALIGNMENT = 32;
const MAX_ALIGNMENT = 2 ** 30;

/** 元素大小由定义固定的张量类型：ggml 类型编号 → 每个元素的字节数。这些类型的数据大小精确核对。 */
const ELEMENT_BYTES: ReadonlyMap<number, number> = new Map([
  [0, 4], // F32
  [1, 2], // F16
  [24, 1], // I8
  [25, 2], // I16
  [26, 4], // I32
  [27, 8], // I64
  [28, 8], // F64
  [30, 2], // BF16
]);

/**
 * 按块量化的类型：ggml 类型编号 → [每块的元素个数, 每块的字节数]。
 *
 * 只收录用真实的 GGUF 文件核对过的类型。核对办法：把文件里的张量按偏移排序，相邻两个张量的偏移之差
 * 必须等于前一个张量按这里的数字算出的大小、再按对齐补齐；最后一个张量则要正好到文件末尾。
 * 已核对（一个 llama 架构的 Q3_K_M 文件，201 个张量全部吻合）：Q3_K、Q4_K、Q5_K、Q6_K。
 *
 * 其余类型没有核对过，一律不算大小，只要求数据的第一个字节落在文件里：
 * Q4_0(2)、Q4_1(3)、Q5_0(6)、Q5_1(7)、Q8_0(8)、Q8_1(9)、Q2_K(10)、Q8_K(15)、IQ 系列(16–23、29)、
 * TQ1_0(34)、TQ2_0(35)、MXFP4(39)，以及以后新增的类型。最后一个张量是这些类型时，
 * 截在它中间的文件发现不了。宁可漏掉，也不能因为记错了块大小把完整的文件判成不完整。
 * 要收录新的类型，先用同样的办法拿真实文件核对。
 */
const BLOCK_BYTES: ReadonlyMap<number, readonly [number, number]> = new Map<number, readonly [number, number]>([
  [11, [256, 110]], // Q3_K
  [12, [256, 144]], // Q4_K
  [13, [256, 176]], // Q5_K
  [14, [256, 210]], // Q6_K
]);

/**
 * 张量数据占的字节数。大小不确定的类型只知道「非空的张量至少 1 字节」，返回 1；
 * 大小确定但超出可表示范围时返回 -1。
 * `elements` 是各维大小的乘积（可能已经超出安全整数范围），`firstDim` 是第一维的大小。
 */
function tensorBytes(type: number, elements: number, firstDim: number): number {
  if (elements === 0) return 0;
  const width = ELEMENT_BYTES.get(type);
  if (width !== undefined) {
    const bytes = elements * width;
    return Number.isSafeInteger(bytes) ? bytes : -1;
  }
  const block = BLOCK_BYTES.get(type);
  // 和 ggml 一样按第一维分块；第一维不是整块的写法 ggml 不接受，这里不去猜它的大小。
  if (block === undefined || firstDim % block[0] !== 0) return 1;
  if (!Number.isSafeInteger(elements)) return -1;
  const bytes = (elements / block[0]) * block[1];
  return Number.isSafeInteger(bytes) ? bytes : -1;
}

/** 值类型是不是整数（u8–i32、u64、i64）。 */
function isIntegerType(type: number): boolean {
  return type <= 5 || type === 10 || type === 11;
}

const M_READ = 0;
const M_SKIP = 1;
const M_DONE = 2;

const S_MAGIC = 0;
const S_VERSION = 1;
const S_COUNTS = 2;
const S_KEY_LEN = 3;
const S_KEY = 4;
const S_AFTER_KEY = 5;
const S_VALUE_TYPE = 6;
const S_SCALAR = 7;
const S_STR_LEN = 8;
const S_STR = 9;
const S_AFTER_VALUE = 10;
const S_ARRAY_HEAD = 11;
const S_ELEMENT_LEN = 12;
const S_TENSOR_NAME_LEN = 13;
const S_AFTER_TENSOR_NAME = 14;
const S_TENSOR_DIMS = 15;
const S_TENSOR_REST = 16;

function invalid(message: string): Failure {
  return new Failure('invalid_structure', message);
}

function versionFailure(version: number): Failure {
  // 大端序文件的版本号按小端读出来是 0x02000000 / 0x03000000。
  const swapped = ((version & 0xff) << 24) | ((version & 0xff00) << 8) | ((version >>> 8) & 0xff00) | (version >>> 24);
  if (swapped >= 1 && swapped <= 3) {
    return new Failure('unsupported_version', '这是大端序（big-endian）的 GGUF 文件，目前只支持小端序。');
  }
  return new Failure('unsupported_version', `不支持的 GGUF 版本 ${version}，目前只支持版本 2 和 3。`);
}

/** 按类型读出整数值；不是整数类型时返回 undefined，超出安全整数范围时返回 ±Infinity。 */
function readInteger(type: number, b: Uint8Array, at: number): number | undefined {
  switch (type) {
    case 0:
      return b[at];
    case 1:
      return (b[at] << 24) >> 24;
    case 2:
      return b[at] | (b[at + 1] << 8);
    case 3:
      return ((b[at] | (b[at + 1] << 8)) << 16) >> 16;
    case 4:
      return u32le(b, at);
    case 5:
      return u32le(b, at) | 0;
    case 10: {
      const value = u64le(b, at);
      return value < 0 ? Infinity : value;
    }
    case 11: {
      const high = u32le(b, at + 4) | 0;
      const value = high * 0x1_0000_0000 + u32le(b, at);
      if (Number.isSafeInteger(value)) return value;
      return high < 0 ? -Infinity : Infinity;
    }
    default:
      return undefined;
  }
}

export class GgufInspector extends BaseInspector {
  private mode = M_READ;
  private state = S_MAGIC;
  private need = 4;
  private fill = 0;
  private skipLeft = 0;
  /** 下一个未读字节在文件里的偏移。 */
  private cursor = 0;
  private readonly scratch = new Uint8Array(VALUE_KEEP);

  private version = 0;
  private tensorCount = 0;
  private kvCount = 0;
  private kvLeft = 0;
  private tensorsLeft = 0;

  /** 当前键；超过 KEY_KEEP 没有保留时为 null。 */
  private key: string | null = null;
  private valueType = 0;
  private dims = 0;
  /** 张量数据区至少要有多少字节（各张量「偏移 + 大小」的最大值），用来发现数据区被截断的文件。 */
  private dataNeeded = 0;
  /** `general.alignment` 写成了不是整数的类型：不知道写文件的程序按什么对齐，核对时就不算补齐。 */
  private alignmentUnclear = false;

  private arrayDepth = 0;
  private readonly arrayType: number[] = [];
  private readonly arrayLeft: number[] = [];

  private readonly strings = new Map<string, string>();
  private readonly numbers = new Map<string, number>();
  private contextKeys = 0;
  private verdict: Verdict | null = null;

  constructor(ctx: InspectionContext) {
    super(ctx, 'GGUF', true);
  }

  protected override buffered(): number {
    // 暂存区，加上留下来准备上报的少量元数据。
    let kept = this.scratch.length;
    for (const [key, value] of this.strings) kept += key.length + value.length;
    for (const key of this.numbers.keys()) kept += key.length + 8;
    return kept;
  }

  protected override consume(chunk: Uint8Array, offset: number): void {
    const end = chunk.length;
    let pos = 0;
    for (;;) {
      if (this.mode === M_SKIP) {
        if (this.skipLeft > 0) {
          if (pos === end) return;
          const n = Math.min(this.skipLeft, end - pos);
          pos += n;
          this.skipLeft -= n;
          if (this.skipLeft > 0) return;
        }
        this.cursor = offset + pos;
        this.afterSkip();
      } else if (this.mode === M_READ) {
        const need = this.need;
        if (this.fill === 0 && end - pos >= need) {
          // 整个记号都在这一块里：直接读，不复制。
          const at = pos;
          pos += need;
          this.cursor = offset + pos;
          this.onToken(chunk, at);
        } else {
          if (pos === end) return;
          const n = Math.min(need - this.fill, end - pos);
          this.scratch.set(chunk.subarray(pos, pos + n), this.fill);
          this.fill += n;
          pos += n;
          if (this.fill < need) return;
          this.fill = 0;
          this.cursor = offset + pos;
          this.onToken(this.scratch, 0);
        }
      } else {
        return; // 头部已读完，张量数据不用看。
      }
    }
  }

  protected override finish(): Verdict {
    if (this.verdict === null) {
      throw new Failure('truncated', 'GGUF 头部不完整：文件在头部结束之前就结束了。');
    }
    return this.verdict;
  }

  private read(bytes: number, state: number): void {
    this.mode = M_READ;
    this.need = bytes;
    this.state = state;
  }

  private skip(bytes: number, state: number): void {
    this.mode = M_SKIP;
    this.skipLeft = bytes;
    this.state = state;
  }

  /** 读一个长度前缀并核对它没有超出文件剩余的大小。 */
  private stringLength(b: Uint8Array, at: number, what: string): number {
    const length = u64le(b, at);
    if (length < 0 || length > this.size - this.cursor) {
      throw invalid(`GGUF ${what}声明的长度超出了文件剩余的大小，文件可能已损坏或不完整。`);
    }
    return length;
  }

  private onToken(b: Uint8Array, at: number): void {
    switch (this.state) {
      case S_MAGIC:
        if (b[at] !== 0x47 || b[at + 1] !== 0x47 || b[at + 2] !== 0x55 || b[at + 3] !== 0x46) {
          throw new Failure('bad_magic', '文件开头不是 GGUF 标识，这不是 GGUF 文件。');
        }
        this.confirmed = true;
        this.read(4, S_VERSION);
        return;

      case S_VERSION: {
        const version = u32le(b, at);
        if (version !== 2 && version !== 3) throw versionFailure(version);
        this.version = version;
        this.read(16, S_COUNTS);
        return;
      }

      case S_COUNTS: {
        const tensors = u64le(b, at);
        const kvs = u64le(b, at + 8);
        if (tensors < 0 || tensors > MAX_TENSOR_COUNT) {
          throw invalid(`GGUF 头部声明的张量数量超过上限（${MAX_TENSOR_COUNT}），文件可能已损坏。`);
        }
        if (kvs < 0 || kvs > MAX_KV_COUNT) {
          throw invalid(`GGUF 头部声明的元数据条数超过上限（${MAX_KV_COUNT}），文件可能已损坏。`);
        }
        this.tensorCount = tensors;
        this.tensorsLeft = tensors;
        this.kvCount = kvs;
        this.kvLeft = kvs;
        this.nextKv();
        return;
      }

      case S_KEY_LEN: {
        const length = u64le(b, at);
        if (length < 1 || length > MAX_KEY_BYTES) {
          const index = this.kvCount - this.kvLeft + 1;
          throw invalid(`GGUF 第 ${index} 条元数据的键长度不合法（应为 1–${MAX_KEY_BYTES} 字节）。`);
        }
        if (length > this.size - this.cursor) {
          throw invalid('GGUF 元数据的键声明的长度超出了文件剩余的大小，文件可能已损坏或不完整。');
        }
        if (length <= KEY_KEEP) {
          this.read(length, S_KEY);
        } else {
          this.key = null;
          this.skip(length, S_AFTER_KEY);
        }
        return;
      }

      case S_KEY:
        this.key = decodeLenient(b.subarray(at, at + this.need));
        this.read(4, S_VALUE_TYPE);
        return;

      case S_VALUE_TYPE: {
        const type = u32le(b, at);
        if (type > T_MAX) throw invalid(`GGUF 元数据里出现了未知的值类型 ${type}。`);
        this.valueType = type;
        if (this.key === ALIGNMENT_KEY && !isIntegerType(type)) this.alignmentUnclear = true;
        if (type === T_STRING) {
          this.read(8, S_STR_LEN);
        } else if (type === T_ARRAY) {
          this.read(12, S_ARRAY_HEAD);
        } else if (this.wantsNumber()) {
          this.read(FIXED_SIZE[type], S_SCALAR);
        } else {
          this.skip(FIXED_SIZE[type], S_AFTER_VALUE);
        }
        return;
      }

      case S_SCALAR: {
        const value = readInteger(this.valueType, b, at);
        if (value !== undefined && this.key !== null) {
          this.numbers.set(this.key, value);
          if (!NUMBER_KEYS.has(this.key)) this.contextKeys += 1;
        }
        this.valueDone();
        return;
      }

      case S_STR_LEN: {
        const length = this.stringLength(b, at, '元数据里的字符串');
        const wanted = this.key !== null && STRING_KEYS.has(this.key) && !this.strings.has(this.key);
        if (!wanted || length > VALUE_KEEP) {
          this.skip(length, S_AFTER_VALUE);
        } else if (length === 0) {
          this.strings.set(this.key!, '');
          this.valueDone();
        } else {
          this.read(length, S_STR);
        }
        return;
      }

      case S_STR:
        this.strings.set(this.key!, decodeLenient(b.subarray(at, at + this.need)));
        this.valueDone();
        return;

      case S_ARRAY_HEAD: {
        const type = u32le(b, at);
        const count = u64le(b, at + 4);
        if (type > T_MAX) throw invalid(`GGUF 元数据的数组里出现了未知的元素类型 ${type}。`);
        // 每个元素至少要占的字节数：字符串有 8 字节长度，嵌套数组有 12 字节的头。
        const least = type === T_STRING ? 8 : type === T_ARRAY ? 12 : FIXED_SIZE[type];
        if (count < 0 || count > Math.floor((this.size - this.cursor) / least)) {
          throw invalid('GGUF 元数据里有数组声明的元素个数超出了文件剩余的大小，文件可能已损坏或不完整。');
        }
        if (type !== T_STRING && type !== T_ARRAY) {
          this.skip(count * least, S_AFTER_VALUE);
        } else if (count === 0) {
          this.valueDone();
        } else {
          if (this.arrayDepth === MAX_ARRAY_DEPTH) {
            throw invalid(`GGUF 元数据里的数组嵌套超过 ${MAX_ARRAY_DEPTH} 层。`);
          }
          this.arrayType[this.arrayDepth] = type;
          this.arrayLeft[this.arrayDepth] = count;
          this.arrayDepth += 1;
          this.nextElement(type);
        }
        return;
      }

      case S_ELEMENT_LEN:
        this.skip(this.stringLength(b, at, '元数据数组里的字符串'), S_AFTER_VALUE);
        return;

      case S_TENSOR_NAME_LEN:
        this.skip(this.stringLength(b, at, '张量名'), S_AFTER_TENSOR_NAME);
        return;

      case S_TENSOR_DIMS: {
        const dims = u32le(b, at);
        if (dims > MAX_DIMS) {
          const index = this.tensorCount - this.tensorsLeft + 1;
          throw invalid(`GGUF 第 ${index} 个张量的维数是 ${dims}，超过上限 ${MAX_DIMS}。`);
        }
        this.dims = dims;
        // 各维大小、类型（u32）和数据偏移（u64）一次读完。
        this.read(8 * dims + 12, S_TENSOR_REST);
        return;
      }

      case S_TENSOR_REST: {
        // 至多 4 个小于 2^53 的数相乘：可能不精确，但不会变成 Infinity。
        let elements = 1;
        for (let i = 0; i < this.dims; i += 1) {
          const dim = u64le(b, at + 8 * i);
          if (dim < 0) throw invalid('GGUF 里有张量的维度大小超出了可表示的范围。');
          elements *= dim;
        }
        const type = u32le(b, at + 8 * this.dims);
        const dataOffset = u64le(b, at + 8 * this.dims + 4);
        if (dataOffset < 0) throw invalid('GGUF 里有张量的数据偏移超出了可表示的范围。');
        const bytes = tensorBytes(type, elements, this.dims > 0 ? u64le(b, at) : 1);
        if (bytes < 0) {
          const index = this.tensorCount - this.tensorsLeft + 1;
          throw invalid(`GGUF 第 ${index} 个张量的大小超出了可表示的范围。`);
        }
        // 两个安全整数相加：和超过 2^53 时可能差 1，但一定比文件大，不影响下面的比较。
        const dataEnd = dataOffset + bytes;
        if (dataEnd > this.dataNeeded) this.dataNeeded = dataEnd;
        this.tensorsLeft -= 1;
        this.nextTensor();
        return;
      }

      default:
        throw new Error(`gguf: unexpected read state ${this.state}`);
    }
  }

  private afterSkip(): void {
    switch (this.state) {
      case S_AFTER_KEY:
        this.read(4, S_VALUE_TYPE);
        return;
      case S_AFTER_VALUE:
        this.valueDone();
        return;
      case S_AFTER_TENSOR_NAME:
        this.read(4, S_TENSOR_DIMS);
        return;
      default:
        throw new Error(`gguf: unexpected skip state ${this.state}`);
    }
  }

  /** 当前键的值是否要作为整数上报。重复的键以第一次出现为准。 */
  private wantsNumber(): boolean {
    const key = this.key;
    if (key === null || this.numbers.has(key)) return false;
    if (NUMBER_KEYS.has(key)) return true;
    return key.endsWith(CONTEXT_SUFFIX) && this.contextKeys < MAX_CONTEXT_KEYS;
  }

  private nextElement(type: number): void {
    if (type === T_STRING) this.read(8, S_ELEMENT_LEN);
    else this.read(12, S_ARRAY_HEAD);
  }

  /** 一个值读完了：还在数组里就继续下一个元素，否则这条元数据结束。 */
  private valueDone(): void {
    while (this.arrayDepth > 0) {
      const top = this.arrayDepth - 1;
      this.arrayLeft[top] -= 1;
      if (this.arrayLeft[top] > 0) {
        this.nextElement(this.arrayType[top]);
        return;
      }
      this.arrayDepth -= 1;
    }
    this.kvLeft -= 1;
    this.nextKv();
  }

  private nextKv(): void {
    if (this.kvLeft > 0) this.read(8, S_KEY_LEN);
    else this.nextTensor();
  }

  private nextTensor(): void {
    if (this.tensorsLeft > 0) {
      this.read(8, S_TENSOR_NAME_LEN);
      return;
    }
    // 数据区从头部结束处按对齐补齐之后开始，张量的偏移相对于它。头部完整而数据不够，
    // 就是文件在数据区被截断了。只要求每个张量的数据都在文件里：最后一个张量后面的补齐
    // 不是所有写文件的程序都会写，所以不要求；没有数据要核对时也不要求头部之后的补齐。
    if (this.dataNeeded > 0) {
      const alignment = this.alignment();
      const dataStart = Math.ceil(this.cursor / alignment) * alignment;
      if (dataStart + this.dataNeeded > this.size) {
        throw new Failure(
          'truncated',
          'GGUF 的张量数据不完整：头部里声明的张量数据超出了文件末尾，文件可能没有上传完整。',
        );
      }
    }
    this.verdict = this.summarize();
    this.mode = M_DONE;
  }

  /** 数据区的对齐。写得不像样（不是整数、不是 2 的幂）时按 1 处理：只会让核对偏宽，不会误判。 */
  private alignment(): number {
    if (this.alignmentUnclear) return 1;
    const value = this.numbers.get(ALIGNMENT_KEY);
    if (value === undefined) return DEFAULT_ALIGNMENT;
    const valid = Number.isSafeInteger(value) && value >= 1 && value <= MAX_ALIGNMENT && (value & (value - 1)) === 0;
    return valid ? value : 1;
  }

  private summarize(): Verdict {
    const details: Details = {
      version: this.version,
      tensorCount: this.tensorCount,
      metadataCount: this.kvCount,
    };
    const text = (name: string, key: string): void => {
      const value = this.strings.get(key);
      if (value === undefined) return;
      const shown = displayText(value);
      if (shown.length > 0) details[name] = shown;
    };
    const integer = (name: string, key: string): void => {
      const value = this.numbers.get(key);
      if (value !== undefined && Number.isSafeInteger(value)) details[name] = value;
    };

    text('architecture', 'general.architecture');
    text('name', 'general.name');
    integer('fileType', 'general.file_type');
    integer('quantizationVersion', 'general.quantization_version');
    text('sizeLabel', 'general.size_label');
    const architecture = this.strings.get('general.architecture');
    if (architecture !== undefined) integer('contextLength', `${architecture}${CONTEXT_SUFFIX}`);

    const count = this.numbers.get('split.count');
    if (count === undefined || !(count > 0)) return { details };
    if (count > MAX_SPLIT_COUNT) {
      throw invalid(`GGUF 的分片总数（split.count）超过上限 ${MAX_SPLIT_COUNT}。`);
    }
    const no = this.numbers.get('split.no') ?? 0;
    if (no < 0 || no >= count) {
      throw invalid(`GGUF 的分片编号（split.no）不在分片总数（split.count = ${count}）的范围内。`);
    }
    details.splitCount = count;
    return { details, shard: { index: no + 1, count } };
  }
}
