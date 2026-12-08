/**
 * 运行计数：接口请求数与服务端错误数、浏览器上报的分片上传次数，以及它们在运行指标里的样子。
 */
import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import type { AppContext } from '../src/context';
import type { Db } from '../src/db/connection';
import { FLAG_UPLOADS_PAUSED, setFlag } from '../src/domain/flags';
import { collectOpsStats } from '../src/domain/stats';
import { METRIC_FLUSH_INTERVAL_MS, MetricsRecorder, isServerError, metricBucket, ratio, readMetricTotals } from '../src/domain/metrics';
import { StorageError, type ObjectStore } from '../src/storage/s3';
import {
  createRepoWithDraft,
  createTestContext,
  createUser,
  deterministicBytes,
  putParts,
  resetDatabase,
  sha256Of,
  testClient,
  type TestClient,
} from '../src/testing/index';

let ctx: AppContext;
let api: TestClient;
let a: TestClient;
let admin: TestClient;
let releaseId: string;

/** 计数器自身的用例用固定时刻（一格的正中间）；走接口的用例用真实时间，因为签名地址有时效。 */
const BASE = Date.UTC(2026, 11, 8, 3, 2, 30);
/** 可以调快的时钟：只在不再访问对象存储之后往前拨。 */
const clock = { offsetMs: 0 };
const fault = { storageDown: false };
const MINUTE = 60_000;

const counters = async () =>
  Object.fromEntries(
    (await ctx.db.selectFrom('metric_counters').select(['name', 'hits', 'bucket_start']).orderBy('bucket_start').execute()).map((row) => [
      `${row.name}@${row.bucket_start.toISOString().slice(11, 16)}`,
      Number(row.hits),
    ]),
  );
const flush = () => ctx.metrics.flush(ctx.db, ctx.now(), { force: true });
/** 近一小时的合计（按名字）。走接口的用例可能跨过格子边界，所以不看具体落在哪一格。 */
const recentTotals = async () => {
  await flush();
  const totals = await readMetricTotals(ctx.db, new Date(ctx.now().getTime() - 60 * MINUTE));
  return { requests: totals['api.requests'], serverErrors: totals['api.server_errors'] };
};

before(async () => {
  ctx = await createTestContext({}, { now: () => new Date(Date.now() + clock.offsetMs) });
  const real = ctx.store!;
  (ctx as { store: ObjectStore }).store = new Proxy(real, {
    get(target, property, receiver) {
      if (property === 'completeMultipartUpload') {
        return async (...args: Parameters<ObjectStore['completeMultipartUpload']>) => {
          if (fault.storageDown) throw new StorageError(0, 'NetworkError', '模拟：对象存储没有答复');
          return target.completeMultipartUpload(...args);
        };
      }
      const value = Reflect.get(target, property, receiver);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
  api = testClient(ctx);
});
beforeEach(async () => {
  clock.offsetMs = 0;
  fault.storageDown = false;
  // 上一个用例留在进程里的计数先写掉，再清空表。
  await flush();
  await resetDatabase(ctx.db);
  const alice = await createUser(ctx, 'alice');
  const root = await createUser(ctx, 'root', { role: 'admin' });
  a = api.as(alice.cookie);
  admin = api.as(root.cookie);
  releaseId = (await createRepoWithDraft(a, { name: 'weights' })).release.id;
  await flush();
  await ctx.db.deleteFrom('metric_counters').execute();
});
after(async () => ctx.close());

test('哪些答复算服务端出错', () => {
  assert.equal(isServerError(200, undefined), false);
  assert.equal(isServerError(404, 'not_found'), false);
  assert.equal(isServerError(429, 'rate_limited'), false);
  assert.equal(isServerError(500, 'internal_error'), true);
  assert.equal(isServerError(502, 'auth_provider_error'), true);
  assert.equal(isServerError(503, 'database_unavailable'), true);
  assert.equal(isServerError(503, 'storage_unavailable'), true);
  assert.equal(isServerError(503, undefined), true, '没有错误码的 5xx 也算');
  // 主动停用或尚未接入：不是故障。
  assert.equal(isServerError(503, 'uploads_paused'), false);
  assert.equal(isServerError(503, 'storage_not_configured'), false);
  assert.equal(isServerError(503, 'database_not_configured'), false);
});

test('比例：分母为 0 时没有意义；分子不会超过分母', () => {
  assert.equal(ratio(0, 0), null);
  assert.equal(ratio(1, 3), 0.3333);
  assert.equal(ratio(5, 4), 1);
  assert.equal(ratio(0, 10), 0);
});

test('计数按发生的时间归格；写入有最小间隔；写入失败时不丢', async () => {
  const recorder = new MetricsRecorder();
  const t0 = new Date(BASE);
  recorder.add('api.requests', t0, 3);
  recorder.add('api.server_errors', t0);
  recorder.add('api.requests', t0, 0);
  recorder.add('api.requests', t0, -5);
  recorder.add('api.requests', t0, Number.NaN);
  assert.deepEqual(recorder.snapshot(), { 'api.requests': 3, 'api.server_errors': 1 });

  assert.equal(await recorder.flush(ctx.db, t0), true, '第一次立即写入');
  assert.equal(recorder.size, 0);
  recorder.add('api.requests', new Date(BASE + 1000));
  assert.equal(await recorder.flush(ctx.db, new Date(BASE + 1000)), false, '间隔不到，先攒着');
  assert.equal(recorder.size, 1);
  // 六分钟后才有下一次写入：攒着的那一次仍然记在它发生的那一格里。
  const later = new Date(BASE + 6 * MINUTE);
  recorder.add('api.requests', later, 2);
  assert.ok(later.getTime() - t0.getTime() > METRIC_FLUSH_INTERVAL_MS);
  assert.equal(await recorder.flush(ctx.db, later), true);
  assert.deepEqual(await counters(), { 'api.requests@03:00': 4, 'api.server_errors@03:00': 1, 'api.requests@03:05': 2 });
  assert.equal(metricBucket(t0).toISOString(), '2026-12-08T03:00:00.000Z');

  // 数据库写不进去：计数留在进程里，下次写入时补上。
  const broken = new Proxy(ctx.db, {
    get(target, property) {
      if (property === 'insertInto') {
        return () => {
          throw Object.assign(new Error('Connection terminated unexpectedly'), { code: 'ECONNRESET' });
        };
      }
      const value = Reflect.get(target, property, target);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  }) as Db;
  recorder.add('api.server_errors', later, 7);
  await assert.rejects(recorder.flush(broken, later, { force: true }));
  assert.deepEqual(recorder.snapshot(), { 'api.server_errors': 7 });
  assert.equal(await recorder.flush(ctx.db, later, { force: true }), true);
  assert.equal((await counters())['api.server_errors@03:05'], 7);
  assert.equal(await recorder.flush(ctx.db, later, { force: true }), false, '没有新的计数就不写');
});

test('每个请求计一次；只有服务端出错才算错误，主动暂停、请求方的错误和探活都不算', async () => {
  await api.expect(200, 'GET', '/meta');
  await api.expect(200, 'GET', '/repos');
  await api.expect(404, 'GET', '/repos/nobody/nothing');
  await api.expect(401, 'GET', '/me');
  // 探活不计入。
  const app = (await import('../src/http/app')).createApp(ctx);
  assert.equal((await app.fetch(new Request('http://api.test/healthz'))).status, 200);
  assert.equal((await app.fetch(new Request('http://api.test/v1/readyz'))).status, 200);
  assert.deepEqual(await recentTotals(), { requests: 4, serverErrors: 0 });

  // 主动暂停上传：503，但不是故障。
  await setFlag(ctx.db, FLAG_UPLOADS_PAUSED, { paused: true, reason: '维护中。', since: ctx.now().toISOString() }, ctx.now());
  const paused = await a.request('POST', `/releases/${releaseId}/uploads`, { body: { path: 'm.gguf', sizeBytes: 10 } });
  assert.equal(paused.body.error.code, 'uploads_paused');
  await setFlag(ctx.db, FLAG_UPLOADS_PAUSED, { paused: false, reason: '', since: ctx.now().toISOString() }, ctx.now());
  assert.deepEqual(await recentTotals(), { requests: 5, serverErrors: 0 });

  // 对象存储没有答复：503，算服务端出错。
  const bytes = deterministicBytes(2048, 7);
  const created = await a.expect(201, 'POST', `/releases/${releaseId}/uploads`, { body: { path: 'm.gguf', sizeBytes: bytes.length } });
  const parts = await putParts(a, created.upload.id, created.upload, bytes);
  fault.storageDown = true;
  const failed = await a.request('POST', `/uploads/${created.upload.id}/complete`, { body: { sha256: sha256Of(bytes), parts } });
  assert.equal(failed.status, 503);
  assert.equal(failed.body.error.code, 'storage_unavailable');
  fault.storageDown = false;
  await a.expect(202, 'POST', `/uploads/${created.upload.id}/complete`, { body: { sha256: sha256Of(bytes), parts } });

  // 读运行指标时，进程里还没写入的计数会先写进去。
  const stats = await admin.expect(200, 'GET', '/admin/stats');
  assert.deepEqual(stats.api.recent, { windowMinutes: 15, requests: 9, serverErrors: 1, errorRate: 0.1111 });
  assert.deepEqual(stats.api.last24h, { requests: 9, serverErrors: 1, errorRate: 0.1111 });

  // 一个多小时以后：近一段时间里没有请求（这一次读指标要到答复之后才计入），24 小时的合计还在。
  clock.offsetMs = 70 * MINUTE;
  const later = await admin.expect(200, 'GET', '/admin/stats');
  assert.deepEqual(later.api.recent, { windowMinutes: 15, requests: 0, serverErrors: 0, errorRate: null });
  assert.deepEqual(later.api.last24h, { requests: 10, serverErrors: 1, errorRate: 0.1 });
  // 一天以后（登录会话到这时已经过期，直接读统计）：只剩一小时后的那一次。
  clock.offsetMs = 25 * 60 * MINUTE;
  const nextDay = await collectOpsStats(ctx);
  assert.deepEqual(nextDay.api.last24h, { requests: 1, serverErrors: 0, errorRate: 0 });
});

test('分片统计：会话进入合并时记一次，重复提交不重复计；数字按分片数封顶', async () => {
  const bytes = deterministicBytes(4096, 11);
  const sha256 = sha256Of(bytes);
  const created = await a.expect(201, 'POST', `/releases/${releaseId}/uploads`, { body: { path: 'm.gguf', sizeBytes: bytes.length } });
  const parts = await putParts(a, created.upload.id, created.upload, bytes);

  // 不带统计的旧客户端照常工作；格式不对的统计被拒绝。
  const invalid = await a.expect(422, 'POST', `/uploads/${created.upload.id}/complete`, {
    body: { sha256, parts, partStats: { attempts: -1, failures: 0 } },
  });
  assert.equal(invalid.error.code, 'invalid_request');

  const body = { sha256, parts, partStats: { attempts: 5, failures: 2 } };
  assert.equal((await a.expect(202, 'POST', `/uploads/${created.upload.id}/complete`, { body })).status, 'verifying');
  assert.equal((await a.expect(202, 'POST', `/uploads/${created.upload.id}/complete`, { body })).status, 'verifying');
  await flush();
  const totals = await readMetricTotals(ctx.db, ctx.now());
  assert.deepEqual([totals['parts.attempts'], totals['parts.failures']], [5, 2]);

  // 离谱的数字：次数按「分片数 × 20」封顶，失败数不超过次数。
  const second = await a.expect(201, 'POST', `/releases/${releaseId}/uploads`, { body: { path: 'n.gguf', sizeBytes: bytes.length } });
  const secondParts = await putParts(a, second.upload.id, second.upload, bytes);
  assert.equal(second.upload.partCount, 1);
  await a.expect(202, 'POST', `/uploads/${second.upload.id}/complete`, {
    body: { sha256, parts: secondParts, partStats: { attempts: 9_000_000, failures: 10_000_000 } },
  });
  const stats = await admin.expect(200, 'GET', '/admin/stats');
  assert.equal(stats.uploads.partAttemptsLast24h, 25);
  assert.equal(stats.uploads.partFailuresLast24h, 22);
  assert.equal(stats.uploads.partFailureRate, 0.88);
});

test('还没有任何上报时，分片失败率为空而不是 0', async () => {
  const stats = await admin.expect(200, 'GET', '/admin/stats');
  assert.equal(stats.uploads.partAttemptsLast24h, 0);
  assert.equal(stats.uploads.partFailuresLast24h, 0);
  assert.equal(stats.uploads.partFailureRate, null);
});
