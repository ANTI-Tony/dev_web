/**
 * TFLite（FlatBuffers）。
 *
 * 核对两件事：
 * 1. 开头 8 字节：根表偏移和文件标识 `TFL3`；
 * 2. 根表（Model）里的各个顶层数组——算子表、子图、描述、缓冲区、元数据、签名——
 *    以及这些数组引用的每一张表，起始位置都必须在文件里。
 *
 * 第 2 步是为了发现被截断的文件。FlatBuffers 是从后往前写的，最先写出的对象排在文件末尾；
 * 常见的几种写法（旧转换器、新转换器、用对象接口重新打包）里，它都是某个顶层数组里的一张表
 * （第一张算子表，或者第一个缓冲区），所以文件被截掉一段之后，会有引用落在文件之外。
 * 这里只顺着引用看位置，不读张量数据，占用的内存是常数。
 * 凡是看不懂的结构一律跳过、不算错：只有「引用的内容确实在文件末尾之外」才判为不完整。
 *
 * 发现不了的情况：
 * - 只少了最后一张表的后几个字节（只核对每张表的起始位置）；
 * - 带元数据的模型附在 FlatBuffers 后面的 zip（标签文件等）被截断；
 * - 根表不在开头 256 字节以内的文件不做第 2 步（各种写入库都把根表放在最前面）；
 * - 超过 2 GB、把数据放在 FlatBuffers 之外的模型，外面那部分不核对；
 * - 子图、张量、算子内部的结构不核对，所以通过检查不代表模型一定能加载。
 */
import { BaseInspector, Failure, type Verdict } from './base';
import type { InspectionContext } from './types';
import { u32le } from './util';

/** 带标识的 FlatBuffers 至少要有的字节数：根偏移、标识、最小的 vtable 和根表。 */
const MIN_BYTES = 16;
/** 根表和它的 vtable 都在开头这么多字节以内时，才顺着根表往下核对。 */
const PREFIX_BYTES = 256;

// Model 表的字段编号，也就是 schema 里声明的顺序（新字段只会加在后面）：
// 0 version、1 operator_codes、2 subgraphs、3 description、4 buffers、
// 5 metadata_buffer、6 metadata、7 signature_defs。
const F_DESCRIPTION = 3;
const F_METADATA_BUFFER = 5;
const F_COUNT = 8;

const K_TABLES = 0; // 元素是指向表的偏移
const K_BYTES = 1; // 字符串
const K_INTS = 2; // 32 位整数

/** 一个正在核对的数组：先读 4 字节的长度；元素是表的偏移时，再逐个读出来。 */
class VectorCheck {
  /** 下一个要读的 32 位数在文件里的偏移。 */
  next: number;
  readonly kind: number;
  /** 还没读的元素个数；长度还没读到时为 -1。 */
  left = -1;
  /** 一个数被分块切开时，已经读到的低位字节。 */
  word = 0;
  filled = 0;

  constructor(at: number, kind: number) {
    this.next = at;
    this.kind = kind;
  }
}

// 各处发现的「引用落在文件之外」用同一句话：哪一处先被发现和分块方式有关，结论不能跟着变。
function incomplete(): Failure {
  return new Failure('truncated', 'TFLite 文件不完整：模型里引用的内容超出了文件末尾，文件可能没有上传完整。');
}

function u16le(bytes: Uint8Array, at: number): number {
  return bytes[at] | (bytes[at + 1] << 8);
}

export class TfliteInspector extends BaseInspector {
  private readonly prefix: Uint8Array;
  private prefixLength = 0;
  private readonly checks: VectorCheck[] = [];

  constructor(ctx: InspectionContext) {
    super(ctx, 'TFLite', true);
    // 不足 8 字节的文件永远填不满这段缓冲，留到 finish 里报告。
    this.prefix = new Uint8Array(Math.min(PREFIX_BYTES, Math.max(this.size, 8)));
  }

  protected override buffered(): number {
    return this.prefix.length;
  }

  protected override consume(chunk: Uint8Array, offset: number): void {
    let from = 0;
    const prefix = this.prefix;
    if (this.prefixLength < prefix.length) {
      const before = this.prefixLength;
      const take = Math.min(prefix.length - before, chunk.length);
      prefix.set(chunk.subarray(0, take), before);
      this.prefixLength += take;
      if (before < 8 && this.prefixLength >= 8) this.checkHeader();
      if (this.prefixLength < prefix.length) return;
      this.followRoot();
      // 登记下来的数组可能就在开头这一段里，所以从文件的第一个字节开始核对。
      this.scan(prefix, 0);
      from = take;
    }
    if (this.checks.length > 0 && from < chunk.length) {
      this.scan(from === 0 ? chunk : chunk.subarray(from), offset + from);
    }
  }

  protected override finish(): Verdict {
    if (this.prefixLength < 8) {
      throw new Failure('truncated', 'TFLite 文件不足 8 字节，读不到格式标识。');
    }
    return { details: { identifier: 'TFL3' } };
  }

  private checkHeader(): void {
    const p = this.prefix;
    if (p[4] !== 0x54 || p[5] !== 0x46 || p[6] !== 0x4c || p[7] !== 0x33) {
      throw new Failure('bad_magic', '文件的第 5–8 字节不是 TFLite 的标识 TFL3，这不是 TFLite 模型。');
    }
    this.confirmed = true;
    if (this.size < MIN_BYTES) {
      throw new Failure('truncated', `TFLite 文件不足 ${MIN_BYTES} 字节，文件不完整。`);
    }
    const root = u32le(p, 0);
    if (root < 8) {
      throw new Failure('invalid_structure', `TFLite 根表的偏移（${root}）落在文件头里，文件可能已损坏。`);
    }
    // 一张表至少有 4 字节（指向 vtable 的偏移）。
    if (root + 4 > this.size) {
      throw new Failure(
        'truncated',
        `TFLite 文件不完整：根表的偏移（${root}）超出了文件末尾，文件可能没有上传完整。`,
      );
    }
  }

  /** 读根表的 vtable，把里面的各个数组登记下来等着核对。看不懂的地方跳过，不算错。 */
  private followRoot(): void {
    const p = this.prefix;
    const have = this.prefixLength;
    const root = u32le(p, 0);
    if (root + 4 > have) return;
    // 表的开头是一个有符号的偏移：vtable 在「表的位置减去它」的地方，可以在表的前面，也可以在后面。
    const vtable = root - (u32le(p, root) | 0);
    if (vtable < 0) return;
    if (vtable + 4 > this.size) throw incomplete();
    if (vtable + 4 > have) return;
    const vtableBytes = u16le(p, vtable);
    if (vtableBytes < 4) return;
    if (vtable + vtableBytes > this.size) throw incomplete();

    const fields = Math.min((vtableBytes - 4) >> 1, F_COUNT);
    for (let id = 1; id < fields; id += 1) {
      const entry = vtable + 4 + 2 * id;
      if (entry + 2 > have) return;
      // 字段在表里的位置；0 表示没有这个字段，1–3 不可能出现。
      const within = u16le(p, entry);
      if (within < 4) continue;
      const slot = root + within;
      if (slot + 4 > this.size) throw incomplete();
      if (slot + 4 > have) continue;
      // 字段里存的是到数组的距离，总是往后指。
      const distance = u32le(p, slot);
      if (distance === 0) continue;
      const target = slot + distance;
      if (target + 4 > this.size) throw incomplete();
      const kind = id === F_DESCRIPTION ? K_BYTES : id === F_METADATA_BUFFER ? K_INTS : K_TABLES;
      this.checks.push(new VectorCheck(target, kind));
    }
  }

  /** 把一段内容交给还没核对完的数组；offset 是这段内容在文件里的偏移。 */
  private scan(chunk: Uint8Array, offset: number): void {
    const checks = this.checks;
    for (let i = 0; i < checks.length; ) {
      if (this.advance(checks[i], chunk, offset)) checks.splice(i, 1);
      else i += 1;
    }
  }

  /** 让一个数组的核对往前走；返回 true 表示它核对完了。 */
  private advance(check: VectorCheck, chunk: Uint8Array, offset: number): boolean {
    const end = offset + chunk.length;
    for (;;) {
      // 内容是从文件开头按顺序交来的，所以要读的位置不会在这一段之前。
      const at = check.next + check.filled;
      if (at >= end) return false;
      const pos = at - offset;
      let value: number;
      if (check.filled === 0 && end - at >= 4) {
        value = u32le(chunk, pos);
      } else {
        check.word += chunk[pos] * 2 ** (8 * check.filled);
        check.filled += 1;
        if (check.filled < 4) continue;
        value = check.word;
        check.word = 0;
        check.filled = 0;
      }
      const where = check.next;
      check.next += 4;

      if (check.left < 0) {
        // 数组的长度：整个数组都要在文件里。
        const bytes = check.kind === K_BYTES ? value : value * 4;
        if (check.next + bytes > this.size) throw incomplete();
        if (check.kind !== K_TABLES || value === 0) return true;
        check.left = value;
      } else {
        // 数组的一个元素：到一张表的距离。那张表至少有 4 字节。
        if (where + value + 4 > this.size) throw incomplete();
        check.left -= 1;
        if (check.left === 0) return true;
      }
    }
  }
}
