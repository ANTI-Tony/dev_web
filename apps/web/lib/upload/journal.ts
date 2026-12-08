/**
 * 本地续传记录：每个进行中的上传会话一条，保存会话 ID、文件指纹、整文件摘要，
 * 以及已经传完的分片的片号和 ETag。
 *
 * 用途有两个：
 * 1. 刷新页面后重新选择文件时，告诉用户上次选的是哪个文件，并尽早发现选错了文件；
 * 2. 续传时与对象存储上实际存在的分片逐片核对——存储上有、但 ETag 与本地记录不同的分片
 *    不是这个文件上次传上去的内容，需要重传。
 *
 * 记录只存在这个浏览器里，不上传；上传完成、取消或会话结束后删除。
 * 它只是辅助：没有记录（换了浏览器、清了数据）时照样可以续传，以对象存储上的分片为准。
 */

export interface FileFingerprint {
  name: string;
  sizeBytes: number;
  /** 文件的最后修改时间（毫秒）；拿不到时为 null。 */
  lastModified: number | null;
}

export interface JournalEntry {
  uploadId: string;
  fileId: string;
  releaseId: string;
  path: string;
  sizeBytes: number;
  sha256: string;
  fingerprint: FileFingerprint | null;
  partSizeBytes: number;
  /** 已经传完的分片：片号 → 对象存储返回的 ETag（读不到 ETag 时为 null）。 */
  parts: Record<string, string | null>;
  createdAt: number;
  updatedAt: number;
}

export interface UploadJournal {
  get(uploadId: string): JournalEntry | null;
  put(entry: JournalEntry): void;
  recordPart(uploadId: string, partNumber: number, etag: string | null, now: number): void;
  /** 用核对后的结果整体替换已传分片的记录。 */
  replaceParts(uploadId: string, parts: Record<string, string | null>, now: number): void;
  remove(uploadId: string): void;
  list(): JournalEntry[];
  /** 删除长时间没有更新的记录；返回删除的条数。 */
  prune(now: number, maxAgeMs?: number): number;
}

/** 浏览器 Storage 接口里用到的部分；测试用内存实现代替。 */
export interface KeyValueStore {
  readonly length: number;
  key(index: number): string | null;
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export const JOURNAL_KEY_PREFIX = 'damox:upload:v1:';
/** 超过这么久没有更新的记录视为作废：上传会话早已过期。 */
export const JOURNAL_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

export function fingerprintOf(file: Blob): FileFingerprint | null {
  const candidate = file as Blob & { name?: unknown; lastModified?: unknown };
  if (typeof candidate.name !== 'string') return null;
  return {
    name: candidate.name,
    sizeBytes: file.size,
    lastModified: typeof candidate.lastModified === 'number' && candidate.lastModified > 0 ? candidate.lastModified : null,
  };
}

/** ETag 的比较不计引号和弱校验前缀：同一个值在响应头和分片清单里的写法可能不同。 */
export function normalizeEtag(etag: string): string {
  return etag.trim().replace(/^W\//, '').replace(/"/g, '').toLowerCase();
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** 解析一条记录；结构不对（被别的程序改过、旧版本留下的）返回 null。 */
export function parseJournalEntry(raw: string | null): JournalEntry | null {
  if (!raw) return null;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isRecord(value)) return null;
  const { uploadId, fileId, releaseId, path, sizeBytes, sha256, fingerprint, partSizeBytes, parts, createdAt, updatedAt } = value;
  if (
    typeof uploadId !== 'string' ||
    typeof fileId !== 'string' ||
    typeof releaseId !== 'string' ||
    typeof path !== 'string' ||
    typeof sizeBytes !== 'number' ||
    typeof sha256 !== 'string' ||
    !/^[0-9a-f]{64}$/.test(sha256) ||
    typeof partSizeBytes !== 'number' ||
    typeof createdAt !== 'number' ||
    typeof updatedAt !== 'number' ||
    !isRecord(parts)
  ) {
    return null;
  }
  const cleanParts: Record<string, string | null> = {};
  for (const [partNumber, etag] of Object.entries(parts)) {
    if (!/^[1-9][0-9]{0,4}$/.test(partNumber)) return null;
    if (etag !== null && typeof etag !== 'string') return null;
    cleanParts[partNumber] = etag;
  }
  let cleanFingerprint: FileFingerprint | null = null;
  if (isRecord(fingerprint) && typeof fingerprint.name === 'string' && typeof fingerprint.sizeBytes === 'number') {
    cleanFingerprint = {
      name: fingerprint.name,
      sizeBytes: fingerprint.sizeBytes,
      lastModified: typeof fingerprint.lastModified === 'number' ? fingerprint.lastModified : null,
    };
  }
  return { uploadId, fileId, releaseId, path, sizeBytes, sha256, fingerprint: cleanFingerprint, partSizeBytes, parts: cleanParts, createdAt, updatedAt };
}

/**
 * 基于键值存储（浏览器的 localStorage）的实现。
 * 存储不可用、已满或内容损坏时静默退化：读不到就当没有记录，写不进就不记。
 */
export function createJournal(getStore: () => KeyValueStore | null): UploadJournal {
  const store = (): KeyValueStore | null => {
    try {
      return getStore();
    } catch {
      return null;
    }
  };
  const read = (uploadId: string): JournalEntry | null => {
    try {
      return parseJournalEntry(store()?.getItem(JOURNAL_KEY_PREFIX + uploadId) ?? null);
    } catch {
      return null;
    }
  };
  const write = (entry: JournalEntry): void => {
    try {
      store()?.setItem(JOURNAL_KEY_PREFIX + entry.uploadId, JSON.stringify(entry));
    } catch {
      // 存储已满或被禁用：不记录，续传时以对象存储上的分片为准。
    }
  };
  const keys = (): string[] => {
    const target = store();
    if (!target) return [];
    const found: string[] = [];
    try {
      for (let index = 0; index < target.length; index += 1) {
        const key = target.key(index);
        if (key !== null && key.startsWith(JOURNAL_KEY_PREFIX)) found.push(key);
      }
    } catch {
      return [];
    }
    return found;
  };
  const removeKey = (key: string): void => {
    try {
      store()?.removeItem(key);
    } catch {
      // 忽略
    }
  };

  return {
    get: read,
    put: write,
    recordPart(uploadId, partNumber, etag, now) {
      const entry = read(uploadId);
      if (!entry) return;
      entry.parts[String(partNumber)] = etag;
      entry.updatedAt = now;
      write(entry);
    },
    replaceParts(uploadId, parts, now) {
      const entry = read(uploadId);
      if (!entry) return;
      entry.parts = { ...parts };
      entry.updatedAt = now;
      write(entry);
    },
    remove(uploadId) {
      removeKey(JOURNAL_KEY_PREFIX + uploadId);
    },
    list() {
      const entries: JournalEntry[] = [];
      for (const key of keys()) {
        const entry = read(key.slice(JOURNAL_KEY_PREFIX.length));
        if (entry) entries.push(entry);
      }
      return entries.sort((a, b) => a.createdAt - b.createdAt);
    },
    prune(now, maxAgeMs = JOURNAL_MAX_AGE_MS) {
      let removed = 0;
      for (const key of keys()) {
        const entry = read(key.slice(JOURNAL_KEY_PREFIX.length));
        if (!entry || now - entry.updatedAt > maxAgeMs) {
          removeKey(key);
          removed += 1;
        }
      }
      return removed;
    },
  };
}

/** 内存里的键值存储：测试用，也可以在没有 localStorage 的环境里兜底。 */
export class MemoryStore implements KeyValueStore {
  private readonly items = new Map<string, string>();

  get length(): number {
    return this.items.size;
  }

  key(index: number): string | null {
    return [...this.items.keys()][index] ?? null;
  }

  getItem(key: string): string | null {
    return this.items.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    this.items.set(key, value);
  }

  removeItem(key: string): void {
    this.items.delete(key);
  }
}
