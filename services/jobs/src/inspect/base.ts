/**
 * 检查器的公共部分：按声明的大小核对字节数、记录第一个失败、
 * 留存开头的少量字节以便在格式检查失败时识别伪装文件。
 *
 * 结论只取决于文件内容，与分块方式无关：解析器只会看到声明大小以内的字节，
 * 多出来的部分单独记为「超长」。
 */
import { SNIFF_BYTES, sniffMagic } from './magic';
import type { FileReference, InspectionCode, InspectionContext, InspectionResult, Inspector } from './types';

export type Details = InspectionResult['details'];

/** 解析中止的原因。解析器用抛出的方式报告，每个文件至多一次，由基类接住并记录。 */
export class Failure {
  readonly code: InspectionCode;
  readonly message: string;
  /** 像是伪装的可执行文件、压缩包或 pickle：按可疑内容隔离，而不是普通损坏。 */
  readonly suspicious: boolean;

  constructor(code: InspectionCode, message: string, suspicious = false) {
    this.code = code;
    this.message = message;
    this.suspicious = suspicious;
  }
}

/** 检查通过时各格式给出的内容。 */
export interface Verdict {
  details: Details;
  references?: FileReference[];
  shard?: { index: number; count: number };
}

function failed(failure: Failure): InspectionResult {
  const result: InspectionResult = { ok: false, code: failure.code, message: failure.message, details: {}, references: [] };
  if (failure.suspicious) result.suspicious = true;
  return result;
}

export abstract class BaseInspector implements Inspector {
  /** 声明的文件大小。 */
  protected readonly size: number;
  /**
   * 已确认是所声称的格式。此后的失败按普通损坏处理；
   * 在这之前失败、且开头像别的文件类型时，改判为可疑内容。
   */
  protected confirmed = false;

  private readonly label: string;
  private received = 0;
  private overflowed = false;
  private failure: Failure | null = null;
  // 解析器自身的异常（程序错误）：write 不抛出，留到 end 再抛，不把它算成文件的问题。
  private crashed = false;
  private crash: unknown;
  private result: InspectionResult | null = null;
  private readonly head: Uint8Array | null;
  private headLength = 0;

  /**
   * @param label 格式的展示名，用在提示里。
   * @param sniff 格式检查失败时是否按开头字节识别伪装文件；只对权重格式开启。
   */
  protected constructor(ctx: InspectionContext, label: string, sniff: boolean) {
    this.size = ctx.sizeBytes;
    this.label = label;
    this.head = sniff ? new Uint8Array(Math.min(SNIFF_BYTES, this.size)) : null;
  }

  /** 处理声明大小以内的一段内容；offset 是 chunk 第一个字节在文件里的偏移。出错时抛出 Failure。 */
  protected abstract consume(chunk: Uint8Array, offset: number): void;

  /** 字节数与声明一致、且此前没有失败时调用。出错时抛出 Failure。 */
  protected abstract finish(): Verdict;

  /** 各格式自己持有的缓冲字节数。 */
  protected buffered(): number {
    return 0;
  }

  /** 内部缓冲当前占用的字节数。测试用它确认大文件不会被整段留在内存里。 */
  retainedBytes(): number {
    return (this.head?.length ?? 0) + this.buffered();
  }

  write(chunk: Uint8Array): void {
    if (this.result !== null) return;
    const start = this.received;
    this.received += chunk.length;

    const head = this.head;
    if (head !== null && this.headLength < head.length) {
      const take = Math.min(head.length - this.headLength, chunk.length);
      head.set(chunk.subarray(0, take), this.headLength);
      this.headLength += take;
    }
    if (this.failure !== null || this.crashed || this.overflowed) return;

    const room = this.size - start;
    if (room > 0 && chunk.length > 0) {
      try {
        this.consume(chunk.length <= room ? chunk : chunk.subarray(0, room), start);
      } catch (error) {
        if (error instanceof Failure) {
          this.failure = error;
        } else {
          this.crashed = true;
          this.crash = error;
        }
        return;
      }
    }
    if (chunk.length > room) this.overflowed = true;
  }

  end(): InspectionResult {
    if (this.result === null) this.result = this.conclude();
    return this.result;
  }

  private conclude(): InspectionResult {
    if (this.crashed) throw this.crash;
    let failure = this.failure;
    if (failure === null) {
      if (this.overflowed) {
        return failed(
          new Failure(
            'invalid_structure',
            `文件内容比声明的大小长：声明 ${this.size} 字节，实际收到 ${this.received} 字节。`,
          ),
        );
      }
      if (this.received < this.size) {
        return failed(
          new Failure('truncated', `文件不完整：声明 ${this.size} 字节，实际只收到 ${this.received} 字节。`),
        );
      }
      try {
        const verdict = this.finish();
        const result: InspectionResult = { ok: true, details: verdict.details, references: verdict.references ?? [] };
        if (verdict.shard) result.shard = verdict.shard;
        return result;
      } catch (error) {
        if (!(error instanceof Failure)) throw error;
        failure = error;
      }
    }
    if (this.head !== null && !this.confirmed) {
      const lookalike = sniffMagic(this.head.subarray(0, this.headLength));
      if (lookalike !== null) {
        return {
          ok: false,
          code: 'suspicious_content',
          suspicious: true,
          message: `文件内容像是「${lookalike}」，不是有效的 ${this.label} 文件。这类文件不能作为模型权重发布。`,
          details: {},
          references: [],
        };
      }
    }
    return failed(failure);
  }
}
