/**
 * 回收不再被引用的文件内容。
 *
 * 引用归零的内容先进入回收期（默认 7 天；加急处置为立即）。到期后这里逐个处理：
 * 锁住内容行，再次核对引用，确认没有任何版本引用它，才删除对象。
 * 删除分三步：标记 deleting_at（事务内）→ 删除对象 → 标记 deleted_at。中途失败可以重来。
 */
import { applyQuota, audit, inTransaction, lockQuota, requireStore, type AppContext } from '@damox/api';
import { sendAlert } from '../alerts';
import type { JobDefinition, JobTools } from './types';

export interface GcResult {
  examined: number;
  deleted: number;
  deletedBytes: number;
  /** 核对时发现仍被引用、因而撤销回收的内容。正常情况下应当为 0。 */
  rescued: number;
}

export async function gcBlobs(
  ctx: AppContext,
  options: { blobIds?: string[]; limit?: number } = {},
  tools?: Pick<JobTools, 'signal'>,
): Promise<GcResult> {
  const store = requireStore(ctx);
  const result: GcResult = { examined: 0, deleted: 0, deletedBytes: 0, rescued: 0 };
  if (options.blobIds && options.blobIds.length === 0) return result;

  let query = ctx.db
    .selectFrom('blobs')
    .select(['id', 'owner_id'])
    .where('orphaned_at', 'is not', null)
    .where('deleted_at', 'is', null)
    .where('purge_after', '<=', ctx.now());
  if (options.blobIds) query = query.where('id', 'in', options.blobIds);
  const candidates = await query.orderBy('purge_after').limit(options.limit ?? 500).execute();

  for (const candidate of candidates) {
    if (tools?.signal.aborted) break;
    result.examined += 1;
    const decision = await inTransaction(ctx.db, async (tx) => {
      const now = ctx.now();
      // 锁的顺序与其余代码一致：配额行 → 内容行。
      await lockQuota(tx, candidate.owner_id);
      const blob = await tx.selectFrom('blobs').selectAll().where('id', '=', candidate.id).forUpdate().executeTakeFirst();
      if (!blob || blob.deleted_at !== null || blob.orphaned_at === null) return null;
      if (blob.purge_after === null || blob.purge_after > now) return null;

      const reference = await tx
        .selectFrom('release_files')
        .select(['id', 'release_id'])
        .where('blob_id', '=', blob.id)
        .limit(1)
        .executeTakeFirst();
      if (reference) {
        // 不应该出现：孤立的内容不会被重新引用。保险起见宁可不删：撤销回收、把占用记回去、留下记录。
        await tx
          .updateTable('blobs')
          .set({ orphaned_at: null, purge_after: null, deleting_at: null, purge_expedited: false })
          .where('id', '=', blob.id)
          .execute();
        await applyQuota(tx, now, blob.owner_id, {
          kind: 'adjust',
          usedDelta: blob.size_bytes,
          refType: 'blob',
          refId: blob.id,
          note: '回收前核对发现仍被引用，撤销回收',
        });
        await audit(tx, now, {
          actorId: null,
          actorKind: 'system',
          action: 'blob.gc_rescued',
          objectType: 'blob',
          objectId: blob.id,
          reason: '回收前核对发现仍被引用',
          metadata: { releaseFileId: reference.id, releaseId: reference.release_id, sizeBytes: blob.size_bytes },
        });
        return { kind: 'rescued' as const, blob };
      }
      await tx.updateTable('blobs').set({ deleting_at: now }).where('id', '=', blob.id).execute();
      return { kind: 'delete' as const, blob };
    });
    if (!decision) continue;

    if (decision.kind === 'rescued') {
      result.rescued += 1;
      await sendAlert(ctx, {
        kind: 'gc.referenced_orphan',
        severity: 'critical',
        title: '回收任务发现已标记回收的内容仍被引用，已撤销回收',
        details: { blobId: decision.blob.id, repoId: decision.blob.repo_id },
      }).catch(() => undefined);
      continue;
    }

    await store.deleteObject(decision.blob.object_key);
    await ctx.db
      .updateTable('blobs')
      .set({ deleted_at: ctx.now() })
      .where('id', '=', decision.blob.id)
      .where('deleted_at', 'is', null)
      .execute();
    result.deleted += 1;
    result.deletedBytes += decision.blob.size_bytes;
  }
  return result;
}

export const gcBlobsJob: JobDefinition = {
  run: async (ctx, payload, tools) => {
    const blobIds = Array.isArray(payload.blobIds)
      ? payload.blobIds.filter((id): id is string => typeof id === 'string')
      : undefined;
    return { ...(await gcBlobs(ctx, { blobIds }, tools)) };
  },
};
