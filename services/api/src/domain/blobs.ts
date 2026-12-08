/**
 * 文件内容的引用与回收。
 *
 * 引用数就是 release_files 里指向它的行数。引用归零的内容标记为孤立：
 * 立刻不再计入配额，回收期满后由 GC 再次核对引用并删除对象。
 * 孤立的内容不会被重新引用（复用只找未孤立的内容），所以「已释放的额度又被占用」不会发生。
 */
import type { AppContext } from '../context';
import type { DbOrTx } from '../db/connection';
import { emit } from './outbox';
import { applyQuota, lockQuotas } from './quota';

export interface OrphanedBlob {
  id: string;
  ownerId: string;
  sizeBytes: number;
}

/**
 * 在移除了一批引用之后调用：把不再被引用的内容标记为孤立并释放配额。
 *
 * 锁的顺序固定为「配额行 → 内容行」，与校验归集的顺序一致，避免互相等待。
 * @param purgeNow 加急处置：跳过回收期。
 */
export async function orphanUnreferencedBlobs(
  ctx: AppContext,
  tx: DbOrTx,
  blobIds: Array<string | null>,
  options: { purgeNow?: boolean } = {},
): Promise<OrphanedBlob[]> {
  const ids = [...new Set(blobIds.filter((id): id is string => id !== null))].sort();
  if (ids.length === 0) return [];
  const now = ctx.now();

  const owners = await tx.selectFrom('blobs').select('owner_id').distinct().where('id', 'in', ids).execute();
  await lockQuotas(
    tx,
    owners.map((row) => row.owner_id),
  );

  const candidates = await tx
    .selectFrom('blobs')
    .select(['id', 'owner_id', 'size_bytes'])
    .where('id', 'in', ids)
    .where('orphaned_at', 'is', null)
    .orderBy('id')
    .forUpdate()
    .execute();
  if (candidates.length === 0) return [];

  const referenced = await tx
    .selectFrom('release_files')
    .select('blob_id')
    .distinct()
    .where(
      'blob_id',
      'in',
      candidates.map((blob) => blob.id),
    )
    .execute();
  const stillReferenced = new Set(referenced.map((row) => row.blob_id));

  const purgeAfter = options.purgeNow ? now : new Date(now.getTime() + ctx.config.limits.blobGcGraceSeconds * 1000);
  const orphaned: OrphanedBlob[] = [];
  for (const blob of candidates) {
    if (stillReferenced.has(blob.id)) continue;
    await tx
      .updateTable('blobs')
      .set({ orphaned_at: now, purge_after: purgeAfter, ...(options.purgeNow ? { purge_expedited: true } : {}) })
      .where('id', '=', blob.id)
      .execute();
    await applyQuota(tx, now, blob.owner_id, {
      kind: 'free',
      usedDelta: -blob.size_bytes,
      refType: 'blob',
      refId: blob.id,
      note: options.purgeNow ? '加急处置，引用归零' : '引用归零，进入回收期',
    });
    orphaned.push({ id: blob.id, ownerId: blob.owner_id, sizeBytes: blob.size_bytes });
  }

  if (options.purgeNow && orphaned.length > 0) {
    await emit(tx, now, 'blob.purge', { blobIds: orphaned.map((blob) => blob.id) });
  }
  return orphaned;
}

/** 已经孤立、但回收期未满的内容改为立即回收（加急处置）。 */
export async function expediteOrphans(ctx: AppContext, tx: DbOrTx, repoId: string): Promise<number> {
  const now = ctx.now();
  const rows = await tx
    .updateTable('blobs')
    .set({ purge_after: now, purge_expedited: true })
    .where('repo_id', '=', repoId)
    .where('orphaned_at', 'is not', null)
    .where('deleted_at', 'is', null)
    .where('purge_after', '>', now)
    .returning('id')
    .execute();
  if (rows.length > 0) await emit(tx, now, 'blob.purge', { blobIds: rows.map((row) => row.id) });
  // 这个仓库里其余已经孤立的内容（到期待回收的、对象已经删掉的）也记为加急：
  // 备份桶里如果还留着它们的副本，下一轮备份就清掉，不等保留期。
  await tx
    .updateTable('blobs')
    .set({ purge_expedited: true })
    .where('repo_id', '=', repoId)
    .where('orphaned_at', 'is not', null)
    .where('purge_expedited', '=', false)
    .execute();
  return rows.length;
}
