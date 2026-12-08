/**
 * 浏览器里计算文件的 SHA-256。
 *
 * 文件可能有几个 GiB：计算放在 Web Worker 中进行，不阻塞页面；Worker 起不来时退回到主线程。
 * 实际的计算在 hash-core.ts，页面与 Worker 共用。
 */
import type { Hasher } from './engine';
import { HASH_CHUNK_BYTES, abortError, hashBlob, type HashWorkerRequest, type HashWorkerResponse } from './hash-core';

export { HASH_CHUNK_BYTES, hashBlob } from './hash-core';
export type { HashWorkerRequest, HashWorkerResponse } from './hash-core';

/** 浏览器端使用的实现：每个文件起一个 Worker，算完或取消后立即结束它。 */
export function createWorkerHasher(): Hasher {
  return (file, { signal, onProgress }) => {
    if (typeof Worker === 'undefined') return hashBlob(file, { signal, onProgress });
    let worker: Worker;
    try {
      worker = new Worker(new URL('./hash.worker.ts', import.meta.url), { type: 'module' });
    } catch {
      return hashBlob(file, { signal, onProgress });
    }
    return new Promise<string>((resolve, reject) => {
      let settled = false;
      const finish = (action: () => void) => {
        if (settled) return;
        settled = true;
        signal.removeEventListener('abort', onAbort);
        worker.terminate();
        action();
      };
      const onAbort = () => finish(() => reject(abortError()));
      if (signal.aborted) {
        onAbort();
        return;
      }
      signal.addEventListener('abort', onAbort, { once: true });
      worker.onmessage = (event: MessageEvent<HashWorkerResponse>) => {
        const message = event.data;
        if (message.type === 'progress') onProgress(message.hashedBytes);
        else if (message.type === 'done') finish(() => resolve(message.sha256));
        else finish(() => reject(new Error(message.message)));
      };
      // Worker 脚本加载失败（例如被浏览器策略拦截）时退回主线程。
      worker.onerror = () => {
        if (settled) return;
        settled = true;
        signal.removeEventListener('abort', onAbort);
        worker.terminate();
        hashBlob(file, { signal, onProgress }).then(resolve, reject);
      };
      const request: HashWorkerRequest = { type: 'hash', blob: file, chunkBytes: HASH_CHUNK_BYTES };
      worker.postMessage(request);
    });
  };
}
