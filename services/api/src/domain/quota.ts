/**
 * 配额账务。
 *
 * used_bytes     已通过校验、仍被引用的内容
 * reserved_bytes 进行中的上传预留的额度
 *
 * 所有变动都先锁住账号的配额行，并同时写一条账本记录；两边的累计应当始终相等，
 * 对账作业据此发现偏差。
 */
import type { Quota } from '@damox/contracts';
import type { DbOrTx } from '../db/connection';
import type { QuotaRow } from '../db/schema';
import { errors } from '../lib/errors';

export async function lockQuota(tx: DbOrTx, userId: string): Promise<QuotaRow> {
  const row = await tx.selectFrom('quotas').selectAll().where('user_id', '=', userId).forUpdate().executeTakeFirst();
  if (!row) throw errors.notFound('这个账号没有配额记录。');
  return row;
}

export async function lockQuotas(tx: DbOrTx, userIds: string[]): Promise<void> {
  const unique = [...new Set(userIds)].sort();
  if (unique.length === 0) return;
  await tx.selectFrom('quotas').select('user_id').where('user_id', 'in', unique).orderBy('user_id').forUpdate().execute();
}

export interface QuotaChange {
  kind: 'reserve' | 'commit' | 'release' | 'free' | 'adjust';
  usedDelta?: number;
  reservedDelta?: number;
  refType: 'upload' | 'blob' | 'admin';
  refId: string;
  note?: string;
}

/** 调用前必须已经锁住配额行。 */
export async function applyQuota(tx: DbOrTx, now: Date, userId: string, change: QuotaChange): Promise<void> {
  const usedDelta = change.usedDelta ?? 0;
  const reservedDelta = change.reservedDelta ?? 0;
  if (usedDelta !== 0 || reservedDelta !== 0) {
    await tx
      .updateTable('quotas')
      .set((eb) => ({
        used_bytes: eb('used_bytes', '+', usedDelta),
        reserved_bytes: eb('reserved_bytes', '+', reservedDelta),
        updated_at: now,
      }))
      .where('user_id', '=', userId)
      .execute();
  }
  await tx
    .insertInto('quota_ledger')
    .values({
      user_id: userId,
      kind: change.kind,
      used_delta: usedDelta,
      reserved_delta: reservedDelta,
      ref_type: change.refType,
      ref_id: change.refId,
      note: change.note ?? null,
      created_at: now,
    })
    .execute();
}

/** 结清一条预留：归集为实际用量（commit）或者释放（release）。重复结清不产生第二次变动。 */
export async function settleReservation(
  tx: DbOrTx,
  now: Date,
  uploadId: string,
  outcome: { kind: 'commit'; usedBytes: number } | { kind: 'release' },
  note?: string,
): Promise<boolean> {
  const reservation = await tx
    .selectFrom('reservations')
    .select(['id', 'user_id', 'bytes', 'state'])
    .where('upload_id', '=', uploadId)
    .forUpdate()
    .executeTakeFirst();
  if (!reservation || reservation.state !== 'active') return false;
  await tx
    .updateTable('reservations')
    .set({ state: outcome.kind === 'commit' ? 'committed' : 'released', settled_at: now })
    .where('id', '=', reservation.id)
    .execute();
  await applyQuota(tx, now, reservation.user_id, {
    kind: outcome.kind,
    usedDelta: outcome.kind === 'commit' ? outcome.usedBytes : 0,
    reservedDelta: -reservation.bytes,
    refType: 'upload',
    refId: uploadId,
    note,
  });
  return true;
}

export function presentQuota(row: QuotaRow, activeUploads: number): Quota {
  return {
    storageLimitBytes: row.storage_limit_bytes,
    usedBytes: row.used_bytes,
    reservedBytes: row.reserved_bytes,
    remainingBytes: Math.max(0, row.storage_limit_bytes - row.used_bytes - row.reserved_bytes),
    maxFileBytes: row.max_file_bytes,
    maxReleaseBytes: row.max_release_bytes,
    maxConcurrentUploads: row.max_concurrent_uploads,
    activeUploads,
  };
}

export async function countActiveUploads(db: DbOrTx, userId: string): Promise<number> {
  const row = await db
    .selectFrom('uploads')
    .select((eb) => eb.fn.countAll<number>().as('n'))
    .where('owner_id', '=', userId)
    .where('state', 'in', ['uploading', 'completing'])
    .executeTakeFirstOrThrow();
  return Number(row.n);
}
