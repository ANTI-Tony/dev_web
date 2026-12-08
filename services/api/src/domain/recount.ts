/**
 * 按明细重建可以重建的缓存，并核对配额账务。
 *
 * - 星标数应当等于 stars 表的行数；
 * - 已用空间应当等于名下未孤立内容的字节数之和；
 * - 预留空间应当等于未结清预留的字节数之和；
 * - 两者的累计应当与配额账本一致。
 *
 * 每日对账任务调用它来发现偏差；`fix` 只在人工确认之后使用。
 */
import { sql } from 'kysely';
import type { AppContext } from '../context';
import { inTransaction } from '../db/connection';
import { lockQuota } from './quota';

export interface QuotaDrift {
  userId: string;
  usedBytes: number;
  expectedUsedBytes: number;
  reservedBytes: number;
  expectedReservedBytes: number;
  ledgerUsedBytes: number;
  ledgerReservedBytes: number;
}

export interface RecountReport {
  starCountDrift: number;
  quotaDrift: QuotaDrift[];
  fixed: boolean;
}

export async function recountAll(ctx: AppContext, options: { fix?: boolean } = {}): Promise<RecountReport> {
  const db = ctx.db;

  const stars = await sql<{ n: number }>`
    SELECT count(*)::int AS n
    FROM repositories r
    WHERE r.star_count <> (SELECT count(*) FROM stars s WHERE s.repo_id = r.id)
  `.execute(db);
  const starCountDrift = stars.rows[0]?.n ?? 0;

  const drift = await sql<{
    user_id: string;
    used_bytes: number;
    expected_used: number;
    reserved_bytes: number;
    expected_reserved: number;
    ledger_used: number;
    ledger_reserved: number;
  }>`
    SELECT q.user_id,
           q.used_bytes,
           coalesce(b.total, 0) AS expected_used,
           q.reserved_bytes,
           coalesce(v.total, 0) AS expected_reserved,
           coalesce(l.used, 0) AS ledger_used,
           coalesce(l.reserved, 0) AS ledger_reserved
    FROM quotas q
    LEFT JOIN (
      SELECT owner_id, sum(size_bytes) AS total FROM blobs WHERE orphaned_at IS NULL AND deleted_at IS NULL GROUP BY owner_id
    ) b ON b.owner_id = q.user_id
    LEFT JOIN (
      SELECT user_id, sum(bytes) AS total FROM reservations WHERE state = 'active' GROUP BY user_id
    ) v ON v.user_id = q.user_id
    LEFT JOIN (
      SELECT user_id, sum(used_delta) AS used, sum(reserved_delta) AS reserved FROM quota_ledger GROUP BY user_id
    ) l ON l.user_id = q.user_id
    WHERE q.used_bytes <> coalesce(b.total, 0)
       OR q.reserved_bytes <> coalesce(v.total, 0)
       OR q.used_bytes <> coalesce(l.used, 0)
       OR q.reserved_bytes <> coalesce(l.reserved, 0)
    ORDER BY q.user_id
    LIMIT 500
  `.execute(db);

  const quotaDrift: QuotaDrift[] = drift.rows.map((row) => ({
    userId: row.user_id,
    usedBytes: Number(row.used_bytes),
    expectedUsedBytes: Number(row.expected_used),
    reservedBytes: Number(row.reserved_bytes),
    expectedReservedBytes: Number(row.expected_reserved),
    ledgerUsedBytes: Number(row.ledger_used),
    ledgerReservedBytes: Number(row.ledger_reserved),
  }));

  if (options.fix) {
    await sql`
      UPDATE repositories r
      SET star_count = (SELECT count(*) FROM stars s WHERE s.repo_id = r.id)
      WHERE r.star_count <> (SELECT count(*) FROM stars s WHERE s.repo_id = r.id)
    `.execute(db);
    for (const item of quotaDrift) {
      await inTransaction(db, async (tx) => {
        const now = ctx.now();
        const quota = await lockQuota(tx, item.userId);
        const used = await tx
          .selectFrom('blobs')
          .select((eb) => eb.fn.coalesce(eb.fn.sum<number>('size_bytes'), eb.lit(0)).as('total'))
          .where('owner_id', '=', item.userId)
          .where('orphaned_at', 'is', null)
          .where('deleted_at', 'is', null)
          .executeTakeFirstOrThrow();
        const reserved = await tx
          .selectFrom('reservations')
          .select((eb) => eb.fn.coalesce(eb.fn.sum<number>('bytes'), eb.lit(0)).as('total'))
          .where('user_id', '=', item.userId)
          .where('state', '=', 'active')
          .executeTakeFirstOrThrow();
        const ledger = await tx
          .selectFrom('quota_ledger')
          .select((eb) => [
            eb.fn.coalesce(eb.fn.sum<number>('used_delta'), eb.lit(0)).as('used'),
            eb.fn.coalesce(eb.fn.sum<number>('reserved_delta'), eb.lit(0)).as('reserved'),
          ])
          .where('user_id', '=', item.userId)
          .executeTakeFirstOrThrow();
        // 先把配额行改成明细算出来的值，再补一条账本记录，使账本累计与之相等。
        await tx
          .updateTable('quotas')
          .set({ used_bytes: Number(used.total), reserved_bytes: Number(reserved.total), updated_at: now })
          .where('user_id', '=', item.userId)
          .execute();
        const usedDelta = Number(used.total) - Number(ledger.used);
        const reservedDelta = Number(reserved.total) - Number(ledger.reserved);
        if (usedDelta !== 0 || reservedDelta !== 0) {
          await tx
            .insertInto('quota_ledger')
            .values({
              user_id: item.userId,
              kind: 'adjust',
              used_delta: usedDelta,
              reserved_delta: reservedDelta,
              ref_type: 'admin',
              ref_id: 'recount',
              note: `对账修正：配额行原为 used=${quota.used_bytes} reserved=${quota.reserved_bytes}`,
              created_at: now,
            })
            .execute();
        }
      });
    }
  }
  return { starCountDrift, quotaDrift, fixed: Boolean(options.fix) };
}

