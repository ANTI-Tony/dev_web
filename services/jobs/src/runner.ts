/**
 * 执行队列里的一个任务：领取、续租、执行、记录结果。
 * 容器里的 worker 和无服务器环境里的 drain 都用这一个函数。
 */
import type { AppContext, JobRow } from '@damox/api';
import { sendAlertThrottled } from './alerts';
import { BACKUP_JOB_KINDS, Interrupted, PermanentError, jobDefinitions, type JobDefinition } from './handlers/index';
import { claim, complete, fail, heartbeat, release } from './queue';

/** 外部要求停下的原因，写在 AbortSignal 的 reason 里。 */
export type StopReason = 'shutdown' | 'deadline';

export interface RunOptions {
  workerId: string;
  /** 租约时长；执行期间每三分之一个租约续一次。 */
  leaseSeconds?: number;
  maxSizeHint?: number;
  kinds?: string[];
  /** 触发后正在执行的任务会尽快停下。reason 为 'deadline' 表示时间预算用完，否则按进程退出处理。 */
  signal?: AbortSignal;
  definitions?: Record<string, JobDefinition>;
}

export type RunOutcome = 'succeeded' | 'retry' | 'dead' | 'released' | 'lost';

export interface RunResult {
  job: JobRow;
  outcome: RunOutcome;
  durationMs: number;
  error?: unknown;
}

const errorText = (error: unknown) => (error instanceof Error ? `${error.name}: ${error.message}` : String(error));

/** 任务进入死信后的善后与告警。 */
export async function handleDead(
  ctx: AppContext,
  job: JobRow,
  definitions: Record<string, JobDefinition> = jobDefinitions,
): Promise<void> {
  try {
    await definitions[job.kind]?.onDead?.(ctx, job);
  } catch (error) {
    ctx.log.error('死信任务的善后失败', { jobId: job.id, kind: job.kind, error });
  }
  // 告警任务自己失败时不再发告警：通知渠道本身就是坏的。
  if (job.kind === 'alert') return;
  await sendAlertThrottled(ctx, `job.dead:${job.kind}`, 3600, {
    kind: 'job.dead',
    severity: 'critical',
    title: `后台任务多次失败，已进入死信：${job.kind}`,
    details: { jobId: job.id, kind: job.kind, attempts: job.attempts, lastError: job.last_error, payload: job.payload },
  }).catch((error) => ctx.log.error('死信告警发送失败', { jobId: job.id, error }));
}

/** 领取并执行一个任务。队列里没有可领的任务时返回 null。 */
export async function runNext(ctx: AppContext, options: RunOptions): Promise<RunResult | null> {
  const leaseSeconds = options.leaseSeconds ?? 120;
  const definitions = options.definitions ?? jobDefinitions;
  if (options.signal?.aborted) return null;

  const job = await claim(ctx.db, {
    workerId: options.workerId,
    now: ctx.now(),
    leaseSeconds,
    maxSizeHint: options.maxSizeHint,
    kinds: options.kinds,
    // 对象备份要用备份桶的凭证：没有配置它的执行者不领，留给配置了的那个。
    excludeKinds: ctx.config.backup ? undefined : BACKUP_JOB_KINDS,
  });
  if (!job) return null;

  const started = Date.now();
  const log = ctx.log.child({ jobId: job.id, kind: job.kind, attempt: job.attempts });
  const controller = new AbortController();
  const onStop = () => controller.abort(options.signal?.reason === 'deadline' ? 'deadline' : 'shutdown');
  if (options.signal?.aborted) onStop();
  else options.signal?.addEventListener('abort', onStop, { once: true });

  const beat = setInterval(
    () => {
      heartbeat(ctx.db, job.id, options.workerId, ctx.now(), leaseSeconds)
        .then((alive) => {
          if (!alive) controller.abort('lease_lost');
        })
        .catch((error) => log.warn('续租失败', { error }));
    },
    Math.max(1000, (leaseSeconds * 1000) / 3),
  );

  let outcome: RunOutcome;
  let failure: unknown;
  try {
    const definition = definitions[job.kind];
    if (!definition) throw new PermanentError(`没有处理 ${job.kind} 的任务处理器`);
    const result = await definition.run(ctx, job.payload, { signal: controller.signal, log });
    outcome = (await complete(ctx.db, job.id, options.workerId, ctx.now())) ? 'succeeded' : 'lost';
    log.info('任务完成', { durationMs: Date.now() - started, result: result ?? null });
  } catch (error) {
    failure = error;
    const reason = controller.signal.aborted ? (controller.signal.reason as string) : null;
    if (reason === 'lease_lost') {
      // 租约已经不在自己手里：任务归别人了，什么都不要写。
      outcome = 'lost';
    } else if (reason === 'shutdown' && error instanceof Interrupted) {
      await release(ctx.db, job.id, options.workerId, ctx.now());
      outcome = 'released';
    } else {
      const cause = reason === 'deadline' && error instanceof Interrupted ? new Error('超出了这一轮执行的时间预算') : error;
      outcome = await fail(ctx.db, job, options.workerId, ctx.now(), cause, { permanent: error instanceof PermanentError });
    }
    const fields = { durationMs: Date.now() - started, outcome, error };
    if (outcome === 'dead') log.error('任务失败，进入死信', fields);
    else log.warn('任务没有完成', fields);
  } finally {
    clearInterval(beat);
    options.signal?.removeEventListener('abort', onStop);
  }

  if (outcome === 'dead') {
    await handleDead(ctx, { ...job, state: 'dead', last_error: errorText(failure) }, definitions);
  }
  if (ctx.storageOps.size > 0) {
    await ctx.storageOps.flush(ctx.db, ctx.now()).catch((error) => log.warn('对象存储操作计数写入失败', { error }));
  }
  return { job, outcome, durationMs: Date.now() - started, error: failure };
}
