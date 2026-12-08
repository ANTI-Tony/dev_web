/**
 * 仅用于本地开发与自动化测试的 OIDC 身份服务。
 *
 * 它实现了标准的授权码流程（发现文档、PKCE、nonce、RS256 签名的 ID Token、JWKS），
 * 所以登录链路在本地走的是与线上相同的代码，没有任何绕过登录的后门。
 * 它不校验密码：打开授权页，填一个账号标识就算登录成功。因此配置层禁止在预发布和
 * 生产环境使用非 HTTPS 的 OIDC 地址，这个服务也只监听本机。
 */
import { createHash, randomBytes } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { SignJWT, exportJWK, generateKeyPair } from 'jose';

export interface MockOidc {
  issuer: string;
  clientId: string;
  clientSecret: string;
  port: number;
  close(): Promise<void>;
}

interface PendingCode {
  subject: string;
  username: string;
  name: string;
  nonce: string;
  codeChallenge: string;
  redirectUri: string;
  clientId: string;
  expiresAt: number;
}

const escapeHtml = (value: string) =>
  value.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);

async function readForm(request: IncomingMessage): Promise<URLSearchParams> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  return new URLSearchParams(Buffer.concat(chunks).toString('utf8'));
}

export async function startMockOidc(
  options: { port?: number; clientId?: string; clientSecret?: string } = {},
): Promise<MockOidc> {
  const clientId = options.clientId ?? 'damox-local';
  const clientSecret = options.clientSecret ?? 'damox-local-secret';
  const { publicKey, privateKey } = await generateKeyPair('RS256');
  const kid = randomBytes(8).toString('hex');
  const jwk = { ...(await exportJWK(publicKey)), kid, alg: 'RS256', use: 'sig' };
  const codes = new Map<string, PendingCode>();
  let issuer = '';

  const send = (response: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}) => {
    const text = typeof body === 'string' ? body : JSON.stringify(body);
    response.writeHead(status, {
      'content-type': typeof body === 'string' ? 'text/html; charset=utf-8' : 'application/json',
      'cache-control': 'no-store',
      ...headers,
    });
    response.end(text);
  };

  const issueCode = (params: URLSearchParams, subject: string, username: string, name: string): string => {
    const code = randomBytes(18).toString('base64url');
    codes.set(code, {
      subject,
      username,
      name,
      nonce: params.get('nonce') ?? '',
      codeChallenge: params.get('code_challenge') ?? '',
      redirectUri: params.get('redirect_uri') ?? '',
      clientId: params.get('client_id') ?? '',
      expiresAt: Date.now() + 60_000,
    });
    const target = new URL(params.get('redirect_uri') ?? '');
    target.searchParams.set('code', code);
    const state = params.get('state');
    if (state) target.searchParams.set('state', state);
    return target.toString();
  };

  const server: Server = createServer((request, response) => {
    void (async () => {
      const url = new URL(request.url ?? '/', issuer);
      if (url.pathname === '/.well-known/openid-configuration') {
        return send(response, 200, {
          issuer,
          authorization_endpoint: `${issuer}/authorize`,
          token_endpoint: `${issuer}/token`,
          jwks_uri: `${issuer}/jwks`,
          response_types_supported: ['code'],
          subject_types_supported: ['public'],
          id_token_signing_alg_values_supported: ['RS256'],
          token_endpoint_auth_methods_supported: ['client_secret_basic', 'client_secret_post'],
          code_challenge_methods_supported: ['S256'],
        });
      }
      if (url.pathname === '/jwks') return send(response, 200, { keys: [jwk] });
      // 浏览器会自动来取图标；给个空响应，免得控制台里出现 404。
      if (url.pathname === '/favicon.ico') return send(response, 204, '');

      if (url.pathname === '/authorize' && request.method === 'GET') {
        const params = url.searchParams;
        if (params.get('client_id') !== clientId || !params.get('redirect_uri')) {
          return send(response, 400, { error: 'invalid_client' });
        }
        // 自动化测试用：?as=<标识>[:<登录名>] 直接完成授权，不显示页面。
        const direct = params.get('as');
        if (direct) {
          const [subject, username] = direct.split(':');
          return send(response, 302, '', { location: issueCode(params, subject!, username ?? subject!, username ?? subject!) });
        }
        const hidden = [...params.entries()]
          .map(([name, value]) => `<input type="hidden" name="${escapeHtml(name)}" value="${escapeHtml(value)}">`)
          .join('');
        return send(
          response,
          200,
          `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>本地测试登录</title>
<style>body{font:16px/1.5 system-ui,sans-serif;max-width:26rem;margin:12vh auto;padding:0 1rem}label{display:block;margin:.75rem 0 .25rem}input{font:inherit;width:100%;padding:.5rem;box-sizing:border-box}button{font:inherit;margin-top:1rem;padding:.5rem 1rem}p{color:#555;font-size:14px}</style></head>
<body><h1>本地测试登录</h1><p>这是只在本机运行的测试身份服务，不校验密码。填一个账号标识即可登录；相同的标识代表同一个账号。</p>
<form method="post" action="/authorize">${hidden}
<label for="sub">账号标识</label><input id="sub" name="sub" required autofocus pattern="[A-Za-z0-9_\\-]{1,40}">
<label for="username">登录名（用作用户名建议，可不填）</label><input id="username" name="username">
<button type="submit">登录</button></form></body></html>`,
        );
      }

      if (url.pathname === '/authorize' && request.method === 'POST') {
        const form = await readForm(request);
        const subject = (form.get('sub') ?? '').trim();
        if (!/^[A-Za-z0-9_-]{1,40}$/.test(subject) || form.get('client_id') !== clientId) {
          return send(response, 400, { error: 'invalid_request' });
        }
        const username = (form.get('username') ?? '').trim() || subject;
        return send(response, 302, '', { location: issueCode(form, subject, username, username) });
      }

      if (url.pathname === '/token' && request.method === 'POST') {
        const form = await readForm(request);
        let id = form.get('client_id');
        let secret = form.get('client_secret');
        const basic = /^Basic (.+)$/.exec(request.headers.authorization ?? '');
        if (basic) {
          const [rawId, rawSecret] = Buffer.from(basic[1]!, 'base64').toString('utf8').split(':');
          id = decodeURIComponent(rawId ?? '');
          secret = decodeURIComponent(rawSecret ?? '');
        }
        if (id !== clientId || secret !== clientSecret) return send(response, 401, { error: 'invalid_client' });
        const code = form.get('code') ?? '';
        const pending = codes.get(code);
        codes.delete(code);
        if (!pending || pending.expiresAt < Date.now() || pending.redirectUri !== form.get('redirect_uri')) {
          return send(response, 400, { error: 'invalid_grant' });
        }
        const challenge = createHash('sha256').update(form.get('code_verifier') ?? '').digest('base64url');
        if (pending.codeChallenge !== challenge) return send(response, 400, { error: 'invalid_grant' });
        const idToken = await new SignJWT({
          nonce: pending.nonce,
          preferred_username: pending.username,
          name: pending.name,
        })
          .setProtectedHeader({ alg: 'RS256', kid })
          .setIssuer(issuer)
          .setAudience(clientId)
          .setSubject(pending.subject)
          .setIssuedAt()
          .setExpirationTime('5m')
          .sign(privateKey);
        return send(response, 200, { access_token: randomBytes(16).toString('hex'), token_type: 'Bearer', id_token: idToken, expires_in: 300 });
      }

      return send(response, 404, { error: 'not_found' });
    })().catch((error) => send(response, 500, { error: 'server_error', message: String(error) }));
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(options.port ?? 0, '127.0.0.1', resolve);
  });
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : (options.port ?? 0);
  issuer = `http://127.0.0.1:${port}`;

  return {
    issuer,
    clientId,
    clientSecret,
    port,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}
