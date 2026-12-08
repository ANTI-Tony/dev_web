/**
 * 流式 JSON 扫描器：逐字节校验语法，把结构事件交给处理器，不构建整棵树。
 *
 * 不直接用 JSON.parse 的原因：几十 MiB 的恶意输入（例如全是 `[` 或 `{},`）解析出来的对象
 * 会占到输入的二三十倍内存。这里接受的文本与 JSON.parse 一致（有逐例对照的测试），
 * 内存只随嵌套深度增长，每层 1 位。
 */
import { Failure } from './base';
import { decodeLenient } from './util';

export interface JsonHandler {
  /** 每个键或字符串开始前询问：最多保留多少字节的原文（不含引号）；0 表示不需要内容。 */
  capture(isKey: boolean): number;
  startObject(): void;
  endObject(): void;
  startArray(): void;
  endArray(): void;
  /** raw 是引号之间的原文（转义未展开），只在回调期间有效；没有保留或超过上限时为 null。 */
  key(raw: Uint8Array | null): void;
  string(raw: Uint8Array | null): void;
  /** 数字的原文；超过 NUMBER_KEEP 字节时为 null。 */
  number(text: string | null): void;
  literal(value: boolean | null): void;
}

/** 数字原文最多保留的字节数；更长的数字不可能是合法的整数大小。 */
const NUMBER_KEEP = 32;

const S_VALUE = 0; // 期待一个值
const S_ARRAY_FIRST = 1; // `[` 之后：值或 `]`
const S_OBJECT_FIRST = 2; // `{` 之后：键或 `}`
const S_KEY = 3; // 对象里 `,` 之后：键
const S_COLON = 4; // 键之后：`:`
const S_AFTER = 5; // 值之后：`,` 或收尾括号；顶层只能再有空白
const S_STRING = 6;
const S_ESCAPE = 7;
const S_UNICODE = 8;
const S_LITERAL = 9;
const S_NUM_MINUS = 10;
const S_NUM_ZERO = 11;
const S_NUM_INT = 12;
const S_NUM_DOT = 13;
const S_NUM_FRAC = 14;
const S_NUM_EXP = 15;
const S_NUM_EXP_SIGN = 16;
const S_NUM_EXP_DIGITS = 17;

const BOM = [0xef, 0xbb, 0xbf];
const LIT_TRUE = [0x74, 0x72, 0x75, 0x65];
const LIT_FALSE = [0x66, 0x61, 0x6c, 0x73, 0x65];
const LIT_NULL = [0x6e, 0x75, 0x6c, 0x6c];

function isWhitespace(c: number): boolean {
  return c === 0x20 || c === 0x0a || c === 0x0d || c === 0x09;
}

function isDigit(c: number): boolean {
  return c >= 0x30 && c <= 0x39;
}

function isHex(c: number): boolean {
  return isDigit(c) || (c >= 0x61 && c <= 0x66) || (c >= 0x41 && c <= 0x46);
}

/** 把引号之间的原文还原成字符串。原文须已通过语法与编码校验。 */
export function unescapeJsonString(raw: Uint8Array): string {
  const text = decodeLenient(raw);
  return raw.includes(0x5c) ? (JSON.parse(`"${text}"`) as string) : text;
}

export class JsonScanner {
  private readonly handler: JsonHandler;
  private readonly what: string;
  private state = S_VALUE;
  /** 已处理的字节数，用于报错定位。 */
  private consumed = 0;
  /** 开头的 BOM 匹配到第几个字节；-1 表示不再处理。 */
  private bom: number;

  // 容器栈：每层 1 位，1 表示对象。
  private depth = 0;
  private stack = new Uint8Array(16);

  private isKey = false;
  private hexLeft = 0;
  private literal: readonly number[] = LIT_NULL;
  private literalAt = 0;
  private literalValue: boolean | null = null;

  // 当前记号保留下来的原文。
  private limit = 0;
  private kept = new Uint8Array(64);
  private keptLength = 0;
  private overflow = false;

  /**
   * @param what 报错时怎么称呼这份内容，例如「文件」。
   * @param allowBom 是否容忍开头的 UTF-8 BOM。
   */
  constructor(handler: JsonHandler, what: string, allowBom: boolean) {
    this.handler = handler;
    this.what = what;
    this.bom = allowBom ? 0 : -1;
  }

  /** 内部缓冲占用的字节数。 */
  retained(): number {
    return this.stack.length + this.kept.length;
  }

  write(chunk: Uint8Array): void {
    const n = chunk.length;
    let i = 0;
    while (this.bom >= 0 && i < n) {
      const c = chunk[i];
      if (this.bom === 0 && c !== BOM[0]) {
        this.bom = -1;
        break;
      }
      if (c !== BOM[this.bom]) this.unexpected(i);
      this.bom = this.bom === 2 ? -1 : this.bom + 1;
      i += 1;
    }

    while (i < n) {
      const c = chunk[i];
      switch (this.state) {
        case S_STRING: {
          // 一次跳到下一个需要处理的字节：引号、反斜杠或控制字符。
          let j = i;
          while (j < n) {
            const d = chunk[j];
            if (d === 0x22 || d === 0x5c || d < 0x20) break;
            j += 1;
          }
          if (j > i) this.keep(chunk, i, j);
          i = j;
          if (j === n) break;
          const d = chunk[j];
          if (d < 0x20) this.fail(j, '字符串里有未转义的控制字符');
          i = j + 1;
          if (d === 0x22) {
            this.endString();
          } else {
            this.keep(chunk, j, j + 1);
            this.state = S_ESCAPE;
          }
          break;
        }

        case S_ESCAPE:
          if (c === 0x75) {
            this.hexLeft = 4;
            this.state = S_UNICODE;
          } else if (
            c === 0x22 || c === 0x5c || c === 0x2f || c === 0x62 || c === 0x66 || c === 0x6e || c === 0x72 || c === 0x74
          ) {
            this.state = S_STRING;
          } else {
            this.fail(i, '字符串里有不合法的转义');
          }
          this.keep(chunk, i, i + 1);
          i += 1;
          break;

        case S_UNICODE:
          if (!isHex(c)) this.fail(i, '字符串里有不合法的 \\u 转义');
          this.keep(chunk, i, i + 1);
          this.hexLeft -= 1;
          if (this.hexLeft === 0) this.state = S_STRING;
          i += 1;
          break;

        case S_VALUE:
          i += 1;
          if (isWhitespace(c)) break;
          if (c === 0x22) {
            this.beginString(false);
          } else if (c === 0x7b) {
            this.push(true);
            this.state = S_OBJECT_FIRST;
            this.handler.startObject();
          } else if (c === 0x5b) {
            this.push(false);
            this.state = S_ARRAY_FIRST;
            this.handler.startArray();
          } else if (c === 0x2d) {
            this.beginNumber(chunk, i - 1, S_NUM_MINUS);
          } else if (c === 0x30) {
            this.beginNumber(chunk, i - 1, S_NUM_ZERO);
          } else if (c >= 0x31 && c <= 0x39) {
            this.beginNumber(chunk, i - 1, S_NUM_INT);
          } else if (c === 0x74) {
            this.beginLiteral(LIT_TRUE, true);
          } else if (c === 0x66) {
            this.beginLiteral(LIT_FALSE, false);
          } else if (c === 0x6e) {
            this.beginLiteral(LIT_NULL, null);
          } else {
            this.unexpected(i - 1);
          }
          break;

        case S_ARRAY_FIRST:
          if (isWhitespace(c)) {
            i += 1;
          } else if (c === 0x5d) {
            i += 1;
            this.close();
          } else {
            this.state = S_VALUE; // 不前进：这个字节是第一个元素的开头
          }
          break;

        case S_OBJECT_FIRST:
        case S_KEY:
          i += 1;
          if (isWhitespace(c)) break;
          if (c === 0x22) this.beginString(true);
          else if (c === 0x7d && this.state === S_OBJECT_FIRST) this.close();
          else this.unexpected(i - 1);
          break;

        case S_COLON:
          i += 1;
          if (isWhitespace(c)) break;
          if (c !== 0x3a) this.unexpected(i - 1);
          this.state = S_VALUE;
          break;

        case S_AFTER:
          i += 1;
          if (isWhitespace(c)) break;
          if (this.depth === 0) this.fail(i - 1, '完整的值之后还有多余的内容');
          if (this.topIsObject()) {
            if (c === 0x2c) this.state = S_KEY;
            else if (c === 0x7d) this.close();
            else this.unexpected(i - 1);
          } else if (c === 0x2c) {
            this.state = S_VALUE;
          } else if (c === 0x5d) {
            this.close();
          } else {
            this.unexpected(i - 1);
          }
          break;

        case S_LITERAL:
          if (c !== this.literal[this.literalAt]) this.unexpected(i);
          i += 1;
          this.literalAt += 1;
          if (this.literalAt === this.literal.length) {
            this.state = S_AFTER;
            this.handler.literal(this.literalValue);
          }
          break;

        // 数字：-?(0|[1-9][0-9]*)(\.[0-9]+)?([eE][+-]?[0-9]+)?
        // 遇到不属于数字的字节时数字结束，该字节留给 S_AFTER 处理（不前进）。
        case S_NUM_MINUS:
          if (c === 0x30) this.state = S_NUM_ZERO;
          else if (c >= 0x31 && c <= 0x39) this.state = S_NUM_INT;
          else this.fail(i, '数字的写法不合法');
          this.keep(chunk, i, i + 1);
          i += 1;
          break;

        case S_NUM_ZERO:
        case S_NUM_INT:
        case S_NUM_FRAC:
          if (isDigit(c) && this.state !== S_NUM_ZERO) {
            // 仍在同一段数字里
          } else if (c === 0x2e && this.state !== S_NUM_FRAC) {
            this.state = S_NUM_DOT;
          } else if (c === 0x65 || c === 0x45) {
            this.state = S_NUM_EXP;
          } else {
            this.endNumber();
            break;
          }
          this.keep(chunk, i, i + 1);
          i += 1;
          break;

        case S_NUM_DOT:
          if (!isDigit(c)) this.fail(i, '数字的写法不合法');
          this.state = S_NUM_FRAC;
          this.keep(chunk, i, i + 1);
          i += 1;
          break;

        case S_NUM_EXP:
          if (c === 0x2b || c === 0x2d) this.state = S_NUM_EXP_SIGN;
          else if (isDigit(c)) this.state = S_NUM_EXP_DIGITS;
          else this.fail(i, '数字的写法不合法');
          this.keep(chunk, i, i + 1);
          i += 1;
          break;

        case S_NUM_EXP_SIGN:
          if (!isDigit(c)) this.fail(i, '数字的写法不合法');
          this.state = S_NUM_EXP_DIGITS;
          this.keep(chunk, i, i + 1);
          i += 1;
          break;

        case S_NUM_EXP_DIGITS:
          if (isDigit(c)) {
            this.keep(chunk, i, i + 1);
            i += 1;
          } else {
            this.endNumber();
          }
          break;

        default:
          throw new Error(`json: unexpected state ${this.state}`);
      }
    }
    this.consumed += n;
  }

  /** 内容结束。不是一份完整的 JSON 时抛出 Failure。 */
  end(): void {
    if (
      this.state === S_NUM_ZERO ||
      this.state === S_NUM_INT ||
      this.state === S_NUM_FRAC ||
      this.state === S_NUM_EXP_DIGITS
    ) {
      this.endNumber();
    }
    if (this.state !== S_AFTER || this.depth !== 0) {
      throw new Failure('invalid_structure', `${this.what}不是完整的 JSON：内容提前结束了。`);
    }
  }

  private fail(at: number, detail: string): never {
    throw new Failure(
      'invalid_structure',
      `${this.what}不是合法的 JSON：${detail}（位于第 ${this.consumed + at + 1} 个字节）。`,
    );
  }

  private unexpected(at: number): never {
    this.fail(at, '出现了不该出现的字符');
  }

  private push(isObject: boolean): void {
    const index = this.depth >> 3;
    if (index === this.stack.length) {
      const grown = new Uint8Array(this.stack.length * 2);
      grown.set(this.stack);
      this.stack = grown;
    }
    const mask = 1 << (this.depth & 7);
    if (isObject) this.stack[index] |= mask;
    else this.stack[index] &= ~mask;
    this.depth += 1;
  }

  private topIsObject(): boolean {
    const top = this.depth - 1;
    return (this.stack[top >> 3] & (1 << (top & 7))) !== 0;
  }

  private close(): void {
    const wasObject = this.topIsObject();
    this.depth -= 1;
    this.state = S_AFTER;
    if (wasObject) this.handler.endObject();
    else this.handler.endArray();
  }

  private beginString(isKey: boolean): void {
    this.isKey = isKey;
    this.limit = this.handler.capture(isKey);
    this.keptLength = 0;
    this.overflow = false;
    this.state = S_STRING;
  }

  private endString(): void {
    const raw = this.limit > 0 && !this.overflow ? this.kept.subarray(0, this.keptLength) : null;
    if (this.isKey) {
      this.state = S_COLON;
      this.handler.key(raw);
    } else {
      this.state = S_AFTER;
      this.handler.string(raw);
    }
  }

  private beginNumber(chunk: Uint8Array, at: number, state: number): void {
    this.limit = NUMBER_KEEP;
    this.keptLength = 0;
    this.overflow = false;
    this.state = state;
    this.keep(chunk, at, at + 1);
  }

  private endNumber(): void {
    const text = this.overflow ? null : decodeLenient(this.kept.subarray(0, this.keptLength));
    this.state = S_AFTER;
    this.handler.number(text);
  }

  private beginLiteral(literal: readonly number[], value: boolean | null): void {
    this.literal = literal;
    this.literalValue = value;
    this.literalAt = 1;
    this.state = S_LITERAL;
  }

  private keep(chunk: Uint8Array, from: number, to: number): void {
    if (this.limit === 0 || this.overflow) return;
    const length = to - from;
    const total = this.keptLength + length;
    if (total > this.limit) {
      this.overflow = true;
      return;
    }
    if (total > this.kept.length) {
      const grown = new Uint8Array(Math.min(this.limit, Math.max(total, this.kept.length * 2)));
      grown.set(this.kept.subarray(0, this.keptLength));
      this.kept = grown;
    }
    this.kept.set(chunk.subarray(from, to), this.keptLength);
    this.keptLength = total;
  }
}

/**
 * 一份以 UTF-8 编码的 JSON 文本。结论与分块方式无关：
 * 只要整份内容里有不合法的 UTF-8，就报编码错误；否则才看语法和处理器发现的结构问题。
 */
export class JsonDocument {
  private readonly decoder = new TextDecoder('utf-8', { fatal: true });
  private readonly scanner: JsonScanner;
  private readonly what: string;
  /** 结构问题先记下，等整份内容确认是合法 UTF-8 之后才算数。 */
  private problem: Failure | null = null;

  constructor(handler: JsonHandler, what: string, allowBom: boolean) {
    this.what = what;
    this.scanner = new JsonScanner(handler, what, allowBom);
  }

  retained(): number {
    return this.scanner.retained();
  }

  /** 编码错误立即抛出；结构问题留到 end。 */
  write(chunk: Uint8Array): void {
    try {
      this.decoder.decode(chunk, { stream: true });
    } catch {
      throw this.badEncoding();
    }
    if (this.problem !== null) return;
    try {
      this.scanner.write(chunk);
    } catch (error) {
      if (!(error instanceof Failure)) throw error;
      this.problem = error;
    }
  }

  end(): void {
    try {
      this.decoder.decode();
    } catch {
      throw this.badEncoding();
    }
    if (this.problem !== null) throw this.problem;
    this.scanner.end();
  }

  private badEncoding(): Failure {
    return new Failure('invalid_encoding', `${this.what}不是合法的 UTF-8 文本。`);
  }
}
