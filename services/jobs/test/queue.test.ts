/**
 * 持久队列与 outbox 转发：去重、并发领取、租约与续租、退避重试、死信、恰好一次的转发。
 */
import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import { emit, inTransaction, type AppContext } from '@damox/api';
import { resetDatabase } from '@damox/api/testing';
import {
  backoffSeconds,
  claim,
  complete,
  enqueue,
  fail,
  heartbeat,
  reclaimExpired,
  release,
  retryDead,
} from '../src/queue';
import { relayOutbox } from '../src/relay';
import { createHarness, type Harness } from './helpers';

let h: Harness;
let ctx: AppContext;

before(async () => {
  h = await createHarness();
  ctx = h.ctx;
});
beforeEach(async () => {
  h.clock.offsetMs = 0;
  await resetDatabase(ctx.db);
});
after(async () => h.close());

const jobById = (id: number) => ctx.db.selectFrom('jobs').selectAll().where('id', '=', id).executeTakeFirstOrThrow();
const claimOne = (workerId: string, extra: { maxSizeHint?: number; kinds?: string[] } = {}) =>
  claim(ctx.db, { workerId, now: ctx.now(), leaseSeconds: 60, ...extra });

test('同一个去重键只会入队一次', async () => {
  assert.equal(await enqueue(ctx.db, ctx.now(), { kind: 'demo', dedupeKey: 'k1' }), true);
  assert.equal(await enqueue(ctx.db, ctx.now(), { kind: 'demo', dedupeKey: 'k1' }), false);
  assert.equal(await enqueue(ctx.db, ctx.now(), { kind: 'demo' }), true);
  assert.equal(await enqueue(ctx.db, ctx.now(), { kind: 'demo' }), true);
  const rows = await ctx.db.selectFrom('jobs').select('id').execute();
  assert.equal(rows.length, 3);
});

test('并发领取：每个任务恰好被一个执行者拿到', async () => {
  for (let i = 0; i < 12; i += 1) await enqueue(ctx.db, ctx.now(), { kind: 'demo', payload: { i } });
  const claimed = await Promise.all(Array.from({ length: 30 }, (_, i) => claimOne(`w${i}`)));
  const ids = claimed.filter((job) => job !== null).map((job) => job!.id);
  assert.equal(ids.length, 12);
  assert.equal(new Set(ids).size, 12, '不应有任务被领取两次');
  assert.equal(await claimOne('late'), null);
});

test('按到期时间领取：没到时间的不领；可以按大小和种类筛选', async () => {
  const now = ctx.now();
  await enqueue(ctx.db, now, { kind: 'later', runAt: new Date(now.getTime() + 60_000) });
  await enqueue(ctx.db, now, { kind: 'big', sizeHint: 5_000_000 });
  await enqueue(ctx.db, now, { kind: 'small', sizeHint: 10 });

  assert.equal((await claimOne('w', { kinds: ['nothing'] })) === null, true);
  const small = await claimOne('w', { maxSizeHint: 1000 });
  assert.equal(small?.kind, 'small');
  assert.equal(await claimOne('w', { maxSizeHint: 1000 }), null, '大任务留给能处理它的执行者');
  const big = await claimOne('w');
  assert.equal(big?.kind, 'big');
  assert.equal(await claimOne('w'), null, '未到期的任务不领');

  h.clock.offsetMs = 61_000;
  assert.equal((await claimOne('w'))?.kind, 'later');
});

test('失败后按退避重新排队，次数用尽进入死信；明知无用的错误直接进入死信', async () => {
  await enqueue(ctx.db, ctx.now(), { kind: 'flaky', maxAttempts: 3 });
  let job = (await claimOne('w'))!;
  assert.equal(job.attempts, 1);
  assert.equal(await fail(ctx.db, job, 'w', ctx.now(), new Error('第一次失败')), 'retry');
  let row = await jobById(job.id);
  assert.equal(row.state, 'queued');
  assert.match(row.last_error ?? '', /第一次失败/);
  const delayMs = row.run_at.getTime() - ctx.now().getTime();
  assert.ok(delayMs > 5_000 && delayMs < 25_000, `第一次重试应在 15 秒左右之后，实际 ${delayMs} 毫秒`);
  assert.equal(await claimOne('w'), null, '退避期间不会被领取');

  h.clock.offsetMs += 30_000;
  job = (await claimOne('w'))!;
  assert.equal(job.attempts, 2);
  assert.equal(await fail(ctx.db, job, 'w', ctx.now(), new Error('第二次失败')), 'retry');
  h.clock.offsetMs += 120_000;
  job = (await claimOne('w'))!;
  assert.equal(job.attempts, 3);
  assert.equal(await fail(ctx.db, job, 'w', ctx.now(), new Error('第三次失败')), 'dead');
  row = await jobById(job.id);
  assert.equal(row.state, 'dead');
  assert.ok(row.finished_at);

  await enqueue(ctx.db, ctx.now(), { kind: 'hopeless' });
  const hopeless = (await claimOne('w'))!;
  assert.equal(await fail(ctx.db, hopeless, 'w', ctx.now(), new Error('参数不对'), { permanent: true }), 'dead');

  // 人工处理死信：放回队列，重新计数。
  assert.equal(await retryDead(ctx.db, hopeless.id, ctx.now()), true);
  assert.equal(await retryDead(ctx.db, hopeless.id, ctx.now()), false);
  const again = (await claimOne('w'))!;
  assert.equal(again.id, hopeless.id);
  assert.equal(again.attempts, 1);
});

test('退避时间：15 秒起、每次翻倍、最长一小时，带 ±25% 抖动', () => {
  assert.equal(backoffSeconds(1, () => 0.5), 15);
  assert.equal(backoffSeconds(2, () => 0.5), 30);
  assert.equal(backoffSeconds(5, () => 0.5), 240);
  assert.equal(backoffSeconds(30, () => 0.5), 3600);
  assert.equal(backoffSeconds(1, () => 0), 11);
  assert.equal(backoffSeconds(1, () => 1), 19);
});

test('租约：续租延长期限；执行者失联后任务被收回，原执行者再写结果无效', async () => {
  await enqueue(ctx.db, ctx.now(), { kind: 'long' });
  const job = (await claimOne('worker-a'))!;
  assert.equal(job.locked_by, 'worker-a');

  // 续租后，过了原来的期限也不会被收回。
  h.clock.offsetMs = 50_000;
  assert.equal(await heartbeat(ctx.db, job.id, 'worker-a', ctx.now(), 60), true);
  h.clock.offsetMs = 90_000;
  assert.deepEqual(await reclaimExpired(ctx.db, ctx.now()), { requeued: 0, dead: [] });

  // 不再续租：租约到期后收回，另一个执行者接手。
  h.clock.offsetMs = 200_000;
  const reclaimed = await reclaimExpired(ctx.db, ctx.now());
  assert.equal(reclaimed.requeued, 1);
  const second = (await claimOne('worker-b'))!;
  assert.equal(second.id, job.id);
  assert.equal(second.attempts, 2);

  // 原执行者这时才回来：续租、完成、失败都不生效。
  assert.equal(await heartbeat(ctx.db, job.id, 'worker-a', ctx.now(), 60), false);
  assert.equal(await complete(ctx.db, job.id, 'worker-a', ctx.now()), false);
  assert.equal(await fail(ctx.db, job, 'worker-a', ctx.now(), new Error('迟到的失败')), 'lost');
  assert.equal((await jobById(job.id)).locked_by, 'worker-b');
  assert.equal(await complete(ctx.db, job.id, 'worker-b', ctx.now()), true);
  assert.equal((await jobById(job.id)).state, 'succeeded');
});

test('执行者反复失联：次数用尽后进入死信', async () => {
  await enqueue(ctx.db, ctx.now(), { kind: 'crashy', maxAttempts: 2 });
  await claimOne('w1');
  h.clock.offsetMs = 100_000;
  assert.equal((await reclaimExpired(ctx.db, ctx.now())).requeued, 1);
  await claimOne('w2');
  h.clock.offsetMs = 200_000;
  const reclaimed = await reclaimExpired(ctx.db, ctx.now());
  assert.equal(reclaimed.requeued, 0);
  assert.equal(reclaimed.dead.length, 1);
  assert.equal(reclaimed.dead[0]!.kind, 'crashy');
});

test('主动放回队列不计入尝试次数', async () => {
  await enqueue(ctx.db, ctx.now(), { kind: 'graceful' });
  const job = (await claimOne('w'))!;
  await release(ctx.db, job.id, 'w', ctx.now());
  const again = (await claimOne('w2'))!;
  assert.equal(again.id, job.id);
  assert.equal(again.attempts, 1);
});

test('outbox 转发：事件变成对应的任务，每个事件只转发一次', async () => {
  const uploadId = '018f0000-0000-7000-8000-000000000001';
  await inTransaction(ctx.db, async (tx) => {
    const now = ctx.now();
    await emit(tx, now, 'upload.completed', { uploadId, sizeBytes: 4096 });
    await emit(tx, now, 'upload.cleanup', { uploadId });
    await emit(tx, now, 'blob.purge', { blobIds: ['a', 'b'] });
    await emit(tx, now, 'release.published', { releaseId: 'x' });
    await emit(tx, now, 'report.created', { reportId: 'r1', category: 'copyright', rightsHolder: true });
  });

  // 两个转发者同时工作也不会重复。
  const [first, second] = await Promise.all([relayOutbox(ctx), relayOutbox(ctx)]);
  assert.equal(first.dispatched + second.dispatched, 5);
  assert.equal(first.enqueued + second.enqueued, 4);
  assert.deepEqual(await relayOutbox(ctx), { dispatched: 0, enqueued: 0 });

  const jobs = await ctx.db.selectFrom('jobs').select(['kind', 'payload', 'dedupe_key', 'size_hint']).orderBy('id').execute();
  assert.deepEqual(jobs.map((job) => job.kind).sort(), ['alert', 'cleanup_upload', 'gc_blobs', 'verify_upload']);
  const verify = jobs.find((job) => job.kind === 'verify_upload')!;
  assert.equal(verify.dedupe_key, `verify:${uploadId}`);
  assert.equal(verify.size_hint, 4096);
  const alert = jobs.find((job) => job.kind === 'alert')!;
  assert.equal(alert.payload.severity, 'warning', '权利人的举报按更高的级别通知');
  const pending = await ctx.db.selectFrom('outbox').select('id').where('dispatched_at', 'is', null).execute();
  assert.equal(pending.length, 0);

  // 同一个上传再次发出完成事件（重放）：任务不会重复。
  await inTransaction(ctx.db, (tx) => emit(tx, ctx.now(), 'upload.completed', { uploadId, sizeBytes: 4096 }));
  assert.deepEqual(await relayOutbox(ctx), { dispatched: 1, enqueued: 0 });
});
