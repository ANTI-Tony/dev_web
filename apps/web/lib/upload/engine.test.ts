/**
 * 上传引擎的单元测试：用内存里的假服务端和假对象存储模拟各种情况。
 * 协议与真实接口一致（声明 → 签名 → 直传分片 → 合并 → 校验），故障由测试注入。
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { ApiError } from '../api-error';
import type { CreateUploadResponse, SignedPart, UploadSession } from '../types';
import {
  PartPutError,
  UploadTask,
  retryDelayMs,
  type UploadEnv,
  type UploadPhase,
  type UploadSnapshot,
  type UploadTransport,
} from './engine';
import { hashBlob } from './hash-core';
import { MemoryStore, createJournal, type UploadJournal } from './journal';

const PART = 4;

function bytes(length: number, seed = 1): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(new ArrayBuffer(length));
  for (let i = 0; i < length; i += 1) out[i] = (i * 31 + seed * 7) % 251;
  return out;
}

const sha = (data: Uint8Array) => createHash('sha256').update(data).digest('hex');

function apiError(status: number, code: string, message: string, extra: Partial<ApiError> = {}): ApiError {
  return new ApiError({ status, code, message, requestId: 'req_test', ...extra });
}

interface StoredSession {
  id: string;
  fileId: string;
  path: string;
  sizeBytes: number;
  status: UploadSession['status'];
  failure: UploadSession['failure'];
  parts: Map<number, { bytes: Uint8Array; etag: string; sizeBytes: number }>;
  declaredSha256: string | null;
  pollsUntilVerified: number;
}

type PutOutcome = 'ok' | 'network' | number;

/** 假服务端 + 假对象存储。 */
class FakeBackend implements UploadTransport {
  readonly sessions = new Map<string, StoredSession>();
  readonly log = {
    create: 0,
    get: 0,
    sign: [] as number[][],
    complete: [] as Array<{ parts?: unknown; partStats?: { attempts: number; failures: number } }>,
    put: [] as number[],
  };
  /** 已有的内容：声明同样的摘要时直接复用。 */
  readonly known = new Set<string>();
  putPlan = new Map<number, PutOutcome[]>();
  apiPlan: Array<{ on: 'create' | 'get' | 'sign' | 'complete'; error: ApiError }> = [];
  returnEtags = true;
  pageSize = 1000;
  activePuts = 0;
  maxActivePuts = 0;
  signTtlMs = 15 * 60_000;
  /** 设置后，每一片的上传会停在这里，直到测试放行。 */
  gate: { wait: Promise<void>; open: () => void } | null = null;
  onPutStart: ((partNumber: number) => void) | null = null;
  /** 一片传成之后调用。 */
  onPutEnd: ((partNumber: number) => void) | null = null;
  /** 对象存储和接口的时钟比本机快多少。正数表示本机的时钟慢了。 */
  clockAheadMs = 0;
  /** 过期的地址表现为网络错误而不是 403：Cloudflare R2 对过期地址的答复不带跨域头，页面脚本读不到状态码。 */
  expiredLooksLikeNetworkError = false;
  verifyResult: 'ok' | { code: string; message: string } = 'ok';
  private counter = 0;

  constructor(private readonly env: FakeEnv) {}

  closeGate(): void {
    let open!: () => void;
    const wait = new Promise<void>((resolve) => (open = resolve));
    this.gate = { wait, open };
  }

  seed(path: string, data: Uint8Array, uploadedParts: number[], wrongSize: number[] = []): StoredSession {
    const id = `up_${(this.counter += 1)}`;
    const session: StoredSession = {
      id,
      fileId: `file_${this.counter}`,
      path,
      sizeBytes: data.length,
      status: 'uploading',
      failure: null,
      parts: new Map(),
      declaredSha256: null,
      pollsUntilVerified: 2,
    };
    for (const partNumber of uploadedParts) {
      const chunk = data.subarray((partNumber - 1) * PART, partNumber * PART);
      session.parts.set(partNumber, { bytes: chunk, etag: `"etag-${partNumber}"`, sizeBytes: chunk.length });
    }
    for (const partNumber of wrongSize) {
      session.parts.set(partNumber, { bytes: new Uint8Array(1), etag: `"bad-${partNumber}"`, sizeBytes: 1 });
    }
    this.sessions.set(id, session);
    return session;
  }

  private fail(on: 'create' | 'get' | 'sign' | 'complete'): void {
    const index = this.apiPlan.findIndex((item) => item.on === on);
    if (index >= 0) throw this.apiPlan.splice(index, 1)[0]!.error;
  }

  private present(session: StoredSession, cursor?: string): UploadSession {
    const all = [...session.parts.entries()].sort(([a], [b]) => a - b);
    const start = cursor ? Number(cursor) : 0;
    const page = all.slice(start, start + this.pageSize);
    return {
      id: session.id,
      releaseId: 'rel_1',
      fileId: session.fileId,
      path: session.path,
      sizeBytes: session.sizeBytes,
      partSizeBytes: PART,
      partCount: Math.ceil(session.sizeBytes / PART),
      status: session.status,
      expiresAt: new Date(this.env.now() + 86_400_000).toISOString(),
      declaredSha256: session.declaredSha256,
      uploadedParts:
        session.status === 'uploading'
          ? page.map(([partNumber, part]) => ({ partNumber, etag: part.etag, sizeBytes: part.sizeBytes }))
          : [],
      nextPartsCursor: session.status === 'uploading' && start + this.pageSize < all.length ? String(start + this.pageSize) : null,
      failure: session.failure,
    };
  }

  async createUpload(_releaseId: string, input: { path: string; sizeBytes: number; sha256?: string }): Promise<CreateUploadResponse> {
    this.log.create += 1;
    this.fail('create');
    const file = {
      id: `file_${this.counter + 1}`,
      path: input.path,
      sizeBytes: input.sizeBytes,
      sha256: null,
      format: 'gguf' as const,
      state: 'uploading' as const,
      moderation: 'pending' as const,
      failure: null,
      upload: null,
      details: null,
      createdAt: new Date(this.env.now()).toISOString(),
    };
    if (input.sha256 && this.known.has(input.sha256)) {
      return { reused: true, upload: null, file: { ...file, state: 'ready', sha256: input.sha256 } };
    }
    const session = this.seed(input.path, new Uint8Array(input.sizeBytes), []);
    session.declaredSha256 = input.sha256 ?? null;
    return { reused: false, upload: this.present(session), file: { ...file, id: session.fileId } };
  }

  async getUpload(uploadId: string, partsCursor?: string): Promise<UploadSession> {
    this.log.get += 1;
    this.fail('get');
    const session = this.sessions.get(uploadId);
    if (!session) throw apiError(404, 'not_found', '没有找到');
    if (session.status === 'verifying') {
      session.pollsUntilVerified -= 1;
      if (session.pollsUntilVerified <= 0) {
        if (this.verifyResult === 'ok') session.status = 'verified';
        else {
          session.status = 'failed';
          session.failure = this.verifyResult;
        }
      }
    }
    return this.present(session, partsCursor);
  }

  async signParts(uploadId: string, partNumbers: number[]): Promise<SignedPart[]> {
    this.log.sign.push([...partNumbers]);
    this.fail('sign');
    const session = this.sessions.get(uploadId)!;
    return partNumbers.map((partNumber) => ({
      partNumber,
      url: `https://storage.test/${uploadId}/${partNumber}?sig=${this.log.sign.length}`,
      method: 'PUT' as const,
      sizeBytes: Math.min(PART, session.sizeBytes - (partNumber - 1) * PART),
      expiresAt: new Date(this.env.now() + this.clockAheadMs + this.signTtlMs).toISOString(),
    }));
  }

  async completeUpload(
    uploadId: string,
    input: {
      sha256: string;
      parts?: Array<{ partNumber: number; etag: string }>;
      partStats?: { attempts: number; failures: number };
    },
  ): Promise<UploadSession> {
    this.log.complete.push({ parts: input.parts, ...(input.partStats ? { partStats: { ...input.partStats } } : {}) });
    this.fail('complete');
    const session = this.sessions.get(uploadId)!;
    const count = Math.ceil(session.sizeBytes / PART);
    const missing: number[] = [];
    for (let partNumber = 1; partNumber <= count; partNumber += 1) {
      const part = session.parts.get(partNumber);
      const expected = Math.min(PART, session.sizeBytes - (partNumber - 1) * PART);
      if (!part || part.sizeBytes !== expected) missing.push(partNumber);
    }
    if (missing.length > 0) {
      throw apiError(400, 'parts_incomplete', `文件还没有传完整：缺少 ${missing.length} 个分片。`, { details: { missing } });
    }
    session.declaredSha256 = input.sha256;
    session.status = 'verifying';
    return this.present(session);
  }

  async putPart(
    part: SignedPart,
    body: Blob,
    options: { signal: AbortSignal; onProgress(loadedBytes: number): void },
  ): Promise<{ etag: string | null }> {
    const [, , , uploadId] = part.url.split('/');
    const session = this.sessions.get(uploadId!)!;
    this.log.put.push(part.partNumber);
    this.activePuts += 1;
    this.maxActivePuts = Math.max(this.maxActivePuts, this.activePuts);
    this.onPutStart?.(part.partNumber);
    try {
      if (Date.parse(part.expiresAt) <= this.env.now() + this.clockAheadMs) {
        throw this.expiredLooksLikeNetworkError ? new PartPutError(0, '网络错误') : new PartPutError(403, '签名已过期');
      }
      const data = new Uint8Array(await body.arrayBuffer());
      options.onProgress(Math.floor(data.length / 2));
      if (this.gate) {
        await Promise.race([
          this.gate.wait,
          new Promise<never>((_, reject) => {
            const abort = () => {
              const error = new Error('aborted');
              error.name = 'AbortError';
              reject(error);
            };
            if (options.signal.aborted) abort();
            options.signal.addEventListener('abort', abort, { once: true });
          }),
        ]);
      }
      await Promise.resolve();
      if (options.signal.aborted) {
        const error = new Error('aborted');
        error.name = 'AbortError';
        throw error;
      }
      const outcome = this.putPlan.get(part.partNumber)?.shift() ?? 'ok';
      if (outcome === 'network') throw new PartPutError(0, '网络错误');
      if (typeof outcome === 'number') throw new PartPutError(outcome, `状态 ${outcome}`);
      options.onProgress(data.length);
      const etag = `"etag-${part.partNumber}"`;
      session.parts.set(part.partNumber, { bytes: data, etag, sizeBytes: data.length });
      this.onPutEnd?.(part.partNumber);
      return { etag: this.returnEtags ? etag : null };
    } finally {
      this.activePuts -= 1;
    }
  }

  assembled(uploadId: string): Uint8Array {
    const session = this.sessions.get(uploadId)!;
    const out = new Uint8Array(session.sizeBytes);
    for (const [partNumber, part] of session.parts) out.set(part.bytes, (partNumber - 1) * PART);
    return out;
  }
}

/** 虚拟时钟：等待立即兑现并推进时间；网络状态由测试控制。 */
class FakeEnv implements UploadEnv {
  time = Date.UTC(2026, 11, 8);
  online = true;
  slept: number[] = [];
  private waiters: Array<() => void> = [];

  now(): number {
    return this.time;
  }

  async sleep(ms: number, signal?: AbortSignal): Promise<void> {
    this.slept.push(ms);
    this.time += ms;
    await Promise.resolve();
    if (signal?.aborted) throw new Error('aborted');
  }

  isOnline(): boolean {
    return this.online;
  }

  waitOnline(signal?: AbortSignal): Promise<void> {
    if (this.online) return Promise.resolve();
    return new Promise((resolve, reject) => {
      this.waiters.push(resolve);
      signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
    });
  }

  setOnline(online: boolean): void {
    this.online = online;
    if (online) for (const resolve of this.waiters.splice(0)) resolve();
  }

  random(): number {
    return 0.5;
  }
}

interface Harness {
  env: FakeEnv;
  backend: FakeBackend;
  task: UploadTask;
  phases: UploadPhase[];
  snapshots: UploadSnapshot[];
  data: Uint8Array;
}

function harness(
  size: number,
  options: {
    existing?: (backend: FakeBackend, data: Uint8Array) => { uploadId: string; fileId: string };
    partConcurrency?: number | (() => number);
    maxAttempts?: number;
    journal?: UploadJournal;
    /** 实际选择的文件内容；不给时就是 data。 */
    file?: Uint8Array<ArrayBuffer>;
    hash?: UploadTask extends never ? never : (file: Blob) => Promise<string>;
  } = {},
): Harness {
  const env = new FakeEnv();
  const backend = new FakeBackend(env);
  const data = bytes(size);
  const existing = options.existing?.(backend, data);
  const task = new UploadTask(
    {
      key: 'k1',
      releaseId: 'rel_1',
      path: 'model.gguf',
      file: new Blob([options.file ?? data]),
      existing,
      partConcurrency: options.partConcurrency,
      maxAttempts: options.maxAttempts,
      idempotencyKey: 'idem-1',
    },
    {
      transport: backend,
      env,
      journal: options.journal,
      hash: options.hash ? (file) => options.hash!(file) : (file, hashOptions) => hashBlob(file, { ...hashOptions, chunkBytes: 3 }),
    },
  );
  const phases: UploadPhase[] = [];
  const snapshots: UploadSnapshot[] = [];
  task.subscribe((snapshot) => {
    snapshots.push(snapshot);
    if (phases[phases.length - 1] !== snapshot.phase) phases.push(snapshot.phase);
  });
  return { env, backend, task, phases, snapshots, data };
}

async function until(condition: () => boolean, label: string): Promise<void> {
  for (let i = 0; i < 2000; i += 1) {
    if (condition()) return;
    await new Promise((resolve) => setImmediate(resolve));
  }
  assert.fail(`等待超时：${label}`);
}

test('完整流程：计算摘要、声明、分片直传、合并、等待校验', async () => {
  const h = harness(10);
  await h.task.start();
  const final = h.task.snapshot;
  assert.equal(final.phase, 'ready');
  assert.equal(final.sha256, sha(h.data));
  assert.equal(final.uploadedBytes, 10);
  assert.equal(final.hashedBytes, 10);
  assert.equal(final.error, null);
  assert.deepEqual(h.phases, ['hashing', 'creating', 'uploading', 'completing', 'verifying', 'ready']);
  assert.equal(h.backend.log.create, 1);
  assert.deepEqual([...h.backend.log.put].sort(), [1, 2, 3]);
  assert.deepEqual(h.backend.assembled(final.uploadId!), h.data);
  // 合并时带上了每一片的 ETag。
  assert.deepEqual(h.backend.log.complete[0]!.parts, [
    { partNumber: 1, etag: '"etag-1"' },
    { partNumber: 2, etag: '"etag-2"' },
    { partNumber: 3, etag: '"etag-3"' },
  ]);
  // 进度只增不减，且过程中不会超过文件大小。
  const uploading = h.snapshots.filter((snapshot) => snapshot.phase === 'uploading').map((snapshot) => snapshot.uploadedBytes);
  assert.ok(uploading.every((value) => value >= 0 && value <= 10), '上传中的进度应在 0 到文件大小之间');
});

test('同时上传的分片数不超过设定值，签名批量签发', async () => {
  const h = harness(40, { partConcurrency: 3 });
  h.backend.closeGate();
  const running = h.task.start();
  await until(() => h.backend.activePuts === 3, '三片同时在传');
  for (let i = 0; i < 20; i += 1) await new Promise((resolve) => setImmediate(resolve));
  assert.equal(h.backend.activePuts, 3, '同时在传的分片数不应超过设定值');
  assert.deepEqual(h.backend.log.sign, [[1, 2, 3, 4, 5, 6]], '前三片与接下来的三片一次签发');
  const gate = h.backend.gate!;
  h.backend.gate = null;
  gate.open();
  await running;
  assert.equal(h.task.snapshot.phase, 'ready');
  assert.equal(h.backend.log.put.length, 10);
  assert.equal(h.backend.maxActivePuts, 3);
  assert.ok(h.backend.log.sign.length <= 3, `10 片只应签发两三次，实际 ${h.backend.log.sign.length} 次`);
  assert.deepEqual(h.backend.assembled(h.task.snapshot.uploadId!), h.data);
});

test('暂停后继续：只补传还没有传完的分片', async () => {
  const h = harness(24, { partConcurrency: 1 });
  let started = 0;
  h.backend.onPutStart = () => {
    started += 1;
    if (started === 3) h.backend.closeGate();
  };
  const running = h.task.start();
  await until(() => h.backend.gate !== null && h.backend.activePuts === 1, '第三片开始上传');
  await h.task.pause();
  await running;
  assert.equal(h.task.snapshot.phase, 'paused');
  assert.equal(h.task.snapshot.uploadedBytes, 8, '暂停后只算已经传完的两片');
  assert.deepEqual(h.backend.log.put, [1, 2, 3]);

  h.backend.gate = null;
  h.backend.onPutStart = null;
  await h.task.resume();
  assert.equal(h.task.snapshot.phase, 'ready');
  // 第 1、2 片没有重传；被中断的第 3 片重传了一次。
  assert.deepEqual(h.backend.log.put, [1, 2, 3, 3, 4, 5, 6]);
  assert.equal(h.backend.log.create, 1, '继续时不会重新声明文件');
  assert.deepEqual(h.backend.assembled(h.task.snapshot.uploadId!), h.data);
});

test('接着已有的上传会话续传：以对象存储上已有的分片为准', async () => {
  const h = harness(18, {
    existing: (backend, data) => {
      const session = backend.seed('model.gguf', data, [1, 2, 4]);
      return { uploadId: session.id, fileId: session.fileId };
    },
  });
  h.backend.pageSize = 2; // 已有分片的清单要翻页才能读全
  await h.task.start();
  assert.equal(h.task.snapshot.phase, 'ready');
  assert.equal(h.backend.log.create, 0, '不会重新声明文件');
  assert.deepEqual([...h.backend.log.put].sort(), [3, 5]);
  assert.deepEqual(h.backend.assembled(h.task.snapshot.uploadId!), h.data);
});

test('对象存储上大小不对的分片会被重传', async () => {
  const h = harness(12, {
    existing: (backend, data) => {
      const session = backend.seed('model.gguf', data, [1, 3], [2]);
      return { uploadId: session.id, fileId: session.fileId };
    },
  });
  await h.task.start();
  assert.equal(h.task.snapshot.phase, 'ready');
  assert.deepEqual(h.backend.log.put, [2]);
});

test('续传时选错了文件（大小不同）会被拦下', async () => {
  const h = harness(12, {
    existing: (backend) => {
      const session = backend.seed('model.gguf', bytes(20), [1]);
      return { uploadId: session.id, fileId: session.fileId };
    },
  });
  await h.task.start();
  assert.equal(h.task.snapshot.phase, 'failed');
  assert.equal(h.task.snapshot.error?.code, 'file_mismatch');
  assert.equal(h.task.snapshot.error?.retryable, false);
  assert.deepEqual(h.backend.log.put, []);
});

test('分片暂时传不上去时自动重试，等待时间逐次加长', async () => {
  const h = harness(8);
  h.backend.putPlan.set(2, ['network', 503, 'ok']);
  await h.task.start();
  assert.equal(h.task.snapshot.phase, 'ready');
  assert.equal(h.backend.log.put.filter((partNumber) => partNumber === 2).length, 3);
  assert.equal(h.backend.log.put.filter((partNumber) => partNumber === 1).length, 1);
  const retries = h.env.slept.filter((ms) => ms === 1000 || ms === 2000);
  assert.deepEqual(retries.slice(0, 2), [1000, 2000]);
});

test('签名过期时重新签发再传', async () => {
  const h = harness(8, { partConcurrency: 1 });
  h.backend.putPlan.set(1, [403, 'ok']);
  await h.task.start();
  assert.equal(h.task.snapshot.phase, 'ready');
  const signedForPart1 = h.backend.log.sign.filter((batch) => batch.includes(1)).length;
  assert.equal(signedForPart1, 2, '第 1 片重新签发了一次');
});

test('快过期的签名不会拿去用', async () => {
  const h = harness(16, { partConcurrency: 1 });
  h.backend.signTtlMs = 90_000;
  // 每传完一片时间过去 40 秒：批量签发的地址轮到后面的分片时已经不够新了。
  h.backend.onPutStart = () => {
    h.env.time += 40_000;
  };
  await h.task.start();
  assert.equal(h.task.snapshot.phase, 'ready');
  assert.ok(h.backend.log.sign.length >= 2, '应当重新签发过');
  assert.ok(!h.backend.log.put.some((_, index) => index > 3), '没有因为过期而白传');
});

test('本机时钟慢、过期的地址表现为网络错误时：换一个新地址再传', async () => {
  const h = harness(8, { partConcurrency: 1 });
  // 本机的时钟慢了 5 分钟；对象存储像 R2 那样，对过期地址的答复页面脚本读不到。
  h.backend.clockAheadMs = 5 * 60_000;
  h.backend.expiredLooksLikeNetworkError = true;
  // 两片的地址是一起签发的，有效期 15 分钟。第 1 片传完时过去了 16 分钟：
  // 按本机的时钟第 2 片的地址还剩 4 分钟，实际上已经过期。
  h.backend.onPutEnd = (partNumber) => {
    if (partNumber === 1) h.env.time += 16 * 60_000;
  };
  await h.task.start();
  assert.equal(h.task.snapshot.phase, 'ready');
  assert.equal(h.backend.log.put.filter((partNumber) => partNumber === 2).length, 2, '第 2 片失败一次之后就传成了');
  assert.deepEqual(h.backend.log.sign, [[1, 2], [2]], '第 2 片重新签发了一次');
  assert.deepEqual(h.backend.assembled(h.task.snapshot.uploadId!), h.data);
});

test('刚拿到的地址传失败时接着用，不为每次网络错误重新签发', async () => {
  const h = harness(8, { partConcurrency: 1 });
  h.backend.putPlan.set(1, ['network', 'network', 'network', 'ok']);
  await h.task.start();
  assert.equal(h.task.snapshot.phase, 'ready');
  assert.equal(h.backend.log.put.filter((partNumber) => partNumber === 1).length, 4);
  // 三次重试之间一共只等了 7 秒，地址还是刚拿到的那个。
  assert.equal(h.backend.log.sign.filter((batch) => batch.includes(1)).length, 1);
});

test('断网时等待恢复，不消耗重试次数', async () => {
  const h = harness(8, { maxAttempts: 1, partConcurrency: 1 });
  h.backend.putPlan.set(1, ['network', 'network']);
  h.env.setOnline(false);
  const running = h.task.start();
  await until(() => h.task.snapshot.phase === 'offline', '进入断网等待');
  assert.match(h.task.snapshot.note ?? '', /联网后自动继续/);
  h.env.setOnline(true);
  await until(() => h.task.snapshot.phase === 'offline' || h.task.snapshot.phase === 'ready' || h.task.snapshot.phase === 'failed', '继续');
  // 第二次仍然失败，但这次是在线状态：计入重试次数（上限 1），于是失败。
  await running;
  assert.equal(h.task.snapshot.phase, 'failed');
  assert.equal(h.task.snapshot.error?.code, 'part_failed');

  // 修好之后重试：从断点继续。
  await h.task.start();
  assert.equal(h.task.snapshot.phase, 'ready');
});

test('连续失败到上限后停下，重试时从断点继续', async () => {
  const h = harness(12, { maxAttempts: 2, partConcurrency: 1 });
  h.backend.putPlan.set(2, ['network', 'network']);
  await h.task.start();
  assert.equal(h.task.snapshot.phase, 'failed');
  assert.equal(h.task.snapshot.error?.code, 'part_failed');
  assert.equal(h.task.snapshot.error?.retryable, true);
  assert.equal(h.task.snapshot.uploadedBytes, 4, '第 1 片已经传完');

  await h.task.start();
  assert.equal(h.task.snapshot.phase, 'ready');
  assert.equal(h.backend.log.put.filter((partNumber) => partNumber === 1).length, 1, '第 1 片没有重传');
  assert.equal(h.backend.log.create, 1);
});

test('配额不足等接口错误直接报告，不自动重试', async () => {
  const h = harness(8);
  h.backend.apiPlan.push({
    on: 'create',
    error: apiError(413, 'quota_exceeded', '账号剩余空间不足：还剩 1 MiB，这个文件需要 8 MiB。'),
  });
  await h.task.start();
  const snapshot = h.task.snapshot;
  assert.equal(snapshot.phase, 'failed');
  assert.equal(snapshot.error?.code, 'quota_exceeded');
  assert.equal(snapshot.error?.retryable, false);
  assert.match(snapshot.error?.message ?? '', /剩余空间不足/);
  assert.equal(h.backend.log.create, 1);
  assert.deepEqual(h.backend.log.put, []);
});

test('接口暂时不可用时自动重试；登录过期时提示重新登录', async () => {
  const a = harness(8);
  a.backend.apiPlan.push({ on: 'create', error: apiError(503, 'database_unavailable', '数据库暂时不可用') });
  a.backend.apiPlan.push({ on: 'sign', error: apiError(0, 'network_error', '网络连接失败') });
  await a.task.start();
  assert.equal(a.task.snapshot.phase, 'ready');
  assert.equal(a.backend.log.create, 2);

  const b = harness(8);
  b.backend.apiPlan.push({ on: 'sign', error: apiError(401, 'unauthenticated', '需要先登录') });
  await b.task.start();
  assert.equal(b.task.snapshot.phase, 'failed');
  assert.equal(b.task.snapshot.error?.retryable, true);
  assert.match(b.task.snapshot.error?.message ?? '', /重新登录/);
});

test('被限流时按服务端建议的时间等待；等待太久的交给用户决定', async () => {
  const a = harness(8);
  a.backend.apiPlan.push({
    on: 'create',
    error: apiError(429, 'too_many_uploads', '同时进行的上传不能超过 2 个。', { retryAfterSeconds: 15 }),
  });
  const notes: string[] = [];
  a.task.subscribe((snapshot) => {
    if (snapshot.note) notes.push(snapshot.note);
  });
  await a.task.start();
  assert.equal(a.task.snapshot.phase, 'ready');
  assert.ok(a.env.slept.includes(15_000), '应按服务端建议等待 15 秒');
  assert.ok(notes.some((note) => /15 秒后自动重试/.test(note)), '等待期间应说明原因');
  assert.equal(a.task.snapshot.note, null);

  const b = harness(8);
  b.backend.apiPlan.push({
    on: 'sign',
    error: apiError(429, 'part_sign_limit', '第 1 片的签名次数已达上限（20 次）。', { retryAfterSeconds: 3600 }),
  });
  await b.task.start();
  assert.equal(b.task.snapshot.phase, 'failed');
  assert.equal(b.task.snapshot.error?.code, 'part_sign_limit');
  assert.equal(b.task.snapshot.error?.retryable, false);
});

test('服务端已有相同内容时直接复用，不重新上传', async () => {
  const h = harness(10);
  h.backend.known.add(sha(h.data));
  await h.task.start();
  const snapshot = h.task.snapshot;
  assert.equal(snapshot.phase, 'ready');
  assert.equal(snapshot.reused, true);
  assert.equal(snapshot.uploadedBytes, 10);
  assert.deepEqual(h.backend.log.put, []);
  assert.deepEqual(h.backend.log.sign, []);
});

test('合并时发现缺片：重新核对并补传', async () => {
  const h = harness(12, { partConcurrency: 1 });
  let dropped = false;
  const original = h.backend.completeUpload.bind(h.backend);
  h.backend.completeUpload = async (uploadId, input) => {
    if (!dropped) {
      dropped = true;
      h.backend.sessions.get(uploadId)!.parts.delete(2); // 对象存储丢了一片
    }
    return original(uploadId, input);
  };
  await h.task.start();
  assert.equal(h.task.snapshot.phase, 'ready');
  assert.equal(h.backend.log.complete.length, 2);
  assert.deepEqual(h.backend.log.put, [1, 2, 3, 2]);
  assert.deepEqual(h.backend.assembled(h.task.snapshot.uploadId!), h.data);
});

test('合并时上报分片上传的次数和失败次数：存储拒绝、超时都算失败', async () => {
  const h = harness(8, { partConcurrency: 1 });
  h.backend.putPlan.set(2, ['network', 503, 403, 'ok']);
  await h.task.start();
  assert.equal(h.task.snapshot.phase, 'ready');
  // 第 1 片一次传完；第 2 片失败三次后传完。
  assert.deepEqual(h.backend.log.complete.map((call) => call.partStats), [{ attempts: 5, failures: 3 }]);
});

test('断网等待和用户暂停不算分片失败', async () => {
  const h = harness(8, { partConcurrency: 1 });
  h.backend.putPlan.set(1, ['network']);
  h.env.setOnline(false);
  const running = h.task.start();
  await until(() => h.task.snapshot.phase === 'offline', '进入断网等待');
  h.env.setOnline(true);
  await running;
  assert.equal(h.task.snapshot.phase, 'ready');
  assert.deepEqual(h.backend.log.complete.map((call) => call.partStats), [{ attempts: 2, failures: 0 }]);

  // 暂停打断正在传的分片：不计失败，也不计次数。
  const paused = harness(8, { partConcurrency: 1 });
  paused.backend.closeGate();
  const first = paused.task.start();
  await until(() => paused.backend.activePuts === 1, '第 1 片开始上传');
  await paused.task.pause();
  await first;
  assert.equal(paused.task.snapshot.phase, 'paused');
  paused.backend.gate = null;
  await paused.task.resume();
  assert.equal(paused.task.snapshot.phase, 'ready');
  assert.deepEqual(paused.backend.log.complete.map((call) => call.partStats), [{ attempts: 2, failures: 0 }]);
});

test('重复合并时只上报新增的次数；没有传过分片就不上报', async () => {
  const h = harness(12, { partConcurrency: 1 });
  let dropped = false;
  const original = h.backend.completeUpload.bind(h.backend);
  h.backend.completeUpload = async (uploadId, input) => {
    if (!dropped) {
      dropped = true;
      h.backend.sessions.get(uploadId)!.parts.delete(2); // 对象存储丢了一片
    }
    return original(uploadId, input);
  };
  await h.task.start();
  assert.equal(h.task.snapshot.phase, 'ready');
  assert.deepEqual(
    h.backend.log.complete.map((call) => call.partStats),
    [
      { attempts: 3, failures: 0 },
      { attempts: 1, failures: 0 },
    ],
  );

  // 接口没有答复（这里是暂时不可用后自动重试）：同一份统计原样重发，不会翻倍。
  const retried = harness(8, { partConcurrency: 1 });
  retried.backend.apiPlan.push({ on: 'complete', error: apiError(503, 'storage_unavailable', '暂时不可用') });
  await retried.task.start();
  assert.equal(retried.task.snapshot.phase, 'ready');
  assert.deepEqual(
    retried.backend.log.complete.map((call) => call.partStats),
    [
      { attempts: 2, failures: 0 },
      { attempts: 2, failures: 0 },
    ],
  );

  // 分片都已经在对象存储上：这次没有传任何分片，不上报。
  const resumed = harness(8, {
    existing: (backend, data) => {
      const session = backend.seed('model.gguf', data, [1, 2]);
      return { uploadId: session.id, fileId: session.fileId };
    },
  });
  await resumed.task.start();
  assert.equal(resumed.task.snapshot.phase, 'ready');
  assert.deepEqual(resumed.backend.log.complete.map((call) => call.partStats), [undefined]);
});

test('服务端校验不通过：显示服务端给出的原因，且不能原样重试', async () => {
  const h = harness(8);
  h.backend.verifyResult = { code: 'sha256_mismatch', message: '文件内容与声明的 SHA-256 不一致。' };
  await h.task.start();
  const snapshot = h.task.snapshot;
  assert.equal(snapshot.phase, 'failed');
  assert.equal(snapshot.error?.code, 'sha256_mismatch');
  assert.equal(snapshot.error?.message, '文件内容与声明的 SHA-256 不一致。');
  assert.equal(snapshot.error?.retryable, false);
});

test('读不到 ETag 时不提交分片清单，由服务端按存储侧核对', async () => {
  const h = harness(8);
  h.backend.returnEtags = false;
  await h.task.start();
  assert.equal(h.task.snapshot.phase, 'ready');
  assert.equal(h.backend.log.complete[0]!.parts, undefined);
});

test('取消：停止上传，不再发出任何请求', async () => {
  const h = harness(24, { partConcurrency: 1 });
  h.backend.closeGate();
  const running = h.task.start();
  await until(() => h.backend.activePuts === 1, '第一片开始上传');
  await h.task.cancel();
  await running;
  assert.equal(h.task.snapshot.phase, 'canceled');
  const puts = h.backend.log.put.length;
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(h.backend.log.put.length, puts);
  // 取消之后不能再开始。
  await h.task.start();
  assert.equal(h.task.snapshot.phase, 'canceled');
});

test('合并与校验阶段不能暂停', async () => {
  const h = harness(4);
  let pausedDuringVerify = false;
  h.task.subscribe((snapshot) => {
    if (snapshot.phase === 'verifying' && !pausedDuringVerify) {
      pausedDuringVerify = true;
      void h.task.pause();
    }
  });
  await h.task.start();
  assert.ok(pausedDuringVerify, '应当在校验阶段尝试过暂停');
  assert.equal(h.task.snapshot.phase, 'ready');
});

test('文件读不出来时给出明确的原因', async () => {
  const h = harness(8, {
    hash: async () => {
      throw new Error('NotReadableError');
    },
  });
  await h.task.start();
  assert.equal(h.task.snapshot.phase, 'failed');
  assert.equal(h.task.snapshot.error?.code, 'file_unreadable');
  assert.equal(h.task.snapshot.error?.retryable, false);
  assert.equal(h.backend.log.create, 0);
});

test('计算摘要期间可以暂停，继续后重新计算', async () => {
  let calls = 0;
  let release!: () => void;
  const h = harness(8, {
    hash: (file) => {
      calls += 1;
      if (calls > 1) return hashBlob(file);
      return new Promise<string>((resolve) => {
        release = () => resolve('0'.repeat(64));
      });
    },
  });
  const running = h.task.start();
  await until(() => h.task.snapshot.phase === 'hashing', '开始计算');
  const pausing = h.task.pause();
  release();
  await pausing;
  await running;
  assert.equal(h.task.snapshot.phase, 'paused');
  assert.equal(h.backend.log.create, 0);
  await h.task.resume();
  assert.equal(h.task.snapshot.phase, 'ready');
  assert.equal(h.task.snapshot.sha256, sha(h.data));
});

test('重试的等待时间：指数增长、有上限、带抖动', () => {
  assert.equal(retryDelayMs(1, () => 0.5), 1000);
  assert.equal(retryDelayMs(2, () => 0.5), 2000);
  assert.equal(retryDelayMs(3, () => 0.5), 4000);
  assert.equal(retryDelayMs(10, () => 0.5), 30_000);
  assert.equal(retryDelayMs(1, () => 0), 750);
  assert.equal(retryDelayMs(1, () => 1), 1250);
});

// ---------------------------------------------------------------------------
// 并发：默认值、按网络取值、失败时临时下调
// ---------------------------------------------------------------------------

test('默认同时传 4 片；设定值是函数时每次开始或继续都重新取值', async () => {
  const byDefault = harness(40);
  byDefault.backend.closeGate();
  const first = byDefault.task.start();
  await until(() => byDefault.backend.activePuts === 4, '四片同时在传');
  for (let i = 0; i < 20; i += 1) await new Promise((resolve) => setImmediate(resolve));
  assert.equal(byDefault.backend.activePuts, 4, '默认并发是 4');
  const gate = byDefault.backend.gate!;
  byDefault.backend.gate = null;
  gate.open();
  await first;
  assert.equal(byDefault.task.snapshot.phase, 'ready');
  assert.equal(byDefault.backend.maxActivePuts, 4);

  // 网络状况变了：暂停后继续时按新的取值来。
  let recommended = 2;
  const h = harness(40, { partConcurrency: () => recommended });
  h.backend.closeGate();
  const running = h.task.start();
  await until(() => h.backend.activePuts === 2, '两片同时在传');
  for (let i = 0; i < 20; i += 1) await new Promise((resolve) => setImmediate(resolve));
  assert.equal(h.backend.activePuts, 2);
  await h.task.pause();
  await running;
  assert.equal(h.backend.maxActivePuts, 2);
  recommended = 1;
  h.backend.maxActivePuts = 0;
  h.backend.gate = null;
  await h.task.resume();
  assert.equal(h.task.snapshot.phase, 'ready');
  assert.equal(h.backend.maxActivePuts, 1);
  assert.deepEqual(h.backend.assembled(h.task.snapshot.uploadId!), h.data);
});

test('不合理的并发取值按 1 或默认值处理', async () => {
  for (const [value, expected] of [[0, 1], [-3, 1], [2.9, 2], [Number.NaN, 4]] as const) {
    const h = harness(40, { partConcurrency: () => value });
    await h.task.start();
    assert.equal(h.task.snapshot.phase, 'ready', `取值 ${value}`);
    assert.ok(h.backend.maxActivePuts <= expected, `取值 ${value} 时并发不应超过 ${expected}，实际 ${h.backend.maxActivePuts}`);
  }
});

test('分片传失败时临时少开一路，连续成功后恢复', async () => {
  const h = harness(160, { partConcurrency: 4 }); // 40 片
  const limits: number[] = [];
  const firstAttempts = new Set<number>();
  h.backend.onPutStart = (partNumber) => {
    limits.push(h.task.currentPartConcurrency);
    if (!firstAttempts.has(partNumber)) {
      firstAttempts.add(partNumber);
      // 新开始的一片（不是重试）不会让同时在传的片数超过当时的上限。
      assert.ok(
        h.backend.activePuts <= h.task.currentPartConcurrency,
        `第 ${partNumber} 片开始时同时在传 ${h.backend.activePuts} 片，超过了当时的上限 ${h.task.currentPartConcurrency}`,
      );
    }
  };
  h.backend.putPlan.set(2, [503]);
  h.backend.putPlan.set(3, ['network']);
  await h.task.start();
  assert.equal(h.task.snapshot.phase, 'ready');
  assert.equal(limits[0], 4);
  assert.ok(limits.includes(2), `两片失败后应降到 2：${limits.join(',')}`);
  assert.ok(Math.min(...limits) >= 1, '并发不会降到 0');
  assert.equal(limits[limits.length - 1], 4, `后面一直成功，应恢复到 4：${limits.join(',')}`);
  assert.equal(h.task.currentPartConcurrency, 4);
  assert.deepEqual(h.backend.assembled(h.task.snapshot.uploadId!), h.data);
});

test('并发最低降到 1；签名过期不算网络差，不下调', async () => {
  const failing = harness(24, { partConcurrency: 3, maxAttempts: 8 });
  const limits: number[] = [];
  failing.backend.onPutStart = () => limits.push(failing.task.currentPartConcurrency);
  failing.backend.putPlan.set(1, [500, 500, 500, 500, 500]);
  await failing.task.start();
  assert.equal(failing.task.snapshot.phase, 'ready');
  assert.ok(limits.includes(1), `应降到 1：${limits.join(',')}`);
  assert.ok(Math.min(...limits) === 1, '不会低于 1');

  const expired = harness(24, { partConcurrency: 3 });
  const seen: number[] = [];
  expired.backend.onPutStart = () => seen.push(expired.task.currentPartConcurrency);
  expired.backend.putPlan.set(1, [403]);
  expired.backend.putPlan.set(2, [403]);
  await expired.task.start();
  assert.equal(expired.task.snapshot.phase, 'ready');
  assert.deepEqual([...new Set(seen)], [3], '签名过期只重新签发，不减少并发');
});

// ---------------------------------------------------------------------------
// 本地续传记录
// ---------------------------------------------------------------------------

function namedFile(data: Uint8Array<ArrayBuffer>, name: string, lastModified: number): File {
  return new File([data], name, { lastModified });
}

test('本地续传记录：记下会话、文件指纹和每一片的 ETag，合并后删除', async () => {
  const journal = createJournal(() => store);
  const store = new MemoryStore();
  const env = new FakeEnv();
  const backend = new FakeBackend(env);
  const data = bytes(18);
  const task = new UploadTask(
    {
      key: 'k1',
      releaseId: 'rel_1',
      path: 'weights/model.gguf',
      file: namedFile(data, 'model.gguf', 1_765_000_000_000),
      partConcurrency: 1,
      idempotencyKey: 'idem-1',
    },
    { transport: backend, env, journal, hash: (file, options) => hashBlob(file, { ...options, chunkBytes: 5 }) },
  );
  let started = 0;
  backend.onPutStart = () => {
    started += 1;
    if (started === 4) backend.closeGate();
  };
  const running = task.start();
  await until(() => backend.gate !== null && backend.activePuts === 1, '第四片开始上传');
  const uploadId = task.snapshot.uploadId!;
  const entry = journal.get(uploadId);
  assert.ok(entry, '上传中应有本地记录');
  assert.equal(entry.uploadId, uploadId);
  assert.equal(entry.fileId, task.snapshot.fileId);
  assert.equal(entry.releaseId, 'rel_1');
  assert.equal(entry.path, 'weights/model.gguf');
  assert.equal(entry.sizeBytes, 18);
  assert.equal(entry.partSizeBytes, PART);
  assert.equal(entry.sha256, sha(data));
  assert.deepEqual(entry.fingerprint, { name: 'model.gguf', sizeBytes: 18, lastModified: 1_765_000_000_000 });
  assert.deepEqual(entry.parts, { '1': '"etag-1"', '2': '"etag-2"', '3': '"etag-3"' });
  assert.equal(journal.list().length, 1);

  await task.pause();
  await running;
  assert.deepEqual(journal.get(uploadId)?.parts, { '1': '"etag-1"', '2': '"etag-2"', '3': '"etag-3"' }, '暂停后记录还在');

  backend.gate = null;
  backend.onPutStart = null;
  await task.resume();
  assert.equal(task.snapshot.phase, 'ready');
  assert.equal(journal.get(uploadId), null, '合并之后不再保留');
  assert.equal(store.length, 0);
});

test('本地续传记录：取消或会话过期后删除', async () => {
  const store = new MemoryStore();
  const journal = createJournal(() => store);
  const canceled = harness(24, { partConcurrency: 1, journal });
  canceled.backend.closeGate();
  const running = canceled.task.start();
  await until(() => canceled.backend.activePuts === 1, '第一片开始上传');
  assert.equal(journal.list().length, 1);
  await canceled.task.cancel();
  await running;
  assert.equal(journal.list().length, 0, '取消后删除');

  const expired = harness(24, { partConcurrency: 1, journal });
  expired.backend.apiPlan.push({ on: 'sign', error: apiError(410, 'upload_expired', '上传会话已过期。') });
  await expired.task.start();
  assert.equal(expired.task.snapshot.phase, 'failed');
  assert.equal(expired.task.snapshot.error?.code, 'upload_expired');
  assert.equal(journal.list().length, 0, '会话过期后删除');
});

test('续传时与本地记录逐片核对：ETag 对不上的分片重传，其余以对象存储为准', async () => {
  const store = new MemoryStore();
  const journal = createJournal(() => store);
  const h = harness(24, {
    journal,
    existing: (backend, data) => {
      const session = backend.seed('model.gguf', data, [1, 2, 3, 5]);
      session.declaredSha256 = sha(data);
      // 第 2 片在存储上的内容不是这个文件上次传的那一份（比如另一台设备上选了别的文件续传）。
      session.parts.set(2, { bytes: new Uint8Array(PART), etag: '"someone-else"', sizeBytes: PART });
      journal.put({
        uploadId: session.id,
        fileId: session.fileId,
        releaseId: 'rel_1',
        path: 'model.gguf',
        sizeBytes: data.length,
        sha256: sha(data),
        fingerprint: null,
        partSizeBytes: PART,
        // 第 1 片的写法不同（没有引号、大小写不同）但是同一个值；第 3 片本地没有记录（响应丢了）；
        // 第 4 片本地记了、存储上没有。
        parts: { '1': 'ETAG-1', '2': '"etag-2"', '4': '"etag-4"' },
        createdAt: 1,
        updatedAt: 1,
      });
      return { uploadId: session.id, fileId: session.fileId };
    },
  });
  h.backend.closeGate();
  const running = h.task.start();
  await until(() => h.backend.activePuts > 0, '开始补传');
  assert.deepEqual(journal.get(h.task.snapshot.uploadId!)?.parts, { '1': '"etag-1"', '3': '"etag-3"', '5': '"etag-5"' }, '本地记录以核对结果为准');
  const gate = h.backend.gate!;
  h.backend.gate = null;
  gate.open();
  await running;
  assert.equal(h.task.snapshot.phase, 'ready');
  assert.deepEqual([...h.backend.log.put].sort(), [2, 4, 6], '只重传对不上的第 2 片和缺的第 4、6 片');
  assert.deepEqual(h.backend.assembled(h.task.snapshot.uploadId!), h.data);
});

test('续传时选了大小相同、内容不同的文件：算完摘要就拦下，不再上传', async () => {
  // 服务端记着创建会话时声明的摘要。
  const byServer = harness(20, {
    file: bytes(20, 9),
    existing: (backend, data) => {
      const session = backend.seed('model.gguf', data, [1, 2]);
      session.declaredSha256 = sha(data);
      return { uploadId: session.id, fileId: session.fileId };
    },
  });
  await byServer.task.start();
  assert.equal(byServer.task.snapshot.phase, 'failed');
  assert.equal(byServer.task.snapshot.error?.code, 'file_mismatch');
  assert.match(byServer.task.snapshot.error?.message ?? '', /内容不同/);
  assert.equal(byServer.task.snapshot.error?.retryable, false);
  assert.deepEqual(byServer.backend.log.put, []);
  assert.deepEqual(byServer.backend.log.sign, []);
  assert.equal(byServer.backend.log.complete.length, 0);

  // 服务端没有记摘要时，用本地记录里的。
  const store = new MemoryStore();
  const journal = createJournal(() => store);
  const byJournal = harness(20, {
    file: bytes(20, 9),
    journal,
    existing: (backend, data) => {
      const session = backend.seed('model.gguf', data, [1, 2]);
      journal.put({
        uploadId: session.id,
        fileId: session.fileId,
        releaseId: 'rel_1',
        path: 'model.gguf',
        sizeBytes: 20,
        sha256: sha(data),
        fingerprint: null,
        partSizeBytes: PART,
        parts: {},
        createdAt: 1,
        updatedAt: 1,
      });
      return { uploadId: session.id, fileId: session.fileId };
    },
  });
  await byJournal.task.start();
  assert.equal(byJournal.task.snapshot.error?.code, 'file_mismatch');
  assert.deepEqual(byJournal.backend.log.put, []);
  assert.equal(journal.list().length, 1, '选错文件不删除记录：换回原来的文件还能接着传');
  // 用户点「换一个文件」撤掉这次尝试：记录仍然留着（「取消」才会删除）。
  await byJournal.task.discard();
  assert.equal(byJournal.task.snapshot.phase, 'canceled');
  assert.equal(journal.list().length, 1, '撤掉这次尝试不删除续传记录');

  // 换回原来的文件：照常续传。
  const again = harness(20, {
    journal,
    existing: (backend, data) => {
      const session = backend.seed('model.gguf', data, [1, 2]);
      session.declaredSha256 = sha(data);
      return { uploadId: session.id, fileId: session.fileId };
    },
  });
  await again.task.start();
  assert.equal(again.task.snapshot.phase, 'ready');
  assert.deepEqual([...again.backend.log.put].sort(), [3, 4, 5]);
});

test('没有本地记录时（换了浏览器）照样续传，并补上一条记录', async () => {
  const store = new MemoryStore();
  const journal = createJournal(() => store);
  const h = harness(16, {
    journal,
    partConcurrency: 1,
    existing: (backend, data) => {
      const session = backend.seed('model.gguf', data, [1]);
      session.declaredSha256 = sha(data);
      return { uploadId: session.id, fileId: session.fileId };
    },
  });
  h.backend.closeGate();
  const running = h.task.start();
  await until(() => h.backend.activePuts === 1, '开始补传');
  const entry = journal.get(h.task.snapshot.uploadId!);
  assert.ok(entry, '续传开始后应有记录');
  assert.equal(entry.sha256, sha(h.data));
  assert.deepEqual(entry.parts, { '1': '"etag-1"' });
  const gate = h.backend.gate!;
  h.backend.gate = null;
  gate.open();
  await running;
  assert.equal(h.task.snapshot.phase, 'ready');
  assert.deepEqual(h.backend.log.put, [2, 3, 4]);
});
