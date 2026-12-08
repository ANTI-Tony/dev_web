/**
 * 登录、注册与会话。
 *
 * 流程：/auth/login/{provider} 记下 state、PKCE 和 nonce 后跳转到登录方；
 * 回调校验 state（同时核对绑定在浏览器上的一次性 Cookie），换取外部身份；
 * 已有账号直接建立会话，新身份先得到一个「待注册」会话，选定用户名并同意条款后才成为用户。
 */
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import {
  TERMS_VERSION,
  normalizeHandle,
  suggestHandle,
  validateHandle,
  type Me,
  type Meta,
  type SessionInfo,
} from '@damox/contracts';
import type { AppContext } from '../context';
import { inTransaction, isUniqueViolation, type DbOrTx } from '../db/connection';
import { audit } from '../domain/audit';
import { uploadsPaused } from '../domain/flags';
import { countActiveUploads, presentQuota } from '../domain/quota';
import { iso } from '../domain/repos';
import { ipHash, rateLimit } from '../http/guards';
import { Reply, type Handlers } from '../http/router';
import {
  clearSessionCookie,
  createSession,
  oauthCookieName,
  revokeSession,
  setSessionCookie,
} from '../http/session';
import { pkceChallenge, randomToken, safeEqual, sha256Hex } from '../lib/crypto';
import { errors, isAppError } from '../lib/errors';
import { newId } from '../lib/ids';
import { authProviders, type AuthProvider, type ExternalIdentity } from './auth-providers';

const FLOW_TTL_SECONDS = 600;

/** 只允许跳回站内路径，防止被用作开放重定向。 */
export function safeReturnTo(value: string | undefined): string {
  if (!value || !value.startsWith('/') || value.startsWith('//') || /[\\\r\n\t]/.test(value)) return '/';
  return value;
}

function findProvider(ctx: AppContext, id: string): AuthProvider {
  const provider = authProviders(ctx).find((item) => item.id === id);
  if (!provider) throw errors.notFound('没有启用这种登录方式。');
  return provider;
}

const redirectUri = (ctx: AppContext, providerId: string) => `${ctx.config.apiPublicUrl}/auth/callback/${providerId}`;

const isAdminIdentity = (ctx: AppContext, identity: { provider: string; subject: string }) =>
  ctx.config.auth.adminIdentities.includes(`${identity.provider}:${identity.subject}`);

export async function loadMe(db: DbOrTx, userId: string): Promise<Me> {
  const user = await db.selectFrom('users').selectAll().where('id', '=', userId).executeTakeFirst();
  if (!user || user.account_state === 'deleted') throw errors.unauthenticated();
  const quota = await db.selectFrom('quotas').selectAll().where('user_id', '=', userId).executeTakeFirstOrThrow();
  const activeUploads = await countActiveUploads(db, userId);
  return {
    id: user.id,
    handle: user.handle,
    displayName: user.display_name,
    bio: user.bio,
    role: user.role,
    accountState: user.account_state,
    frozenReason: user.account_state === 'frozen' ? (user.frozen_reason ?? '') : null,
    createdAt: iso(user.created_at),
    quota: presentQuota(quota, activeUploads),
  };
}

export const authHandlers = {
  getMeta: async ({ ctx }) => {
    let paused = false;
    try {
      paused = (await uploadsPaused(ctx)) !== null;
    } catch {
      // 数据库尚未接入时，运行配置仍然要能读到。
    }
    const { limits } = ctx.config;
    const meta: Meta = {
      apiVersion: 'v1',
      environment: ctx.config.env,
      features: {
        registrationOpen: ctx.config.auth.registrationOpen,
        storageConfigured: ctx.store !== null,
        uploadsPaused: paused,
        authProviders: authProviders(ctx).map((provider) => ({ id: provider.id, name: provider.name })),
      },
      limits: {
        maxFileBytes: limits.maxFileBytes,
        maxReleaseBytes: limits.maxReleaseBytes,
        accountBytes: limits.accountBytes,
        maxAuxFileBytes: limits.maxAuxFileBytes,
        maxConcurrentUploads: limits.maxConcurrentUploads,
        maxFilesPerRelease: limits.maxFilesPerRelease,
        partSizeBytes: limits.partSizeBytes,
        uploadSessionTtlSeconds: limits.uploadSessionTtlSeconds,
        partUrlTtlSeconds: limits.partUrlTtlSeconds,
        downloadUrlTtlSeconds: limits.downloadUrlTtlSeconds,
      },
      termsVersion: TERMS_VERSION,
    };
    return meta;
  },

  startLogin: async ({ ctx, c, params, query, log }) => {
    const provider = findProvider(ctx, params.provider);
    // 这是浏览器直接打开的地址：出了问题要回到登录页说明原因，而不是显示一段 JSON。
    const fail = (code: string) => c.redirect(`${ctx.config.publicBaseUrl}/login?error=${encodeURIComponent(code)}`, 302);
    try {
      await rateLimit(ctx, `auth:${ipHash(ctx, c)}`, ctx.config.rateLimits.authStartsPerHour, 3600);
    } catch (error) {
      if (isAppError(error) && error.status === 429) return fail('rate_limited');
      throw error;
    }

    const state = randomToken(24);
    const codeVerifier = randomToken(48);
    const nonce = randomToken(24);
    let url: string;
    try {
      url = await provider.authorizeUrl({
        state,
        codeChallenge: pkceChallenge(codeVerifier),
        nonce,
        redirectUri: redirectUri(ctx, provider.id),
      });
    } catch (error) {
      log.error('登录方不可用，无法发起登录', { provider: provider.id, error });
      return fail('provider_error');
    }

    const now = ctx.now();
    await ctx.db
      .insertInto('auth_flows')
      .values({
        state_hash: sha256Hex(state),
        provider: provider.id,
        code_verifier: codeVerifier,
        nonce,
        return_to: safeReturnTo(query.returnTo),
        created_at: now,
        expires_at: new Date(now.getTime() + FLOW_TTL_SECONDS * 1000),
      })
      .execute();

    // 把这次登录绑定到发起它的浏览器：回调时必须带着同一个 state，防止登录被他人代为完成。
    setCookie(c, oauthCookieName(ctx.config.cookieSecure), state, {
      httpOnly: true,
      secure: ctx.config.cookieSecure,
      sameSite: 'Lax',
      path: '/',
      maxAge: FLOW_TTL_SECONDS,
    });
    return c.redirect(url, 302);
  },

  authCallback: async ({ ctx, c, params, query, log }) => {
    const fail = (code: string) => c.redirect(`${ctx.config.publicBaseUrl}/login?error=${encodeURIComponent(code)}`, 302);
    const cookieName = oauthCookieName(ctx.config.cookieSecure);
    const boundState = getCookie(c, cookieName);
    deleteCookie(c, cookieName, { path: '/', secure: ctx.config.cookieSecure });

    let provider: AuthProvider;
    try {
      provider = findProvider(ctx, params.provider);
    } catch {
      return fail('unknown_provider');
    }
    if (query.error) return fail(query.error === 'access_denied' ? 'access_denied' : 'provider_error');
    if (!query.code || !query.state || !boundState || !safeEqual(boundState, query.state)) return fail('invalid_state');

    // 一次性使用：取出即删除。
    const flow = await ctx.db
      .deleteFrom('auth_flows')
      .where('state_hash', '=', sha256Hex(query.state))
      .returningAll()
      .executeTakeFirst();
    if (!flow || flow.provider !== provider.id || flow.expires_at <= ctx.now()) return fail('invalid_state');

    let identity: ExternalIdentity;
    try {
      identity = await provider.exchange({
        code: query.code,
        codeVerifier: flow.code_verifier,
        nonce: flow.nonce,
        redirectUri: redirectUri(ctx, provider.id),
      });
    } catch (error) {
      log.warn('登录方交换失败', { provider: provider.id, error: isAppError(error) ? error.message : error });
      return fail('provider_error');
    }

    const now = ctx.now();
    const existing = await ctx.db
      .selectFrom('identities as i')
      .innerJoin('users as u', 'u.id', 'i.user_id')
      .select(['i.id as identity_id', 'u.id as user_id', 'u.role', 'u.account_state'])
      .where('i.provider', '=', identity.provider)
      .where('i.subject', '=', identity.subject)
      .executeTakeFirst();

    if (existing && existing.account_state !== 'deleted') {
      const token = await inTransaction(ctx.db, async (tx) => {
        await tx
          .updateTable('identities')
          .set({ last_login_at: now, login: identity.login })
          .where('id', '=', existing.identity_id)
          .execute();
        if (existing.role !== 'admin' && isAdminIdentity(ctx, identity)) {
          await tx.updateTable('users').set({ role: 'admin', updated_at: now }).where('id', '=', existing.user_id).execute();
          await audit(tx, now, {
            actorId: null,
            actorKind: 'system',
            action: 'user.grant_admin',
            objectType: 'user',
            objectId: existing.user_id,
            reason: '登录身份在 ADMIN_IDENTITIES 名单中',
          });
        }
        return createSession(ctx, tx, { userId: existing.user_id });
      });
      setSessionCookie(ctx, c, token);
      return c.redirect(`${ctx.config.publicBaseUrl}${flow.return_to}`, 302);
    }

    if (!ctx.config.auth.registrationOpen && !isAdminIdentity(ctx, identity)) return fail('registration_closed');

    const token = await createSession(ctx, ctx.db, {
      pending: {
        provider: identity.provider,
        subject: identity.subject,
        login: identity.login,
        displayName: identity.displayName,
      },
    });
    setSessionCookie(ctx, c, token);
    const next = flow.return_to === '/' ? '' : `?returnTo=${encodeURIComponent(flow.return_to)}`;
    return c.redirect(`${ctx.config.publicBaseUrl}/welcome${next}`, 302);
  },

  getSession: async ({ ctx, auth }) => {
    if (auth.kind === 'user') {
      return { state: 'authenticated', user: await loadMe(ctx.db, auth.user.id), signup: null } satisfies SessionInfo;
    }
    if (auth.kind === 'pending') {
      const source = auth.identity.login ?? auth.identity.displayName ?? '';
      return {
        state: 'signup_pending',
        user: null,
        signup: {
          provider: auth.identity.provider,
          suggestedHandle: suggestHandle(source),
          displayName: auth.identity.displayName ?? auth.identity.login ?? '',
        },
      } satisfies SessionInfo;
    }
    return { state: 'anonymous', user: null, signup: null } satisfies SessionInfo;
  },

  signup: async ({ ctx, c, auth, body, requestId }) => {
    if (auth.kind === 'anonymous') throw errors.unauthenticated('请先通过登录方完成登录，再来选定用户名。');
    if (auth.kind === 'user') throw errors.conflict('already_registered', '这个账号已经完成注册。');
    const identity = auth.identity;
    if (!ctx.config.auth.registrationOpen && !isAdminIdentity(ctx, identity)) {
      throw errors.forbidden('注册尚未开放。', 'registration_closed');
    }

    const handle = normalizeHandle(body.handle);
    const check = validateHandle(handle);
    if (!check.ok) {
      throw errors.invalid(check.code, check.message, {
        issues: [{ path: 'handle', code: check.code, message: check.message }],
      });
    }

    const { limits } = ctx.config;
    const now = ctx.now();
    const userId = newId(now.getTime());
    let token: string;
    try {
      token = await inTransaction(ctx.db, async (tx) => {
        await tx
          .insertInto('users')
          .values({
            id: userId,
            handle,
            display_name: (body.displayName ?? identity.displayName ?? '').trim().slice(0, 80),
            role: isAdminIdentity(ctx, identity) ? 'admin' : 'user',
            terms_version: TERMS_VERSION,
            terms_accepted_at: now,
            created_at: now,
            updated_at: now,
          })
          .execute();
        await tx
          .insertInto('identities')
          .values({
            id: newId(now.getTime()),
            user_id: userId,
            provider: identity.provider,
            subject: identity.subject,
            login: identity.login,
            created_at: now,
            last_login_at: now,
          })
          .execute();
        await tx
          .insertInto('quotas')
          .values({
            user_id: userId,
            storage_limit_bytes: limits.accountBytes,
            max_file_bytes: limits.maxFileBytes,
            max_release_bytes: limits.maxReleaseBytes,
            max_concurrent_uploads: limits.maxConcurrentUploads,
            updated_at: now,
          })
          .execute();
        await audit(tx, now, {
          actorId: userId,
          actorKind: 'user',
          action: 'user.signup',
          objectType: 'user',
          objectId: userId,
          metadata: { handle, provider: identity.provider, termsVersion: TERMS_VERSION },
          requestId,
        });
        // 换一个新的会话令牌：待注册阶段的令牌不沿用到已登录状态。
        await revokeSession(tx, auth.sessionId, now);
        return createSession(ctx, tx, { userId });
      });
    } catch (error) {
      if (isUniqueViolation(error, 'users_handle_key')) {
        throw errors.conflict('handle_taken', '这个用户名已经被使用，请换一个。');
      }
      if (isUniqueViolation(error, 'identities_provider_subject_key')) {
        throw errors.conflict('already_registered', '这个登录身份已经注册过账号，请重新登录。');
      }
      throw error;
    }
    setSessionCookie(ctx, c, token);
    return new Reply(201, await loadMe(ctx.db, userId));
  },

  logout: async ({ ctx, c, auth }) => {
    if (auth.kind !== 'anonymous') await revokeSession(ctx.db, auth.sessionId, ctx.now());
    clearSessionCookie(ctx, c);
  },
} satisfies Pick<Handlers, 'getMeta' | 'startLogin' | 'authCallback' | 'getSession' | 'signup' | 'logout'>;
