/**
 * 核对下载结果时，把本机文件对应到版本清单里的条目。
 */
export interface ManifestRef {
  path: string;
  sizeBytes: number;
  sha256: string;
}

export type ManifestMatch<T extends ManifestRef> =
  | { kind: 'unknown' }
  | { kind: 'size_mismatch'; file: T }
  | { kind: 'candidates'; file: T; candidates: T[] };

const baseName = (path: string): string => path.slice(path.lastIndexOf('/') + 1);

/**
 * 浏览器遇到重名文件时会在扩展名前加上「 (1)」这样的序号；去掉它再比较。
 * 例如 `model (2).gguf` → `model.gguf`。
 */
export function stripDuplicateSuffix(name: string): string {
  return name.replace(/ \(\d{1,3}\)(?=(\.[^./]*)*$)/, '');
}

/**
 * 按文件名（不含目录）和大小在清单里找对应的条目。
 * 清单里可能有多个同名文件（位于不同目录），全部作为候选返回，由摘要决定是哪一个。
 */
export function matchManifestFile<T extends ManifestRef>(files: readonly T[], name: string, sizeBytes: number): ManifestMatch<T> {
  const normalized = name.normalize('NFC');
  const wanted = new Set([normalized.toLowerCase(), stripDuplicateSuffix(normalized).toLowerCase()]);
  const sameName = files.filter((file) => wanted.has(baseName(file.path).toLowerCase()));
  if (sameName.length === 0) return { kind: 'unknown' };
  const sameSize = sameName.filter((file) => file.sizeBytes === sizeBytes);
  if (sameSize.length === 0) return { kind: 'size_mismatch', file: sameName[0]! };
  return { kind: 'candidates', file: sameSize[0]!, candidates: sameSize };
}
