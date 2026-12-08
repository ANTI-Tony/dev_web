import type { AppContext } from '../context';
import type { DbOrTx } from '../db/connection';

export const FLAG_UPLOADS_PAUSED = 'uploads_paused';

export interface UploadsPausedFlag {
  paused: boolean;
  reason: string;
  since: string;
  /** 谁暂停的：预算检查任务自动暂停的，回到限额以内后会自动恢复；人工暂停的只能人工恢复。 */
  source?: 'budget' | 'manual';
}

/** 最近一轮对象备份的结果。由执行备份的地方写入；这个标记存在，就说明备份启用过。 */
export const FLAG_BACKUP_STATE = 'backup_state';

export interface BackupStateFlag {
  at: string;
  copied: number;
  copiedBytes: number;
  pruned: number;
  /** 复制过程出错、留到下一轮的。 */
  failed: number;
  /** 主桶里的内容不在、大小不符或摘要不符，因而没有进备份的。 */
  damaged: number;
  /** 这一轮结束时还没有备份的内容数。 */
  pending: number;
  stoppedEarly: boolean;
  /**
   * 已经回收、数据库却没有记上副本的内容，核对到了哪个时间（按回收时间算）。见 runBackup 的说明。
   * 没有这个字段时，下一轮把这样的内容从头核对一遍。
   */
  sweptThrough?: string;
}

export async function getFlag<T>(db: DbOrTx, key: string): Promise<T | null> {
  const row = await db.selectFrom('system_flags').select('value').where('key', '=', key).executeTakeFirst();
  return row ? (row.value as T) : null;
}

export async function setFlag(db: DbOrTx, key: string, value: unknown, now: Date): Promise<void> {
  await db
    .insertInto('system_flags')
    .values({ key, value: JSON.stringify(value), updated_at: now })
    .onConflict((oc) => oc.column('key').doUpdateSet({ value: JSON.stringify(value), updated_at: now }))
    .execute();
}

const cache = new WeakMap<AppContext, { at: number; value: UploadsPausedFlag | null }>();

/**
 * 预算或容量触顶后暂停新上传（已有下载不受影响）。
 * 展示用途的读取可以用几秒钟的缓存；创建上传时用 fresh 读取最新值。
 */
export async function uploadsPaused(ctx: AppContext, options: { fresh?: boolean } = {}): Promise<UploadsPausedFlag | null> {
  const cached = cache.get(ctx);
  const nowMs = Date.now();
  if (!options.fresh && cached && nowMs - cached.at < 15_000) return cached.value;
  const flag = await getFlag<UploadsPausedFlag>(ctx.db, FLAG_UPLOADS_PAUSED);
  const value = flag?.paused ? flag : null;
  cache.set(ctx, { at: nowMs, value });
  return value;
}
