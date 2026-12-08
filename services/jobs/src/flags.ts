/**
 * 后台任务的总开关。恢复数据库之后、核对清楚之前，用它让所有后台处理停下来，
 * 避免清理和回收任务按照旧的数据库状态去删对象。
 */
import { getFlag, setFlag, type AppContext } from '@damox/api';

export const FLAG_JOBS_PAUSED = 'jobs_paused';

export interface JobsPausedFlag {
  paused: boolean;
  reason: string;
  since: string;
}

export async function jobsPaused(ctx: AppContext): Promise<JobsPausedFlag | null> {
  const flag = await getFlag<JobsPausedFlag>(ctx.db, FLAG_JOBS_PAUSED);
  return flag?.paused ? flag : null;
}

export async function setJobsPaused(ctx: AppContext, paused: boolean, reason = ''): Promise<void> {
  const now = ctx.now();
  await setFlag(ctx.db, FLAG_JOBS_PAUSED, { paused, reason, since: now.toISOString() }, now);
}
