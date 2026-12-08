/**
 * 对象备份，走真实的对象存储（本地的两个桶）：复制并核对摘要、主桶内容损坏时不进备份、
 * 保留期与加急清除、恢复演练的校验、从备份恢复、中断与并发，以及定时与告警。
 */
import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import {
  FLAG_BACKUP_STATE,
  StorageError,
  collectOpsStats,
  getFlag,
  randomToken,
  type AppContext,
  type BackupStateFlag,
  type ObjectStore,
} from '@damox/api';
import {
  TEST_BACKUP_S3,
  addReadyFile,
  createRepoWithDraft,
  createUser,
  deterministicBytes,
  fillCardAndPublish,
  resetDatabase,
  testClient,
  type TestClient,
} from '@damox/api/testing';
import { MIB, type Manifest } from '@damox/contracts';
import {
  backupBlobsJob,
  backupStatus,
  copyVerified,
  digestOf,
  openBackupStore,
  pruneUnknown,
  restoreFromBackup,
  runBackup,
  verifyBackup,
  type BackupOptions,
} from '../src/backup';
import { drainOnce } from '../src/drain';
import { gcBlobs } from '../src/handlers/gc';
import { watch } from '../src/handlers/watch';
import { buildGguf } from '../src/inspect/testing';
import { enqueue } from '../src/queue';
import { runNext } from '../src/runner';
import { enqueueDue } from '../src/scheduler';
import { createHarness, emptyPrefix, objectKeys, pendingMultipart, useStore, wrapStore, type Harness } from './helpers';

let h: Harness;
let ctx: AppContext;
let a: TestClient;
let admin: TestClient;
let repoId: string;
let releaseId: string;
let backup: ObjectStore;
let backupPrefix: string;

const small = buildGguf({ name: 'Backup' });
const PART = 5 * MIB;
const DAY = 24 * 3600_000;
const HOUR = 3600_000;

before(async () => {
  h = await createHarness({ ...TEST_BACKUP_S3, BACKUP_S3_KEY_PREFIX: `bk-${randomToken(6)}`, BACKUP_RETENTION_DAYS: '35' });
  ctx = h.ctx;
  backup = openBackupStore(ctx);
  await backup.ensureBucket();
  backupPrefix = backup.objectKey('');
});
beforeEach(async () => {
  h.clock.offsetMs = 0;
  h.alerts.received.length = 0;
  useStore(ctx, h.realStore);
  await emptyPrefix(h.realStore, h.prefix);
  await emptyPrefix(backup, backupPrefix);
  await resetDatabase(ctx.db);
  const alice = await createUser(ctx, 'alice');
  const root = await createUser(ctx, 'root', { role: 'admin' });
  const api = testClient(ctx);
  a = api.as(alice.cookie);
  admin = api.as(root.cookie);
  const created = await createRepoWithDraft(a, { name: 'weights' });
  repoId = created.repo.id;
  releaseId = created.release.id;
});
after(async () => {
  await emptyPrefix(backup, backupPrefix);
  await h.close();
});

/** 测试里把分片调小，11 MiB 的文件就能走到分片写入。 */
const run = (options: BackupOptions = {}) => runBackup(ctx, { partSizeBytes: PART, ...options });
const blobRows = () =>
  ctx.db
    .selectFrom('blobs')
    .select(['id', 'object_key', 'size_bytes', 'sha256', 'backed_up_at', 'deleted_at', 'purge_expedited'])
    .orderBy('id')
    .execute();
type BlobRow = Awaited<ReturnType<typeof blobRows>>[number];
let seed = 100;
/** 传一个通过校验的文件，返回它的内容记录。 */
async function addFile(path: string, bytes?: Uint8Array): Promise<BlobRow & { bytes: Uint8Array }> {
  seed += 1;
  const content = bytes ?? deterministicBytes(3000 + seed, seed);
  const { sha256 } = await addReadyFile(ctx, a, releaseId, path, content);
  const row = (await blobRows()).find((blob) => blob.sha256 === sha256)!;
  return { ...row, bytes: content };
}
const backupKeys = async () => (await objectKeys(backup, backupPrefix)).map((key) => key.slice(backupPrefix.length)).sort();
const state = () => getFlag<BackupStateFlag>(ctx.db, FLAG_BACKUP_STATE);

test('备份一轮：小文件一次写入，大文件分片写入，摘要一致才进备份；重跑不重复复制', async () => {
  const tiny = await addFile('model.gguf', small);
  const big = await addFile('big.gguf', deterministicBytes(11 * MIB + 123, 7));
  const before = (await collectOpsStats(ctx)).storage.backup;
  assert.deepEqual([before.lastRunAt, before.pendingObjects, before.pendingBytes], [null, 2, tiny.size_bytes + big.size_bytes]);
  assert.ok(before.oldestPendingSeconds !== null);

  const first = await run();
  assert.deepEqual(
    { ...first, problems: first.problems.length },
    {
      skipped: false,
      examined: 2,
      copied: 2,
      copiedBytes: tiny.size_bytes + big.size_bytes,
      alreadyThere: 0,
      sourceMissing: 0,
      sizeMismatch: 0,
      digestMismatch: 0,
      failed: 0,
      pruned: 0,
      prunedBytes: 0,
      pending: 0,
      pendingBytes: 0,
      stoppedEarly: false,
      problems: 0,
    },
  );
  for (const row of await blobRows()) {
    assert.ok(row.backed_up_at, '复制成功后记下时间');
    const key = backup.objectKey(row.object_key);
    assert.equal((await backup.headObject(key))?.sizeBytes, row.size_bytes);
    assert.equal(await digestOf(backup, key, row.size_bytes), row.sha256, '备份里的字节与记录的摘要一致');
  }
  assert.equal(await pendingMultipart(backup, backupPrefix), 0, '没有留下挂着的分片上传');
  assert.deepEqual(await backupKeys(), [tiny.object_key, big.object_key].sort(), '备份里的对象键 = 前缀 + 主桶里的对象键');

  const again = await run();
  assert.deepEqual([again.examined, again.copied, again.alreadyThere], [0, 0, 0], '已经备份的不再处理');
  const afterRun = (await collectOpsStats(ctx)).storage.backup;
  assert.ok(afterRun.lastRunAt);
  assert.deepEqual([afterRun.pendingObjects, afterRun.pendingBytes, afterRun.oldestPendingSeconds], [0, 0, null]);
  assert.deepEqual((await state())?.copied, 0);

  // 数据库里的记录丢了（比如恢复到了更早的时间点）：对象已经在备份里，只补记录，不重传。
  await ctx.db.updateTable('blobs').set({ backed_up_at: null }).execute();
  const third = await run();
  assert.deepEqual([third.examined, third.copied, third.alreadyThere, third.pending], [2, 0, 2, 0]);

  const status = await backupStatus(ctx, { list: true });
  assert.equal(status.configured, true);
  assert.deepEqual(status.backedUp, { count: 2, bytes: tiny.size_bytes + big.size_bytes });
  assert.deepEqual(status.pending, { count: 0, bytes: 0 });
  assert.deepEqual(status.bucket, {
    objects: 2,
    bytes: tiny.size_bytes + big.size_bytes,
    missing: 0,
    unknown: { count: 0, bytes: 0, samples: [] },
  });
});

test('主桶里的内容坏了：不进备份并告警；好的照常备份', async () => {
  const good = await addFile('good.gguf');
  const altered = await addFile('altered.gguf');
  const truncated = await addFile('truncated.gguf');
  const gone = await addFile('gone.gguf');
  // 同样大小、内容不同；变短；整个不见。
  await h.realStore.putObject(altered.object_key, deterministicBytes(altered.size_bytes, 999));
  await h.realStore.putObject(truncated.object_key, deterministicBytes(100, 998));
  await h.realStore.deleteObject(gone.object_key);

  const result = await run();
  assert.deepEqual(
    [result.examined, result.copied, result.digestMismatch, result.sizeMismatch, result.sourceMissing, result.failed, result.pending],
    [4, 1, 1, 1, 1, 0, 3],
  );
  assert.deepEqual(
    result.problems.map((item) => [item.blobId, item.problem]).sort(),
    [
      [altered.id, 'digest_mismatch'],
      [truncated.id, 'size_mismatch'],
      [gone.id, 'source_missing'],
    ].sort(),
  );
  assert.deepEqual(await backupKeys(), [good.object_key], '坏的内容一份也没有进备份');
  const alert = h.alerts.received.find((item) => item.kind === 'backup.source_damaged');
  assert.ok(alert, '应当告警');
  assert.equal(alert.severity, 'critical');
  assert.match(alert.text, /主桶里有 3 份内容不在、大小不符或摘要不符/);
  assert.deepEqual([(await state())?.damaged, (await state())?.pending], [3, 3]);

  // 修好一份（把正确的内容放回去）：下一轮补上。
  await h.realStore.putObject(altered.object_key, altered.bytes);
  const next = await run();
  assert.deepEqual([next.examined, next.copied, next.pending], [3, 1, 2]);
});

test('直接复制：目标只在摘要一致时出现；大小不符和源对象不存在各有各的结果', async () => {
  const file = await addFile('model.gguf', deterministicBytes(2 * PART + 77, 21));
  const target = backup.objectKey('direct/copy');
  const base = { from: h.realStore, to: backup, fromKey: file.object_key, toKey: target, partSizeBytes: PART };
  assert.equal(await copyVerified({ ...base, sizeBytes: file.size_bytes, sha256: '0'.repeat(64) }), 'digest_mismatch');
  assert.equal(await backup.headObject(target), null);
  assert.equal(await pendingMultipart(backup, backupPrefix), 0, '摘要不符时分片上传被中止');
  assert.equal(await copyVerified({ ...base, sizeBytes: file.size_bytes + 1, sha256: file.sha256 }), 'size_mismatch');
  assert.equal(await copyVerified({ ...base, fromKey: `${file.object_key}-nope`, sizeBytes: 5, sha256: file.sha256 }), 'source_missing');
  assert.equal(await copyVerified({ ...base, sizeBytes: file.size_bytes, sha256: file.sha256 }), 'copied');
  assert.equal(await digestOf(backup, target, file.size_bytes), file.sha256);
});

test('主桶回收之后，备份里的副本留到保留期满；加急清除的不等保留期', async () => {
  const kept = await addFile('kept.gguf');
  const expired = await addFile('expired.gguf');
  const expedited = await addFile('expedited.gguf');
  const live = await addFile('live.gguf');
  assert.equal((await run()).copied, 4);

  const now = ctx.now();
  const gone = (days: number) => ({ orphaned_at: new Date(now.getTime() - (days + 7) * DAY), deleted_at: new Date(now.getTime() - days * DAY) });
  await ctx.db.updateTable('blobs').set(gone(34)).where('id', '=', kept.id).execute();
  await ctx.db.updateTable('blobs').set(gone(36)).where('id', '=', expired.id).execute();
  await ctx.db.updateTable('blobs').set({ ...gone(0), purge_expedited: true }).where('id', '=', expedited.id).execute();

  const result = await run();
  assert.deepEqual([result.examined, result.pruned, result.prunedBytes], [0, 2, expired.size_bytes + expedited.size_bytes]);
  assert.deepEqual(await backupKeys(), [kept.object_key, live.object_key].sort());
  const rows = new Map((await blobRows()).map((row) => [row.id, row]));
  assert.ok(rows.get(kept.id)!.backed_up_at && rows.get(live.id)!.backed_up_at);
  assert.equal(rows.get(expired.id)!.backed_up_at, null);
  assert.equal(rows.get(expedited.id)!.backed_up_at, null);
  const status = await backupStatus(ctx);
  assert.deepEqual(status.retained, { count: 1, bytes: kept.size_bytes });
  assert.equal(status.bucket, null, '不要求列出时不访问备份桶');
  assert.equal((await run()).pruned, 0, '重复执行没有副作用');
});

test('真实的流程：发布者删除的版本，副本留到保留期满；管理员加急清除的，下一轮备份就清掉', async () => {
  const file = await addFile('model.gguf', small);
  await fillCardAndPublish(a, releaseId);
  assert.equal((await run()).copied, 1);

  // 发布者删除：7 天回收期满后对象从主桶删除，备份里的副本还在。
  await a.expect(204, 'DELETE', `/releases/${releaseId}`);
  h.clock.offsetMs = 7 * DAY + 60_000;
  assert.equal((await gcBlobs(ctx)).deleted, 1);
  assert.equal(await h.realStore.headObject(file.object_key), null);
  assert.equal((await run()).pruned, 0);
  assert.deepEqual(await backupKeys(), [file.object_key]);
  // 回收之后再过 35 天：副本清掉。
  h.clock.offsetMs = (7 + 35) * DAY + 2 * 60_000;
  assert.equal((await run()).pruned, 1);
  assert.deepEqual(await backupKeys(), []);

  // 管理员加急清除：对象一删，下一轮备份就把副本清掉。
  h.clock.offsetMs = 0;
  const second = await createRepoWithDraft(a, { name: 'illegal' });
  const { sha256 } = await addReadyFile(ctx, a, second.release.id, 'model.gguf', deterministicBytes(5000, 77));
  await fillCardAndPublish(a, second.release.id);
  assert.equal((await run()).copied, 1);
  const blob = (await blobRows()).find((row) => row.sha256 === sha256)!;
  assert.deepEqual(await backupKeys(), [blob.object_key]);
  await admin.expect(200, 'POST', `/admin/repos/${second.repo.id}/takedown`, { body: { reason: '确认违法，立即清除', purge: true } });
  assert.equal((await blobRows()).find((row) => row.id === blob.id)!.purge_expedited, true);
  await drainOnce(ctx, { budgetMs: 60_000, schedule: false });
  assert.equal(await h.realStore.headObject(blob.object_key), null, '主桶里的对象已经清除');
  // 这时副本还在备份桶里，概况里看得到；跑一轮备份之后清零。
  let status = await backupStatus(ctx);
  assert.deepEqual([status.awaitingPurge, status.retained], [{ count: 1, bytes: 5000 }, { count: 0, bytes: 0 }]);
  assert.equal((await run()).pruned, 1);
  assert.deepEqual(await backupKeys(), []);
  status = await backupStatus(ctx);
  assert.deepEqual(status.awaitingPurge, { count: 0, bytes: 0 });
  assert.ok(repoId);
});

test('标了加急清除的内容不会再进备份', async () => {
  const file = await addFile('model.gguf', small);
  await ctx.db.updateTable('blobs').set({ purge_expedited: true, orphaned_at: ctx.now(), purge_after: ctx.now() }).where('id', '=', file.id).execute();
  const result = await run();
  assert.deepEqual([result.examined, result.copied, result.pending], [0, 0, 0]);
  assert.deepEqual(await backupKeys(), []);
});

test('数据库没有记上的副本：加急清除的在回收后的下一轮删掉，普通回收的补记后按保留期清理', async () => {
  const purged = await addFile('purged.gguf');
  const removed = await addFile('removed.gguf');
  const live = await addFile('live.gguf');
  assert.equal((await run()).copied, 3);
  // 副本复制完、还没来得及记账进程就停了；或者数据库被恢复到了副本产生之前的时间点。
  await ctx.db.updateTable('blobs').set({ backed_up_at: null }).execute();
  // 之后两份内容被回收：一份是加急清除，一份是普通回收。
  h.clock.offsetMs = HOUR;
  const now = ctx.now();
  const gone = { orphaned_at: now, purge_after: now, deleted_at: now };
  await ctx.db.updateTable('blobs').set({ ...gone, purge_expedited: true }).where('id', '=', purged.id).execute();
  await ctx.db.updateTable('blobs').set(gone).where('id', '=', removed.id).execute();
  assert.deepEqual((await backupStatus(ctx)).awaitingPurge, { count: 0, bytes: 0 }, '按记账看不出还有副本要清');

  const heads: string[] = [];
  const counting = wrapStore(backup, {
    headObject: async (key: string) => {
      heads.push(key.slice(backupPrefix.length));
      return backup.headObject(key);
    },
  });
  const first = await run({ backup: counting });
  // 还在的那份：副本已经在，补记；普通回收的那份：补记；加急清除的那份：副本删掉。
  assert.deepEqual([first.examined, first.copied, first.alreadyThere, first.pruned, first.prunedBytes, first.failed], [1, 0, 2, 1, purged.size_bytes, 0]);
  assert.deepEqual(await backupKeys(), [live.object_key, removed.object_key].sort());
  let rows = new Map((await blobRows()).map((row) => [row.id, row]));
  assert.equal(rows.get(purged.id)!.backed_up_at, null);
  assert.ok(rows.get(removed.id)!.backed_up_at && rows.get(live.id)!.backed_up_at);
  assert.deepEqual((await backupStatus(ctx)).retained, { count: 1, bytes: removed.size_bytes });
  const sweptAt = Date.parse((await state())?.sweptThrough ?? '');
  assert.ok(sweptAt >= now.getTime() && sweptAt <= ctx.now().getTime(), '核对到了这一轮开始的时间');

  // 之后的几轮：紧接着的一轮还在容忍时钟偏差的范围里，会再看一眼；再往后就不看了。
  h.clock.offsetMs = HOUR + 5 * 60_000;
  heads.length = 0;
  assert.equal((await run({ backup: counting })).pruned, 0);
  assert.deepEqual(heads, [purged.object_key]);
  h.clock.offsetMs = 2 * HOUR;
  heads.length = 0;
  assert.equal((await run({ backup: counting })).pruned, 0);
  h.clock.offsetMs = 3 * HOUR;
  heads.length = 0;
  assert.equal((await run({ backup: counting })).pruned, 0);
  assert.deepEqual(heads, [], '每份内容只在它被回收之后核对一次');

  // 补记上的那份照常按保留期清理。
  h.clock.offsetMs = HOUR + 35 * DAY + 60_000;
  assert.equal((await run()).pruned, 1);
  assert.deepEqual(await backupKeys(), [live.object_key]);
  rows = new Map((await blobRows()).map((row) => [row.id, row]));
  assert.equal(rows.get(removed.id)!.backed_up_at, null);
});

test('核对没有记上的副本时出错：这一轮不往前推，下一轮重新核对', async () => {
  const purged = await addFile('purged.gguf');
  assert.equal((await run()).copied, 1);
  const before = (await state())?.sweptThrough;
  assert.ok(before);
  await ctx.db.updateTable('blobs').set({ backed_up_at: null }).execute();
  h.clock.offsetMs = HOUR;
  const now = ctx.now();
  await ctx.db.updateTable('blobs').set({ orphaned_at: now, purge_after: now, deleted_at: now, purge_expedited: true }).where('id', '=', purged.id).execute();

  const flaky = wrapStore(backup, {
    deleteObject: async () => {
      throw new StorageError(503, 'ServiceUnavailable', '备份桶暂时不可用');
    },
  });
  const failed = await run({ backup: flaky });
  assert.deepEqual([failed.pruned, failed.failed, failed.problems[0]?.blobId], [0, 1, purged.id]);
  assert.deepEqual(await backupKeys(), [purged.object_key], '副本还在');
  assert.equal((await state())?.sweptThrough, before, '没有核对完，时间不往前推');

  // 隔了很久才有下一轮（中间 worker 停了）：仍然从上次核对完的地方接着看，这份副本不会漏。
  h.clock.offsetMs = 3 * DAY;
  const retryStartedAt = ctx.now().getTime();
  const retried = await run();
  assert.deepEqual([retried.pruned, retried.prunedBytes, retried.failed], [1, purged.size_bytes, 0]);
  assert.deepEqual(await backupKeys(), []);
  const sweptAt = Date.parse((await state())?.sweptThrough ?? '');
  assert.ok(sweptAt >= retryStartedAt && sweptAt <= ctx.now().getTime(), '核对完了，时间推到这一轮');
});

test('恢复演练：以数据库为准核对备份；缺失、摘要不符、清单不符都查得出来', async () => {
  const tiny = await addFile('model.gguf', small);
  const other = await addFile('adapter.gguf');
  await fillCardAndPublish(a, releaseId);
  await run();

  const ok = await verifyBackup(ctx, { deep: true });
  assert.deepEqual(ok, {
    ok: true,
    blobs: 2,
    bytes: tiny.size_bytes + other.size_bytes,
    missingInBackup: 0,
    sizeMismatch: 0,
    digestChecked: 2,
    digestMismatch: 0,
    manifestReleases: 1,
    manifestFiles: 2,
    manifestMismatch: 0,
    problems: [],
  });
  assert.equal((await verifyBackup(ctx)).digestChecked, 0, '不带深度校验时不读对象');
  assert.equal((await verifyBackup(ctx, { deep: true, sample: 1 })).digestChecked, 1);

  // 备份里的一个对象被换成同样大小的别的内容：只看大小看不出来，读出来算摘要才查得出。
  await backup.putObject(backup.objectKey(other.object_key), deterministicBytes(other.size_bytes, 555));
  assert.equal((await verifyBackup(ctx)).ok, true);
  const tampered = await verifyBackup(ctx, { deep: true });
  assert.deepEqual([tampered.ok, tampered.digestMismatch], [false, 1]);
  assert.deepEqual(tampered.problems.map((item) => [item.blobId, item.problem]), [[other.id, 'digest_mismatch']]);

  // 另一个对象从备份里消失；还有一个大小不对。
  await backup.deleteObject(backup.objectKey(tiny.object_key));
  await backup.putObject(backup.objectKey(other.object_key), new Uint8Array(9));
  const damaged = await verifyBackup(ctx);
  assert.deepEqual([damaged.ok, damaged.missingInBackup, damaged.sizeMismatch], [false, 1, 1]);

  // 重新备份一遍（大小不对的副本会被覆盖），恢复正常。
  await ctx.db.updateTable('blobs').set({ backed_up_at: null }).execute();
  assert.equal((await run()).copied, 2);
  assert.equal((await verifyBackup(ctx, { deep: true })).ok, true);

  // 清单写着的摘要和它指向的内容对不上（发布后清单不应当变化）。
  const manifest = (await ctx.db.selectFrom('releases').select('manifest').where('id', '=', releaseId).executeTakeFirstOrThrow())
    .manifest as Manifest;
  const forged = { ...manifest, files: manifest.files.map((file, index) => (index === 0 ? { ...file, sha256: 'f'.repeat(64) } : file)) };
  await ctx.db.updateTable('releases').set({ manifest: JSON.stringify(forged) }).where('id', '=', releaseId).execute();
  const mismatch = await verifyBackup(ctx);
  assert.deepEqual([mismatch.ok, mismatch.manifestFiles, mismatch.manifestMismatch], [false, 2, 1]);
  assert.equal(mismatch.problems[0]!.problem, 'manifest_mismatch');
});

test('从备份恢复：主桶里丢失或被截断的对象复制回来，摘要一致；备份里也没有的报告为恢复不了', async () => {
  const lost = await addFile('lost.gguf', deterministicBytes(11 * MIB + 5, 31));
  const truncated = await addFile('truncated.gguf');
  const hopeless = await addFile('hopeless.gguf');
  const fine = await addFile('model.gguf', small);
  await fillCardAndPublish(a, releaseId);
  assert.equal((await run()).copied, 4);

  await h.realStore.deleteObject(lost.object_key);
  await h.realStore.putObject(truncated.object_key, new Uint8Array(10));
  await h.realStore.deleteObject(hopeless.object_key);
  await backup.deleteObject(backup.objectKey(hopeless.object_key));

  const rehearsal = await restoreFromBackup(ctx, { dryRun: true, partSizeBytes: PART });
  assert.deepEqual(
    [rehearsal.dryRun, rehearsal.examined, rehearsal.intact, rehearsal.restored, rehearsal.restoredBytes, rehearsal.unrecoverable],
    [true, 4, 1, 2, lost.size_bytes + truncated.size_bytes, 1],
  );
  assert.deepEqual(
    rehearsal.restoredSamples.map((item) => [item.blobId, item.objectKey, item.sizeBytes]),
    [lost, truncated].map((blob) => [blob.id, blob.object_key, blob.size_bytes]),
    '演习时列出将要取回的内容',
  );
  assert.equal(await h.realStore.headObject(lost.object_key), null, '演习模式不写主桶');

  const real = await restoreFromBackup(ctx, { partSizeBytes: PART });
  assert.deepEqual([real.examined, real.intact, real.restored, real.unrecoverable], [4, 1, 2, 1]);
  assert.deepEqual(real.restoredSamples.map((item) => item.blobId), [lost.id, truncated.id]);
  assert.deepEqual(real.problems.map((item) => [item.blobId, item.problem]), [[hopeless.id, 'missing_in_backup']]);
  assert.equal(await digestOf(h.realStore, lost.object_key, lost.size_bytes), lost.sha256);
  assert.equal(await digestOf(h.realStore, truncated.object_key, truncated.size_bytes), truncated.sha256);
  assert.equal(await pendingMultipart(h.realStore, h.prefix), 0);

  // 恢复之后，下载拿到的就是原来的字节。
  const release = await a.expect(200, 'GET', `/releases/${releaseId}`);
  const fileId = release.files.find((file: { path: string }) => file.path === 'truncated.gguf').id;
  const grant = await a.expect(200, 'GET', `/releases/${releaseId}/files/${fileId}/download`);
  const downloaded = new Uint8Array(await (await fetch(grant.url)).arrayBuffer());
  assert.deepEqual(Buffer.from(downloaded), Buffer.from(truncated.bytes));

  const again = await restoreFromBackup(ctx, { partSizeBytes: PART });
  assert.deepEqual([again.intact, again.restored, again.unrecoverable], [3, 0, 1]);
  // 只恢复指定的内容。
  await h.realStore.deleteObject(fine.object_key);
  await h.realStore.deleteObject(lost.object_key);
  const one = await restoreFromBackup(ctx, { blobIds: [fine.id], partSizeBytes: PART });
  assert.deepEqual([one.examined, one.restored], [1, 1]);
  assert.equal(await h.realStore.headObject(lost.object_key), null);
});

test('中断：正在复制的大文件停下，不留半个对象；下一轮从头补上', async () => {
  const big = await addFile('big.gguf', deterministicBytes(11 * MIB + 9, 41));
  const controller = new AbortController();
  const interrupting = wrapStore(backup, {
    uploadPart: async (...args: Parameters<ObjectStore['uploadPart']>) => {
      const etag = await backup.uploadPart(...args);
      controller.abort('shutdown');
      return etag;
    },
  });
  const stopped = await run({ backup: interrupting, signal: controller.signal });
  assert.deepEqual([stopped.stoppedEarly, stopped.copied, stopped.failed, stopped.pending], [true, 0, 0, 1]);
  assert.deepEqual(await backupKeys(), []);
  assert.equal(await pendingMultipart(backup, backupPrefix), 0, '分片上传已经中止');
  assert.equal((await state())?.stoppedEarly, true);

  const resumed = await run();
  assert.deepEqual([resumed.copied, resumed.pending], [1, 0]);
  assert.equal(await digestOf(backup, backup.objectKey(big.object_key), big.size_bytes), big.sha256);
});

test('同一时间只有一轮备份在跑', async () => {
  await addFile('model.gguf', small);
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  let entered!: () => void;
  const inside = new Promise<void>((resolve) => {
    entered = resolve;
  });
  const slow = wrapStore(backup, {
    putObject: async (...args: Parameters<ObjectStore['putObject']>) => {
      entered();
      await held;
      return backup.putObject(...args);
    },
  });
  const first = run({ backup: slow });
  await inside;
  const second = await run();
  assert.equal(second.skipped, true, '另一轮还在进行时不重复开始');
  assert.equal(second.examined, 0);
  release();
  assert.deepEqual([(await first).skipped, (await first).copied], [false, 1]);
  assert.equal((await run()).skipped, false, '上一轮结束后可以再开始');
});

test('备份桶不可用：记为失败留到下一轮；接连失败时这一轮按出错处理', async () => {
  for (let index = 0; index < 6; index += 1) await addFile(`part-${index}.gguf`);
  let calls = 0;
  const flaky = wrapStore(backup, {
    headObject: async (key: string) => {
      calls += 1;
      if (calls === 2) throw new StorageError(503, 'SlowDown', '模拟：备份桶暂时不可用');
      return backup.headObject(key);
    },
  });
  const partial = await run({ backup: flaky });
  assert.deepEqual([partial.examined, partial.copied, partial.failed, partial.pending], [6, 5, 1, 1]);
  assert.equal(partial.problems[0]!.problem, 'copy_failed');
  assert.equal((await run()).copied, 1, '下一轮补上');

  await ctx.db.updateTable('blobs').set({ backed_up_at: null }).execute();
  await emptyPrefix(backup, backupPrefix);
  const down = wrapStore(backup, {
    headObject: async () => {
      throw new StorageError(503, 'SlowDown', '模拟：备份桶不可用');
    },
  });
  await assert.rejects(run({ backup: down }), /连续 5 份内容备份失败/);
  assert.deepEqual([(await state())?.failed, (await state())?.pending], [5, 6], '中止前记下了这一轮的结果');
  assert.equal((await run()).copied, 6, '占用已经释放，恢复后照常备份');
});

test('备份桶里数据库不认识的对象：只在足够旧时清掉', async () => {
  const file = await addFile('model.gguf', small);
  await run();
  // 数据库恢复到更早的时间点之后，那之后上传的内容没有了记录，副本还在备份里。
  await backup.putObject(backup.objectKey(`${h.prefix}repos/ghost/object`), deterministicBytes(700, 1));
  const listed = await backupStatus(ctx, { list: true });
  assert.deepEqual([listed.bucket?.objects, listed.bucket?.unknown.count, listed.bucket?.unknown.bytes, listed.bucket?.missing], [2, 1, 700, 0]);

  const recent = await pruneUnknown(ctx, { olderThanDays: 30 });
  assert.deepEqual([recent.examined, recent.unknown, recent.deleted, recent.kept], [2, 1, 0, 1]);
  h.clock.offsetMs = 31 * DAY;
  const rehearsal = await pruneUnknown(ctx, { olderThanDays: 30, dryRun: true });
  assert.deepEqual([rehearsal.dryRun, rehearsal.deleted, rehearsal.deletedBytes], [true, 1, 700]);
  assert.equal((await backupKeys()).length, 2, '演习模式不删');
  const real = await pruneUnknown(ctx, { olderThanDays: 30 });
  assert.deepEqual([real.deleted, real.kept], [1, 0]);
  assert.deepEqual(await backupKeys(), [file.object_key], '有记录的副本不动');

  // 数据库记着有副本、桶里却没有：概况里报出来。
  await backup.deleteObject(backup.objectKey(file.object_key));
  assert.equal((await backupStatus(ctx, { list: true })).bucket?.missing, 1);
});

test('定时：只有配置了备份桶的执行者才排备份任务；无服务器的执行者不领，常驻的 worker 领', async () => {
  const file = await addFile('model.gguf', small);
  // 没有备份凭证的执行者（网页函数）：不排。
  const plain = { ...ctx, config: { ...ctx.config, backup: null } } as AppContext;
  await enqueueDue(plain);
  assert.equal((await ctx.db.selectFrom('jobs').select('id').where('kind', '=', 'backup_blobs').execute()).length, 0);

  await enqueueDue(ctx);
  const job = await ctx.db.selectFrom('jobs').selectAll().where('kind', '=', 'backup_blobs').executeTakeFirstOrThrow();
  assert.equal(job.size_hint, Number.MAX_SAFE_INTEGER);
  await enqueueDue(ctx);
  assert.equal((await ctx.db.selectFrom('jobs').select('id').where('kind', '=', 'backup_blobs').execute()).length, 1, '同一个小时只排一次');

  // 无服务器环境按时间预算挑任务：备份任务留在队列里。
  await drainOnce(ctx, { budgetMs: 20_000, schedule: false });
  assert.equal((await ctx.db.selectFrom('jobs').select('state').where('id', '=', job.id).executeTakeFirstOrThrow()).state, 'queued');
  assert.deepEqual(await backupKeys(), []);

  // 常驻的 worker 不设大小上限。
  const ran = await runNext(ctx, { workerId: 'worker-1', kinds: ['backup_blobs'] });
  assert.equal(ran?.outcome, 'succeeded');
  assert.deepEqual(await backupKeys(), [file.object_key]);

  // 另一个没有备份凭证的常驻执行者（比如漏配了变量的第二个 worker）：不领这个任务，留给配置了的那个。
  await ctx.db.deleteFrom('jobs').execute();
  await enqueueDue(ctx);
  await ctx.db.deleteFrom('jobs').where('kind', '<>', 'backup_blobs').execute();
  assert.equal(await runNext(plain, { workerId: 'worker-2' }), null);
  const waiting = await ctx.db.selectFrom('jobs').select(['state', 'attempts']).where('kind', '=', 'backup_blobs').executeTakeFirstOrThrow();
  assert.deepEqual(waiting, { state: 'queued', attempts: 0 });
  // 别的任务它照常领。
  await enqueue(ctx.db, ctx.now(), { kind: 'maintenance' });
  assert.equal((await runNext(plain, { workerId: 'worker-2' }))?.outcome, 'succeeded');
  // 即使任务被直接交到它手里（不经过领取），也只是判这个任务失败，不会去碰任何桶。
  await assert.rejects(() => backupBlobsJob.run(plain, {}, { signal: new AbortController().signal, log: ctx.log }), /没有配置备份桶/);
});

test('备份落后：启用之后有内容超过一天没有进备份就提醒；没有启用过不提醒', async () => {
  await addFile('model.gguf', small);
  h.clock.offsetMs = 25 * HOUR;
  assert.deepEqual((await watch(ctx)).alerts, [], '没有启用过备份');

  // 跑过一轮，但这一份没有复制成功。
  const down = wrapStore(backup, {
    headObject: async () => {
      throw new StorageError(503, 'SlowDown', '模拟：备份桶不可用');
    },
  });
  assert.equal((await run({ backup: down })).failed, 1);
  assert.deepEqual((await watch(ctx)).alerts, ['backup.lagging']);
  const alert = h.alerts.received.find((item) => item.kind === 'backup.lagging')!;
  assert.match(alert.text, /对象备份落后：有 1 份内容还没有备份，最早的一份已经等了 25 小时/);
  assert.equal(alert.severity, 'warning');
  assert.deepEqual((await watch(ctx)).alerts, [], '一天内不重复提醒');

  assert.equal((await run()).copied, 1);
  h.clock.offsetMs = 50 * HOUR;
  assert.deepEqual((await watch(ctx)).alerts, [], '补上之后不再提醒');
});
