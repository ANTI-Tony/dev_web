/**
 * 选择文件后、开始上传前的本地检查：路径、格式、大小与配额。
 * 这些规则与服务端一致，只是为了更早地告诉用户问题所在；最终以服务端的判断为准。
 */
import { SUPPORTED_FORMATS_HINT, detectFileFormat, formatBytes, normalizeFilePath } from '@damox/contracts';

export interface Candidate {
  /** 文件名，或带目录的相对路径。 */
  name: string;
  sizeBytes: number;
}

export type Precheck =
  | { ok: true; path: string; key: string; sizeBytes: number }
  | { ok: false; name: string; reason: string };

/** 把用户填写的子目录整理成前缀：去掉首尾的斜杠与空白。 */
export function cleanPrefix(prefix: string): string {
  return prefix.trim().replace(/^\/+/, '').replace(/\/+$/, '');
}

export function precheckFile(candidate: Candidate, options: { prefix?: string; maxFileBytes?: number | null } = {}): Precheck {
  const prefix = cleanPrefix(options.prefix ?? '');
  const full = prefix ? `${prefix}/${candidate.name}` : candidate.name;
  const normalized = normalizeFilePath(full);
  if (!normalized.ok) return { ok: false, name: full, reason: normalized.message };
  const path = normalized.path;
  if (!detectFileFormat(path)) return { ok: false, name: path, reason: `不支持这种文件。${SUPPORTED_FORMATS_HINT}` };
  if (candidate.sizeBytes === 0) return { ok: false, name: path, reason: '这是一个空文件。' };
  if (options.maxFileBytes && candidate.sizeBytes > options.maxFileBytes) {
    return {
      ok: false,
      name: path,
      reason: `单个文件不能超过 ${formatBytes(options.maxFileBytes)}，这个文件是 ${formatBytes(candidate.sizeBytes)}。`,
    };
  }
  return { ok: true, path, key: normalized.key, sizeBytes: candidate.sizeBytes };
}

export interface BatchLimits {
  /** 账号剩余的空间。 */
  remainingBytes: number;
  /** 单个版本的总大小上限。 */
  maxReleaseBytes: number;
  /** 单个版本的文件数上限。 */
  maxFiles: number;
}

/**
 * 一批文件作为一个整体是否放得下。返回需要提醒用户的问题；空数组表示没有问题。
 * `existingBytes` 与 `existingFiles` 是这个版本里已经有的内容。
 */
export function batchProblems(
  sizes: readonly number[],
  limits: BatchLimits,
  existing: { bytes: number; files: number } = { bytes: 0, files: 0 },
): string[] {
  const problems: string[] = [];
  const total = sizes.reduce((sum, size) => sum + size, 0);
  if (total > limits.remainingBytes) {
    problems.push(`所选文件共 ${formatBytes(total)}，超过了账号剩余的空间 ${formatBytes(limits.remainingBytes)}。`);
  }
  if (existing.bytes + total > limits.maxReleaseBytes) {
    problems.push(
      `这个版本的文件总大小会达到 ${formatBytes(existing.bytes + total)}，超过单个版本的上限 ${formatBytes(limits.maxReleaseBytes)}。`,
    );
  }
  if (existing.files + sizes.length > limits.maxFiles) {
    problems.push(`一个版本最多 ${limits.maxFiles} 个文件，现在会有 ${existing.files + sizes.length} 个。`);
  }
  return problems;
}
