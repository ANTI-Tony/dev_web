/**
 * 按保留期清除不再需要的记录。
 *
 * 保留期（隐私说明里写的是同一组数字，改这里时要一起改）：
 * - 登录会话：到期后 1 天；主动退出或被撤销的，30 天后删除
 * - 下载会话（含访客标识的摘要）：30 天
 * - 举报里留的联系邮箱：处理完毕 180 天后清空
 * - 限流计数：2 天；幂等键：7 天；登录流程：到期后 1 小时
 * - 已完成的任务：7 天；死信任务：90 天；已转发的事件：14 天
 * - 已结束上传的分片记录：7 天；对账记录：180 天；操作计数：400 天；运行计数（请求数、分片次数）：30 天
 * 审计记录不在这里清除。
 */
import { sql } from 'kysely';
import type { AppContext } from '@damox/api';
import type { JobDefinition } from './types';

export const RETENTION_DAYS = {
  sessionAfterExpiry: 1,
  sessionAfterRevoke: 30,
  downloadSessions: 30,
  reportContactEmail: 180,
  rateLimits: 2,
  idempotencyKeys: 7,
  succeededJobs: 7,
  deadJobs: 90,
  dispatchedEvents: 14,
  uploadParts: 7,
  reconciliationRuns: 180,
  storageOps: 400,
  metricCounters: 30,
} as const;

export async function maintenance(ctx: AppContext): Promise<Record<string, number>> {
  const db = ctx.db;
  const now = ctx.now();
  const daysAgo = (days: number) => new Date(now.getTime() - days * 24 * 3600_000);
  const removed: Record<string, number> = {};
  const count = (result: { numAffectedRows?: bigint }) => Number(result.numAffectedRows ?? 0n);

  removed.sessions = count(
    await sql`
      DELETE FROM sessions
      WHERE expires_at < ${daysAgo(RETENTION_DAYS.sessionAfterExpiry)}
         OR revoked_at < ${daysAgo(RETENTION_DAYS.sessionAfterRevoke)}
    `.execute(db),
  );
  removed.authFlows = count(
    await sql`DELETE FROM auth_flows WHERE expires_at < ${new Date(now.getTime() - 3600_000)}`.execute(db),
  );
  removed.downloadSessions = count(
    await sql`DELETE FROM download_sessions WHERE created_at < ${daysAgo(RETENTION_DAYS.downloadSessions)}`.execute(db),
  );
  removed.reportContactEmails = count(
    await sql`
      UPDATE reports SET contact_email = NULL
      WHERE contact_email IS NOT NULL AND status <> 'open' AND decided_at < ${daysAgo(RETENTION_DAYS.reportContactEmail)}
    `.execute(db),
  );
  removed.rateLimits = count(
    await sql`DELETE FROM rate_limits WHERE window_start < ${daysAgo(RETENTION_DAYS.rateLimits)}`.execute(db),
  );
  removed.idempotencyKeys = count(
    await sql`DELETE FROM idempotency_keys WHERE created_at < ${daysAgo(RETENTION_DAYS.idempotencyKeys)}`.execute(db),
  );
  removed.jobs = count(
    await sql`
      DELETE FROM jobs
      WHERE (state = 'succeeded' AND finished_at < ${daysAgo(RETENTION_DAYS.succeededJobs)})
         OR (state = 'dead' AND finished_at < ${daysAgo(RETENTION_DAYS.deadJobs)})
    `.execute(db),
  );
  removed.outbox = count(
    await sql`DELETE FROM outbox WHERE dispatched_at < ${daysAgo(RETENTION_DAYS.dispatchedEvents)}`.execute(db),
  );
  removed.uploadParts = count(
    await sql`
      DELETE FROM upload_parts p
      USING uploads u
      WHERE u.id = p.upload_id
        AND u.state IN ('verified', 'failed', 'aborted', 'expired')
        AND u.updated_at < ${daysAgo(RETENTION_DAYS.uploadParts)}
    `.execute(db),
  );
  removed.reconciliationRuns = count(
    await sql`DELETE FROM reconciliation_runs WHERE started_at < ${daysAgo(RETENTION_DAYS.reconciliationRuns)}`.execute(db),
  );
  removed.storageOps = count(
    await sql`DELETE FROM storage_ops WHERE day < ${daysAgo(RETENTION_DAYS.storageOps).toISOString().slice(0, 10)}::date`.execute(db),
  );
  removed.metricCounters = count(
    await sql`DELETE FROM metric_counters WHERE bucket_start < ${daysAgo(RETENTION_DAYS.metricCounters)}`.execute(db),
  );
  return removed;
}

export const maintenanceJob: JobDefinition = {
  run: async (ctx) => maintenance(ctx),
};
