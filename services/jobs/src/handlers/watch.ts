/**
 * 巡检：存储成本与容量、任务积压、等待校验的时长。
 *
 * 预算规则（规格书）：达到预算的 80% 通知负责人；达到上限暂停新上传，已有内容照常下载。
 * 这里的「预算」有两条线，任意一条触线都算：
 * - MONTHLY_BUDGET_USD：对象存储的月度费用估算（当前存量按一个月计 + 本月累计的操作次数）；
 * - STORAGE_HARD_CAP_BYTES：全站存量（含等待回收和进行中的预留）的硬上限。
 *
 * 由巡检自动暂停的上传，在两条线都回落到 95% 以下后自动恢复；人工暂停的不会被自动恢复。
 */
import {
  FLAG_UPLOADS_PAUSED,
  audit,
  collectOpsStats,
  getFlag,
  inTransaction,
  setFlag,
  type AppContext,
  type UploadsPausedFlag,
} from '@damox/api';
import { sendAlert, sendAlertThrottled } from '../alerts';
import type { JobDefinition } from './types';

export const FLAG_WATCH_STATE = 'watch_state';

type Level = 'ok' | 'warning' | 'exceeded';

interface WatchState {
  month: string;
  level: Level;
  at: string;
}

export interface WatchResult {
  level: Level;
  budgetRatio: number | null;
  capacityRatio: number | null;
  estimatedUsd: number;
  action: 'none' | 'paused' | 'resumed';
  alerts: string[];
}

/** 任务最早的一个等了这么久还没被处理：执行者很可能没在运行。 */
const QUEUE_STALL_SECONDS = 15 * 60;
/** 文件等待校验超过这么久：校验跟不上，或者大文件没有容器 worker 来处理。 */
const VERIFY_STALL_SECONDS = 30 * 60;

const percent = (ratio: number) => `${Math.round(ratio * 1000) / 10}%`;

export async function watch(ctx: AppContext): Promise<WatchResult> {
  const stats = await collectOpsStats(ctx);
  const limits = ctx.config.limits;
  const now = ctx.now();
  const alerts: string[] = [];

  const committedBytes = stats.storage.liveBytes + stats.storage.pendingGcBytes + stats.storage.reservedBytes;
  const budgetRatio = limits.monthlyBudgetUsd ? stats.cost.estimatedUsd / limits.monthlyBudgetUsd : null;
  const capacityRatio = limits.storageHardCapBytes ? committedBytes / limits.storageHardCapBytes : null;
  const worst = Math.max(budgetRatio ?? 0, capacityRatio ?? 0);
  const level: Level = worst >= 1 ? 'exceeded' : worst >= 0.8 ? 'warning' : 'ok';
  const details = {
    month: stats.cost.month,
    estimatedUsd: stats.cost.estimatedUsd,
    budgetUsd: limits.monthlyBudgetUsd,
    budgetUsed: budgetRatio === null ? null : percent(budgetRatio),
    committedBytes,
    hardCapBytes: limits.storageHardCapBytes,
    capacityUsed: capacityRatio === null ? null : percent(capacityRatio),
    classAOperations: stats.cost.classAOperations,
    classBOperations: stats.cost.classBOperations,
  };

  const previous = (await getFlag<WatchState>(ctx.db, FLAG_WATCH_STATE)) ?? { month: '', level: 'ok' as Level, at: '' };
  const paused = await getFlag<UploadsPausedFlag>(ctx.db, FLAG_UPLOADS_PAUSED);
  let action: WatchResult['action'] = 'none';

  if (level === 'exceeded' && !paused?.paused) {
    const reason =
      capacityRatio !== null && capacityRatio >= 1
        ? '全站存储容量已达上限，暂时不能上传新文件。已发布的内容不受影响。'
        : '本月存储预算已用完，暂时不能上传新文件。已发布的内容不受影响。';
    await inTransaction(ctx.db, async (tx) => {
      await setFlag(tx, FLAG_UPLOADS_PAUSED, { paused: true, reason, since: now.toISOString(), source: 'budget' }, now);
      await audit(tx, now, {
        actorId: null,
        actorKind: 'system',
        action: 'system.uploads_paused',
        objectType: 'system',
        objectId: FLAG_UPLOADS_PAUSED,
        reason,
        metadata: details,
      });
    });
    action = 'paused';
    alerts.push('budget.exceeded');
    await sendAlert(ctx, {
      kind: 'budget.exceeded',
      severity: 'critical',
      title: '存储预算或容量已达上限：已暂停新上传，已有内容照常下载',
      details,
    });
  } else if (level === 'warning' && (previous.level === 'ok' || previous.month !== stats.cost.month)) {
    alerts.push('budget.warning');
    await sendAlert(ctx, {
      kind: 'budget.warning',
      severity: 'warning',
      title: `存储预算或容量已用到 ${percent(worst)}（达到 100% 时会暂停新上传）`,
      details,
    });
  } else if (paused?.paused && paused.source === 'budget' && worst < 0.95) {
    await inTransaction(ctx.db, async (tx) => {
      await setFlag(tx, FLAG_UPLOADS_PAUSED, { paused: false, reason: '', since: now.toISOString(), source: 'budget' }, now);
      await audit(tx, now, {
        actorId: null,
        actorKind: 'system',
        action: 'system.uploads_resumed',
        objectType: 'system',
        objectId: FLAG_UPLOADS_PAUSED,
        reason: '用量回落到上限以内',
        metadata: details,
      });
    });
    action = 'resumed';
    alerts.push('budget.resumed');
    await sendAlert(ctx, {
      kind: 'budget.resumed',
      severity: 'info',
      title: '用量已回落到上限以内：恢复新上传',
      details,
    });
  }
  await setFlag(ctx.db, FLAG_WATCH_STATE, { month: stats.cost.month, level, at: now.toISOString() } satisfies WatchState, now);

  // 运行状况：同一个问题每小时最多提醒一次。
  if ((stats.jobs.oldestQueuedSeconds ?? 0) > QUEUE_STALL_SECONDS) {
    const sent = await sendAlertThrottled(ctx, 'jobs.backlog', 3600, {
      kind: 'jobs.backlog',
      severity: 'critical',
      title: `后台任务积压：最早的任务已经等了 ${Math.round((stats.jobs.oldestQueuedSeconds ?? 0) / 60)} 分钟`,
      details: { ...stats.jobs },
    });
    if (sent) alerts.push('jobs.backlog');
  }
  if ((stats.uploads.oldestVerifyingSeconds ?? 0) > VERIFY_STALL_SECONDS) {
    const sent = await sendAlertThrottled(ctx, 'uploads.verify_slow', 3600, {
      kind: 'uploads.verify_slow',
      severity: 'warning',
      title: `有文件等待校验超过 ${Math.round((stats.uploads.oldestVerifyingSeconds ?? 0) / 60)} 分钟`,
      details: { ...stats.uploads },
    });
    if (sent) alerts.push('uploads.verify_slow');
  }
  if (stats.jobs.dead > 0) {
    const sent = await sendAlertThrottled(ctx, 'jobs.dead', 24 * 3600, {
      kind: 'jobs.dead',
      severity: 'warning',
      title: `有 ${stats.jobs.dead} 个后台任务停在死信里，等待人工处理`,
      details: { ...stats.jobs },
    });
    if (sent) alerts.push('jobs.dead');
  }

  return { level, budgetRatio, capacityRatio, estimatedUsd: stats.cost.estimatedUsd, action, alerts };
}

export const watchJob: JobDefinition = {
  run: async (ctx) => ({ ...(await watch(ctx)) }),
};
