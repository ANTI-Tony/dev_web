import type { AppContext, JobRow, Logger } from '@damox/api';

/** 任务执行期间可用的工具。 */
export interface JobTools {
  /** 需要停下时触发：进程要退出、函数快到时限，或者租约已经丢失。 */
  signal: AbortSignal;
  log: Logger;
}

export type JobHandler = (
  ctx: AppContext,
  payload: Record<string, unknown>,
  tools: JobTools,
) => Promise<Record<string, unknown> | void>;

export interface JobDefinition {
  run: JobHandler;
  /** 任务进入死信时的善后。 */
  onDead?: (ctx: AppContext, job: JobRow) => Promise<void>;
}

/** 重试也没有意义的错误：直接进入死信。 */
export class PermanentError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PermanentError';
  }
}

/** 被要求停下：任务放回队列，这一次不计入尝试次数。 */
export class Interrupted extends Error {
  constructor(message = '任务被中断，稍后继续') {
    super(message);
    this.name = 'Interrupted';
  }
}

export function requireString(payload: Record<string, unknown>, name: string): string {
  const value = payload[name];
  if (typeof value !== 'string' || value.length === 0) throw new PermanentError(`任务参数缺少 ${name}`);
  return value;
}
