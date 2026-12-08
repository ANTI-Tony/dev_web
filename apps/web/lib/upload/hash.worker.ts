/** 在 Worker 里计算 SHA-256，按块汇报进度。 */
// 只能引用 hash-core：引用 hash.ts 会把「创建这个 Worker」的代码也带进 Worker，形成自我引用。
import { hashBlob, type HashWorkerRequest, type HashWorkerResponse } from './hash-core';

interface WorkerScope {
  onmessage: ((event: MessageEvent<HashWorkerRequest>) => void) | null;
  postMessage(message: HashWorkerResponse): void;
}

const scope = self as unknown as WorkerScope;

scope.onmessage = (event) => {
  const request = event.data;
  if (request.type !== 'hash') return;
  hashBlob(request.blob, {
    chunkBytes: request.chunkBytes,
    onProgress: (hashedBytes) => scope.postMessage({ type: 'progress', hashedBytes }),
  }).then(
    (sha256) => scope.postMessage({ type: 'done', sha256 }),
    (error: unknown) =>
      scope.postMessage({ type: 'error', message: error instanceof Error ? error.message : '读取文件失败' }),
  );
};
