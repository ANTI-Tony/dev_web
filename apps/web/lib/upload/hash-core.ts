/**
 * 计算整个文件的 SHA-256：按块读取、增量计算，不把文件一次读进内存。
 *
 * 这个文件同时被页面和 Web Worker 引入，所以它不能反过来引用创建 Worker 的代码
 * （hash.ts）：Worker 的依赖里如果包含「创建这个 Worker」的模块，打包器会陷入自我引用。
 */
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';

export const HASH_CHUNK_BYTES = 8 * 1024 * 1024;

export function abortError(): Error {
  const error = new Error('aborted');
  error.name = 'AbortError';
  return error;
}

/** 在当前线程里增量计算；每读完一块让出一次执行权。 */
export async function hashBlob(
  blob: Blob,
  options: { signal?: AbortSignal; onProgress?: (hashedBytes: number) => void; chunkBytes?: number } = {},
): Promise<string> {
  const chunk = options.chunkBytes ?? HASH_CHUNK_BYTES;
  const hash = sha256.create();
  let offset = 0;
  while (offset < blob.size) {
    if (options.signal?.aborted) throw abortError();
    const end = Math.min(blob.size, offset + chunk);
    hash.update(new Uint8Array(await blob.slice(offset, end).arrayBuffer()));
    offset = end;
    options.onProgress?.(offset);
  }
  if (options.signal?.aborted) throw abortError();
  return bytesToHex(hash.digest());
}

export type HashWorkerRequest = { type: 'hash'; blob: Blob; chunkBytes: number };
export type HashWorkerResponse =
  | { type: 'progress'; hashedBytes: number }
  | { type: 'done'; sha256: string }
  | { type: 'error'; message: string };
