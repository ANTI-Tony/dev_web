/**
 * 上传引擎在浏览器里用到的具体实现：调接口、向对象存储直传分片、计时与网络状态。
 */
import { api, unwrap } from '../client/api';
import type { CreateUploadResponse, SignedPart, UploadSession } from '../types';
import { PartPutError, type UploadEnv, type UploadTransport } from './engine';

/**
 * 用 XMLHttpRequest 上传一片：它能汇报上传进度（fetch 做不到）。
 * 请求直接发往对象存储，不带 Cookie；地址里的签名就是凭证。
 */
function putPart(
  part: SignedPart,
  body: Blob,
  options: { signal: AbortSignal; onProgress(loadedBytes: number): void },
): Promise<{ etag: string | null }> {
  return new Promise((resolve, reject) => {
    const abort = () => {
      const error = new Error('aborted');
      error.name = 'AbortError';
      return error;
    };
    if (options.signal.aborted) {
      reject(abort());
      return;
    }
    const xhr = new XMLHttpRequest();
    const onAbort = () => xhr.abort();
    const cleanup = () => options.signal.removeEventListener('abort', onAbort);
    xhr.open(part.method, part.url);
    xhr.withCredentials = false;
    xhr.upload.onprogress = (event) => options.onProgress(event.loaded);
    xhr.onload = () => {
      cleanup();
      if (xhr.status >= 200 && xhr.status < 300) {
        let etag: string | null = null;
        try {
          // 只有对象存储的跨域设置放开了 ETag 才读得到；读不到不影响上传。
          etag = xhr.getResponseHeader('ETag');
        } catch {
          etag = null;
        }
        resolve({ etag });
      } else {
        reject(new PartPutError(xhr.status, `对象存储返回了 ${xhr.status}`));
      }
    };
    xhr.onerror = () => {
      cleanup();
      reject(new PartPutError(0, '网络错误'));
    };
    xhr.ontimeout = () => {
      cleanup();
      reject(new PartPutError(0, '请求超时'));
    };
    xhr.onabort = () => {
      cleanup();
      reject(abort());
    };
    options.signal.addEventListener('abort', onAbort, { once: true });
    xhr.send(body);
  });
}

export const browserTransport: UploadTransport = {
  createUpload: (releaseId, input, idempotencyKey) =>
    unwrap<CreateUploadResponse>(
      api.POST('/releases/{id}/uploads', {
        params: { path: { id: releaseId }, header: { 'Idempotency-Key': idempotencyKey } },
        body: input,
      }),
    ),
  getUpload: (uploadId, partsCursor) =>
    unwrap<UploadSession>(
      api.GET('/uploads/{id}', {
        params: { path: { id: uploadId }, query: partsCursor ? { partsCursor } : {} },
      }),
    ),
  signParts: async (uploadId, partNumbers) =>
    (
      await unwrap<{ parts: SignedPart[] }>(
        api.POST('/uploads/{id}/parts/sign', { params: { path: { id: uploadId } }, body: { partNumbers } }),
      )
    ).parts,
  completeUpload: (uploadId, input) =>
    unwrap<UploadSession>(api.POST('/uploads/{id}/complete', { params: { path: { id: uploadId } }, body: input })),
  putPart,
};

export const browserEnv: UploadEnv = {
  now: () => Date.now(),
  sleep: (ms, signal) =>
    new Promise<void>((resolve, reject) => {
      if (signal?.aborted) {
        reject(new Error('aborted'));
        return;
      }
      const timer = window.setTimeout(() => {
        signal?.removeEventListener('abort', onAbort);
        resolve();
      }, ms);
      const onAbort = () => {
        window.clearTimeout(timer);
        reject(new Error('aborted'));
      };
      signal?.addEventListener('abort', onAbort, { once: true });
    }),
  isOnline: () => navigator.onLine,
  waitOnline: (signal) =>
    new Promise<void>((resolve, reject) => {
      if (navigator.onLine) {
        resolve();
        return;
      }
      const onOnline = () => {
        signal?.removeEventListener('abort', onAbort);
        resolve();
      };
      const onAbort = () => {
        window.removeEventListener('online', onOnline);
        reject(new Error('aborted'));
      };
      window.addEventListener('online', onOnline, { once: true });
      signal?.addEventListener('abort', onAbort, { once: true });
    }),
  random: () => Math.random(),
};
