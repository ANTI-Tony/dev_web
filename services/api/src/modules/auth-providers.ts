/**
 * 登录方。
 *
 * 认证层只负责把第三方的登录结果转换成统一的外部身份（provider + subject），
 * 不保存第三方的访问令牌，也不读取邮箱。
 *
 * - github：GitHub OAuth（首个登录方式）。不申请任何 scope，只读公开资料里的数字 ID 与登录名。
 * - 通用 OIDC：任何符合 OpenID Connect 的托管身份服务（授权码 + PKCE + nonce）。
 */
import { createRemoteJWKSet, jwtVerify } from 'jose';
import type { AppContext } from '../context';
import type { GithubAuthConfig, OidcAuthConfig } from '../config';
import { AppError } from '../lib/errors';

export interface ExternalIdentity {
  provider: string;
  /** 登录方给出的稳定标识。 */
  subject: string;
  login: string | null;
  displayName: string | null;
}

export interface AuthorizeInput {
  state: string;
  codeChallenge: string;
  nonce: string;
  redirectUri: string;
}

export interface ExchangeInput {
  code: string;
  codeVerifier: string;
  nonce: string;
  redirectUri: string;
}

export interface AuthProvider {
  id: string;
  name: string;
  authorizeUrl(input: AuthorizeInput): Promise<string>;
  exchange(input: ExchangeInput): Promise<ExternalIdentity>;
}

const TIMEOUT_MS = 10_000;

function providerError(message: string, cause?: unknown): AppError {
  const error = new AppError(502, 'auth_provider_error', message);
  if (cause !== undefined) (error as { cause?: unknown }).cause = cause;
  return error;
}

async function fetchJson(url: string, init: RequestInit, what: string): Promise<Record<string, unknown>> {
  let response: Response;
  try {
    response = await fetch(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch (error) {
    throw providerError(`${what}失败：无法连接登录方。`, error);
  }
  const text = await response.text();
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw providerError(`${what}失败：登录方返回了无法解析的内容（HTTP ${response.status}）。`);
  }
  if (!response.ok || typeof data !== 'object' || data === null) {
    throw providerError(`${what}失败：登录方返回 HTTP ${response.status}。`);
  }
  return data as Record<string, unknown>;
}

const text = (value: unknown): string | null => (typeof value === 'string' && value.trim() ? value.trim() : null);

// ---------------------------------------------------------------------------
// GitHub
// ---------------------------------------------------------------------------

function githubProvider(config: GithubAuthConfig): AuthProvider {
  return {
    id: 'github',
    name: 'GitHub',
    async authorizeUrl(input) {
      const url = new URL(config.authorizeUrl);
      url.searchParams.set('client_id', config.clientId);
      url.searchParams.set('redirect_uri', input.redirectUri);
      url.searchParams.set('state', input.state);
      url.searchParams.set('code_challenge', input.codeChallenge);
      url.searchParams.set('code_challenge_method', 'S256');
      url.searchParams.set('allow_signup', 'true');
      return url.toString();
    },
    async exchange(input) {
      const token = await fetchJson(
        config.tokenUrl,
        {
          method: 'POST',
          headers: { accept: 'application/json', 'content-type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({
            client_id: config.clientId,
            client_secret: config.clientSecret,
            code: input.code,
            redirect_uri: input.redirectUri,
            code_verifier: input.codeVerifier,
          }).toString(),
        },
        '换取登录凭证',
      );
      const accessToken = text(token.access_token);
      if (!accessToken) throw providerError('换取登录凭证失败：授权码无效或已过期。');
      const user = await fetchJson(
        `${config.apiUrl}/user`,
        {
          headers: {
            accept: 'application/vnd.github+json',
            authorization: `Bearer ${accessToken}`,
            'user-agent': 'damox-dev',
          },
        },
        '读取账号信息',
      );
      // 用数字 ID 作标识：登录名可以修改，ID 不会变。
      if (typeof user.id !== 'number' || !Number.isSafeInteger(user.id)) {
        throw providerError('读取账号信息失败：登录方没有返回账号标识。');
      }
      return { provider: 'github', subject: String(user.id), login: text(user.login), displayName: text(user.name) };
    },
  };
}

// ---------------------------------------------------------------------------
// 通用 OIDC
// ---------------------------------------------------------------------------

interface OidcDiscovery {
  issuer: string;
  authorization_endpoint: string;
  token_endpoint: string;
  jwks_uri: string;
  token_endpoint_auth_methods_supported?: string[];
}

function oidcProvider(config: OidcAuthConfig): AuthProvider {
  let discovery: { at: number; value: OidcDiscovery; jwks: ReturnType<typeof createRemoteJWKSet> } | null = null;

  async function discover() {
    if (discovery && Date.now() - discovery.at < 3600_000) return discovery;
    const raw = await fetchJson(`${config.issuer}/.well-known/openid-configuration`, {}, '读取登录方配置');
    const value = raw as unknown as OidcDiscovery;
    for (const field of ['issuer', 'authorization_endpoint', 'token_endpoint', 'jwks_uri'] as const) {
      if (typeof value[field] !== 'string') throw providerError(`登录方配置缺少 ${field}。`);
    }
    if (value.issuer.replace(/\/+$/, '') !== config.issuer) {
      throw providerError('登录方配置里的 issuer 与设置的 OIDC_ISSUER 不一致。');
    }
    discovery = { at: Date.now(), value, jwks: createRemoteJWKSet(new URL(value.jwks_uri)) };
    return discovery;
  }

  return {
    id: config.id,
    name: config.name,
    async authorizeUrl(input) {
      const { value } = await discover();
      const url = new URL(value.authorization_endpoint);
      url.searchParams.set('response_type', 'code');
      url.searchParams.set('client_id', config.clientId);
      url.searchParams.set('redirect_uri', input.redirectUri);
      url.searchParams.set('scope', config.scopes);
      url.searchParams.set('state', input.state);
      url.searchParams.set('nonce', input.nonce);
      url.searchParams.set('code_challenge', input.codeChallenge);
      url.searchParams.set('code_challenge_method', 'S256');
      return url.toString();
    },
    async exchange(input) {
      const { value, jwks } = await discover();
      const methods = value.token_endpoint_auth_methods_supported;
      const useBasic = !methods || methods.includes('client_secret_basic');
      const form = new URLSearchParams({
        grant_type: 'authorization_code',
        code: input.code,
        redirect_uri: input.redirectUri,
        code_verifier: input.codeVerifier,
      });
      const headers: Record<string, string> = {
        accept: 'application/json',
        'content-type': 'application/x-www-form-urlencoded',
      };
      if (useBasic) {
        const credentials = `${encodeURIComponent(config.clientId)}:${encodeURIComponent(config.clientSecret)}`;
        headers.authorization = `Basic ${Buffer.from(credentials).toString('base64')}`;
      } else {
        form.set('client_id', config.clientId);
        form.set('client_secret', config.clientSecret);
      }
      const token = await fetchJson(value.token_endpoint, { method: 'POST', headers, body: form.toString() }, '换取登录凭证');
      const idToken = text(token.id_token);
      if (!idToken) throw providerError('换取登录凭证失败：登录方没有返回 ID Token。');
      let claims: Record<string, unknown>;
      try {
        const verified = await jwtVerify(idToken, jwks, { issuer: value.issuer, audience: config.clientId });
        claims = verified.payload as Record<string, unknown>;
      } catch (error) {
        throw providerError('登录凭证校验失败：签名、签发方或受众不符。', error);
      }
      if (claims.nonce !== input.nonce) throw providerError('登录凭证校验失败：nonce 不符。');
      const subject = text(claims.sub);
      if (!subject) throw providerError('登录凭证里没有账号标识。');
      return {
        provider: config.id,
        subject,
        login: text(claims.preferred_username) ?? text(claims.nickname),
        displayName: text(claims.name),
      };
    },
  };
}

const cache = new WeakMap<AppContext, AuthProvider[]>();

export function authProviders(ctx: AppContext): AuthProvider[] {
  let providers = cache.get(ctx);
  if (!providers) {
    providers = [];
    if (ctx.config.auth.github) providers.push(githubProvider(ctx.config.auth.github));
    if (ctx.config.auth.oidc) providers.push(oidcProvider(ctx.config.auth.oidc));
    cache.set(ctx, providers);
  }
  return providers;
}
