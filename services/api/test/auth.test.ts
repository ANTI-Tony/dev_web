/**
 * 登录与注册：走完整的 OIDC 授权码流程（本机的测试身份服务），不绕过任何一步。
 * 文件末尾是 GitHub 登录：它不是 OIDC，换取令牌和读取账号是另一段代码，对着一个模拟的 GitHub 测。
 */
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import type { AppContext } from '../src/context';
import { createTestContext, startMockOidc, testClient, type MockOidc, type TestClient } from '../src/testing/index';

let oidc: MockOidc;
let ctx: AppContext;
let api: TestClient;

const cookieFrom = (response: Response, name: string): string | undefined => {
  const header = response.headers.getSetCookie().find((item) => item.startsWith(`${name}=`));
  const value = header?.split(';')[0];
  return value && value !== `${name}=` ? value : undefined;
};

interface LoginResult {
  location: string;
  cookie: string | undefined;
}

async function login(client: TestClient, subject: string, username = subject, returnTo?: string): Promise<LoginResult> {
  const start = await client.raw('GET', '/auth/login/mock', { query: { returnTo } });
  assert.equal(start.status, 302);
  const stateCookie = cookieFrom(start, 'damox_oauth');
  assert.ok(stateCookie, '应当设置绑定浏览器的 state Cookie');
  const authorize = new URL(start.headers.get('location')!);
  assert.equal(authorize.origin, oidc.issuer);
  assert.equal(authorize.searchParams.get('code_challenge_method'), 'S256');
  authorize.searchParams.set('as', `${subject}:${username}`);
  const consent = await fetch(authorize, { redirect: 'manual' });
  assert.equal(consent.status, 302);
  const callback = new URL(consent.headers.get('location')!);
  assert.equal(`${callback.origin}${callback.pathname}`, 'http://localhost:3000/api/v1/auth/callback/mock');
  const done = await client.as(stateCookie).raw('GET', '/auth/callback/mock', {
    query: Object.fromEntries(callback.searchParams),
  });
  assert.equal(done.status, 302);
  return { location: done.headers.get('location')!, cookie: cookieFrom(done, 'damox_session') };
}

function env(overrides: Record<string, string> = {}): Record<string, string> {
  return {
    OIDC_ISSUER: oidc.issuer,
    OIDC_CLIENT_ID: oidc.clientId,
    OIDC_CLIENT_SECRET: oidc.clientSecret,
    OIDC_PROVIDER_ID: 'mock',
    OIDC_PROVIDER_NAME: '测试登录',
    ADMIN_IDENTITIES: 'mock:root-1',
    ...overrides,
  };
}

before(async () => {
  oidc = await startMockOidc();
  ctx = await createTestContext(env());
  api = testClient(ctx);
});
after(async () => {
  await ctx.close();
  await oidc.close();
});

test('运行配置列出已启用的登录方式', async () => {
  const meta = await api.expect(200, 'GET', '/meta');
  assert.deepEqual(meta.features.authProviders, [{ id: 'mock', name: '测试登录' }]);
  assert.equal(meta.features.registrationOpen, true);
  await api.expect(404, 'GET', '/auth/login/github');
});

test('首次登录得到待注册会话，选定用户名并同意条款后成为用户', async () => {
  const first = await login(api, 'u-100', 'Ada Lovelace', '/new');
  assert.equal(first.location, 'http://localhost:3000/welcome?returnTo=%2Fnew');
  const pending = api.as(first.cookie);

  const session = await pending.expect(200, 'GET', '/session');
  assert.equal(session.state, 'signup_pending');
  assert.equal(session.signup.suggestedHandle, 'ada-lovelace');

  // 还没注册：需要登录的接口都拒绝，并说明原因。
  const blocked = await pending.expect(401, 'GET', '/me');
  assert.equal(blocked.error.code, 'signup_required');

  assert.equal((await pending.expect(422, 'POST', '/auth/signup', { body: { handle: 'Bad_Name', acceptTerms: true } })).error.code, 'invalid_handle');
  assert.equal((await pending.expect(422, 'POST', '/auth/signup', { body: { handle: 'admin', acceptTerms: true } })).error.code, 'reserved_handle');
  // 没有同意条款：请求本身不合法。
  await pending.expect(422, 'POST', '/auth/signup', { body: { handle: 'ada', acceptTerms: false } });

  const signup = await pending.request('POST', '/auth/signup', { body: { handle: 'Ada', displayName: 'Ada L.', acceptTerms: true } });
  assert.equal(signup.status, 201);
  assert.equal(signup.body.handle, 'ada');
  assert.equal(signup.body.role, 'user');
  assert.equal(signup.body.quota.usedBytes, 0);
  const rotated = signup.headers.getSetCookie().find((item) => item.startsWith('damox_session='))?.split(';')[0];
  assert.ok(rotated && rotated !== first.cookie, '注册后应当换发新的会话令牌');
  assert.match(signup.headers.getSetCookie().join('\n'), /HttpOnly/i);
  assert.match(signup.headers.getSetCookie().join('\n'), /SameSite=Lax/i);

  // 待注册阶段的令牌已作废。
  assert.equal((await pending.expect(200, 'GET', '/session')).state, 'anonymous');
  const me = await api.as(rotated).expect(200, 'GET', '/me');
  assert.equal(me.displayName, 'Ada L.');

  // 再次登录：直接回到原来要去的页面。
  const again = await login(api, 'u-100', 'ada', '/alice/repo');
  assert.equal(again.location, 'http://localhost:3000/alice/repo');
  assert.equal((await api.as(again.cookie).expect(200, 'GET', '/session')).user.handle, 'ada');

  // 用户名已被占用。
  const other = await login(api, 'u-200', 'ada');
  const taken = await api.as(other.cookie).expect(409, 'POST', '/auth/signup', { body: { handle: 'ada', acceptTerms: true } });
  assert.equal(taken.error.code, 'handle_taken');

  // 退出登录。
  await api.as(again.cookie).expect(204, 'POST', '/auth/logout');
  assert.equal((await api.as(again.cookie).expect(200, 'GET', '/session')).state, 'anonymous');
});

test('state 不匹配、被重放或缺少绑定 Cookie 时登录失败', async () => {
  const start = await api.raw('GET', '/auth/login/mock');
  const stateCookie = cookieFrom(start, 'damox_oauth')!;
  const authorize = new URL(start.headers.get('location')!);
  authorize.searchParams.set('as', 'u-300');
  const callback = new URL((await fetch(authorize, { redirect: 'manual' })).headers.get('location')!);
  const query = Object.fromEntries(callback.searchParams);

  // 另一个浏览器（没有绑定 Cookie）拿着回调地址来：拒绝。
  const stolen = await api.raw('GET', '/auth/callback/mock', { query });
  assert.equal(stolen.headers.get('location'), 'http://localhost:3000/login?error=invalid_state');
  assert.equal(cookieFrom(stolen, 'damox_session'), undefined);

  // 正确的浏览器完成登录。
  const ok = await api.as(stateCookie).raw('GET', '/auth/callback/mock', { query });
  assert.match(ok.headers.get('location')!, /\/welcome$/);

  // 同一个回调再用一次：state 已经用掉。
  const replay = await api.as(stateCookie).raw('GET', '/auth/callback/mock', { query });
  assert.equal(replay.headers.get('location'), 'http://localhost:3000/login?error=invalid_state');

  // 用户在登录方拒绝授权。
  const denied = await api.as(stateCookie).raw('GET', '/auth/callback/mock', { query: { error: 'access_denied', state: query.state } });
  assert.equal(denied.headers.get('location'), 'http://localhost:3000/login?error=access_denied');
});

test('登录后的跳转只允许站内路径', async () => {
  for (const target of ['//evil.example/path', 'https://evil.example', '/\\evil.example', 'javascript:alert(1)']) {
    const result = await login(api, `redir-${Math.random().toString(16).slice(2)}`, 'x', target);
    assert.equal(result.location, 'http://localhost:3000/welcome', `returnTo=${target} 不应被采纳`);
  }
});

test('写请求必须来自允许的来源', async () => {
  const session = await login(api, 'u-400', 'csrf-user');
  const client = api.as(session.cookie);
  const body = { handle: 'csrf-user', acceptTerms: true };
  const missing = await client.request('POST', '/auth/signup', { body, noOrigin: true });
  assert.equal(missing.status, 403);
  assert.equal(missing.body.error.code, 'origin_not_allowed');
  const foreign = await client.request('POST', '/auth/signup', { body, noOrigin: true, headers: { origin: 'https://evil.example' } });
  assert.equal(foreign.status, 403);
  // 来源正确才会真的执行。
  await client.expect(201, 'POST', '/auth/signup', { body });
});

test('发起登录被限流或登录方不可用时，回到登录页并说明原因', async () => {
  const limited = await createTestContext(env({ RATE_AUTH_STARTS_PER_HOUR: '2' }));
  try {
    const client = testClient(limited);
    assert.equal(new URL((await client.raw('GET', '/auth/login/mock')).headers.get('location')!).origin, oidc.issuer);
    await client.raw('GET', '/auth/login/mock');
    const blocked = await client.raw('GET', '/auth/login/mock');
    assert.equal(blocked.status, 302);
    assert.equal(blocked.headers.get('location'), 'http://localhost:3000/login?error=rate_limited');
    assert.equal(cookieFrom(blocked, 'damox_oauth'), undefined);
  } finally {
    await limited.close();
  }
  // 登录方的发现文档取不到。
  const broken = await createTestContext(env({ OIDC_ISSUER: 'http://127.0.0.1:9' }));
  try {
    const response = await testClient(broken).raw('GET', '/auth/login/mock');
    assert.equal(response.status, 302);
    assert.equal(response.headers.get('location'), 'http://localhost:3000/login?error=provider_error');
    assert.equal((await broken.db.selectFrom('auth_flows').select('state_hash').execute()).length, 0);
  } finally {
    await broken.close();
  }
});

test('请求体不是合法 JSON 时返回 400', async () => {
  const session = await login(api, 'u-500', 'json-user');
  const response = await api.as(session.cookie).request('POST', '/auth/signup', { rawBody: '{"handle":' });
  assert.equal(response.status, 400);
  assert.equal(response.body.error.code, 'invalid_json');
  assert.ok(response.body.error.requestId.startsWith('req_'));
});

test('未开放注册时新身份不能注册，名单内的管理员身份可以', async () => {
  const closed = await createTestContext(env({ REGISTRATION_OPEN: 'false' }));
  try {
    const client = testClient(closed);
    assert.equal((await client.expect(200, 'GET', '/meta')).features.registrationOpen, false);
    const stranger = await login(client, 'u-900', 'stranger');
    assert.equal(stranger.location, 'http://localhost:3000/login?error=registration_closed');
    assert.equal(stranger.cookie, undefined);

    const root = await login(client, 'root-1', 'root');
    assert.match(root.location, /\/welcome$/);
    const me = await client.as(root.cookie).expect(201, 'POST', '/auth/signup', { body: { handle: 'root-admin', acceptTerms: true } });
    assert.equal(me.role, 'admin');
    const events = await closed.db.selectFrom('audit_events').select('action').where('action', '=', 'user.signup').execute();
    assert.equal(events.length, 1);
  } finally {
    await closed.close();
  }
});

// ---------------------------------------------------------------------------
// GitHub 登录
// ---------------------------------------------------------------------------

interface GithubAccount {
  id: number;
  login: string;
  name: string | null;
}

/**
 * 模拟 GitHub 的两个接口：换取令牌（github.com/login/oauth/access_token）和读取账号（api.github.com/user）。
 * 按真实 GitHub 的做法应答：换取令牌出错时状态码仍是 200，错误写在正文里；只有请求头要了 JSON 才返回 JSON；
 * 读取账号时没有 User-Agent 的请求被拒绝；授权码只能用一次，并且核对回调地址和 PKCE。
 */
async function startMockGithub() {
  const clientId = 'Iv1.test-client';
  const clientSecret = 'test-secret';
  const codes = new Map<string, { account: GithubAccount; redirectUri: string; challenge: string }>();
  const tokens = new Map<string, GithubAccount>();
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
      const json = (status: number, body: unknown) => {
        res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify(body));
      };
      const url = new URL(req.url ?? '/', 'http://github.test');
      if (req.method === 'POST' && url.pathname === '/login/oauth/access_token') {
        const form = new URLSearchParams(Buffer.concat(chunks).toString('utf8'));
        if (!String(req.headers.accept).includes('application/json')) {
          // 真实的 GitHub 默认返回表单编码的正文。
          res.writeHead(200, { 'content-type': 'application/x-www-form-urlencoded' });
          res.end('error=wrong_accept_header');
          return;
        }
        if (form.get('client_id') !== clientId || form.get('client_secret') !== clientSecret) {
          return json(200, { error: 'incorrect_client_credentials', error_description: 'The client_id and/or client_secret passed are incorrect.' });
        }
        const grant = codes.get(form.get('code') ?? '');
        codes.delete(form.get('code') ?? '');
        if (!grant) {
          return json(200, { error: 'bad_verification_code', error_description: 'The code passed is incorrect or expired.' });
        }
        if (form.get('redirect_uri') !== grant.redirectUri) {
          return json(200, { error: 'redirect_uri_mismatch', error_description: 'The redirect_uri MUST match the registered callback URL for this application.' });
        }
        const verifier = form.get('code_verifier') ?? '';
        if (createHash('sha256').update(verifier).digest('base64url') !== grant.challenge) {
          return json(200, { error: 'bad_verification_code', error_description: 'PKCE verification failed.' });
        }
        const token = `gho_${randomBytes(12).toString('hex')}`;
        tokens.set(token, grant.account);
        return json(200, { access_token: token, token_type: 'bearer', scope: '' });
      }
      if (req.method === 'GET' && url.pathname === '/user') {
        if (!req.headers['user-agent']) {
          res.writeHead(403, { 'content-type': 'text/plain' });
          res.end('Request forbidden by administrative rules. Please make sure your request has a User-Agent header.');
          return;
        }
        const account = tokens.get(String(req.headers.authorization).replace(/^Bearer /, ''));
        if (!account) return json(401, { message: 'Bad credentials' });
        return json(200, { ...account, node_id: 'MDQ6VXNlcjE=', type: 'User', email: null });
      }
      return json(404, { message: 'Not Found' });
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    clientId,
    clientSecret,
    authorizeUrl: `${origin}/login/oauth/authorize`,
    tokenUrl: `${origin}/login/oauth/access_token`,
    apiUrl: origin,
    /** 相当于用户在 GitHub 的授权页上点了同意：发一个授权码。 */
    approve(account: GithubAccount, authorize: URL): string {
      const code = randomBytes(10).toString('hex');
      codes.set(code, {
        account,
        redirectUri: authorize.searchParams.get('redirect_uri')!,
        challenge: authorize.searchParams.get('code_challenge')!,
      });
      return code;
    },
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

test('GitHub 登录：换取令牌、读取账号，以数字 ID 作为身份；未开放注册时只有名单里的 ID 能进来', async () => {
  const github = await startMockGithub();
  const context = await createTestContext({
    GITHUB_CLIENT_ID: github.clientId,
    GITHUB_CLIENT_SECRET: github.clientSecret,
    GITHUB_AUTHORIZE_URL: github.authorizeUrl,
    GITHUB_TOKEN_URL: github.tokenUrl,
    GITHUB_API_URL: github.apiUrl,
    ADMIN_IDENTITIES: 'github:4242',
    REGISTRATION_OPEN: 'false',
  });
  try {
    const client = testClient(context);
    const meta = await client.expect(200, 'GET', '/meta');
    assert.deepEqual(meta.features.authProviders, [{ id: 'github', name: 'GitHub' }]);

    /** 走一遍登录。`code` 不给时由模拟的 GitHub 发一个；给了就原样带回（用来模拟无效的授权码）。 */
    const signIn = async (account: GithubAccount, options: { code?: string; returnTo?: string } = {}) => {
      const start = await client.raw('GET', '/auth/login/github', { query: { returnTo: options.returnTo } });
      assert.equal(start.status, 302);
      const stateCookie = cookieFrom(start, 'damox_oauth');
      assert.ok(stateCookie);
      const authorize = new URL(start.headers.get('location')!);
      assert.equal(`${authorize.origin}${authorize.pathname}`, github.authorizeUrl);
      assert.equal(authorize.searchParams.get('client_id'), github.clientId);
      assert.equal(authorize.searchParams.get('redirect_uri'), 'http://localhost:3000/api/v1/auth/callback/github');
      assert.equal(authorize.searchParams.get('code_challenge_method'), 'S256');
      // 不申请任何权限范围：只读取公开的账号信息。
      assert.equal(authorize.searchParams.get('scope'), null);
      const code = options.code ?? github.approve(account, authorize);
      const done = await client.as(stateCookie).raw('GET', '/auth/callback/github', {
        query: { code, state: authorize.searchParams.get('state')! },
      });
      assert.equal(done.status, 302);
      return { location: done.headers.get('location')!, cookie: cookieFrom(done, 'damox_session') };
    };

    // 名单里的 ID：注册关闭时也能进来，完成注册后是管理员。
    const owner = await signIn({ id: 4242, login: 'Octo-Cat', name: 'The Octocat' }, { returnTo: '/admin' });
    assert.equal(owner.location, 'http://localhost:3000/welcome?returnTo=%2Fadmin');
    const pending = await client.as(owner.cookie).expect(200, 'GET', '/session');
    assert.equal(pending.state, 'signup_pending');
    assert.equal(pending.signup.provider, 'github');
    assert.equal(pending.signup.suggestedHandle, 'octo-cat');
    assert.equal(pending.signup.displayName, 'The Octocat');
    const me = await client.as(owner.cookie).expect(201, 'POST', '/auth/signup', { body: { handle: 'octo-cat', acceptTerms: true } });
    assert.equal(me.role, 'admin');
    const identity = await context.db.selectFrom('identities').select(['provider', 'subject', 'login']).executeTakeFirstOrThrow();
    assert.deepEqual(identity, { provider: 'github', subject: '4242', login: 'Octo-Cat' });

    // 再次登录：认的是数字 ID。改了登录名还是同一个账号，记录里的登录名跟着更新。
    const again = await signIn({ id: 4242, login: 'renamed-cat', name: null }, { returnTo: '/admin' });
    assert.equal(again.location, 'http://localhost:3000/admin');
    assert.equal((await client.as(again.cookie).expect(200, 'GET', '/session')).user.handle, 'octo-cat');
    assert.equal((await context.db.selectFrom('identities').select('login').executeTakeFirstOrThrow()).login, 'renamed-cat');
    assert.equal((await context.db.selectFrom('users').select((eb) => eb.fn.countAll<number>().as('n')).executeTakeFirstOrThrow()).n, 1);

    // 不在名单里的账号：注册关闭时被挡住，不留下会话。
    const stranger = await signIn({ id: 77, login: 'stranger', name: null });
    assert.equal(stranger.location, 'http://localhost:3000/login?error=registration_closed');
    assert.equal(stranger.cookie, undefined);

    // 无效的授权码：GitHub 返回 200 加一段错误说明，登录失败并回到登录页。
    const invalid = await signIn({ id: 4242, login: 'octo-cat', name: null }, { code: 'not-a-real-code' });
    assert.equal(invalid.location, 'http://localhost:3000/login?error=provider_error');
    assert.equal(invalid.cookie, undefined);
  } finally {
    await context.close();
    await github.close();
  }
});

test('GitHub 登录：Client Secret 不对时登录失败，不建立会话', async () => {
  const github = await startMockGithub();
  const context = await createTestContext({
    GITHUB_CLIENT_ID: github.clientId,
    GITHUB_CLIENT_SECRET: 'wrong-secret',
    GITHUB_AUTHORIZE_URL: github.authorizeUrl,
    GITHUB_TOKEN_URL: github.tokenUrl,
    GITHUB_API_URL: github.apiUrl,
  });
  try {
    const client = testClient(context);
    const start = await client.raw('GET', '/auth/login/github');
    const authorize = new URL(start.headers.get('location')!);
    const code = github.approve({ id: 1, login: 'someone', name: null }, authorize);
    const done = await client.as(cookieFrom(start, 'damox_oauth')).raw('GET', '/auth/callback/github', {
      query: { code, state: authorize.searchParams.get('state')! },
    });
    assert.equal(done.headers.get('location'), 'http://localhost:3000/login?error=provider_error');
    assert.equal(cookieFrom(done, 'damox_session'), undefined);
    assert.equal((await context.db.selectFrom('sessions').select((eb) => eb.fn.countAll<number>().as('n')).executeTakeFirstOrThrow()).n, 0);
  } finally {
    await context.close();
    await github.close();
  }
});
