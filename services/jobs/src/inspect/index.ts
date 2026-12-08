/**
 * 上传文件的格式检查。worker 流式读对象算哈希时，把同一批字节推给这里的检查器：
 * 单向一遍读完、内存有界，给出结构是否有效、展示用的摘要，以及它引用的其他文件。
 */
import type { FileFormat } from '@damox/contracts';
import { BaseInspector, Failure, type Verdict } from './base';
import { GgufInspector } from './gguf';
import { JsonInspector } from './json';
import { SNIFF_BYTES, sniffStrongMagic } from './magic';
import { OnnxInspector } from './onnx';
import { SafetensorsInspector } from './safetensors';
import { TextInspector } from './text';
import { TfliteInspector } from './tflite';
import type { InspectionContext, Inspector } from './types';

export { sniffMagic, sniffStrongMagic } from './magic';
export type { FileReference, InspectionCode, InspectionContext, InspectionResult, Inspector } from './types';

/**
 * ONNX 外部数据：内容就是一段原始张量字节，没有可以核对的结构，只核对大小。
 *
 * 正因为无从检查，它也是把别的东西混进来最省事的后缀，所以另有两道限制：
 * 开头带有压缩包、可执行文件等「长特征」的直接按可疑内容隔离；
 * 发布时还要求它被同一版本里的 ONNX 模型引用（在接口的发布检查里）。
 */
class OpaqueInspector extends BaseInspector {
  private readonly prefix: Uint8Array;
  private prefixLength = 0;

  constructor(ctx: InspectionContext) {
    super(ctx, 'ONNX 外部数据', false);
    this.prefix = new Uint8Array(Math.min(SNIFF_BYTES, ctx.sizeBytes));
  }

  protected override consume(chunk: Uint8Array): void {
    if (this.prefixLength >= this.prefix.length) return;
    const take = Math.min(this.prefix.length - this.prefixLength, chunk.length);
    this.prefix.set(chunk.subarray(0, take), this.prefixLength);
    this.prefixLength += take;
  }

  protected override buffered(): number {
    return this.prefix.length;
  }

  protected override finish(): Verdict {
    const lookalike = sniffStrongMagic(this.prefix.subarray(0, this.prefixLength));
    if (lookalike !== null) {
      throw new Failure(
        'suspicious_content',
        `文件内容像是「${lookalike}」，不是 ONNX 模型的外部张量数据。压缩包、可执行文件和 pickle 不能发布。`,
        true,
      );
    }
    return { details: {} };
  }
}

export function createInspector(format: FileFormat, ctx: InspectionContext): Inspector {
  // 大小来自我们自己的记录；不是非负整数说明调用方有错，而不是文件有问题。
  if (!Number.isSafeInteger(ctx.sizeBytes) || ctx.sizeBytes < 0) {
    throw new RangeError(`createInspector: invalid sizeBytes ${String(ctx.sizeBytes)}`);
  }
  switch (format) {
    case 'gguf':
      return new GgufInspector(ctx);
    case 'safetensors':
      return new SafetensorsInspector(ctx);
    case 'onnx':
      return new OnnxInspector(ctx);
    case 'tflite':
      return new TfliteInspector(ctx);
    case 'onnx-data':
      return new OpaqueInspector(ctx);
    case 'json':
      return new JsonInspector(ctx);
    case 'text':
      return new TextInspector(ctx);
    default: {
      const unknown: never = format;
      throw new Error(`createInspector: unsupported format ${String(unknown)}`);
    }
  }
}
