/**
 * 请求级的通用检查：访客标识、限流、幂等键。
 */
import type { Context } from 'hono';
import { sql } from 'kysely';
import type { AppContext } from '../context';
import type { Db, DbOrTx } from '../db/connection';
import { hmacHex, sha256Hex } from '../lib/crypto';
import { errors } from '../lib/errors';
import { Reply } from './router';

// ---------------------------------------------------------------------------
// 访客
// ---------------------------------------------------------------------------

/** 客户端地址。只有明确信任前置代理时才读取转发头，否则这些头可以被随意伪造。 */
export function clientIp(ctx: AppContext, c: Context): string {
  if (ctx.config.trustProxy) {
    const real = c.req.header('x-real-ip')?.trim();
    if (real) return real;
    const forwarded = c.req.header('x-forwarded-for')?.split(',')[0]?.trim();
    if (forwarded) return forwarded;
  }
  const incoming = (c.env as { incoming?: { socket?: { remoteAddress?: string } } } | undefined)?.incoming;
  return incoming?.socket?.remoteAddress ?? 'unknown';
}

/**
 * 访客标识：地址与浏览器标识经密钥散列后的结果，用于限流和下载会话去重。
 * 不保存原始地址，也无法由它反推。
 */
export function visitorHash(ctx: AppContext, c: Context): string {
  return hmacHex(ctx.config.appSecret, `${clientIp(ctx, c)}\n${c.req.header('user-agent') ?? ''}`).slice(0, 40);
}

export function ipHash(ctx: AppContext, c: Context): string {
  return hmacHex(ctx.config.appSecret, `ip\n${clientIp(ctx, c)}`).slice(0, 32);
}

// ---------------------------------------------------------------------------
// 限流：固定窗口计数
// ---------------------------------------------------------------------------

/**
 * 记一次请求；超过上限时抛出 429，并给出到窗口结束还要等多久。
 * 计数在业务事务之外单独提交，所以失败的请求同样计入。limit 为 0 表示不限。
 */
export async function rateLimit(
  ctx: AppContext,
  bucket: string,
  limit: number,
  windowSeconds: number,
  message?: string,
): Promise<void> {
  if (limit <= 0) return;
  const nowMs = ctx.now().getTime();
  const windowMs = windowSeconds * 1000;
  const windowStart = new Date(Math.floor(nowMs / windowMs) * windowMs);
  const row = await ctx.db
    .insertInto('rate_limits')
    .values({ bucket, window_start: windowStart, hits: 1 })
    .onConflict((oc) =>
      oc.columns(['bucket', 'window_start']).doUpdateSet({ hits: sql<number>`rate_limits.hits + 1` }),
    )
    .returning('hits')
    .executeTakeFirstOrThrow();
  if (row.hits > limit) {
    const retryAfter = Math.max(1, Math.ceil((windowStart.getTime() + windowMs - nowMs) / 1000));
    throw errors.rateLimited(retryAfter, message);
  }
}

// ---------------------------------------------------------------------------
// 幂等键
// ---------------------------------------------------------------------------

export interface Idempotency {
  scope: string;
  operation: string;
  key: string;
  requestHash: string;
}

function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, item]) => item !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${canonicalJson(item)}`).join(',')}}`;
}

/**
 * @param scope     谁的键：用户 ID，或匿名访客的标识
 * @param operation 做什么：接口名加上所针对的资源
 */
export function idempotencyFor(
  key: string | null,
  scope: string,
  operation: string,
  body: unknown,
): Idempotency | null {
  if (!key) return null;
  return { scope, operation, key, requestHash: sha256Hex(canonicalJson(body)) };
}

function replayOf(
  idem: Idempotency,
  row: { request_hash: string; response_status: number | null; response_body: unknown },
): Reply<unknown> {
  if (row.request_hash !== idem.requestHash) {
    throw errors.invalid(
      'idempotency_key_reused',
      '这个 Idempotency-Key 已经用于另一个内容不同的请求。重试请原样重发；发起新请求请换一个键。',
    );
  }
  return new Reply(row.response_status ?? 200, row.response_body, { 'Idempotent-Replayed': 'true' });
}

/** 事务外的预查：键已有结果时直接返回，省去不必要的外部调用。 */
export async function findReplay(db: Db, idem: Idempotency | null): Promise<Reply<unknown> | null> {
  if (!idem) return null;
  const row = await db
    .selectFrom('idempotency_keys')
    .select(['request_hash', 'response_status', 'response_body'])
    .where('scope', '=', idem.scope)
    .where('operation', '=', idem.operation)
    .where('key', '=', idem.key)
    .executeTakeFirst();
  return row ? replayOf(idem, row) : null;
}

/**
 * 在业务事务里登记幂等键。
 *
 * 键已存在时返回当时的结果；并发的同键请求会在这里等先到的事务结束：
 * 对方提交则拿到它的结果，对方回滚则由当前请求继续执行。
 */
export async function beginIdempotent(tx: DbOrTx, idem: Idempotency | null, now: Date): Promise<Reply<unknown> | null> {
  if (!idem) return null;
  const inserted = await tx
    .insertInto('idempotency_keys')
    .values({
      scope: idem.scope,
      operation: idem.operation,
      key: idem.key,
      request_hash: idem.requestHash,
      created_at: now,
    })
    .onConflict((oc) => oc.columns(['scope', 'operation', 'key']).doNothing())
    .executeTakeFirst();
  if ((inserted.numInsertedOrUpdatedRows ?? 0n) > 0n) return null;
  const row = await tx
    .selectFrom('idempotency_keys')
    .select(['request_hash', 'response_status', 'response_body'])
    .where('scope', '=', idem.scope)
    .where('operation', '=', idem.operation)
    .where('key', '=', idem.key)
    .executeTakeFirstOrThrow();
  return replayOf(idem, row);
}

/** 与业务写入一起提交：记录这次请求的结果，供重试时原样返回。 */
export async function finishIdempotent(
  tx: DbOrTx,
  idem: Idempotency | null,
  status: number,
  body: unknown,
): Promise<void> {
  if (!idem) return;
  await tx
    .updateTable('idempotency_keys')
    .set({ response_status: status, response_body: JSON.stringify(body) })
    .where('scope', '=', idem.scope)
    .where('operation', '=', idem.operation)
    .where('key', '=', idem.key)
    .execute();
}
