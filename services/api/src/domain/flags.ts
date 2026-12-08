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
