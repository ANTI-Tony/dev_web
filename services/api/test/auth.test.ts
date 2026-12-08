/**
 * 登录与注册：走完整的 OIDC 授权码流程（本机的测试身份服务），不绕过任何一步。
 */
import assert from 'node:assert/strict';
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
