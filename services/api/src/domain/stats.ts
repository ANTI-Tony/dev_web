/**
 * 运行指标与费用估算。管理后台和预算检查任务共用。
 */
import type { OpsStats } from '@damox/contracts';
import type { AppContext } from '../context';
import { uploadsPaused } from './flags';
import { iso } from './repos';

/**
 * Cloudflare R2 Standard 的公布单价（美元）。按十进制 GB 计费，业务容量以 GiB 标示。
 * 价格变动时改这里；估算不含免费额度，也不含数据库、计算等其他服务。
 */
export const R2_PRICING = {
  storagePerGbMonth: 0.015,
  classAPerMillion: 4.5,
  classBPerMillion: 0.36,
} as const;

export function estimateStorageCostUsd(input: { storedBytes: number; classA: number; classB: number }): number {
  const cost =
    (input.storedBytes / 1e9) * R2_PRICING.storagePerGbMonth +
    (input.classA / 1e6) * R2_PRICING.classAPerMillion +
    (input.classB / 1e6) * R2_PRICING.classBPerMillion;
  return Math.round(cost * 10_000) / 10_000;
}

const secondsSince = (now: Date, then: Date | null | undefined): number | null =>
  then ? Math.max(0, Math.round((now.getTime() - then.getTime()) / 1000)) : null;

export async function collectOpsStats(ctx: AppContext): Promise<OpsStats> {
  const db = ctx.db;
  const now = ctx.now();
  const month = iso(now).slice(0, 7);
  const dayAgo = new Date(now.getTime() - 24 * 3600_000);

  const [users, repos, blobs, reserved, uploads, failed, jobs, reports, ops, paused] = await Promise.all([
    db
      .selectFrom('users')
      .select((eb) => [
        eb.fn.count<number>('id').filterWhere('account_state', '<>', 'deleted').as('total'),
        eb.fn.count<number>('id').filterWhere('account_state', '=', 'frozen').as('frozen'),
      ])
      .executeTakeFirstOrThrow(),
    db
      .selectFrom('repositories')
      .select((eb) => [
        eb.fn.count<number>('id').filterWhere('state', '<>', 'deleted').as('total'),
        eb.fn
          .count<number>('id')
          .filterWhere((w) => w.and([w('state', '=', 'active'), w('latest_release_id', 'is not', null)]))
          .as('published'),
        eb.fn.count<number>('id').filterWhere('state', '=', 'taken_down').as('taken_down'),
      ])
      .executeTakeFirstOrThrow(),
    db
      .selectFrom('blobs')
      .select((eb) => [
        eb.fn
          .coalesce(eb.fn.sum<number>('size_bytes').filterWhere('orphaned_at', 'is', null), eb.lit(0))
          .as('live'),
        eb.fn
          .coalesce(eb.fn.sum<number>('size_bytes').filterWhere('orphaned_at', 'is not', null), eb.lit(0))
          .as('pending_gc'),
      ])
      .where('deleted_at', 'is', null)
      .executeTakeFirstOrThrow(),
    db
      .selectFrom('reservations')
      .select((eb) => eb.fn.coalesce(eb.fn.sum<number>('bytes'), eb.lit(0)).as('total'))
      .where('state', '=', 'active')
      .executeTakeFirstOrThrow(),
    db
      .selectFrom('uploads')
      .select((eb) => [
        eb.fn.count<number>('id').filterWhere('state', 'in', ['uploading', 'completing']).as('active'),
        eb.fn.count<number>('id').filterWhere('state', '=', 'verifying').as('verifying'),
        eb.fn.min('completed_at').filterWhere('state', '=', 'verifying').as('oldest_verifying'),
      ])
      .where('state', 'in', ['uploading', 'completing', 'verifying'])
      .executeTakeFirstOrThrow(),
    db
      .selectFrom('uploads')
      .select((eb) => eb.fn.countAll<number>().as('n'))
      .where('state', '=', 'failed')
      .where('updated_at', '>', dayAgo)
      .executeTakeFirstOrThrow(),
    db
      .selectFrom('jobs')
      .select((eb) => [
        eb.fn.count<number>('id').filterWhere('state', '=', 'queued').as('queued'),
        eb.fn.count<number>('id').filterWhere('state', '=', 'running').as('running'),
        eb.fn.count<number>('id').filterWhere('state', '=', 'dead').as('dead'),
        eb.fn
          .min('run_at')
          .filterWhere((w) => w.and([w('state', '=', 'queued'), w('run_at', '<=', now)]))
          .as('oldest_queued'),
      ])
      .where('state', 'in', ['queued', 'running', 'dead'])
      .executeTakeFirstOrThrow(),
    db
      .selectFrom('reports')
      .select((eb) => eb.fn.countAll<number>().as('n'))
      .where('status', '=', 'open')
      .executeTakeFirstOrThrow(),
    db
      .selectFrom('storage_ops')
      .select((eb) => [
        eb.fn.coalesce(eb.fn.sum<number>('hits').filterWhere('op_class', '=', 'A'), eb.lit(0)).as('class_a'),
        eb.fn.coalesce(eb.fn.sum<number>('hits').filterWhere('op_class', '=', 'B'), eb.lit(0)).as('class_b'),
      ])
      .where('day', '>=', `${month}-01`)
      .executeTakeFirstOrThrow(),
    uploadsPaused(ctx, { fresh: true }),
  ]);

  const liveBytes = Number(blobs.live);
  const pendingGcBytes = Number(blobs.pending_gc);
  const classA = Number(ops.class_a);
  const classB = Number(ops.class_b);
  return {
    generatedAt: iso(now),
    users: { total: Number(users.total), frozen: Number(users.frozen) },
    repos: { total: Number(repos.total), published: Number(repos.published), takenDown: Number(repos.taken_down) },
    storage: {
      liveBytes,
      reservedBytes: Number(reserved.total),
      pendingGcBytes,
      hardCapBytes: ctx.config.limits.storageHardCapBytes,
      uploadsPaused: paused !== null,
    },
    uploads: {
      active: Number(uploads.active),
      verifying: Number(uploads.verifying),
      oldestVerifyingSeconds: secondsSince(now, uploads.oldest_verifying),
      failedLast24h: Number(failed.n),
    },
    jobs: {
      queued: Number(jobs.queued),
      running: Number(jobs.running),
      dead: Number(jobs.dead),
      oldestQueuedSeconds: secondsSince(now, jobs.oldest_queued),
    },
    reports: { open: Number(reports.n) },
    cost: {
      month,
      classAOperations: classA,
      classBOperations: classB,
      // 存量按当前实际占用（含等待回收的部分）估算一个月的费用。
      estimatedUsd: estimateStorageCostUsd({ storedBytes: liveBytes + pendingGcBytes, classA, classB }),
      budgetUsd: ctx.config.limits.monthlyBudgetUsd,
    },
  };
}
