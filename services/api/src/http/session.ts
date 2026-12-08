/**
 * 会话与身份。
 *
 * 认证层只做一件事：把请求转换成统一的身份（匿名、待注册、已登录用户）。
 * 资源级的授权判断在各业务模块里完成。
 */
import type { Context } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import type { AppContext } from '../context';
import type { DbOrTx } from '../db/connection';
import type { PendingIdentity } from '../db/schema';
import { randomToken, sha256Hex } from '../lib/crypto';
import { newId } from '../lib/ids';

export interface AuthUser {
  id: string;
  handle: string;
  displayName: string;
  role: 'user' | 'admin';
  accountState: 'active' | 'frozen';
}

export type Auth =
  | { kind: 'anonymous' }
  | { kind: 'pending'; sessionId: string; identity: PendingIdentity }
  | { kind: 'user'; sessionId: string; user: AuthUser };

export const ANONYMOUS: Auth = { kind: 'anonymous' };

/** 生产环境使用 __Host- 前缀：浏览器只接受带 Secure、Path=/ 且不带 Domain 的这类 Cookie。 */
export function sessionCookieName(secure: boolean): string {
  return secure ? '__Host-damox_session' : 'damox_session';
}

export function oauthCookieName(secure: boolean): string {
  return secure ? '__Host-damox_oauth' : 'damox_oauth';
}

export async function resolveAuth(ctx: AppContext, c: Context): Promise<Auth> {
  const token = getCookie(c, sessionCookieName(ctx.config.cookieSecure));
  if (!token || token.length > 200) return ANONYMOUS;
  const now = ctx.now();
  const row = await ctx.db
    .selectFrom('sessions as s')
    .leftJoin('users as u', 'u.id', 's.user_id')
    .select([
      's.id as session_id',
      's.user_id',
      's.pending_identity',
      's.last_seen_at',
      'u.handle',
      'u.display_name',
      'u.role',
      'u.account_state',
    ])
    .where('s.token_hash', '=', sha256Hex(token))
    .where('s.revoked_at', 'is', null)
    .where('s.expires_at', '>', now)
    .executeTakeFirst();
  if (!row) return ANONYMOUS;

  if (now.getTime() - row.last_seen_at.getTime() > 3600_000) {
    // 只做粗粒度的活跃记录，失败不影响请求。
    void ctx.db
      .updateTable('sessions')
      .set({ last_seen_at: now })
      .where('id', '=', row.session_id)
      .execute()
      .catch(() => undefined);
  }

  if (row.user_id && row.handle && row.account_state && row.account_state !== 'deleted') {
    return {
      kind: 'user',
      sessionId: row.session_id,
      user: {
        id: row.user_id,
        handle: row.handle,
        displayName: row.display_name ?? '',
        role: row.role ?? 'user',
        accountState: row.account_state,
      },
    };
  }
  if (!row.user_id && row.pending_identity) {
    return { kind: 'pending', sessionId: row.session_id, identity: row.pending_identity };
  }
  return ANONYMOUS;
}

/** 新建会话并返回令牌。令牌只出现在 Cookie 里，库里存的是它的摘要。 */
export async function createSession(
  ctx: AppContext,
  db: DbOrTx,
  input: { userId: string } | { pending: PendingIdentity },
): Promise<string> {
  const token = randomToken(32);
  const now = ctx.now();
  await db
    .insertInto('sessions')
    .values({
      id: newId(now.getTime()),
      token_hash: sha256Hex(token),
      user_id: 'userId' in input ? input.userId : null,
      pending_identity: 'pending' in input ? JSON.stringify(input.pending) : null,
      created_at: now,
      last_seen_at: now,
      expires_at: new Date(now.getTime() + ctx.config.auth.sessionTtlSeconds * 1000),
    })
    .execute();
  return token;
}

export function setSessionCookie(ctx: AppContext, c: Context, token: string): void {
  setCookie(c, sessionCookieName(ctx.config.cookieSecure), token, {
    httpOnly: true,
    secure: ctx.config.cookieSecure,
    sameSite: 'Lax',
    path: '/',
    maxAge: ctx.config.auth.sessionTtlSeconds,
  });
}

export function clearSessionCookie(ctx: AppContext, c: Context): void {
  deleteCookie(c, sessionCookieName(ctx.config.cookieSecure), { path: '/', secure: ctx.config.cookieSecure });
}

export async function revokeSession(db: DbOrTx, sessionId: string, now: Date): Promise<void> {
  await db.updateTable('sessions').set({ revoked_at: now }).where('id', '=', sessionId).execute();
}
