/**
 * 每日对账：把对象存储里实际有的东西与数据库的记录逐项核对。
 *
 * 核对四件事：桶清单、孤儿对象、进行中的上传、数据库用量。
 *
 * 会自动处理的，只有数据库里有明确记录、可以确认已经作废的东西：
 * - 记录显示已清除或已回收、对象却还在的 → 删除；
 * - 会话早已结束、清理一直没做完的 → 再清理一次；
 * - 会话已结束、分片上传还挂着的 → 中止。
 *
 * 只报告、不动手的：
 * - 数据库里完全没有记录的对象。它可能来自恢复到较早时间点的数据库，也可能是另一套环境
 *   误用了同一个桶；自动删除的后果无法挽回，所以交给人判断。
 * - 数据库认为存在、对象存储里却没有的内容。这是数据丢失，立即告警。
 */
import { cleanupUpload, recountAll, requireStore, type AppContext } from '@damox/api';
import { sql } from 'kysely';
import { sendAlert } from '../alerts';
import type { JobDefinition, JobTools } from './types';

export interface ReconcileOptions {
  /** 只报告，不删除、不中止、不清理。 */
  dryRun?: boolean;
  /** 对象或分片上传至少存在这么久才会被处理，给进行中的操作留出时间。默认 1 小时。 */
  minAgeSeconds?: number;
}

interface Sampled<T> {
  count: number;
  sample: T[];
}

export interface ReconcileReport {
  status: 'finished';
  dryRun: boolean;
  startedAt: string;
  finishedAt: string;
  bucket: { objects: number; bytes: number; pendingMultipartUploads: number };
  database: {
    liveBlobs: number;
    liveBytes: number;
    pendingGcBlobs: number;
    pendingGcBytes: number;
    reservedBytes: number;
    uploadsByState: Record<string, number>;
  };
  findings: {
    /** 数据库认为存在，对象存储里没有。 */
    missingObjects: Sampled<{ blobId: string; repoId: string; objectKey: string }>;
    /** 对象大小与记录不一致。 */
    sizeMismatches: Sampled<{ blobId: string; objectKey: string; expected: number; actual: number }>;
    /** 数据库里没有任何记录的对象：只报告。 */
    unknownObjects: Sampled<{ objectKey: string; sizeBytes: number }> & { bytes: number };
    /** 记录显示已经清除或回收，对象却还在。 */
    leakedObjects: Sampled<{ objectKey: string; sizeBytes: number }> & { bytes: number; deleted: number };
    /** 会话结束超过一小时，对象或分片仍未清除。 */
    stuckCleanups: { count: number; retried: number };
    /** 会话已结束，分片上传仍然挂着。 */
    staleMultipartUploads: { count: number; aborted: number };
    /** 数据库里没有记录的分片上传：超过会话最长期限后中止。 */
    unknownMultipartUploads: { count: number; aborted: number };
    /** 回收期已过一天以上仍未删除的内容。 */
    overdueGcBlobs: number;
    /** 停在中间状态超过一小时的会话。 */
    stuckUploads: { completing: number; verifying: number; pastHardExpiry: number };
    /** 最近一天里签发次数达到上限的分片数。 */
    partSignLimitHits: number;
    quotaDrift: Sampled<{ userId: string; usedBytes: number; expectedUsedBytes: number; reservedBytes: number; expectedReservedBytes: number }>;
    starCountDrift: number;
    starCountRepaired: number;
  };
  /** 没有需要人工介入的发现。 */
  clean: boolean;
}

const SAMPLE = 20;
const LIVE_UPLOAD_STATES = new Set(['uploading', 'completing', 'verifying']);
/** 用来核对「对象是否都在」的内容编号上限；超过后这一项改为抽查不到的部分直接探测。 */
const PAGE = 1000;

function addSample<T>(target: Sampled<T>, item: T): void {
  target.count += 1;
  if (target.sample.length < SAMPLE) target.sample.push(item);
}

export async function reconcileStorage(
  ctx: AppContext,
  options: ReconcileOptions = {},
  tools?: Pick<JobTools, 'signal'>,
): Promise<ReconcileReport> {
  const store = requireStore(ctx);
  const dryRun = options.dryRun ?? false;
  const minAgeMs = (options.minAgeSeconds ?? 3600) * 1000;
  const prefix = ctx.config.storage?.keyPrefix ?? '';
  const startedAt = ctx.now();
  const stopIfAsked = () => {
    if (tools?.signal.aborted) throw new Error('对账被中断，下次重新开始');
  };

  const run = await ctx.db
    .insertInto('reconciliation_runs')
    .values({ started_at: startedAt, report: JSON.stringify({ status: 'running', dryRun }) })
    .returning('id')
    .executeTakeFirstOrThrow();

  const findings: ReconcileReport['findings'] = {
    missingObjects: { count: 0, sample: [] },
    sizeMismatches: { count: 0, sample: [] },
    unknownObjects: { count: 0, sample: [], bytes: 0 },
    leakedObjects: { count: 0, sample: [], bytes: 0, deleted: 0 },
    stuckCleanups: { count: 0, retried: 0 },
    staleMultipartUploads: { count: 0, aborted: 0 },
    unknownMultipartUploads: { count: 0, aborted: 0 },
    overdueGcBlobs: 0,
    stuckUploads: { completing: 0, verifying: 0, pastHardExpiry: 0 },
    partSignLimitHits: 0,
    quotaDrift: { count: 0, sample: [] },
    starCountDrift: 0,
    starCountRepaired: 0,
  };
  const bucket = { objects: 0, bytes: 0, pendingMultipartUploads: 0 };

  // ---- 1. 桶清单：每个对象都应当对得上一条记录 ---------------------------------
  const seenLiveBlobs = new Set<string>();
  let cursor: string | undefined;
  do {
    stopIfAsked();
    const page = await store.listObjects({ prefix, cursor, limit: PAGE });
    cursor = page.nextCursor ?? undefined;
    if (page.objects.length === 0) continue;
    const keys = page.objects.map((object) => object.key);
    // 先查会话、再查内容：会话显示已通过校验时，对应的内容记录一定已经提交。
    const uploads = await ctx.db
      .selectFrom('uploads')
      .select(['id', 'object_key', 'state', 'object_removed_at'])
      .where('object_key', 'in', keys)
      .execute();
    const blobs = await ctx.db
      .selectFrom('blobs')
      .select(['id', 'object_key', 'size_bytes', 'deleted_at'])
      .where('object_key', 'in', keys)
      .execute();
    const uploadByKey = new Map(uploads.map((row) => [row.object_key, row]));
    const blobByKey = new Map(blobs.map((row) => [row.object_key, row]));
    const now = ctx.now().getTime();

    for (const object of page.objects) {
      bucket.objects += 1;
      bucket.bytes += object.sizeBytes;
      const blob = blobByKey.get(object.key);
      const upload = uploadByKey.get(object.key);
      const oldEnough = now - object.lastModified.getTime() >= minAgeMs;

      if (blob && blob.deleted_at === null) {
        seenLiveBlobs.add(blob.id);
        if (blob.size_bytes !== object.sizeBytes) {
          addSample(findings.sizeMismatches, {
            blobId: blob.id,
            objectKey: object.key,
            expected: blob.size_bytes,
            actual: object.sizeBytes,
          });
        }
        continue;
      }
      if (!blob && !upload) {
        findings.unknownObjects.bytes += object.sizeBytes;
        addSample(findings.unknownObjects, { objectKey: object.key, sizeBytes: object.sizeBytes });
        continue;
      }
      if (!blob && upload && (LIVE_UPLOAD_STATES.has(upload.state) || upload.object_removed_at === null)) {
        // 进行中的会话，或者已结束但还没清理的（下面第 3 步处理）。
        continue;
      }
      // 到这里：内容记录显示已回收，或者会话记录显示已清除。对象不该还在。
      if (!oldEnough) continue;
      findings.leakedObjects.bytes += object.sizeBytes;
      addSample(findings.leakedObjects, { objectKey: object.key, sizeBytes: object.sizeBytes });
      if (!dryRun) {
        await store.deleteObject(object.key);
        findings.leakedObjects.deleted += 1;
      }
    }
  } while (cursor);

  // ---- 2. 反过来：每条有效的内容记录都应当有对象 -------------------------------
  let afterId = '00000000-0000-0000-0000-000000000000';
  for (;;) {
    stopIfAsked();
    const rows = await ctx.db
      .selectFrom('blobs')
      .select(['id', 'repo_id', 'object_key', 'size_bytes'])
      .where('deleted_at', 'is', null)
      .where('created_at', '<', startedAt)
      .where('id', '>', afterId)
      .orderBy('id')
      .limit(PAGE)
      .execute();
    if (rows.length === 0) break;
    afterId = rows[rows.length - 1]!.id;
    for (const row of rows) {
      if (seenLiveBlobs.has(row.id)) continue;
      // 清单里没看到：直接问一次对象存储，并确认记录此刻仍然有效（可能刚被回收）。
      const head = await store.headObject(row.object_key);
      if (head) {
        if (head.sizeBytes !== row.size_bytes) {
          addSample(findings.sizeMismatches, {
            blobId: row.id,
            objectKey: row.object_key,
            expected: row.size_bytes,
            actual: head.sizeBytes,
          });
        }
        continue;
      }
      const still = await ctx.db
        .selectFrom('blobs')
        .select('id')
        .where('id', '=', row.id)
        .where('deleted_at', 'is', null)
        .where('deleting_at', 'is', null)
        .executeTakeFirst();
      if (still) addSample(findings.missingObjects, { blobId: row.id, repoId: row.repo_id, objectKey: row.object_key });
    }
  }

  // ---- 3. 清理没做完的会话 ------------------------------------------------------
  const cutoff = new Date(startedAt.getTime() - minAgeMs);
  const stuck = await sql<{ id: string }>`
    SELECT u.id
    FROM uploads u
    WHERE u.state IN ('verified', 'failed', 'aborted', 'expired')
      AND u.object_removed_at IS NULL
      AND u.updated_at < ${cutoff}
      AND NOT EXISTS (SELECT 1 FROM blobs b WHERE b.object_key = u.object_key)
    ORDER BY u.updated_at
    LIMIT 500
  `.execute(ctx.db);
  findings.stuckCleanups.count = stuck.rows.length;
  if (!dryRun) {
    for (const { id } of stuck.rows) {
      stopIfAsked();
      const result = await cleanupUpload(ctx, id);
      if (result === 'cleaned') findings.stuckCleanups.retried += 1;
    }
  }

  // ---- 4. 挂着的分片上传 --------------------------------------------------------
  // 一个分片上传是不是数据库里记着的那一个，只看对象键和会话状态，不比较上传编号。
  // Cloudflare R2 每次列出来的编号都是另一个字符串：和创建时返回的不同，两次列出来的也互不相同
  // （哪一个都可以拿去查分片、中止）。按编号比较的话，R2 上每一个进行中的上传都会被当成多余的而中止。
  // 对象键是每个会话独有的（uploads.object_key 唯一），键对得上、会话还在进行，就不动它。
  // 同一个键上万一多出一个（创建时存储侧成功但响应丢了，重试又建了一个），留到会话结束后一起中止：
  // 没有人拿着它的编号，里面不会有分片。
  const unknownMaxAgeMs = (ctx.config.limits.uploadMaxLifetimeSeconds + 24 * 3600) * 1000;
  let multipartCursor: { key: string; uploadId: string } | undefined;
  do {
    stopIfAsked();
    const page = await store.listMultipartUploads({ cursor: multipartCursor, limit: PAGE });
    multipartCursor = page.nextCursor ?? undefined;
    const pending = page.uploads.filter((upload) => upload.key.startsWith(prefix));
    if (pending.length === 0) continue;
    const rows = await ctx.db
      .selectFrom('uploads')
      .select(['object_key', 'state'])
      .where(
        'object_key',
        'in',
        pending.map((upload) => upload.key),
      )
      .execute();
    const rowByKey = new Map(rows.map((row) => [row.object_key, row]));
    const now = ctx.now().getTime();
    for (const upload of pending) {
      bucket.pendingMultipartUploads += 1;
      const row = rowByKey.get(upload.key);
      const ageMs = now - upload.initiatedAt.getTime();
      if (row && (row.state === 'uploading' || row.state === 'completing')) continue;
      if (row) {
        if (ageMs < minAgeMs) continue;
        findings.staleMultipartUploads.count += 1;
        if (!dryRun) {
          // 用列出来的编号中止：会话记着的那个这时可能已经合并或中止过了。
          await store.abortMultipartUpload(upload.key, upload.uploadId);
          findings.staleMultipartUploads.aborted += 1;
        }
      } else {
        // 创建会话时事务没提交成功、随后的中止也没做成，就会留下这样的分片上传。
        findings.unknownMultipartUploads.count += 1;
        if (!dryRun && ageMs > unknownMaxAgeMs) {
          await store.abortMultipartUpload(upload.key, upload.uploadId);
          findings.unknownMultipartUploads.aborted += 1;
        }
      }
    }
  } while (multipartCursor);

  // ---- 5. 进行中的上传与数据库用量 ----------------------------------------------
  const now = ctx.now();
  const hourAgo = new Date(now.getTime() - 3600_000);
  const dayAgo = new Date(now.getTime() - 24 * 3600_000);
  const [uploadStates, stuckStates, blobTotals, reserved, overdue, signHits] = await Promise.all([
    ctx.db
      .selectFrom('uploads')
      .select((eb) => ['state', eb.fn.countAll<number>().as('n')])
      .where('state', 'in', ['uploading', 'completing', 'verifying'])
      .groupBy('state')
      .execute(),
    ctx.db
      .selectFrom('uploads')
      .select((eb) => [
        eb.fn.count<number>('id').filterWhere((w) => w.and([w('state', '=', 'completing'), w('updated_at', '<', hourAgo)])).as('completing'),
        eb.fn.count<number>('id').filterWhere((w) => w.and([w('state', '=', 'verifying'), w('completed_at', '<', hourAgo)])).as('verifying'),
        eb.fn.count<number>('id').filterWhere((w) => w.and([w('state', '=', 'uploading'), w('hard_expires_at', '<', hourAgo)])).as('past_hard_expiry'),
      ])
      .where('state', 'in', ['uploading', 'completing', 'verifying'])
      .executeTakeFirstOrThrow(),
    ctx.db
      .selectFrom('blobs')
      .select((eb) => [
        eb.fn.count<number>('id').filterWhere('orphaned_at', 'is', null).as('live'),
        eb.fn.coalesce(eb.fn.sum<number>('size_bytes').filterWhere('orphaned_at', 'is', null), eb.lit(0)).as('live_bytes'),
        eb.fn.count<number>('id').filterWhere('orphaned_at', 'is not', null).as('pending'),
        eb.fn.coalesce(eb.fn.sum<number>('size_bytes').filterWhere('orphaned_at', 'is not', null), eb.lit(0)).as('pending_bytes'),
      ])
      .where('deleted_at', 'is', null)
      .executeTakeFirstOrThrow(),
    ctx.db
      .selectFrom('reservations')
      .select((eb) => eb.fn.coalesce(eb.fn.sum<number>('bytes'), eb.lit(0)).as('total'))
      .where('state', '=', 'active')
      .executeTakeFirstOrThrow(),
    ctx.db
      .selectFrom('blobs')
      .select((eb) => eb.fn.countAll<number>().as('n'))
      .where('orphaned_at', 'is not', null)
      .where('deleted_at', 'is', null)
      .where('purge_after', '<', dayAgo)
      .executeTakeFirstOrThrow(),
    ctx.db
      .selectFrom('upload_parts')
      .select((eb) => eb.fn.countAll<number>().as('n'))
      .where('sign_count', '>=', ctx.config.limits.maxSignsPerPart)
      .where('last_signed_at', '>', dayAgo)
      .executeTakeFirstOrThrow(),
  ]);
  findings.stuckUploads = {
    completing: Number(stuckStates.completing),
    verifying: Number(stuckStates.verifying),
    pastHardExpiry: Number(stuckStates.past_hard_expiry),
  };
  findings.overdueGcBlobs = Number(overdue.n);
  findings.partSignLimitHits = Number(signHits.n);

  const recount = await recountAll(ctx);
  findings.starCountDrift = recount.starCountDrift;
  for (const item of recount.quotaDrift) {
    addSample(findings.quotaDrift, {
      userId: item.userId,
      usedBytes: item.usedBytes,
      expectedUsedBytes: item.expectedUsedBytes,
      reservedBytes: item.reservedBytes,
      expectedReservedBytes: item.expectedReservedBytes,
    });
  }
  // 星标数是可以按明细重建的缓存，直接重建。配额偏差涉及账务，只报告，由人确认后用命令行修正。
  if (recount.starCountDrift > 0 && !dryRun) {
    const repaired = await sql`
      UPDATE repositories r
      SET star_count = (SELECT count(*) FROM stars s WHERE s.repo_id = r.id)
      WHERE r.star_count <> (SELECT count(*) FROM stars s WHERE s.repo_id = r.id)
    `.execute(ctx.db);
    findings.starCountRepaired = Number(repaired.numAffectedRows ?? 0n);
  }

  const critical = findings.missingObjects.count > 0 || findings.sizeMismatches.count > 0;
  const needsAttention =
    critical ||
    findings.unknownObjects.count > 0 ||
    findings.quotaDrift.count > 0 ||
    findings.overdueGcBlobs > 0 ||
    findings.stuckUploads.completing + findings.stuckUploads.verifying + findings.stuckUploads.pastHardExpiry > 0 ||
    findings.stuckCleanups.count > findings.stuckCleanups.retried;

  const report: ReconcileReport = {
    status: 'finished',
    dryRun,
    startedAt: startedAt.toISOString(),
    finishedAt: ctx.now().toISOString(),
    bucket,
    database: {
      liveBlobs: Number(blobTotals.live),
      liveBytes: Number(blobTotals.live_bytes),
      pendingGcBlobs: Number(blobTotals.pending),
      pendingGcBytes: Number(blobTotals.pending_bytes),
      reservedBytes: Number(reserved.total),
      uploadsByState: Object.fromEntries(uploadStates.map((row) => [row.state, Number(row.n)])),
    },
    findings,
    clean: !needsAttention,
  };
  await ctx.db
    .updateTable('reconciliation_runs')
    .set({ finished_at: ctx.now(), report: JSON.stringify(report) })
    .where('id', '=', run.id)
    .execute();

  if (needsAttention) {
    await sendAlert(ctx, {
      kind: 'reconcile.findings',
      severity: critical ? 'critical' : 'warning',
      title: critical
        ? '对账发现对象存储与数据库不一致：有内容丢失或大小不符'
        : '对账发现需要人工确认的项目',
      details: {
        runId: run.id,
        missingObjects: findings.missingObjects.count,
        sizeMismatches: findings.sizeMismatches.count,
        unknownObjects: findings.unknownObjects.count,
        unknownObjectBytes: findings.unknownObjects.bytes,
        quotaDrift: findings.quotaDrift.count,
        overdueGcBlobs: findings.overdueGcBlobs,
        stuckUploads: findings.stuckUploads,
        stuckCleanups: findings.stuckCleanups,
      },
    }).catch((error) => ctx.log.error('对账告警发送失败', { error }));
  }
  return report;
}

export const reconcileStorageJob: JobDefinition = {
  run: async (ctx, payload, tools) => {
    const report = await reconcileStorage(ctx, { dryRun: payload.dryRun === true }, tools);
    return { clean: report.clean, objects: report.bucket.objects, bytes: report.bucket.bytes };
  },
};
