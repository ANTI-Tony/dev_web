/**
 * 清理、回收与对账，走真实的对象存储：
 * 过期与中止的上传、回收期与加急处置、仍被引用的内容不删、卡住的会话、每日对账。
 */
import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import { StorageError, type AppContext } from '@damox/api';
import {
  addReadyFile,
  createRepoWithDraft,
  createUser,
  deterministicBytes,
  fillCardAndPublish,
  putParts,
  resetDatabase,
  sha256Of,
  testClient,
  uploadBytes,
  type TestClient,
} from '@damox/api/testing';
import { MIB, type CreateUploadResponse, type ReleaseDetail, type UploadSession } from '@damox/contracts';
import { drainOnce } from '../src/drain';
import { recoverUploads } from '../src/handlers/cleanup';
import { gcBlobs } from '../src/handlers/gc';
import { reconcileStorage } from '../src/handlers/reconcile';
import { buildGguf } from '../src/inspect/testing';
import { createHarness, emptyPrefix, objectKeys, pendingMultipart, useStore, wrapStore, type Harness } from './helpers';

let h: Harness;
let ctx: AppContext;
let a: TestClient;
let admin: TestClient;
let repoId: string;
let releaseId: string;
let aliceId: string;

const small = buildGguf({ name: 'Lifecycle' });
const DAY = 24 * 3600_000;

before(async () => {
  h = await createHarness({ UPLOAD_SESSION_TTL_SECONDS: '600' });
  ctx = h.ctx;
});
beforeEach(async () => {
  h.clock.offsetMs = 0;
  h.alerts.received.length = 0;
  useStore(ctx, h.realStore);
  await emptyPrefix(h.realStore, h.prefix);
  await resetDatabase(ctx.db);
  const alice = await createUser(ctx, 'alice');
  const root = await createUser(ctx, 'root', { role: 'admin' });
  aliceId = alice.id;
  const api = testClient(ctx);
  a = api.as(alice.cookie);
  admin = api.as(root.cookie);
  const created = await createRepoWithDraft(a, { name: 'weights' });
  repoId = created.repo.id;
  releaseId = created.release.id;
});
after(async () => h.close());

const drain = (extra: Partial<Parameters<typeof drainOnce>[1]> = {}) =>
  drainOnce(ctx, { budgetMs: 60_000, schedule: false, ...extra });
const quota = async () => {
  const q = (await a.expect(200, 'GET', '/me')).quota as { usedBytes: number; reservedBytes: number };
  return [q.usedBytes, q.reservedBytes];
};
const blobRows = () =>
  ctx.db.selectFrom('blobs').select(['id', 'object_key', 'orphaned_at', 'purge_after', 'deleted_at']).orderBy('id').execute();
/** 发布一个带单个文件的版本，返回文件与内容记录。 */
async function publishOne(path = 'model.gguf', bytes: Uint8Array = small) {
  const { fileId } = await addReadyFile(ctx, a, releaseId, path, bytes);
  await fillCardAndPublish(a, releaseId);
  const [blob] = await blobRows();
  return { fileId, blob: blob! };
}

test('超期的上传会话：标记过期，中止分片上传，归还预留', async () => {
  const bytes = deterministicBytes(6 * MIB, 5);
  const created = await a.expect<CreateUploadResponse>(201, 'POST', `/releases/${releaseId}/uploads`, {
    body: { path: 'big.gguf', sizeBytes: bytes.length },
  });
  await putParts(a, created.upload!.id, created.upload!, bytes, [1]);
  assert.equal(await pendingMultipart(h.realStore, h.prefix), 1);
  assert.deepEqual(await quota(), [0, bytes.length]);

  // 还没到期：定时任务什么都不动。
  await drain({ schedule: true });
  assert.equal(await pendingMultipart(h.realStore, h.prefix), 1);

  h.clock.offsetMs = 11 * 60_000;
  await drain({ schedule: true });
  const upload = await ctx.db.selectFrom('uploads').select(['state', 'object_removed_at']).executeTakeFirstOrThrow();
  assert.equal(upload.state, 'expired');
  assert.ok(upload.object_removed_at);
  assert.equal(await pendingMultipart(h.realStore, h.prefix), 0, '已上传的分片应当被清除');
  assert.deepEqual(await quota(), [0, 0]);
  const file = (await a.expect<ReleaseDetail>(200, 'GET', `/releases/${releaseId}`)).files[0]!;
  assert.equal(file.state, 'failed');
  assert.equal(file.failure?.code, 'upload_expired');
});

test('客户端取消上传：分片被清除，预留归还', async () => {
  const bytes = deterministicBytes(6 * MIB, 6);
  const created = await a.expect<CreateUploadResponse>(201, 'POST', `/releases/${releaseId}/uploads`, {
    body: { path: 'big.gguf', sizeBytes: bytes.length },
  });
  await putParts(a, created.upload!.id, created.upload!, bytes, [1, 2]);
  await a.expect(204, 'DELETE', `/uploads/${created.upload!.id}`);
  await drain();
  assert.equal(await pendingMultipart(h.realStore, h.prefix), 0);
  assert.deepEqual(await objectKeys(h.realStore, h.prefix), []);
  assert.deepEqual(await quota(), [0, 0]);
});

test('删除已发布的版本：配额立即释放，对象在回收期满后才删除', async () => {
  const { blob } = await publishOne();
  assert.deepEqual(await quota(), [small.length, 0]);

  await a.expect(204, 'DELETE', `/releases/${releaseId}`);
  assert.deepEqual(await quota(), [0, 0], '引用归零后立即不再计入配额');
  const [orphaned] = await blobRows();
  assert.ok(orphaned!.orphaned_at && orphaned!.purge_after);
  assert.ok(orphaned!.purge_after!.getTime() - ctx.now().getTime() > 6.9 * DAY, '回收期应为 7 天');

  // 回收期内：对象还在。
  h.clock.offsetMs = 6 * DAY;
  assert.deepEqual(await gcBlobs(ctx), { examined: 0, deleted: 0, deletedBytes: 0, rescued: 0 });
  assert.ok(await h.realStore.headObject(blob.object_key));

  // 回收期满：再次核对引用后删除。
  h.clock.offsetMs = 7 * DAY + 60_000;
  assert.deepEqual(await gcBlobs(ctx), { examined: 1, deleted: 1, deletedBytes: small.length, rescued: 0 });
  assert.equal(await h.realStore.headObject(blob.object_key), null);
  assert.ok((await blobRows())[0]!.deleted_at);
  assert.deepEqual(await gcBlobs(ctx), { examined: 0, deleted: 0, deletedBytes: 0, rescued: 0 }, '重复执行没有副作用');
  const ledger = await ctx.db.selectFrom('quota_ledger').select('kind').where('user_id', '=', aliceId).orderBy('id').execute();
  assert.deepEqual(ledger.map((row) => row.kind), ['reserve', 'commit', 'free']);
});

test('管理员加急处置：文件立即清除，不等回收期', async () => {
  const { blob } = await publishOne();
  await admin.expect(200, 'POST', `/admin/repos/${repoId}/takedown`, {
    body: { reason: '涉嫌侵权，权利人要求立即移除', purge: true },
  });
  assert.ok(await h.realStore.headObject(blob.object_key), '对象的删除由后台任务完成');
  const result = await drain();
  assert.ok((result.outcomes.succeeded ?? 0) >= 1);
  assert.equal(await h.realStore.headObject(blob.object_key), null);
  assert.ok((await blobRows())[0]!.deleted_at);
  assert.deepEqual(await quota(), [0, 0]);
});

test('回收前发现内容仍被引用：不删除，撤销回收并告警', async () => {
  const { blob } = await publishOne();
  // 人为制造不一致：内容仍被版本引用，却被标记为到期回收。
  await ctx.db
    .updateTable('blobs')
    .set({ orphaned_at: new Date(Date.now() - 8 * DAY), purge_after: new Date(Date.now() - DAY) })
    .where('id', '=', blob.id)
    .execute();

  assert.deepEqual(await gcBlobs(ctx), { examined: 1, deleted: 0, deletedBytes: 0, rescued: 1 });
  assert.ok(await h.realStore.headObject(blob.object_key), '仍被引用的内容不能删');
  const [after] = await blobRows();
  assert.equal(after!.orphaned_at, null);
  assert.equal(after!.deleted_at, null);
  const event = await ctx.db.selectFrom('audit_events').select('action').where('action', '=', 'blob.gc_rescued').executeTakeFirst();
  assert.ok(event);
  assert.ok(h.alerts.received.some((alert) => alert.kind === 'gc.referenced_orphan' && alert.severity === 'critical'));
});

test('对象删到一半失败：下次回收接着做', async () => {
  const { blob } = await publishOne();
  await a.expect(204, 'DELETE', `/releases/${releaseId}`);
  h.clock.offsetMs = 8 * DAY;
  // 上一次回收已经写下「开始删除」，但进程在删除对象之前退出了。
  await ctx.db.updateTable('blobs').set({ deleting_at: ctx.now() }).where('id', '=', blob.id).execute();
  assert.equal((await gcBlobs(ctx)).deleted, 1);
  assert.equal(await h.realStore.headObject(blob.object_key), null);
});

test('合并之后进程退出、会话停在完成中：恢复任务把它推进到校验并完成', async () => {
  const bytes = buildGguf({ tensors: [{ name: 'w', dims: [1024, 1536] }] });
  const created = await a.expect<CreateUploadResponse>(201, 'POST', `/releases/${releaseId}/uploads`, {
    body: { path: 'model.gguf', sizeBytes: bytes.length },
  });
  await putParts(a, created.upload!.id, created.upload!, bytes);
  // 模拟「完成」请求只做完了第一步：状态已改为完成中，随后进程退出。
  await ctx.db
    .updateTable('uploads')
    .set({ state: 'completing', updated_at: new Date(Date.now() - 10 * 60_000) })
    .where('id', '=', created.upload!.id)
    .execute();

  assert.deepEqual(await recoverUploads(ctx), { completing: 1, verifyingRequeued: 0 });
  assert.equal(await pendingMultipart(h.realStore, h.prefix), 0, '分片应当已经合并');
  await drain();
  const file = (await a.expect<ReleaseDetail>(200, 'GET', `/releases/${releaseId}`)).files[0]!;
  assert.equal(file.state, 'ready');
  assert.deepEqual(await quota(), [bytes.length, 0]);
});

test('校验任务丢失：恢复任务补发，且不会重复补发', async () => {
  const { session } = await uploadBytes(a, releaseId, 'model.gguf', small);
  // 事件已经转发过，但任务记录丢了。
  await ctx.db.updateTable('outbox').set({ dispatched_at: ctx.now() }).execute();
  await ctx.db.updateTable('uploads').set({ completed_at: new Date(Date.now() - 3600_000) }).where('id', '=', session.id).execute();
  assert.deepEqual(await recoverUploads(ctx), { completing: 0, verifyingRequeued: 1 });
  assert.deepEqual(await recoverUploads(ctx), { completing: 0, verifyingRequeued: 0 });
  await drain();
  assert.equal((await a.expect<ReleaseDetail>(200, 'GET', `/releases/${releaseId}`)).files[0]!.state, 'ready');
});

test('对账：一切正常时没有发现；报告包含桶清单与数据库用量', async () => {
  await publishOne();
  const report = await reconcileStorage(ctx);
  assert.equal(report.clean, true);
  assert.equal(report.bucket.objects, 1);
  assert.equal(report.bucket.bytes, small.length);
  assert.deepEqual(report.database, {
    liveBlobs: 1,
    liveBytes: small.length,
    pendingGcBlobs: 0,
    pendingGcBytes: 0,
    reservedBytes: 0,
    uploadsByState: {},
  });
  const run = await ctx.db.selectFrom('reconciliation_runs').selectAll().executeTakeFirstOrThrow();
  assert.ok(run.finished_at);
  assert.equal((run.report as { status?: string }).status, 'finished');
  assert.equal(h.alerts.received.length, 0);
});

test('对账：数据库认为存在的内容在对象存储里丢了 → 立即告警', async () => {
  const { blob } = await publishOne();
  await h.realStore.deleteObject(blob.object_key);
  const report = await reconcileStorage(ctx);
  assert.equal(report.clean, false);
  assert.equal(report.findings.missingObjects.count, 1);
  assert.equal(report.findings.missingObjects.sample[0]!.blobId, blob.id);
  const alert = h.alerts.received.find((item) => item.kind === 'reconcile.findings');
  assert.equal(alert?.severity, 'critical');
});

test('对账：对象大小与记录不一致 → 告警', async () => {
  const { blob } = await publishOne();
  await h.realStore.putObject(blob.object_key, new Uint8Array(100));
  const report = await reconcileStorage(ctx);
  assert.equal(report.findings.sizeMismatches.count, 1);
  assert.deepEqual(report.findings.sizeMismatches.sample[0], {
    blobId: blob.id,
    objectKey: blob.object_key,
    expected: small.length,
    actual: 100,
  });
  assert.equal(h.alerts.received.find((item) => item.kind === 'reconcile.findings')?.severity, 'critical');
});

test('对账：数据库里没有记录的对象只报告，不删除', async () => {
  await publishOne();
  const stray = `${h.prefix}repos/unknown/stray-object`;
  await h.realStore.putObject(stray, new Uint8Array(2048));
  const report = await reconcileStorage(ctx, { minAgeSeconds: 0 });
  assert.equal(report.findings.unknownObjects.count, 1);
  assert.equal(report.findings.unknownObjects.bytes, 2048);
  assert.equal(report.findings.unknownObjects.sample[0]!.objectKey, stray);
  assert.ok(await h.realStore.headObject(stray), '来历不明的对象交给人判断，不自动删除');
  assert.equal(report.clean, false);
  assert.equal(h.alerts.received.find((item) => item.kind === 'reconcile.findings')?.severity, 'warning');
});

test('对账：记录显示已清除、对象却还在 → 删除；试运行时只报告', async () => {
  // 中止一个已经合并完的上传，清理完成后再把对象放回去，模拟清理与合并交错留下的对象。
  const { session } = await uploadBytes(a, releaseId, 'model.gguf', small);
  const [key] = await objectKeys(h.realStore, h.prefix);
  await a.expect(204, 'DELETE', `/uploads/${session.id}`);
  await drain();
  assert.deepEqual(await objectKeys(h.realStore, h.prefix), []);
  await h.realStore.putObject(key!, small);

  const dry = await reconcileStorage(ctx, { dryRun: true, minAgeSeconds: 0 });
  assert.equal(dry.findings.leakedObjects.count, 1);
  assert.equal(dry.findings.leakedObjects.deleted, 0);
  assert.ok(await h.realStore.headObject(key!), '试运行不改动任何东西');

  // 刚出现的对象先放着，给进行中的操作留时间。
  const young = await reconcileStorage(ctx);
  assert.equal(young.findings.leakedObjects.count, 0);
  assert.ok(await h.realStore.headObject(key!));

  const real = await reconcileStorage(ctx, { minAgeSeconds: 0 });
  assert.equal(real.findings.leakedObjects.deleted, 1);
  assert.equal(real.findings.leakedObjects.bytes, small.length);
  assert.equal(await h.realStore.headObject(key!), null);
});

test('对账：会话结束后清理一直没做 → 补做；挂着的分片上传被中止', async () => {
  const bytes = deterministicBytes(6 * MIB, 7);
  const created = await a.expect<CreateUploadResponse>(201, 'POST', `/releases/${releaseId}/uploads`, {
    body: { path: 'big.gguf', sizeBytes: bytes.length },
  });
  await putParts(a, created.upload!.id, created.upload!, bytes, [1]);
  // 取消时对象存储正好不可用，随后的清理事件也丢了（标成已转发，但没有执行）。
  useStore(
    ctx,
    wrapStore(h.realStore, {
      abortMultipartUpload: async () => {
        throw new StorageError(503, 'SlowDown', '模拟：对象存储暂时不可用');
      },
    }),
  );
  await a.expect(204, 'DELETE', `/uploads/${created.upload!.id}`);
  useStore(ctx, h.realStore);
  await ctx.db.updateTable('outbox').set({ dispatched_at: ctx.now() }).execute();
  assert.equal(await pendingMultipart(h.realStore, h.prefix), 1);
  assert.deepEqual(await quota(), [0, bytes.length], '清理没做完之前预留不归还');

  // 再留一个数据库里完全没有记录的分片上传。
  await h.realStore.createMultipartUpload(`${h.prefix}repos/unknown/never-recorded`);

  const report = await reconcileStorage(ctx, { minAgeSeconds: 0 });
  assert.deepEqual(report.findings.stuckCleanups, { count: 1, retried: 1 });
  assert.equal(report.findings.unknownMultipartUploads.count, 1);
  assert.equal(report.findings.unknownMultipartUploads.aborted, 0, '没有记录的分片上传要超过会话最长期限才中止');
  assert.equal(await pendingMultipart(h.realStore, h.prefix), 1);
  assert.deepEqual(await quota(), [0, 0]);
});

test('对账：存储每次列出来的上传编号都不一样（R2 的做法）时，进行中的上传不会被中止', async () => {
  // R2 列出分片上传时给的编号，和创建时返回的不是同一个字符串，每次列出来的也不一样；
  // 但哪一个都可以拿去查分片、中止。这里用一层包装模拟这种行为。
  let serial = 0;
  const aliases = new Map<string, string>();
  const real = (id: string): string => aliases.get(id) ?? id;
  const r2Like = wrapStore(h.realStore, {
    listMultipartUploads: async (options) => {
      const page = await h.realStore.listMultipartUploads(options);
      return {
        ...page,
        uploads: page.uploads.map((upload) => {
          serial += 1;
          const alias = `listed-${serial}`;
          aliases.set(alias, upload.uploadId);
          return { ...upload, uploadId: alias };
        }),
      };
    },
    abortMultipartUpload: (key, id) => h.realStore.abortMultipartUpload(key, real(id)),
    listParts: (key, id, options) => h.realStore.listParts(key, real(id), options),
    listAllParts: (key, id) => h.realStore.listAllParts(key, real(id)),
  });
  useStore(ctx, r2Like);

  const bytes = deterministicBytes(6 * MIB, 11);
  const created = await a.expect<CreateUploadResponse>(201, 'POST', `/releases/${releaseId}/uploads`, {
    body: { path: 'big.gguf', sizeBytes: bytes.length },
  });
  const first = await putParts(a, created.upload!.id, created.upload!, bytes, [1]);

  // 会话还在进行：两轮对账都不把它当成多余的，也不中止。
  for (let round = 0; round < 2; round += 1) {
    const during = await reconcileStorage(ctx, { minAgeSeconds: 0 });
    assert.deepEqual(during.findings.staleMultipartUploads, { count: 0, aborted: 0 });
    assert.deepEqual(during.findings.unknownMultipartUploads, { count: 0, aborted: 0 });
    assert.equal(during.bucket.pendingMultipartUploads, 1);
  }
  assert.equal(await pendingMultipart(h.realStore, h.prefix), 1);

  // 之后照常传完、合并。
  const rest = await putParts(a, created.upload!.id, created.upload!, bytes, [2]);
  const done = await a.expect<UploadSession>(202, 'POST', `/uploads/${created.upload!.id}/complete`, {
    body: { sha256: sha256Of(bytes), parts: [...first, ...rest] },
  });
  assert.equal(done.status, 'verifying');
  assert.equal(await pendingMultipart(h.realStore, h.prefix), 0);

  // 会话已经结束、清理也记成做完了，分片上传却还挂着：用列出来的编号中止。
  const second = await a.expect<CreateUploadResponse>(201, 'POST', `/releases/${releaseId}/uploads`, {
    body: { path: 'other.gguf', sizeBytes: bytes.length },
  });
  await putParts(a, second.upload!.id, second.upload!, bytes, [1]);
  await ctx.db
    .updateTable('uploads')
    .set({ state: 'aborted', object_removed_at: ctx.now(), updated_at: ctx.now() })
    .where('id', '=', second.upload!.id)
    .execute();
  const waiting = await reconcileStorage(ctx);
  assert.deepEqual(waiting.findings.staleMultipartUploads, { count: 0, aborted: 0 }, '刚结束的先放着');
  const after = await reconcileStorage(ctx, { minAgeSeconds: 0 });
  assert.deepEqual(after.findings.staleMultipartUploads, { count: 1, aborted: 1 });
  assert.equal(await pendingMultipart(h.realStore, h.prefix), 0);
});

test('对账：配额与明细不一致只报告；星标数按明细重建', async () => {
  await publishOne();
  await ctx.db.updateTable('quotas').set({ used_bytes: 12345 }).where('user_id', '=', aliceId).execute();
  await ctx.db.updateTable('repositories').set({ star_count: 7 }).where('id', '=', repoId).execute();

  const report = await reconcileStorage(ctx);
  assert.equal(report.findings.quotaDrift.count, 1);
  assert.equal(report.findings.quotaDrift.sample[0]!.expectedUsedBytes, small.length);
  assert.equal(report.findings.starCountDrift, 1);
  assert.equal(report.findings.starCountRepaired, 1);
  const repo = await ctx.db.selectFrom('repositories').select('star_count').where('id', '=', repoId).executeTakeFirstOrThrow();
  assert.equal(repo.star_count, 0);
  const quotaRow = await ctx.db.selectFrom('quotas').select('used_bytes').where('user_id', '=', aliceId).executeTakeFirstOrThrow();
  assert.equal(quotaRow.used_bytes, 12345, '账务偏差需要人确认后再修正');
});
