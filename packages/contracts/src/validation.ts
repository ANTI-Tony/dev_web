/**
 * 命名与路径规则。服务端以这里的结果为准，网页用同一份规则做即时提示。
 */
import {
  FILE_FORMATS,
  GIB,
  KIB,
  MIB,
  RESERVED_HANDLES,
  RESERVED_VERSIONS,
  TEXT_BASENAMES,
  type FileFormat,
} from './constants';

export type Validation = { ok: true } | { ok: false; code: string; message: string };

const OK: Validation = { ok: true };
const fail = (code: string, message: string): Validation => ({ ok: false, code, message });

// ---------------------------------------------------------------------------
// 用户名
// ---------------------------------------------------------------------------

/** 1–39 位小写字母、数字或连字符；不以连字符开头或结尾，连字符不连续。 */
export const HANDLE_PATTERN = /^[a-z0-9](?:[a-z0-9]|-(?=[a-z0-9])){0,38}$/;

export function normalizeHandle(input: string): string {
  return input.trim().toLowerCase();
}

export function isReservedHandle(handle: string): boolean {
  return RESERVED_HANDLES.includes(handle.toLowerCase());
}

export function validateHandle(handle: string): Validation {
  if (!HANDLE_PATTERN.test(handle)) {
    return fail(
      'invalid_handle',
      '用户名只能使用小写字母、数字和连字符，长度 1–39，不能以连字符开头或结尾，连字符不能连续。',
    );
  }
  if (isReservedHandle(handle)) {
    return fail('reserved_handle', '这个用户名是保留名，请换一个。');
  }
  return OK;
}

/** 由登录方提供的名字推一个合法的用户名建议；推不出来时返回空串。 */
export function suggestHandle(source: string): string {
  const cleaned = source
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 39)
    .replace(/-+$/g, '');
  return HANDLE_PATTERN.test(cleaned) && !isReservedHandle(cleaned) ? cleaned : '';
}

// ---------------------------------------------------------------------------
// 仓库名
// ---------------------------------------------------------------------------

/** 1–100 位字母、数字、点、下划线或连字符；首尾必须是字母或数字。 */
export const REPO_NAME_PATTERN = /^[A-Za-z0-9](?:[A-Za-z0-9._-]{0,98}[A-Za-z0-9])?$/;

export function validateRepoName(name: string): Validation {
  if (!REPO_NAME_PATTERN.test(name) || name.includes('..')) {
    return fail(
      'invalid_repo_name',
      '仓库名只能使用字母、数字、点、下划线和连字符，长度 1–100，首尾必须是字母或数字，不能出现连续的点。',
    );
  }
  if (name.toLowerCase().endsWith('.git')) {
    return fail('invalid_repo_name', '仓库名不能以 .git 结尾。');
  }
  return OK;
}

/** 网址里使用的规范形式：小写。同一用户名下按它判重。 */
export function repoSlug(name: string): string {
  return name.toLowerCase();
}

// ---------------------------------------------------------------------------
// 版本号
// ---------------------------------------------------------------------------

/** 1–64 位字母、数字、点、下划线或连字符；首尾必须是字母或数字。 */
export const VERSION_PATTERN = /^[A-Za-z0-9](?:[A-Za-z0-9._-]{0,62}[A-Za-z0-9])?$/;

export function validateVersion(version: string): Validation {
  if (!VERSION_PATTERN.test(version) || version.includes('..')) {
    return fail(
      'invalid_version',
      '版本号只能使用字母、数字、点、下划线和连字符，长度 1–64，首尾必须是字母或数字，例如 v1.0.0 或 2026-12-08。',
    );
  }
  if (RESERVED_VERSIONS.includes(version.toLowerCase())) {
    return fail('reserved_version', `「${version}」是保留字，不能用作版本号。`);
  }
  return OK;
}

/** 同一仓库内按它判重（不区分大小写）。 */
export function versionKey(version: string): string {
  return version.toLowerCase();
}

// ---------------------------------------------------------------------------
// 文件路径
// ---------------------------------------------------------------------------

export const MAX_PATH_BYTES = 1024;
export const MAX_PATH_SEGMENT_BYTES = 255;
export const MAX_PATH_DEPTH = 16;

export type PathResult =
  | { ok: true; path: string; key: string; baseName: string }
  | { ok: false; code: 'invalid_path'; message: string };

const utf8Length = (value: string): number => new TextEncoder().encode(value).length;

// 控制字符，以及在 Windows 上不能出现在文件名里的字符。
// eslint-disable-next-line no-control-regex
const FORBIDDEN_PATH_CHARS = /[\u0000-\u001f\u007f<>:"|?*\\]/;

/**
 * 规范化仓库内的相对路径。
 *
 * 规则：Unicode 归一化为 NFC；以 `/` 分段；不允许绝对路径、空段、`.`、`..`、反斜杠、
 * 控制字符和 Windows 保留字符；每段不以空白开头或结尾，也不以点结尾。
 * 返回的 `key` 用于版本内判重（不区分大小写，避免在不区分大小写的文件系统上互相覆盖）。
 */
export function normalizeFilePath(input: string): PathResult {
  const bad = (message: string): PathResult => ({ ok: false, code: 'invalid_path', message });
  if (typeof input !== 'string' || input.length === 0) return bad('文件路径不能为空。');
  const path = input.normalize('NFC');
  if (path.startsWith('/')) return bad('文件路径必须是相对路径，不能以 / 开头。');
  if (utf8Length(path) > MAX_PATH_BYTES) return bad(`文件路径过长（上限 ${MAX_PATH_BYTES} 字节）。`);
  const segments = path.split('/');
  if (segments.length > MAX_PATH_DEPTH) return bad(`目录层级过深（上限 ${MAX_PATH_DEPTH} 层）。`);
  for (const segment of segments) {
    if (segment.length === 0) return bad('文件路径里不能有空的目录名（连续的 / 或以 / 结尾）。');
    if (segment === '.' || segment === '..') return bad('文件路径里不能出现 . 或 .. 这样的目录名。');
    if (FORBIDDEN_PATH_CHARS.test(segment)) {
      return bad('文件路径里不能出现反斜杠、控制字符或 < > : " | ? * 这些字符。');
    }
    if (segment !== segment.trim()) return bad('文件名和目录名不能以空白开头或结尾。');
    if (segment.endsWith('.')) return bad('文件名和目录名不能以点结尾。');
    if (utf8Length(segment) > MAX_PATH_SEGMENT_BYTES) {
      return bad(`单个文件名或目录名过长（上限 ${MAX_PATH_SEGMENT_BYTES} 字节）。`);
    }
  }
  return { ok: true, path, key: path.toLowerCase(), baseName: segments[segments.length - 1]! };
}

/** 按文件名判断格式；不在允许范围内时返回 null。 */
export function detectFileFormat(path: string): FileFormat | null {
  const base = (path.split('/').pop() ?? '').toLowerCase();
  if (base.endsWith('.gguf')) return 'gguf';
  if (base.endsWith('.safetensors')) return 'safetensors';
  if (base.endsWith('.onnx')) return 'onnx';
  if (base.endsWith('.tflite')) return 'tflite';
  if (base.endsWith('.onnx_data') || base.endsWith('.onnx.data')) return 'onnx-data';
  if (base.endsWith('.json')) return 'json';
  if (base.endsWith('.txt') || base.endsWith('.md')) return 'text';
  if ((TEXT_BASENAMES as readonly string[]).includes(base)) return 'text';
  return null;
}

export function isFileFormat(value: string): value is FileFormat {
  return (FILE_FORMATS as readonly string[]).includes(value);
}

export const SUPPORTED_FORMATS_HINT =
  '目前支持 GGUF（.gguf）、SafeTensors（.safetensors）、ONNX（.onnx，外部数据用 .onnx_data 或 .onnx.data）、TFLite（.tflite），以及 .json、.txt、.md 和 LICENSE、NOTICE、README 这类配套文件。';

// ---------------------------------------------------------------------------
// 分片权重
// ---------------------------------------------------------------------------

export interface ShardName {
  /** 同一组分片共用的标识：目录 + 前缀 + 扩展名，小写。 */
  group: string;
  /** 从 1 开始。 */
  index: number;
  count: number;
}

const SHARD_PATTERN = /^(.*)-(\d{5})-of-(\d{5})(\.[A-Za-z0-9_.]+)$/;

/** 识别 `name-00001-of-00003.gguf` 这种约定俗成的分片文件名。 */
export function parseShardName(path: string): ShardName | null {
  const match = SHARD_PATTERN.exec(path);
  if (!match) return null;
  const index = Number(match[2]);
  const count = Number(match[3]);
  if (!Number.isInteger(index) || !Number.isInteger(count) || count < 1 || index < 1 || index > count) {
    return null;
  }
  return { group: `${match[1]}${match[4]}`.toLowerCase(), index, count };
}

export interface MissingShards {
  group: string;
  count: number;
  missing: number[];
  /** 这一组里已经存在的某个文件，便于提示。 */
  example: string;
}

/**
 * 找出文件名声明了分片总数、但没有传全的分片组。
 * 同一组里各文件声明的总数不一致时，按最大的总数检查。
 */
export function findMissingShards(paths: readonly string[]): MissingShards[] {
  const groups = new Map<string, { count: number; present: Set<number>; example: string }>();
  for (const path of paths) {
    const shard = parseShardName(path);
    if (!shard) continue;
    const entry = groups.get(shard.group) ?? { count: 0, present: new Set<number>(), example: path };
    entry.count = Math.max(entry.count, shard.count);
    entry.present.add(shard.index);
    groups.set(shard.group, entry);
  }
  const result: MissingShards[] = [];
  for (const [group, entry] of groups) {
    const missing: number[] = [];
    for (let i = 1; i <= entry.count; i += 1) if (!entry.present.has(i)) missing.push(i);
    if (missing.length > 0) result.push({ group, count: entry.count, missing, example: entry.example });
  }
  return result.sort((a, b) => a.group.localeCompare(b.group));
}

/** 把相对引用（例如索引文件里写的分片文件名）解析成仓库内路径；越出仓库根目录时返回 null。 */
export function resolveSiblingPath(fromPath: string, reference: string): string | null {
  if (reference.startsWith('/') || reference.includes('\\')) return null;
  const stack = fromPath.split('/').slice(0, -1);
  for (const part of reference.split('/')) {
    if (part === '' || part === '.') continue;
    if (part === '..') {
      if (stack.length === 0) return null;
      stack.pop();
    } else {
      stack.push(part);
    }
  }
  return stack.length === 0 ? null : stack.join('/');
}

// ---------------------------------------------------------------------------
// 其他
// ---------------------------------------------------------------------------

export const SHA256_HEX_PATTERN = /^[0-9a-f]{64}$/;

/** 分片数：按固定分片大小向上取整。 */
export function partCountFor(sizeBytes: number, partSizeBytes: number): number {
  return Math.max(1, Math.ceil(sizeBytes / partSizeBytes));
}

/** 第 n 片（从 1 开始）应有的字节数。 */
export function partSizeFor(sizeBytes: number, partSizeBytes: number, partNumber: number): number {
  const count = partCountFor(sizeBytes, partSizeBytes);
  if (partNumber < 1 || partNumber > count) return 0;
  return partNumber < count ? partSizeBytes : sizeBytes - partSizeBytes * (count - 1);
}

/** 以二进制单位显示容量（业务容量以 GiB 标示）。 */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '—';
  if (bytes < KIB) return `${bytes} B`;
  const units: Array<[number, string]> = [
    [KIB, 'KiB'],
    [MIB, 'MiB'],
    [GIB, 'GiB'],
  ];
  for (const [index, [size, unit]] of units.entries()) {
    const value = bytes / size;
    const digits = value >= 100 ? 0 : value >= 10 ? 1 : 2;
    const rounded = Number(value.toFixed(digits));
    // 四舍五入后到了 1024 就进到下一个单位，否则略小于 1 MiB 的文件会显示成「1024 KiB」。
    if (rounded < 1024 || index === units.length - 1) return `${rounded} ${unit}`;
  }
  return `${bytes} B`;
}
