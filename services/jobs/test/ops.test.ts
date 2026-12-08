/**
 * 运行保障：预算与容量触线后的暂停与恢复、积压告警、按保留期清理，
 * 以及 drain 在暂停、时间预算、文件大小限制、退出信号下的行为。
 */
import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';
import { after, before, beforeEach, test } from 'node:test';
import { FLAG_UPLOADS_PAUSED, emit, getFlag, inTransaction, newId, setFlag, type AppContext, type UploadsPausedFlag } from '@damox/api';
import { addReadyFile, createRepoWithDraft, createUser, resetDatabase, testClient, type TestClient } from '@damox/api/testing';
import { MIB } from '@damox/contracts';
import { drainOnce } from '../src/drain';
import { setJobsPaused } from '../src/flags';
import { Interrupted, type JobDefinition } from '../src/handlers/index';
import { RETENTION_DAYS, maintenance } from '../src/handlers/maintenance';
import { watch } from '../src/handlers/watch';
import { buildGguf } from '../src/inspect/testing';
import { enqueue } from '../src/queue';
import { SCHEDULE } from '../src/scheduler';
import { createHarness, emptyPrefix, type Harness } from './helpers';

let h: Harness;
let ctx: AppContext;
let a: TestClient;
let releaseId: string;
let repoId: string;

const DAY = 24 * 3600_000;
const today = () => ctx.now().toISOString().slice(0, 10);
const limits = () => ctx.config.limits as { monthlyBudgetUsd: number | null; storageHardCapBytes: number | null };
const pausedFlag = () => getFlag<UploadsPausedFlag>(ctx.db, FLAG_UPLOADS_PAUSED);
/** 把本月的 A 类操作次数设成给定值：每百万次 4.50 美元。 */
async function setClassAOps(hits: number): Promise<void> {
  await ctx.db.deleteFrom('storage_ops').execute();
  await ctx.db.insertInto('storage_ops').values({ day: today(), operation: 'UploadPart', op_class: 'A', hits }).execute();
}

before(async () => {
  h = await createHarness();
  ctx = h.ctx;
});
beforeEach(async () => {
  h.clock.offsetMs = 0;
  h.alerts.received.length = 0;
  h.alerts.status = 200;
  limits().monthlyBudgetUsd = null;
  limits().storageHardCapBytes = null;
  await emptyPrefix(h.realStore, h.prefix);
  await resetDatabase(ctx.db);
  const alice = await createUser(ctx, 'alice');
  a = testClient(ctx).as(alice.cookie);
  const created = await createRepoWithDraft(a, { name: 'weights' });
  repoId = created.repo.id;
  releaseId = created.release.id;
});
after(async () => h.close());

test('预算：到 80% 通知一次；到 100% 暂停新上传；回落后自动恢复', async () => {
  limits().monthlyBudgetUsd = 1;

  await setClassAOps(100_000); // 0.45 美元
  assert.deepEqual(await watch(ctx).then((r) => [r.level, r.action, r.alerts]), ['ok', 'none', []]);

  await setClassAOps(180_000); // 0.81 美元
  const warned = await watch(ctx);
  assert.equal(warned.level, 'warning');
  assert.deepEqual(warned.alerts, ['budget.warning']);
  assert.equal(h.alerts.received.at(-1)?.severity, 'warning');
  assert.equal((await watch(ctx)).alerts.length, 0, '同一个月里 80% 只通知一次');
  assert.equal(await pausedFlag(), null);

  await setClassAOps(230_000); // 1.035 美元
  const exceeded = await watch(ctx);
  assert.deepEqual([exceeded.level, exceeded.action], ['exceeded', 'paused']);
  assert.equal(h.alerts.received.at(-1)?.severity, 'critical');
  const flag = await pausedFlag();
  assert.equal(flag?.paused, true);
  assert.equal(flag?.source, 'budget');
  assert.equal((await watch(ctx)).action, 'none', '已经暂停就不再重复处理');

  // 新上传被拒绝，并说明原因；已发布内容的读取不受影响。
  const refused = await a.post(`/releases/${releaseId}/uploads`, { body: { path: 'model.gguf', sizeBytes: 1024 } });
  assert.equal(refused.status, 503);
  assert.equal(refused.body.error.code, 'uploads_paused');
  await a.expect(200, 'GET', `/releases/${releaseId}`);

  // 刚回到 100% 以下还不恢复（留出余量），低于 95% 才恢复。
  await setClassAOps(215_000); // 0.9675 美元
  assert.equal((await watch(ctx)).action, 'none');
  assert.equal((await pausedFlag())?.paused, true);
  await setClassAOps(150_000); // 0.675 美元
  const resumed = await watch(ctx);
  assert.equal(resumed.action, 'resumed');
  assert.equal((await pausedFlag())?.paused, false);
  await a.expect(201, 'POST', `/releases/${releaseId}/uploads`, { body: { path: 'model.gguf', sizeBytes: 1024 } });

  const audits = await ctx.db.selectFrom('audit_events').select('action').where('object_type', '=', 'system').orderBy('id').execute();
  assert.deepEqual(audits.map((row) => row.action), ['system.uploads_paused', 'system.uploads_resumed']);
});

test('容量硬上限：存量加预留达到上限时暂停新上传', async () => {
  const bytes = buildGguf({ name: 'Capacity' });
  await addReadyFile(ctx, a, releaseId, 'model.gguf', bytes);
  limits().storageHardCapBytes = bytes.length + 10;
  assert.equal((await watch(ctx)).level, 'warning');
  limits().storageHardCapBytes = bytes.length;
  const result = await watch(ctx);
  assert.deepEqual([result.level, result.action], ['exceeded', 'paused']);
  assert.match((await pausedFlag())?.reason ?? '', /容量/);
});

test('人工暂停的上传不会被巡检自动恢复', async () => {
  limits().monthlyBudgetUsd = 100;
  const now = ctx.now();
  await setFlag(ctx.db, FLAG_UPLOADS_PAUSED, { paused: true, reason: '维护', since: now.toISOString(), source: 'manual' }, now);
  assert.equal((await watch(ctx)).action, 'none');
  assert.equal((await pausedFlag())?.paused, true);
});

test('任务积压与死信：告警，且同一个问题不会反复刷屏', async () => {
  const now = ctx.now();
  await enqueue(ctx.db, now, { kind: 'verify_upload', runAt: new Date(now.getTime() - 40 * 60_000) });
  await ctx.db
    .insertInto('jobs')
    .values({ kind: 'cleanup_upload', payload: '{}', state: 'dead', attempts: 8, run_at: now, finished_at: now, last_error: 'x' })
    .execute();

  const first = await watch(ctx);
  assert.deepEqual(first.alerts.sort(), ['jobs.backlog', 'jobs.dead']);
  assert.equal(h.alerts.received.length, 2);
  assert.match(h.alerts.received.find((item) => item.kind === 'jobs.backlog')!.text, /积压/);
  assert.deepEqual((await watch(ctx)).alerts, [], '一小时内不重复通知');
  h.clock.offsetMs = 61 * 60_000;
  assert.deepEqual((await watch(ctx)).alerts, ['jobs.backlog']);
});

test('按保留期清理：过期的记录删除，仍在保留期内的不动', async () => {
  const now = ctx.now();
  const ago = (days: number) => new Date(now.getTime() - days * DAY);
  const user = await ctx.db.selectFrom('users').select('id').executeTakeFirstOrThrow();
  const session = (label: string, extra: { expires_at: Date; revoked_at?: Date }) => ({
    id: newId(now.getTime()),
    token_hash: `hash-${label}`,
    user_id: user.id,
    created_at: ago(60),
    last_seen_at: ago(60),
    ...extra,
  });
  await ctx.db
    .insertInto('sessions')
    .values([
      session('expired-old', { expires_at: ago(2) }),
      session('expired-fresh', { expires_at: new Date(now.getTime() - 3600_000) }),
      session('revoked-old', { expires_at: ago(-10), revoked_at: ago(31) }),
      session('revoked-fresh', { expires_at: ago(-10), revoked_at: ago(1) }),
    ])
    .execute();
  await ctx.db
    .insertInto('rate_limits')
    .values([
      { bucket: 'old', window_start: ago(3), hits: 1 },
      { bucket: 'new', window_start: now, hits: 1 },
    ])
    .execute();
  await ctx.db
    .insertInto('idempotency_keys')
    .values([
      { scope: 's', operation: 'op', key: 'old', request_hash: 'h', created_at: ago(8) },
      { scope: 's', operation: 'op', key: 'new', request_hash: 'h', created_at: ago(1) },
    ])
    .execute();
  await ctx.db
    .insertInto('auth_flows')
    .values([
      { state_hash: 'old', provider: 'p', code_verifier: 'v', nonce: 'n', return_to: '/', expires_at: ago(1) },
      { state_hash: 'new', provider: 'p', code_verifier: 'v', nonce: 'n', return_to: '/', expires_at: new Date(now.getTime() + 60_000) },
    ])
    .execute();
  const download = (created: Date) => ({
    id: newId(now.getTime()),
    repo_id: repoId,
    release_id: releaseId,
    file_id: newId(now.getTime()),
    visitor_hash: 'v',
    created_at: created,
    last_grant_at: created,
  });
  await ctx.db.insertInto('download_sessions').values([download(ago(31)), download(ago(2))]).execute();
  const report = (label: string, extra: Record<string, unknown>) => ({
    id: newId(now.getTime()),
    target_type: 'repo' as const,
    repo_id: repoId,
    category: 'other',
    details: `${label} 的举报内容，足够长`,
    tracking_hash: `track-${label}`,
    contact_email: `${label}@example.invalid`,
    ...extra,
  });
  await ctx.db
    .insertInto('reports')
    .values([
      report('closed-old', { status: 'dismissed', decided_at: ago(181) }),
      report('closed-fresh', { status: 'actioned', decided_at: ago(10) }),
      report('open-old', { status: 'open', created_at: ago(300) }),
    ])
    .execute();
  const job = (kind: string, state: 'queued' | 'succeeded' | 'dead', finished: Date | null) => ({
    kind,
    payload: '{}',
    state,
    run_at: ago(100),
    finished_at: finished,
  });
  await ctx.db
    .insertInto('jobs')
    .values([
      job('succeeded-old', 'succeeded', ago(8)),
      job('succeeded-fresh', 'succeeded', ago(1)),
      job('dead-old', 'dead', ago(91)),
      job('dead-fresh', 'dead', ago(30)),
      job('queued-old', 'queued', null),
    ])
    .execute();
  await ctx.db
    .insertInto('outbox')
    .values([
      { topic: 'x.old', payload: '{}', created_at: ago(20), dispatched_at: ago(15) },
      { topic: 'x.fresh', payload: '{}', created_at: ago(2), dispatched_at: ago(2) },
      { topic: 'x.pending', payload: '{}', created_at: ago(20) },
    ])
    .execute();
  await ctx.db
    .insertInto('storage_ops')
    .values([
      { day: ago(401).toISOString().slice(0, 10), operation: 'GetObject', op_class: 'B', hits: 1 },
      { day: today(), operation: 'GetObject', op_class: 'B', hits: 1 },
    ])
    .execute();
  await ctx.db
    .insertInto('reconciliation_runs')
    .values([{ started_at: ago(181) }, { started_at: ago(1) }])
    .execute();

  const removed = await maintenance(ctx);
  assert.deepEqual(removed, {
    sessions: 2,
    authFlows: 1,
    downloadSessions: 1,
    reportContactEmails: 1,
    rateLimits: 1,
    idempotencyKeys: 1,
    jobs: 2,
    outbox: 1,
    uploadParts: 0,
    reconciliationRuns: 1,
    storageOps: 1,
  });
  const sessions = await ctx.db.selectFrom('sessions').select('token_hash').orderBy('token_hash').execute();
  // 还有一条是测试用户自己的登录会话。
  assert.deepEqual(
    sessions.map((row) => row.token_hash).filter((hash) => hash.startsWith('hash-')),
    ['hash-expired-fresh', 'hash-revoked-fresh'],
  );
  const reports = await ctx.db.selectFrom('reports').select(['tracking_hash', 'contact_email']).orderBy('tracking_hash').execute();
  assert.deepEqual(reports, [
    { tracking_hash: 'track-closed-fresh', contact_email: 'closed-fresh@example.invalid' },
    { tracking_hash: 'track-closed-old', contact_email: null },
    { tracking_hash: 'track-open-old', contact_email: 'open-old@example.invalid' },
  ]);
  const jobs = await ctx.db.selectFrom('jobs').select('kind').orderBy('kind').execute();
  assert.deepEqual(jobs.map((row) => row.kind), ['dead-fresh', 'queued-old', 'succeeded-fresh']);
  assert.equal(RETENTION_DAYS.downloadSessions, 30);
  // 再执行一次没有可删的。
  assert.ok(Object.values(await maintenance(ctx)).every((count) => count === 0));
});

const noop: JobDefinition = { run: async () => undefined };
const demo = (run: JobDefinition['run']): Record<string, JobDefinition> => ({ demo: { run } });

test('后台处理总开关：暂停时什么都不处理，恢复后继续', async () => {
  await inTransaction(ctx.db, (tx) => emit(tx, ctx.now(), 'upload.cleanup', { uploadId: newId(Date.now()) }));
  await setJobsPaused(ctx, true, '恢复数据库后核对中');
  const paused = await drainOnce(ctx, { budgetMs: 5000 });
  assert.equal(paused.paused, true);
  assert.equal(paused.relayed + paused.ran, 0);
  assert.equal((await ctx.db.selectFrom('outbox').select('id').where('dispatched_at', 'is', null).execute()).length, 1);

  await setJobsPaused(ctx, false);
  const resumed = await drainOnce(ctx, { budgetMs: 5000, schedule: false });
  assert.equal(resumed.paused, false);
  assert.equal(resumed.relayed, 1);
});

test('定时任务每个时间段只排一次，多个执行者同时调用也一样', async () => {
  const definitions = Object.fromEntries(SCHEDULE.map((entry) => [entry.kind, noop]));
  const [first, second] = await Promise.all([
    drainOnce(ctx, { budgetMs: 10_000, definitions }),
    drainOnce(ctx, { budgetMs: 10_000, definitions }),
  ]);
  assert.equal(first.scheduled + second.scheduled, SCHEDULE.length);
  assert.equal(first.ran + second.ran, SCHEDULE.length);
  assert.equal((await drainOnce(ctx, { budgetMs: 10_000, definitions })).scheduled, 0);
  const jobs = await ctx.db.selectFrom('jobs').select(['kind', 'state', 'dedupe_key']).execute();
  assert.equal(jobs.length, SCHEDULE.length);
  assert.ok(jobs.every((job) => job.state === 'succeeded' && job.dedupe_key?.startsWith(`cron:${job.kind}:`)));
});

test('无服务器环境只处理处理得了的文件：太大的任务留在队列里', async () => {
  let ran = 0;
  const definitions = demo(async () => {
    ran += 1;
  });
  await enqueue(ctx.db, ctx.now(), { kind: 'demo', sizeHint: 10 * MIB });

  const limited = await drainOnce(ctx, { budgetMs: 5000, schedule: false, maxSizeHint: MIB, definitions });
  assert.deepEqual([limited.ran, limited.backlog], [0, 1]);
  // 没有显式上限时，按剩余时间估算：2 秒、每秒 1 MiB，处理不了 10 MiB。
  const slow = await drainOnce(ctx, { budgetMs: 2000, schedule: false, assumedBytesPerSecond: MIB, definitions });
  assert.deepEqual([slow.ran, slow.backlog], [0, 1]);
  assert.equal(ran, 0);
  const job = await ctx.db.selectFrom('jobs').select(['attempts', 'state']).executeTakeFirstOrThrow();
  assert.deepEqual(job, { attempts: 0, state: 'queued' }, '没领取的任务不消耗尝试次数');

  const full = await drainOnce(ctx, { budgetMs: 5000, schedule: false, definitions });
  assert.deepEqual([full.ran, full.backlog, ran], [1, 0, 1]);
});

const untilAborted: JobDefinition['run'] = async (_ctx, _payload, tools) => {
  while (!tools.signal.aborted) await sleep(20);
  throw new Interrupted();
};

test('时间预算用完：正在执行的任务停下，按失败重试（计入次数）', async () => {
  await enqueue(ctx.db, ctx.now(), { kind: 'demo' });
  const started = Date.now();
  const result = await drainOnce(ctx, { budgetMs: 1200, schedule: false, definitions: demo(untilAborted) });
  assert.ok(Date.now() - started < 3000, '应当在时间预算附近结束');
  assert.equal(result.outcomes.retry, 1);
  const job = await ctx.db.selectFrom('jobs').select(['attempts', 'state', 'last_error']).executeTakeFirstOrThrow();
  assert.equal(job.state, 'queued');
  assert.equal(job.attempts, 1);
  assert.match(job.last_error ?? '', /时间预算/);
});

test('进程退出：正在执行的任务放回队列，不计入尝试次数', async () => {
  await enqueue(ctx.db, ctx.now(), { kind: 'demo' });
  const stop = new AbortController();
  setTimeout(() => stop.abort('shutdown'), 300);
  const result = await drainOnce(ctx, { budgetMs: 20_000, schedule: false, signal: stop.signal, definitions: demo(untilAborted) });
  assert.equal(result.outcomes.released, 1);
  const job = await ctx.db.selectFrom('jobs').select(['attempts', 'state', 'locked_by']).executeTakeFirstOrThrow();
  assert.deepEqual(job, { attempts: 0, state: 'queued', locked_by: null });
});

test('没有处理器的任务种类直接进入死信并告警', async () => {
  await enqueue(ctx.db, ctx.now(), { kind: 'mystery' });
  const result = await drainOnce(ctx, { budgetMs: 5000, schedule: false });
  assert.equal(result.outcomes.dead, 1);
  const alert = h.alerts.received.find((item) => item.kind === 'job.dead');
  assert.ok(alert);
  assert.equal(alert.details.kind, 'mystery');
});

test('通知渠道暂时不可用：告警任务重试，恢复后送达', async () => {
  await inTransaction(ctx.db, (tx) =>
    emit(tx, ctx.now(), 'report.created', { reportId: newId(Date.now()), category: 'copyright', rightsHolder: true }),
  );
  h.alerts.status = 500;
  const first = await drainOnce(ctx, { budgetMs: 5000, schedule: false });
  assert.equal(first.outcomes.retry, 1);
  assert.equal(h.alerts.received.length, 0);

  h.alerts.status = 200;
  h.clock.offsetMs = 60_000;
  const second = await drainOnce(ctx, { budgetMs: 5000, schedule: false });
  assert.equal(second.outcomes.succeeded, 1);
  assert.equal(h.alerts.received.length, 1);
  assert.match(h.alerts.received[0]!.text, /权利人/);
});
