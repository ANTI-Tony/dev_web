/**
 * 持久队列：一张 PostgreSQL 表，用 FOR UPDATE SKIP LOCKED 领取任务。
 *
 * - 租约：领取时写入 locked_until，执行期间定时续期；执行者失联后租约过期，任务回到队列。
 * - 重试：失败后按指数退避加随机抖动重新排队；次数用尽进入死信（state = 'dead'），等待人工处理。
 * - 去重：dedupe_key 唯一，同一件事只会入队一次。
 * - size_hint：任务要处理的字节数。无服务器环境只领取小任务，大文件留给容器里的 worker。
 */
import { sql } from 'kysely';
import type { Db, DbOrTx, JobRow } from '@damox/api';

export interface EnqueueInput {
  kind: string;
  payload?: Record<string, unknown>;
  dedupeKey?: string;
  runAt?: Date;
  sizeHint?: number;
  maxAttempts?: number;
}

/** 入队。返回 false 表示同一个 dedupeKey 的任务已经存在。 */
export async function enqueue(db: DbOrTx, now: Date, input: EnqueueInput): Promise<boolean> {
  const result = await db
    .insertInto('jobs')
    .values({
      kind: input.kind,
      payload: JSON.stringify(input.payload ?? {}),
      dedupe_key: input.dedupeKey ?? null,
      run_at: input.runAt ?? now,
      size_hint: input.sizeHint ?? 0,
      ...(input.maxAttempts !== undefined ? { max_attempts: input.maxAttempts } : {}),
      created_at: now,
      updated_at: now,
    })
    .onConflict((oc) => oc.column('dedupe_key').doNothing())
    .executeTakeFirst();
  return (result.numInsertedOrUpdatedRows ?? 0n) > 0n;
}

export interface ClaimOptions {
  workerId: string;
  now: Date;
  leaseSeconds: number;
  /** 只领取不超过这个字节数的任务。 */
  maxSizeHint?: number;
  kinds?: string[];
  /** 不领取这些种类的任务：留给做得了它们的执行者。 */
  excludeKinds?: string[];
}

/** 领取一个到期的任务；没有可领的返回 null。并发的领取者不会拿到同一个任务。 */
export async function claim(db: Db, options: ClaimOptions): Promise<JobRow | null> {
  const leaseUntil = new Date(options.now.getTime() + options.leaseSeconds * 1000);
  const sizeFilter = options.maxSizeHint !== undefined ? sql`AND size_hint <= ${options.maxSizeHint}` : sql``;
  const kindFilter = options.kinds ? sql`AND kind = ANY(${options.kinds}::text[])` : sql``;
  const excludeFilter = options.excludeKinds?.length ? sql`AND kind <> ALL(${options.excludeKinds}::text[])` : sql``;
  const result = await sql<JobRow>`
    UPDATE jobs
    SET state = 'running',
        attempts = attempts + 1,
        locked_by = ${options.workerId},
        locked_until = ${leaseUntil},
        updated_at = ${options.now}
    WHERE id = (
      SELECT id FROM jobs
      WHERE state = 'queued' AND run_at <= ${options.now} ${sizeFilter} ${kindFilter} ${excludeFilter}
      ORDER BY run_at, id
      FOR UPDATE SKIP LOCKED
      LIMIT 1
    )
    RETURNING *
  `.execute(db);
  return result.rows[0] ?? null;
}

/** 续租。返回 false 表示租约已经不属于这个执行者（任务被收回了），应当停止执行。 */
export async function heartbeat(db: Db, jobId: number, workerId: string, now: Date, leaseSeconds: number): Promise<boolean> {
  const result = await db
    .updateTable('jobs')
    .set({ locked_until: new Date(now.getTime() + leaseSeconds * 1000), updated_at: now })
    .where('id', '=', jobId)
    .where('state', '=', 'running')
    .where('locked_by', '=', workerId)
    .executeTakeFirst();
  return result.numUpdatedRows > 0n;
}

export async function complete(db: Db, jobId: number, workerId: string, now: Date): Promise<boolean> {
  const result = await db
    .updateTable('jobs')
    .set({ state: 'succeeded', finished_at: now, updated_at: now, locked_by: null, locked_until: null, last_error: null })
    .where('id', '=', jobId)
    .where('state', '=', 'running')
    .where('locked_by', '=', workerId)
    .executeTakeFirst();
  return result.numUpdatedRows > 0n;
}

/** 第 attempt 次失败后等多久再试：15 秒起、每次翻倍、最长 1 小时，加 ±25% 抖动。 */
export function backoffSeconds(attempt: number, random: () => number = Math.random): number {
  const base = Math.min(3600, 15 * 2 ** Math.max(0, attempt - 1));
  return Math.max(1, Math.round(base * (0.75 + random() * 0.5)));
}

const describeError = (error: unknown): string =>
  (error instanceof Error ? `${error.name}: ${error.message}` : String(error)).slice(0, 2000);

export type FailOutcome = 'retry' | 'dead' | 'lost';

/**
 * 记录一次失败。还有重试次数时重新排队，否则进入死信。
 * @param permanent 明知重试也没用的错误，直接进入死信。
 */
export async function fail(
  db: Db,
  job: Pick<JobRow, 'id' | 'attempts' | 'max_attempts'>,
  workerId: string,
  now: Date,
  error: unknown,
  options: { permanent?: boolean } = {},
): Promise<FailOutcome> {
  const dead = options.permanent || job.attempts >= job.max_attempts;
  const result = await db
    .updateTable('jobs')
    .set(
      dead
        ? { state: 'dead', finished_at: now, updated_at: now, locked_by: null, locked_until: null, last_error: describeError(error) }
        : {
            state: 'queued',
            run_at: new Date(now.getTime() + backoffSeconds(job.attempts) * 1000),
            updated_at: now,
            locked_by: null,
            locked_until: null,
            last_error: describeError(error),
          },
    )
    .where('id', '=', job.id)
    .where('state', '=', 'running')
    .where('locked_by', '=', workerId)
    .executeTakeFirst();
  if (result.numUpdatedRows === 0n) return 'lost';
  return dead ? 'dead' : 'retry';
}

/**
 * 主动放弃（进程要退出、无服务器函数快到时限）：立刻放回队列，这一次不计入尝试次数。
 */
export async function release(db: Db, jobId: number, workerId: string, now: Date): Promise<void> {
  await db
    .updateTable('jobs')
    .set((eb) => ({
      state: 'queued',
      attempts: sql<number>`greatest(${eb.ref('attempts')} - 1, 0)`,
      run_at: now,
      updated_at: now,
      locked_by: null,
      locked_until: null,
    }))
    .where('id', '=', jobId)
    .where('state', '=', 'running')
    .where('locked_by', '=', workerId)
    .execute();
}

/**
 * 收回租约过期的任务：执行者失联了。还有次数的放回队列，没有的进入死信。
 * 返回进入死信的任务，调用方据此做善后和告警。
 */
export async function reclaimExpired(db: Db, now: Date): Promise<{ requeued: number; dead: JobRow[] }> {
  const dead = await sql<JobRow>`
    UPDATE jobs
    SET state = 'dead', finished_at = ${now}, updated_at = ${now}, locked_by = NULL, locked_until = NULL,
        last_error = '租约过期：执行者失联，且尝试次数已用尽'
    WHERE state = 'running' AND locked_until < ${now} AND attempts >= max_attempts
    RETURNING *
  `.execute(db);
  const requeued = await sql`
    UPDATE jobs
    SET state = 'queued', run_at = ${now}, updated_at = ${now}, locked_by = NULL, locked_until = NULL,
        last_error = '租约过期：执行者失联，已重新排队'
    WHERE state = 'running' AND locked_until < ${now} AND attempts < max_attempts
  `.execute(db);
  return { requeued: Number(requeued.numAffectedRows ?? 0n), dead: dead.rows };
}

/** 人工处理死信：把任务放回队列并重新计数。 */
export async function retryDead(db: Db, jobId: number, now: Date): Promise<boolean> {
  const result = await db
    .updateTable('jobs')
    .set({ state: 'queued', attempts: 0, run_at: now, finished_at: null, updated_at: now })
    .where('id', '=', jobId)
    .where('state', '=', 'dead')
    .executeTakeFirst();
  return result.numUpdatedRows > 0n;
}
