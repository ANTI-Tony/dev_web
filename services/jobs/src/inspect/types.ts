/**
 * 格式检查的对外接口。worker 在流式计算哈希的同时，把同一批字节推给检查器。
 */
import type { FileFormat } from '@damox/contracts';

export type { FileFormat };

export interface InspectionContext {
  path: string;
  sizeBytes: number;
}

export interface FileReference {
  /** 文件里写的原样路径，相对于本文件所在目录。 */
  path: string;
  /** 被引用文件至少应有的大小（能确定时）。 */
  minSizeBytes?: number;
}

export type InspectionCode =
  | 'bad_magic'
  | 'truncated'
  | 'invalid_structure'
  | 'unsupported_version'
  | 'invalid_encoding'
  | 'suspicious_content'
  | 'too_large_to_inspect';

export interface InspectionResult {
  ok: boolean;
  /** ok 为 false 时有值。 */
  code?: InspectionCode;
  /** ok 为 false 时有值；给用户看的中文说明。 */
  message?: string;
  /** true 表示像是伪装的可执行文件、压缩包或 pickle：应当隔离，而不是当作普通损坏处理。 */
  suspicious?: boolean;
  /** 展示用的小摘要，可直接序列化为 JSON，远小于 4 KB。 */
  details: Record<string, string | number | boolean | null>;
  /** 同一版本里必须同时存在的其他文件。 */
  references: FileReference[];
  /** 文件自身声明的分片信息（GGUF 的 split.*）；index 从 1 开始。 */
  shard?: { index: number; count: number };
}

export interface Inspector {
  /**
   * 按顺序喂入文件内容。每块大小不限（1 字节到数 MiB）。
   * 返回后不会再引用 chunk（调用方可以复用缓冲区），需要的内容会自行复制。
   */
  write(chunk: Uint8Array): void;
  /** 全部字节写完后调用一次。 */
  end(): InspectionResult;
}
