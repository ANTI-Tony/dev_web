/**
 * 文本配套文件（README、LICENSE 等）：必须是合法的 UTF-8，且不含控制字符。
 */
import { BaseInspector, Failure, type Verdict } from './base';
import type { InspectionContext } from './types';

const LF = 0x0a;
const CR = 0x0d;
const TAB = 0x09;
const FORM_FEED = 0x0c;

export class TextInspector extends BaseInspector {
  private readonly decoder = new TextDecoder('utf-8', { fatal: true });
  private lines = 0;
  /** 最后一个换行之后还有内容：结尾没有换行的那一行也要算。 */
  private openLine = false;
  private afterCr = false;

  constructor(ctx: InspectionContext) {
    super(ctx, '文本', false);
  }

  protected override consume(chunk: Uint8Array, offset: number): void {
    // 先找到第一个控制字符，再校验它之前的编码：这样无论怎么分块，先报哪个问题都一样。
    let stop = chunk.length;
    for (let i = 0; i < chunk.length; i += 1) {
      const c = chunk[i];
      if (c >= 0x20) {
        this.openLine = true;
        this.afterCr = false;
      } else if (c === LF) {
        // CRLF 只算一次换行。
        if (!this.afterCr) this.lines += 1;
        this.openLine = false;
        this.afterCr = false;
      } else if (c === CR) {
        this.lines += 1;
        this.openLine = false;
        this.afterCr = true;
      } else if (c === TAB || c === FORM_FEED) {
        this.openLine = true;
        this.afterCr = false;
      } else {
        stop = i;
        break;
      }
    }
    try {
      this.decoder.decode(stop === chunk.length ? chunk : chunk.subarray(0, stop), { stream: true });
    } catch {
      throw new Failure('invalid_encoding', '文件不是合法的 UTF-8 文本。');
    }
    if (stop < chunk.length) {
      const code = chunk[stop].toString(16).padStart(2, '0').toUpperCase();
      throw new Failure(
        'invalid_encoding',
        `文件里有控制字符（0x${code}，位于第 ${offset + stop + 1} 个字节），不是纯文本文件。`,
      );
    }
  }

  protected override finish(): Verdict {
    try {
      this.decoder.decode();
    } catch {
      throw new Failure('invalid_encoding', '文件不是合法的 UTF-8 文本。');
    }
    return { details: { lines: this.lines + (this.openLine ? 1 : 0) } };
  }
}
