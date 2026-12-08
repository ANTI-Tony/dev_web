/**
 * 分片直传协议：声明与配额预留、分片签名、断点续传、完成与复核、校验归集、中止、过期与恢复。
 * 字节确实传到本地的 S3 兼容存储，走的是和浏览器相同的预签名地址。
 */
import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import { MIB } from '@damox/contracts';
import type { AppContext } from '../src/context';
import type { Db } from '../src/db/connection';
import { cleanupUpload, expireUploads, finalizeVerification, finishCompleting } from '../src/domain/uploads';
import { setFlag, FLAG_UPLOADS_PAUSED } from '../src/domain/flags';
import { StorageError, type ObjectStore } from '../src/storage/s3';
import {
  addReadyFile,
  createRepoWithDraft,
  createTestContext,
  createUser,
  deterministicBytes,
  putParts,
  resetDatabase,
  sha256Of,
  testClient,
  uploadBytes,
  verifyAsWorker,
  type TestClient,
  type TestUser,
} from '../src/testing/index';

const PART = 5 * MIB;

let ctx: AppContext;
let api: TestClient;
let alice: TestUser;
let bob: TestUser;
let a: TestClient;
let b: TestClient;
let releaseId: string;
let repoId: string;

/** 可以调快的时钟：只往前拨，且不超过对象存储允许的时钟偏差。 */
const clock = { offsetMs: 0 };
/** 故障开关：对象存储丢响应；合并成功后数据库连接断开。 */
const fault = { loseCompleteResponse: false, breakDatabaseAfterComplete: false, databaseDown: false };

const quotaOf = async (client: TestClient) => (await client.expect(200, 'GET', '/me')).quota;
const fileStates = async (id = releaseId) =>
  Object.fromEntries(
    (await a.expect(200, 'GET', `/releases/${id}`)).files.map((file: { path: string; state: string }) => [file.path, file.state]),
  );
const pendingMultipart = async () => (await ctx.store!.listMultipartUploads()).uploads.length;

before(async () => {
  ctx = await createTestContext({ UPLOAD_SESSION_TTL_SECONDS: '600', LIMIT_SIGNS_PER_PART: '4' }, {
    now: () => new Date(Date.now() + clock.offsetMs),
  });
  // 包一层对象存储：可以模拟「合并其实成功了，但响应丢了」。
  const real = ctx.store!;
  const flaky = new Proxy(real, {
    get(target, property, receiver) {
      if (property === 'completeMultipartUpload') {
        return async (...args: Parameters<ObjectStore['completeMultipartUpload']>) => {
          const result = await target.completeMultipartUpload(...args);
          if (fault.loseCompleteResponse) throw new StorageError(0, 'NetworkError', '模拟：响应在返回途中丢失');
          if (fault.breakDatabaseAfterComplete) fault.databaseDown = true;
          return result;
        };
      }
      const value = Reflect.get(target, property, receiver);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
  (ctx as { store: ObjectStore }).store = flaky;
  // 包一层数据库：开关打开时，开启事务会像连接被掐断那样失败。
  const realDb = ctx.db;
  (ctx as { db: Db }).db = new Proxy(realDb, {
    get(target, property) {
      if (property === 'transaction' && fault.databaseDown) {
        return () => ({
          execute: async () => {
            throw Object.assign(new Error('Connection terminated unexpectedly'), { code: 'ECONNRESET' });
          },
        });
      }
      const value = Reflect.get(target, property, target);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
  api = testClient(ctx);
});

beforeEach(async () => {
  clock.offsetMs = 0;
  fault.loseCompleteResponse = false;
  fault.breakDatabaseAfterComplete = false;
  fault.databaseDown = false;
  // 清掉上一条用例留下的进行中的分片上传，保证每条用例看到的是自己的存储状态。
  const pending = await ctx.store!.listMultipartUploads();
  for (const upload of pending.uploads) await ctx.store!.abortMultipartUpload(upload.key, upload.uploadId);
  await resetDatabase(ctx.db);
  alice = await createUser(ctx, 'alice');
  bob = await createUser(ctx, 'bob');
  a = api.as(alice.cookie);
  b = api.as(bob.cookie);
  const created = await createRepoWithDraft(a, { name: 'weights' });
  releaseId = created.release.id;
  repoId = created.repo.id;
});

after(async () => {
  await ctx.close();
});

test('声明文件：预留配额，返回会话；路径规范化、格式与大小限制', async () => {
  const size = 2 * PART + 1234;
  const created = await a.expect(201, 'POST', `/releases/${releaseId}/uploads`, {
    // 路径里的 é 用的是分解形式（e + 组合重音符），服务端统一成 NFC。
    body: { path: 'models/Cafe\u0301.Q4_K_M.gguf', sizeBytes: size },
  });
  assert.equal(created.reused, false);
  assert.equal(created.file.path, 'models/Caf\u00e9.Q4_K_M.gguf');
  assert.equal(created.file.state, 'uploading');
  assert.equal(created.file.format, 'gguf');
  assert.equal(created.upload.partSizeBytes, PART);
  assert.equal(created.upload.partCount, 3);
  assert.equal(created.upload.status, 'uploading');
  assert.ok(Date.parse(created.upload.expiresAt) > Date.now());
  const quota = await quotaOf(a);
  assert.equal(quota.reservedBytes, size);
  assert.equal(quota.usedBytes, 0);
  assert.equal(quota.activeUploads, 1);

  // 同一路径（不区分大小写）不能再声明一次。
  const duplicate = await a.expect(409, 'POST', `/releases/${releaseId}/uploads`, {
    body: { path: 'models/caf\u00e9.q4_k_m.GGUF', sizeBytes: 10 },
  });
  assert.equal(duplicate.error.code, 'path_exists');
  assert.equal(duplicate.error.details.fileId, created.file.id);

  const cases: Array<[string, number, number, string]> = [
    ['run.sh', 10, 422, 'unsupported_format'],
    ['model.pkl', 10, 422, 'unsupported_format'],
    ['weights.zip', 10, 422, 'unsupported_format'],
    ['pytorch_model.bin', 10, 422, 'unsupported_format'],
    ['../escape.gguf', 10, 422, 'invalid_path'],
    ['./models/x.gguf', 10, 422, 'invalid_path'],
    ['models//x.gguf', 10, 422, 'invalid_path'],
    ['models\\x.gguf', 10, 422, 'invalid_path'],
    ['models/x.gguf ', 10, 422, 'invalid_path'],
    ['a/../../b.gguf', 10, 422, 'invalid_path'],
    ['/abs/CON.gguf', 10, 422, 'invalid_path'],
    ['bad\u0000name.gguf', 10, 422, 'invalid_path'],
    ['huge.gguf', 9 * 1024 * MIB, 413, 'file_too_large'],
    ['notes.txt', 65 * MIB, 413, 'file_too_large'],
  ];
  for (const [path, sizeBytes, status, code] of cases) {
    const response = await a.request('POST', `/releases/${releaseId}/uploads`, { body: { path, sizeBytes } });
    assert.equal(response.status, status, `${path} → ${JSON.stringify(response.body)}`);
    assert.equal(response.body.error.code, code, path);
  }
  // 空文件没有意义，直接在请求校验阶段拒绝。
  await a.expect(422, 'POST', `/releases/${releaseId}/uploads`, { body: { path: 'empty.gguf', sizeBytes: 0 } });
  // 被拒绝的声明不占配额，也不会在存储侧留下分片上传。
  assert.equal((await quotaOf(a)).reservedBytes, size);
  assert.equal(await pendingMultipart(), 1);
});

test('幂等键：重试返回同一个会话，不重复预留，也不留下多余的分片上传', async () => {
  const body = { path: 'model.gguf', sizeBytes: PART + 10 };
  const first = await a.request('POST', `/releases/${releaseId}/uploads`, { body, key: 'upload-key-0001' });
  assert.equal(first.status, 201);
  const retry = await a.request('POST', `/releases/${releaseId}/uploads`, { body, key: 'upload-key-0001' });
  assert.equal(retry.status, 201);
  assert.equal(retry.headers.get('idempotent-replayed'), 'true');
  assert.equal(retry.body.upload.id, first.body.upload.id);

  // 并发的同键请求：只有一个会话。
  const burst = await Promise.all(
    Array.from({ length: 5 }, () =>
      a.request('POST', `/releases/${releaseId}/uploads`, { body: { path: 'other.gguf', sizeBytes: PART }, key: 'upload-key-0002' }),
    ),
  );
  assert.deepEqual([...new Set(burst.map((response) => response.status))], [201]);
  assert.equal(new Set(burst.map((response) => response.body.upload.id)).size, 1);

  assert.equal((await quotaOf(a)).reservedBytes, 2 * PART + 10);
  assert.equal(await ctx.db.selectFrom('uploads').select('id').execute().then((rows) => rows.length), 2);
  assert.equal(await pendingMultipart(), 2);
  // 同一个键换了内容：拒绝。
  const reused = await a.expect(422, 'POST', `/releases/${releaseId}/uploads`, {
    body: { path: 'model.gguf', sizeBytes: 99 },
    key: 'upload-key-0001',
  });
  assert.equal(reused.error.code, 'idempotency_key_reused');
});

test('并发声明不能突破账号额度', async () => {
  await ctx.db
    .updateTable('quotas')
    .set({ storage_limit_bytes: 10 * MIB, max_concurrent_uploads: 8 })
    .where('user_id', '=', alice.id)
    .execute();
  // 每个 4 MiB：额度只够两个。
  const attempts = await Promise.all(
    Array.from({ length: 6 }, (_, index) =>
      a.request('POST', `/releases/${releaseId}/uploads`, { body: { path: `part-${index}.gguf`, sizeBytes: 4 * MIB } }),
    ),
  );
  const ok = attempts.filter((response) => response.status === 201);
  const rejected = attempts.filter((response) => response.status === 413);
  assert.equal(ok.length, 2, JSON.stringify(attempts.map((response) => response.status)));
  assert.equal(rejected.length, 4);
  for (const response of rejected) {
    assert.equal(response.body.error.code, 'quota_exceeded');
    assert.equal(response.body.error.details.requiredBytes, 4 * MIB);
  }
  const quota = await quotaOf(a);
  assert.equal(quota.reservedBytes, 8 * MIB);
  assert.equal(quota.remainingBytes, 2 * MIB);
  // 账本与配额行一致。
  const ledger = await ctx.db
    .selectFrom('quota_ledger')
    .select((eb) => eb.fn.sum<number>('reserved_delta').as('reserved'))
    .where('user_id', '=', alice.id)
    .executeTakeFirstOrThrow();
  assert.equal(Number(ledger.reserved), 8 * MIB);
  assert.equal(await pendingMultipart(), 2);
});

test('并发上传数量有独立的限制，并告诉用户是哪些上传占着名额', async () => {
  const attempts = await Promise.all(
    Array.from({ length: 5 }, (_, index) =>
      a.request('POST', `/releases/${releaseId}/uploads`, { body: { path: `f${index}.gguf`, sizeBytes: 1000 } }),
    ),
  );
  assert.equal(attempts.filter((response) => response.status === 201).length, 2);
  const blocked = attempts.filter((response) => response.status === 429);
  assert.equal(blocked.length, 3);
  assert.equal(blocked[0]!.body.error.code, 'too_many_uploads');
  assert.equal(blocked[0]!.body.error.details.active.length, 2);
  assert.equal(blocked[0]!.headers.get('retry-after'), '15');
  assert.equal(blocked[0]!.body.error.retryAfterSeconds, 15);

  // 取消一个之后名额立刻空出来。
  const active = attempts.find((response) => response.status === 201)!.body.upload.id;
  await a.expect(204, 'DELETE', `/uploads/${active}`);
  await a.expect(201, 'POST', `/releases/${releaseId}/uploads`, { body: { path: 'again.gguf', sizeBytes: 1000 } });
});

test('版本总量、文件数量与全站临时存储预算', async () => {
  await ctx.db.updateTable('quotas').set({ max_release_bytes: 12 * MIB, max_concurrent_uploads: 10 }).where('user_id', '=', alice.id).execute();
  await a.expect(201, 'POST', `/releases/${releaseId}/uploads`, { body: { path: 'a.gguf', sizeBytes: 8 * MIB } });
  const tooBig = await a.expect(413, 'POST', `/releases/${releaseId}/uploads`, { body: { path: 'b.gguf', sizeBytes: 5 * MIB } });
  assert.equal(tooBig.error.code, 'release_too_large');
  assert.equal(tooBig.error.details.currentBytes, 8 * MIB);

  const small = await createTestContext({ LIMIT_MAX_FILES_PER_RELEASE: '2', TEMP_STORAGE_BUDGET_BYTES: String(3 * MIB), LIMIT_CONCURRENT_UPLOADS: '10' });
  try {
    const user = await createUser(small, 'carol');
    const client = testClient(small).as(user.cookie);
    const { release } = await createRepoWithDraft(client, { name: 'limits' });
    await client.expect(201, 'POST', `/releases/${release.id}/uploads`, { body: { path: 'one.gguf', sizeBytes: 2 * MIB } });
    const busy = await client.request('POST', `/releases/${release.id}/uploads`, { body: { path: 'two.gguf', sizeBytes: 2 * MIB } });
    assert.equal(busy.status, 429);
    assert.equal(busy.body.error.code, 'temp_storage_busy');
    assert.equal(busy.headers.get('retry-after'), '120');
    await client.expect(201, 'POST', `/releases/${release.id}/uploads`, { body: { path: 'two.json', sizeBytes: 100 } });
    const many = await client.expect(413, 'POST', `/releases/${release.id}/uploads`, { body: { path: 'three.json', sizeBytes: 100 } });
    assert.equal(many.error.code, 'too_many_files');
  } finally {
    const pending = await small.store!.listMultipartUploads();
    for (const upload of pending.uploads) await small.store!.abortMultipartUpload(upload.key, upload.uploadId);
    await small.close();
  }
});

test('只有本人能操作自己的草稿和上传会话', async () => {
  const created = await a.expect(201, 'POST', `/releases/${releaseId}/uploads`, { body: { path: 'model.gguf', sizeBytes: PART } });
  const uploadId = created.upload.id;
  // 别人：草稿不可见，会话按不存在处理。
  await b.expect(404, 'POST', `/releases/${releaseId}/uploads`, { body: { path: 'evil.gguf', sizeBytes: 10 } });
  await b.expect(404, 'GET', `/uploads/${uploadId}`);
  await b.expect(404, 'POST', `/uploads/${uploadId}/parts/sign`, { body: { partNumbers: [1] } });
  await b.expect(404, 'POST', `/uploads/${uploadId}/complete`, { body: { sha256: 'a'.repeat(64), parts: [] } });
  await b.expect(404, 'DELETE', `/uploads/${uploadId}`);
  await api.expect(401, 'GET', `/uploads/${uploadId}`);
  await api.expect(401, 'POST', `/releases/${releaseId}/uploads`, { body: { path: 'x.gguf', sizeBytes: 10 } });
  // 管理员可以查看会话状态，但不能替别人上传。
  const admin = await createUser(ctx, 'root', { role: 'admin' });
  const root = api.as(admin.cookie);
  assert.equal((await root.expect(200, 'GET', `/uploads/${uploadId}`)).status, 'uploading');
  await root.expect(403, 'POST', `/uploads/${uploadId}/parts/sign`, { body: { partNumbers: [1] } });
  await root.expect(403, 'DELETE', `/uploads/${uploadId}`);
  // 一切照旧。
  assert.equal((await a.expect(200, 'GET', `/uploads/${uploadId}`)).status, 'uploading');
});

test('分片签名：只能写指定的片、指定的长度；超出范围和超用都会被拒绝', async () => {
  const bytes = deterministicBytes(PART + 4096, 11);
  const created = await a.expect(201, 'POST', `/releases/${releaseId}/uploads`, { body: { path: 'model.gguf', sizeBytes: bytes.length } });
  const uploadId = created.upload.id;

  const outOfRange = await a.expect(422, 'POST', `/uploads/${uploadId}/parts/sign`, { body: { partNumbers: [1, 2, 3] } });
  assert.equal(outOfRange.error.code, 'invalid_part_number');
  assert.deepEqual(outOfRange.error.details.outOfRange, [3]);
  await a.expect(422, 'POST', `/uploads/${uploadId}/parts/sign`, { body: { partNumbers: [0] } });
  await a.expect(422, 'POST', `/uploads/${uploadId}/parts/sign`, { body: { partNumbers: [] } });

  const signed = await a.expect(200, 'POST', `/uploads/${uploadId}/parts/sign`, { body: { partNumbers: [2, 1, 2] } });
  assert.deepEqual(signed.parts.map((part: { partNumber: number }) => part.partNumber), [1, 2]);
  assert.deepEqual(signed.parts.map((part: { sizeBytes: number }) => part.sizeBytes), [PART, 4096]);
  const [first, last] = signed.parts;
  assert.ok(Date.parse(first.expiresAt) - Date.now() <= 15 * 60_000 + 1000);

  // 长度不对：对象存储拒收。
  const wrongLength = await fetch(last.url, { method: 'PUT', body: bytes.subarray(0, 100) });
  assert.equal(wrongLength.status, 403);
  // 把片号改掉：签名失效。
  const tampered = await fetch(last.url.replace('partNumber=2', 'partNumber=3'), { method: 'PUT', body: bytes.subarray(PART) });
  assert.equal(tampered.status, 403);
  // 用上传地址读取：不允许。
  assert.equal((await fetch(first.url, { method: 'GET' })).status, 403);
  // 正确的请求成功，并返回 ETag。
  const ok = await fetch(last.url, { method: 'PUT', body: bytes.subarray(PART) });
  assert.equal(ok.status, 200);
  assert.ok(ok.headers.get('etag'));

  // 同一片最多签 4 次（本测试的配置）：第 5 次被拒绝，其它片不受影响。
  await a.expect(200, 'POST', `/uploads/${uploadId}/parts/sign`, { body: { partNumbers: [2] } });
  await a.expect(200, 'POST', `/uploads/${uploadId}/parts/sign`, { body: { partNumbers: [2] } });
  await a.expect(200, 'POST', `/uploads/${uploadId}/parts/sign`, { body: { partNumbers: [2] } });
  const limited = await a.request('POST', `/uploads/${uploadId}/parts/sign`, { body: { partNumbers: [1, 2] } });
  assert.equal(limited.status, 429);
  assert.equal(limited.body.error.code, 'part_sign_limit');
  assert.deepEqual(limited.body.error.details.partNumbers, [2]);
  assert.ok(Number(limited.headers.get('retry-after')) > 0);
  await a.expect(200, 'POST', `/uploads/${uploadId}/parts/sign`, { body: { partNumbers: [1] } });
});

test('签名请求有独立的频率限制', async () => {
  const limited = await createTestContext({ RATE_SIGN_PER_MINUTE: '3' });
  try {
    const user = await createUser(limited, 'dave');
    const client = testClient(limited).as(user.cookie);
    const { release } = await createRepoWithDraft(client, { name: 'rate' });
    const created = await client.expect(201, 'POST', `/releases/${release.id}/uploads`, { body: { path: 'm.gguf', sizeBytes: 100 } });
    for (let index = 0; index < 3; index += 1) {
      await client.expect(200, 'POST', `/uploads/${created.upload.id}/parts/sign`, { body: { partNumbers: [1] } });
    }
    const blocked = await client.request('POST', `/uploads/${created.upload.id}/parts/sign`, { body: { partNumbers: [1] } });
    assert.equal(blocked.status, 429);
    assert.equal(blocked.body.error.code, 'rate_limited');
    const wait = Number(blocked.headers.get('retry-after'));
    assert.ok(wait >= 1 && wait <= 60, `Retry-After=${wait}`);
    await client.expect(204, 'DELETE', `/uploads/${created.upload.id}`);
  } finally {
    await limited.close();
  }
});

test('中断后只补传缺失的分片，最终摘要与原文件一致', async () => {
  const bytes = deterministicBytes(3 * PART + 777, 21);
  const created = await a.expect(201, 'POST', `/releases/${releaseId}/uploads`, {
    body: { path: 'big.safetensors', sizeBytes: bytes.length },
  });
  const upload = created.upload;
  assert.equal(upload.partCount, 4);

  // 第一次：只传完第 1、3 片就断了。
  const firstRound = await putParts(a, upload.id, upload, bytes, [1, 3]);

  // 还没传完就请求完成：明确指出缺哪几片，会话保持可续传。
  const early = await a.expect(422, 'POST', `/uploads/${upload.id}/complete`, { body: { sha256: sha256Of(bytes), parts: firstRound } });
  assert.equal(early.error.code, 'parts_incomplete');
  assert.deepEqual(early.error.details.missing, [2, 4]);
  assert.equal((await fileStates())['big.safetensors'], 'uploading');

  // 重新打开页面：以服务端列出的分片为准（分页读取）。
  const page1 = await a.expect(200, 'GET', `/uploads/${upload.id}`, { query: { partsLimit: 1 } });
  assert.equal(page1.status, 'uploading');
  assert.deepEqual(page1.uploadedParts.map((part: { partNumber: number }) => part.partNumber), [1]);
  assert.ok(page1.nextPartsCursor);
  const page2 = await a.expect(200, 'GET', `/uploads/${upload.id}`, { query: { partsLimit: 1, partsCursor: page1.nextPartsCursor } });
  assert.deepEqual(page2.uploadedParts.map((part: { partNumber: number }) => part.partNumber), [3]);
  assert.equal(page2.nextPartsCursor, null);
  assert.equal(page2.uploadedParts[0].sizeBytes, PART);
  assert.equal(page2.uploadedParts[0].etag.replace(/"/g, ''), firstRound[1]!.etag.replace(/"/g, ''));

  // 只补传 2、4。
  const secondRound = await putParts(a, upload.id, upload, bytes, [2, 4]);
  const done = await a.expect(202, 'POST', `/uploads/${upload.id}/complete`, {
    body: { sha256: sha256Of(bytes), parts: [...firstRound, ...secondRound] },
  });
  assert.equal(done.status, 'verifying');
  assert.equal((await fileStates())['big.safetensors'], 'verifying');

  // 重复完成：幂等，返回现状。
  const again = await a.expect(202, 'POST', `/uploads/${upload.id}/complete`, { body: { sha256: sha256Of(bytes), parts: [] } });
  assert.equal(again.status, 'verifying');
  // 换一个摘要再来：拒绝。
  const changed = await a.expect(422, 'POST', `/uploads/${upload.id}/complete`, { body: { sha256: 'f'.repeat(64), parts: [] } });
  assert.equal(changed.error.code, 'sha256_changed');

  // 校验任务独立读取对象、计算摘要。
  const stored = await ctx.store!.getObject((await ctx.db.selectFrom('uploads').select('object_key').where('id', '=', upload.id).executeTakeFirstOrThrow()).object_key);
  const actual = new Uint8Array(await new Response(stored.body).arrayBuffer());
  assert.equal(sha256Of(actual), sha256Of(bytes));
  assert.equal(await finalizeVerification(ctx, upload.id, { ok: true, sha256: sha256Of(actual), sizeBytes: actual.length, inspection: {} }), 'ready');

  const release = await a.expect(200, 'GET', `/releases/${releaseId}`);
  assert.equal(release.files[0].state, 'ready');
  assert.equal(release.files[0].sha256, sha256Of(bytes));
  const quota = await quotaOf(a);
  assert.deepEqual([quota.usedBytes, quota.reservedBytes, quota.activeUploads], [bytes.length, 0, 0]);
  assert.equal((await a.expect(200, 'GET', `/uploads/${upload.id}`)).status, 'verified');
  // 分片上传已经在存储侧结束。
  assert.equal(await pendingMultipart(), 0);
});

test('分片内容与客户端记录不一致、分片大小不对：明确报错', async () => {
  const bytes = deterministicBytes(PART + 100, 31);
  const created = await a.expect(201, 'POST', `/releases/${releaseId}/uploads`, { body: { path: 'm.gguf', sizeBytes: bytes.length } });
  const parts = await putParts(a, created.upload.id, created.upload, bytes);
  const wrong = await a.expect(422, 'POST', `/uploads/${created.upload.id}/complete`, {
    body: { sha256: sha256Of(bytes), parts: [{ partNumber: 1, etag: '"00000000000000000000000000000000"' }, parts[1]] },
  });
  assert.equal(wrong.error.code, 'parts_incomplete');
  assert.deepEqual(wrong.error.details.etagMismatch, [1]);
  // 修正后可以完成。
  assert.equal((await a.expect(202, 'POST', `/uploads/${created.upload.id}/complete`, { body: { sha256: sha256Of(bytes), parts } })).status, 'verifying');
});

test('合并成功但响应丢失（数据库没记上）：重试时以对象为准补上状态', async () => {
  const bytes = deterministicBytes(PART + 2048, 41);
  const created = await a.expect(201, 'POST', `/releases/${releaseId}/uploads`, { body: { path: 'm.gguf', sizeBytes: bytes.length } });
  const parts = await putParts(a, created.upload.id, created.upload, bytes);

  fault.loseCompleteResponse = true;
  const lost = await a.request('POST', `/uploads/${created.upload.id}/complete`, { body: { sha256: sha256Of(bytes), parts } });
  assert.equal(lost.status, 503);
  assert.equal(lost.body.error.code, 'storage_unavailable');
  assert.ok(lost.headers.get('retry-after'));
  const stuck = await ctx.db.selectFrom('uploads').select(['state', 'completed_at']).where('id', '=', created.upload.id).executeTakeFirstOrThrow();
  assert.equal(stuck.state, 'completing');
  assert.equal((await a.expect(200, 'GET', `/uploads/${created.upload.id}`)).status, 'completing');
  // 中间状态不占并发名额之外的任何东西：预留仍在。
  assert.equal((await quotaOf(a)).reservedBytes, bytes.length);

  fault.loseCompleteResponse = false;
  const retried = await a.expect(202, 'POST', `/uploads/${created.upload.id}/complete`, { body: { sha256: sha256Of(bytes), parts } });
  assert.equal(retried.status, 'verifying');
  // 只产生了一条校验任务的事件。
  const events = await ctx.db.selectFrom('outbox').select('id').where('topic', '=', 'upload.completed').execute();
  assert.equal(events.length, 1);
  assert.equal(await verifyAsWorker(ctx, created.upload.id, bytes), 'ready');
  const quota = await quotaOf(a);
  assert.deepEqual([quota.usedBytes, quota.reservedBytes], [bytes.length, 0]);
});

test('合并成功后数据库短暂断连：不会重复计费，重试后状态补齐', async () => {
  const bytes = deterministicBytes(PART + 4096, 43);
  const created = await a.expect(201, 'POST', `/releases/${releaseId}/uploads`, { body: { path: 'm.gguf', sizeBytes: bytes.length } });
  const parts = await putParts(a, created.upload.id, created.upload, bytes);

  fault.breakDatabaseAfterComplete = true;
  const failed = await a.request('POST', `/uploads/${created.upload.id}/complete`, { body: { sha256: sha256Of(bytes), parts } });
  assert.equal(failed.status, 503);
  assert.equal(failed.body.error.code, 'database_unavailable');
  assert.ok(Number(failed.headers.get('retry-after')) > 0);
  // 此刻：对象已经合并，数据库里还停在 completing。
  fault.breakDatabaseAfterComplete = false;
  fault.databaseDown = false;
  const row = await ctx.db.selectFrom('uploads').selectAll().where('id', '=', created.upload.id).executeTakeFirstOrThrow();
  assert.equal(row.state, 'completing');
  assert.equal((await ctx.store!.headObject(row.object_key))?.sizeBytes, bytes.length);
  assert.equal(await pendingMultipart(), 0);

  // 客户端按提示重试（多发几次也一样）。
  const retries = await Promise.all(
    Array.from({ length: 3 }, () => a.request('POST', `/uploads/${created.upload.id}/complete`, { body: { sha256: sha256Of(bytes), parts } })),
  );
  assert.deepEqual([...new Set(retries.map((response) => response.status))], [202]);
  assert.ok(retries.every((response) => response.body.status === 'verifying'));
  assert.equal((await ctx.db.selectFrom('outbox').select('id').where('topic', '=', 'upload.completed').execute()).length, 1);

  // 校验任务也重试了几次：只有第一次生效。
  const results = await Promise.all(Array.from({ length: 3 }, () => verifyAsWorker(ctx, created.upload.id, bytes)));
  assert.deepEqual([...results].sort(), ['ready', 'skipped', 'skipped']);
  const quota = await quotaOf(a);
  assert.deepEqual([quota.usedBytes, quota.reservedBytes], [bytes.length, 0]);
  // 账本：一笔预留、一笔归集，累计与配额行一致，没有重复计费。
  const ledger = await ctx.db.selectFrom('quota_ledger').select(['kind', 'used_delta', 'reserved_delta']).where('user_id', '=', alice.id).orderBy('id').execute();
  assert.deepEqual(
    ledger.map((entry) => [entry.kind, Number(entry.used_delta), Number(entry.reserved_delta)]),
    [['reserve', 0, bytes.length], ['commit', bytes.length, -bytes.length]],
  );
  assert.equal((await ctx.db.selectFrom('blobs').select('id').execute()).length, 1);
});

test('客户端没有重试时，恢复任务也能把停在 completing 的会话推进下去', async () => {
  const bytes = deterministicBytes(PART + 1, 51);
  const created = await a.expect(201, 'POST', `/releases/${releaseId}/uploads`, { body: { path: 'm.gguf', sizeBytes: bytes.length } });
  const parts = await putParts(a, created.upload.id, created.upload, bytes);
  fault.loseCompleteResponse = true;
  await a.expect(503, 'POST', `/uploads/${created.upload.id}/complete`, { body: { sha256: sha256Of(bytes), parts } });
  fault.loseCompleteResponse = false;

  const recovered = await finishCompleting(ctx, created.upload.id);
  assert.equal(recovered.kind, 'verifying');
  // 再执行一次没有副作用。
  assert.equal((await finishCompleting(ctx, created.upload.id)).kind, 'unchanged');
  assert.equal((await ctx.db.selectFrom('outbox').select('id').where('topic', '=', 'upload.completed').execute()).length, 1);
});

test('分片在存储侧丢失（例如被生命周期规则清掉）：会话失败并释放预留', async () => {
  const bytes = deterministicBytes(PART + 1, 61);
  const created = await a.expect(201, 'POST', `/releases/${releaseId}/uploads`, { body: { path: 'm.gguf', sizeBytes: bytes.length } });
  const parts = await putParts(a, created.upload.id, created.upload, bytes, [1]);
  const row = await ctx.db.selectFrom('uploads').selectAll().where('id', '=', created.upload.id).executeTakeFirstOrThrow();
  await ctx.store!.abortMultipartUpload(row.object_key, row.provider_upload_id);

  const lost = await a.expect(202, 'POST', `/uploads/${created.upload.id}/complete`, { body: { sha256: sha256Of(bytes), parts } });
  assert.equal(lost.status, 'failed');
  assert.equal(lost.failure.code, 'upload_lost');
  const release = await a.expect(200, 'GET', `/releases/${releaseId}`);
  assert.equal(release.files[0].state, 'failed');
  assert.equal(release.files[0].failure.code, 'upload_lost');
  // 清理之后预留归还。
  assert.equal(await cleanupUpload(ctx, created.upload.id), 'cleaned');
  assert.equal(await cleanupUpload(ctx, created.upload.id), 'already_clean');
  const quota = await quotaOf(a);
  assert.deepEqual([quota.usedBytes, quota.reservedBytes, quota.activeUploads], [0, 0, 0]);

  // 还在上传阶段就丢了：读取会话时发现并标记失败。
  const second = await a.expect(201, 'POST', `/releases/${releaseId}/uploads`, { body: { path: 'n.gguf', sizeBytes: 100 } });
  const secondRow = await ctx.db.selectFrom('uploads').selectAll().where('id', '=', second.upload.id).executeTakeFirstOrThrow();
  await ctx.store!.abortMultipartUpload(secondRow.object_key, secondRow.provider_upload_id);
  const seen = await a.expect(200, 'GET', `/uploads/${second.upload.id}`);
  assert.equal(seen.status, 'failed');
  assert.equal(seen.failure.code, 'upload_lost');
  // 失败的会话不能再签片或完成。
  assert.equal((await a.expect(409, 'POST', `/uploads/${second.upload.id}/parts/sign`, { body: { partNumbers: [1] } })).error.code, 'upload_not_active');
});

test('校验不通过：摘要不符、大小不符、可疑内容', async () => {
  await ctx.db.updateTable('quotas').set({ max_concurrent_uploads: 5 }).where('user_id', '=', alice.id).execute();
  const good = deterministicBytes(4096, 71);

  // 1. 客户端声明的摘要与服务端算出来的不一样。
  const declared = await a.expect(201, 'POST', `/releases/${releaseId}/uploads`, { body: { path: 'declared.gguf', sizeBytes: good.length, sha256: 'e'.repeat(64) } });
  const parts = await putParts(a, declared.upload.id, declared.upload, good);
  await a.expect(202, 'POST', `/uploads/${declared.upload.id}/complete`, { body: { sha256: 'e'.repeat(64), parts } });
  assert.equal(await verifyAsWorker(ctx, declared.upload.id, good), 'failed');

  // 2. 校验任务读到的大小与声明不一致。
  const sized = await uploadBytes(a, releaseId, 'sized.gguf', good);
  assert.equal(await finalizeVerification(ctx, sized.session.id, { ok: true, sha256: sized.sha256, sizeBytes: good.length - 1, inspection: {} }), 'failed');

  // 3. 文件结构破损。
  const broken = await uploadBytes(a, releaseId, 'broken.gguf', good);
  assert.equal(
    await finalizeVerification(ctx, broken.session.id, { ok: false, kind: 'failed', code: 'invalid_gguf', message: '文件头不是 GGUF。' }),
    'failed',
  );

  // 4. 可疑内容：隔离并留下审计记录。
  const suspicious = await uploadBytes(a, releaseId, 'suspicious.gguf', good);
  assert.equal(
    await finalizeVerification(ctx, suspicious.session.id, {
      ok: false,
      kind: 'quarantined',
      code: 'executable_content',
      message: '文件内容是可执行程序，不是模型权重。',
      sha256: suspicious.sha256,
    }),
    'quarantined',
  );
  // 重复写入结果不会改变什么。
  assert.equal(await verifyAsWorker(ctx, suspicious.session.id, good), 'skipped');

  const release = await a.expect(200, 'GET', `/releases/${releaseId}`);
  const byPath = Object.fromEntries(release.files.map((file: any) => [file.path, file]));
  assert.equal(byPath['declared.gguf'].state, 'failed');
  assert.equal(byPath['declared.gguf'].failure.code, 'sha256_mismatch');
  assert.equal(byPath['sized.gguf'].failure.code, 'size_mismatch');
  assert.equal(byPath['broken.gguf'].failure.code, 'invalid_gguf');
  assert.equal(byPath['suspicious.gguf'].state, 'quarantined');
  assert.equal(byPath['suspicious.gguf'].failure.code, 'executable_content');
  assert.ok(release.files.every((file: any) => file.sha256 === null));

  const quarantine = await ctx.db.selectFrom('audit_events').selectAll().where('action', '=', 'file.quarantine').execute();
  assert.equal(quarantine.length, 1);
  assert.equal(quarantine[0]!.actor_kind, 'system');

  // 没有任何内容成为正式文件；清理之后对象和预留都没有了。
  assert.equal((await ctx.db.selectFrom('blobs').select('id').execute()).length, 0);
  for (const id of [declared.upload.id, sized.session.id, broken.session.id, suspicious.session.id]) {
    assert.equal(await cleanupUpload(ctx, id), 'cleaned');
  }
  assert.equal((await ctx.store!.listObjects({ prefix: ctx.store!.objectKey(`repos/${repoId}/`) })).objects.length, 0);
  const quota = await quotaOf(a);
  assert.deepEqual([quota.usedBytes, quota.reservedBytes], [0, 0]);

  // 校验没过的文件没有下载授权，也不能发布。
  const grant = await a.request('GET', `/releases/${releaseId}/files/${byPath['broken.gguf'].id}/download`);
  assert.equal(grant.status, 409);
  const publish = await a.expect(422, 'POST', `/releases/${releaseId}/publish`, { body: {} });
  assert.ok(publish.error.details.problems.some((problem: { code: string }) => problem.code === 'files_not_ready'));

  // 移除失败的条目后可以用同一路径重新上传。
  await a.expect(204, 'DELETE', `/releases/${releaseId}/files/${byPath['broken.gguf'].id}`);
  await addReadyFile(ctx, a, releaseId, 'broken.gguf', good);
});

test('同一仓库里相同内容只存一份、只计一次配额', async () => {
  const bytes = deterministicBytes(PART + 99, 81);
  const first = await addReadyFile(ctx, a, releaseId, 'model.gguf', bytes);
  // 换个路径再传一遍相同的内容：校验后发现重复，引用已有的那一份。
  const second = await uploadBytes(a, releaseId, 'copy/model.gguf', bytes);
  assert.equal(await verifyAsWorker(ctx, second.session.id, bytes), 'deduplicated');
  assert.equal(await cleanupUpload(ctx, second.session.id), 'cleaned');

  const blobs = await ctx.db.selectFrom('blobs').select(['id', 'object_key']).where('repo_id', '=', repoId).execute();
  assert.equal(blobs.length, 1);
  const objects = await ctx.store!.listObjects({ prefix: ctx.store!.objectKey(`repos/${repoId}/`) });
  assert.deepEqual(objects.objects.map((object) => object.key), [blobs[0]!.object_key]);
  let quota = await quotaOf(a);
  assert.deepEqual([quota.usedBytes, quota.reservedBytes], [bytes.length, 0]);

  // 已知摘要时连传都不用传。
  const reused = await a.expect(200, 'POST', `/releases/${releaseId}/uploads`, {
    body: { path: 'third/model.gguf', sizeBytes: bytes.length, sha256: first.sha256 },
  });
  assert.equal(reused.reused, true);
  assert.equal(reused.upload, null);
  assert.equal(reused.file.state, 'ready');
  assert.equal(reused.file.sha256, first.sha256);
  quota = await quotaOf(a);
  assert.deepEqual([quota.usedBytes, quota.reservedBytes], [bytes.length, 0]);
  assert.equal(await pendingMultipart(), 0);

  // 别人的仓库里即使有相同内容也不共用（跨租户隔离）：照常上传，各计各的。
  const other = await createRepoWithDraft(b, { name: 'weights' });
  const theirs = await b.expect(201, 'POST', `/releases/${other.release.id}/uploads`, {
    body: { path: 'model.gguf', sizeBytes: bytes.length, sha256: first.sha256 },
  });
  assert.equal(theirs.reused, false);
  await b.expect(204, 'DELETE', `/uploads/${theirs.upload.id}`);

  // 移除其中两个引用：内容仍被第三个引用着，配额不变，对象还在。
  const release = await a.expect(200, 'GET', `/releases/${releaseId}`);
  for (const file of release.files.slice(0, 2)) await a.expect(204, 'DELETE', `/releases/${releaseId}/files/${file.id}`);
  quota = await quotaOf(a);
  assert.equal(quota.usedBytes, bytes.length);
  assert.ok(await ctx.store!.headObject(blobs[0]!.object_key));
  // 移除最后一个引用：配额立即释放，内容进入回收期（对象暂时保留）。
  const rest = await a.expect(200, 'GET', `/releases/${releaseId}`);
  await a.expect(204, 'DELETE', `/releases/${releaseId}/files/${rest.files[0].id}`);
  quota = await quotaOf(a);
  assert.equal(quota.usedBytes, 0);
  const orphan = await ctx.db.selectFrom('blobs').select(['orphaned_at', 'purge_after']).where('id', '=', blobs[0]!.id).executeTakeFirstOrThrow();
  assert.ok(orphan.orphaned_at && orphan.purge_after);
  assert.ok(await ctx.store!.headObject(blobs[0]!.object_key));
  // 回收期内的内容不会被重新引用：再传相同内容会得到新的一份。
  const fresh = await a.expect(201, 'POST', `/releases/${releaseId}/uploads`, {
    body: { path: 'model.gguf', sizeBytes: bytes.length, sha256: first.sha256 },
  });
  assert.equal(fresh.reused, false);
});

test('取消上传：清除分片、移除条目、归还预留；重复取消没有副作用', async () => {
  const bytes = deterministicBytes(2 * PART, 91);
  const created = await a.expect(201, 'POST', `/releases/${releaseId}/uploads`, { body: { path: 'm.gguf', sizeBytes: bytes.length } });
  await putParts(a, created.upload.id, created.upload, bytes, [1]);
  assert.equal(await pendingMultipart(), 1);

  await a.expect(204, 'DELETE', `/uploads/${created.upload.id}`);
  await a.expect(204, 'DELETE', `/uploads/${created.upload.id}`);
  assert.equal(await pendingMultipart(), 0);
  assert.deepEqual(await fileStates(), {});
  const quota = await quotaOf(a);
  assert.deepEqual([quota.usedBytes, quota.reservedBytes, quota.activeUploads], [0, 0, 0]);
  assert.equal((await a.expect(200, 'GET', `/uploads/${created.upload.id}`)).status, 'aborted');
  assert.equal((await a.expect(409, 'POST', `/uploads/${created.upload.id}/parts/sign`, { body: { partNumbers: [2] } })).error.code, 'upload_not_active');
  // 账本：预留和释放各一笔，净额为零。
  const ledger = await ctx.db.selectFrom('quota_ledger').select(['kind', 'reserved_delta']).where('user_id', '=', alice.id).orderBy('id').execute();
  assert.deepEqual(ledger.map((row) => [row.kind, Number(row.reserved_delta)]), [['reserve', bytes.length], ['release', -bytes.length]]);

  // 校验中的文件也可以取消；已经通过校验的要在草稿里移除。
  const verifying = await uploadBytes(a, releaseId, 'v.gguf', deterministicBytes(100, 92));
  await a.expect(204, 'DELETE', `/uploads/${verifying.session.id}`);
  assert.equal(await verifyAsWorker(ctx, verifying.session.id, deterministicBytes(100, 92)), 'skipped');
  const ready = await addReadyFile(ctx, a, releaseId, 'r.gguf', deterministicBytes(100, 93));
  assert.equal((await a.expect(409, 'DELETE', `/uploads/${ready.uploadId}`)).error.code, 'upload_verified');
  assert.equal((await quotaOf(a)).usedBytes, 100);
});

test('校验期间文件被移除：结果作废，内容不会成为孤儿', async () => {
  const bytes = deterministicBytes(500, 95);
  const pending = await uploadBytes(a, releaseId, 'm.gguf', bytes);
  await a.expect(204, 'DELETE', `/releases/${releaseId}/files/${pending.created.file.id}`);
  assert.equal(await verifyAsWorker(ctx, pending.session.id, bytes), 'skipped');
  assert.equal(await cleanupUpload(ctx, pending.session.id), 'cleaned');
  assert.equal((await ctx.db.selectFrom('blobs').select('id').execute()).length, 0);
  assert.equal((await ctx.store!.listObjects({ prefix: ctx.store!.objectKey(`repos/${repoId}/`) })).objects.length, 0);
  assert.deepEqual([(await quotaOf(a)).usedBytes, (await quotaOf(a)).reservedBytes], [0, 0]);
});

test('会话过期：有活动就顺延，超期后自动中止并归还配额', async () => {
  const bytes = deterministicBytes(PART + 5, 97);
  const created = await a.expect(201, 'POST', `/releases/${releaseId}/uploads`, { body: { path: 'm.gguf', sizeBytes: bytes.length } });
  const firstExpiry = Date.parse(created.upload.expiresAt);
  await putParts(a, created.upload.id, created.upload, bytes, [1]);

  // 5 分钟后还在传：签名时顺延期限。
  clock.offsetMs = 5 * 60_000;
  await a.expect(200, 'POST', `/uploads/${created.upload.id}/parts/sign`, { body: { partNumbers: [2] } });
  const extended = Date.parse((await a.expect(200, 'GET', `/uploads/${created.upload.id}`)).expiresAt);
  assert.ok(extended >= firstExpiry + 4 * 60_000, '期限应当顺延');
  assert.equal(await expireUploads(ctx), 0);

  // 之后再没有动静，超过期限。
  clock.offsetMs = 5 * 60_000 + 601_000;
  const late = await a.expect(409, 'POST', `/uploads/${created.upload.id}/parts/sign`, { body: { partNumbers: [2] } });
  assert.equal(late.error.code, 'upload_expired');
  assert.equal((await a.expect(409, 'POST', `/uploads/${created.upload.id}/complete`, { body: { sha256: sha256Of(bytes), parts: [] } })).error.code, 'upload_expired');
  assert.equal(await expireUploads(ctx), 1);
  assert.equal(await expireUploads(ctx), 0);
  const session = await a.expect(200, 'GET', `/uploads/${created.upload.id}`);
  assert.equal(session.status, 'expired');
  assert.equal(session.failure.code, 'upload_expired');
  assert.equal((await fileStates())['m.gguf'], 'failed');

  assert.equal(await cleanupUpload(ctx, created.upload.id), 'cleaned');
  assert.equal(await pendingMultipart(), 0);
  const quota = await quotaOf(a);
  assert.deepEqual([quota.usedBytes, quota.reservedBytes, quota.activeUploads], [0, 0, 0]);
});

test('暂停上传：新的声明被拒绝并给出原因，已有下载不受影响', async () => {
  const bytes = deterministicBytes(300, 99);
  const file = await addReadyFile(ctx, a, releaseId, 'm.gguf', bytes);
  await setFlag(ctx.db, FLAG_UPLOADS_PAUSED, { paused: true, reason: '本月存储预算已用完。', since: new Date().toISOString() }, ctx.now());
  const paused = await a.request('POST', `/releases/${releaseId}/uploads`, { body: { path: 'n.gguf', sizeBytes: 10 } });
  assert.equal(paused.status, 503);
  assert.equal(paused.body.error.code, 'uploads_paused');
  assert.match(paused.body.error.message, /本月存储预算已用完/);
  assert.ok(paused.headers.get('retry-after'));
  assert.equal((await api.expect(200, 'GET', '/meta')).features.uploadsPaused, true);
  assert.equal(await pendingMultipart(), 0);
  assert.ok(file.fileId);
  await setFlag(ctx.db, FLAG_UPLOADS_PAUSED, { paused: false, reason: '', since: new Date().toISOString() }, ctx.now());
  await a.expect(201, 'POST', `/releases/${releaseId}/uploads`, { body: { path: 'n.gguf', sizeBytes: 10 } });
});

test('被冻结的账号不能上传', async () => {
  const created = await a.expect(201, 'POST', `/releases/${releaseId}/uploads`, { body: { path: 'm.gguf', sizeBytes: 10 } });
  await ctx.db.updateTable('users').set({ account_state: 'frozen', frozen_reason: '测试' }).where('id', '=', alice.id).execute();
  for (const [method, path, body] of [
    ['POST', `/releases/${releaseId}/uploads`, { path: 'n.gguf', sizeBytes: 10 }],
    ['POST', `/uploads/${created.upload.id}/parts/sign`, { partNumbers: [1] }],
    ['POST', `/uploads/${created.upload.id}/complete`, { sha256: 'a'.repeat(64), parts: [] }],
  ] as const) {
    const response = await a.expect(403, method, path, { body });
    assert.equal(response.error.code, 'account_frozen');
  }
  // 取消和查看仍然可以。
  await a.expect(200, 'GET', `/uploads/${created.upload.id}`);
  await a.expect(204, 'DELETE', `/uploads/${created.upload.id}`);
});
