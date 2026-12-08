/**
 * 定时任务：按固定间隔往队列里放任务。
 *
 * 每种任务每个时间段只有一个去重键，所以不管有多少个执行者、被调用多少次，
 * 一个时间段里只会排进去一个。执行者停了一段时间再恢复，只补当前这一段，不会把落下的全补上。
 */
import type { AppContext } from '@damox/api';
import { STORAGE_JOB_KINDS } from './handlers/index';
import { enqueue } from './queue';

export interface ScheduleEntry {
  kind: string;
  everySeconds: number;
  /** 每个周期里的起始偏移（秒）。每日任务用它定在 UTC 的某个钟点。 */
  offsetSeconds?: number;
  maxAttempts?: number;
  /** 只在配置了备份桶的执行者上排。 */
  needsBackup?: boolean;
  /** 任务的大小提示。无服务器环境只领取它在时限内处理得了的任务，给一个极大值就只有常驻的 worker 会领。 */
  sizeHint?: number;
}

export const SCHEDULE: readonly ScheduleEntry[] = [
  // 把停在中间状态的上传推进下去（合并后没写回数据库、校验任务丢失）。
  { kind: 'recover_uploads', everySeconds: 120, maxAttempts: 3 },
  // 超期的上传会话标记为过期，随后中止分片上传并归还预留。
  { kind: 'expire_uploads', everySeconds: 300, maxAttempts: 3 },
  // 预算、容量与积压巡检。
  { kind: 'watch', everySeconds: 600, maxAttempts: 3 },
  // 回收期满的内容。
  { kind: 'gc_blobs', everySeconds: 3600, maxAttempts: 3 },
  // 每日对账：UTC 19:00（北京时间凌晨 3 点）。
  { kind: 'reconcile_storage', everySeconds: 86_400, offsetSeconds: 19 * 3600, maxAttempts: 3 },
  // 每日按保留期清理：UTC 20:00。
  { kind: 'maintenance', everySeconds: 86_400, offsetSeconds: 20 * 3600, maxAttempts: 3 },
  // 对象备份：每小时把新通过校验的内容复制到备份桶。只有拿着备份凭证的执行者才排、才领。
  { kind: 'backup_blobs', everySeconds: 3600, maxAttempts: 3, needsBackup: true, sizeHint: Number.MAX_SAFE_INTEGER },
];

export function slotOf(entry: ScheduleEntry, now: Date): number {
  return Math.floor((now.getTime() / 1000 - (entry.offsetSeconds ?? 0)) / entry.everySeconds);
}

/** 把当前时间段该有的定时任务排进队列。返回新排进去的个数。 */
export async function enqueueDue(ctx: AppContext, schedule: readonly ScheduleEntry[] = SCHEDULE): Promise<number> {
  const now = ctx.now();
  let created = 0;
  for (const entry of schedule) {
    if (!ctx.store && STORAGE_JOB_KINDS.has(entry.kind)) continue;
    if (entry.needsBackup && !ctx.config.backup) continue;
    const inserted = await enqueue(ctx.db, now, {
      kind: entry.kind,
      dedupeKey: `cron:${entry.kind}:${slotOf(entry, now)}`,
      maxAttempts: entry.maxAttempts,
      sizeHint: entry.sizeHint,
    });
    if (inserted) created += 1;
  }
  return created;
}
