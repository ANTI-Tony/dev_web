/**
 * 处理一批积压的工作，在给定的时间预算内结束。
 *
 * 用在没有常驻进程的地方：网页所在的无服务器函数在响应之后顺手调用一次，定时触发器每天再调用一次。
 * 大文件的校验读取时间长，这里按剩余时间估算能处理多大的文件，超过的留给容器里的 worker。
 */
import { randomToken, type AppContext } from '@damox/api';
import { jobsPaused } from './flags';
import { reclaimExpired } from './queue';
import { relayOutbox } from './relay';
import type { JobDefinition } from './handlers/index';
import { handleDead, runNext, type RunOutcome } from './runner';
import { enqueueDue } from './scheduler';

export interface DrainOptions {
  /** 这一轮最多用多久（毫秒）。 */
  budgetMs: number;
  /** 这一轮最多处理多大的文件（字节）。 */
  maxSizeHint?: number;
  /** 估算校验速度用的吞吐下限（字节/秒），用来判断剩余时间够不够处理一个文件。默认 16 MiB/s。 */
  assumedBytesPerSecond?: number;
  maxJobs?: number;
  workerId?: string;
  leaseSeconds?: number;
  /** 是否顺带排定时任务。默认是。 */
  schedule?: boolean;
  signal?: AbortSignal;
  /** 替换默认的处理器表（测试用）。 */
  definitions?: Record<string, JobDefinition>;
}

export interface DrainResult {
  paused: boolean;
  reclaimed: number;
  relayed: number;
  scheduled: number;
  ran: number;
  outcomes: Partial<Record<RunOutcome, number>>;
  /** 结束时队列里还有到期未处理的任务（时间用完，或者任务太大留给了 worker）。 */
  backlog: number;
}

export async function drainOnce(ctx: AppContext, options: DrainOptions): Promise<DrainResult> {
  const result: DrainResult = { paused: false, reclaimed: 0, relayed: 0, scheduled: 0, ran: 0, outcomes: {}, backlog: 0 };
  if (await jobsPaused(ctx)) {
    result.paused = true;
    return result;
  }

  const startedAt = Date.now();
  const deadline = startedAt + options.budgetMs;
  // 留出收尾的时间：到点后正在执行的任务被要求停下，还要写回结果。
  const margin = Math.min(5_000, Math.max(250, options.budgetMs * 0.1));
  const softDeadline = deadline - margin;
  const workerId = options.workerId ?? `drain-${randomToken(6)}`;
  const rate = options.assumedBytesPerSecond ?? 16 * 1024 * 1024;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort('deadline'), Math.max(0, softDeadline - Date.now()));
  const onStop = () => controller.abort('shutdown');
  if (options.signal?.aborted) onStop();
  else options.signal?.addEventListener('abort', onStop, { once: true });

  try {
    const reclaimed = await reclaimExpired(ctx.db, ctx.now());
    result.reclaimed = reclaimed.requeued + reclaimed.dead.length;
    for (const job of reclaimed.dead) await handleDead(ctx, job, options.definitions);

    result.relayed += (await relayOutbox(ctx)).dispatched;
    if (options.schedule !== false) result.scheduled = await enqueueDue(ctx);

    const maxJobs = options.maxJobs ?? 200;
    while (result.ran < maxJobs && !controller.signal.aborted) {
      const remainingMs = softDeadline - Date.now();
      if (remainingMs <= 0) break;
      const affordable = Math.floor((remainingMs / 1000) * rate);
      const ran = await runNext(ctx, {
        workerId,
        leaseSeconds: options.leaseSeconds,
        maxSizeHint: Math.min(options.maxSizeHint ?? Number.MAX_SAFE_INTEGER, affordable),
        signal: controller.signal,
        definitions: options.definitions,
      });
      if (!ran) {
        // 任务执行中可能又产生了新的事件（例如校验失败后的清理）：转发后再看一眼。
        const relayed = await relayOutbox(ctx);
        result.relayed += relayed.dispatched;
        if (relayed.enqueued === 0) break;
        continue;
      }
      result.ran += 1;
      result.outcomes[ran.outcome] = (result.outcomes[ran.outcome] ?? 0) + 1;
    }

    const backlog = await ctx.db
      .selectFrom('jobs')
      .select((eb) => eb.fn.countAll<number>().as('n'))
      .where('state', '=', 'queued')
      .where('run_at', '<=', ctx.now())
      .executeTakeFirstOrThrow();
    result.backlog = Number(backlog.n);
    return result;
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener('abort', onStop);
  }
}
