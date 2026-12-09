/**
 * 契约验收：把 50 个接口各调用一遍，逐个核对响应与已发布的 OpenAPI 文档一致；
 * 并检查文档本身、未接入后端时的表现与统一的错误结构。
 *
 * 响应的校验由测试客户端完成：它读取 packages/contracts/openapi/v1.json，用独立的
 * JSON Schema 校验器核对状态码和响应体，与服务端自己用的校验代码没有共用部分。
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, before, test } from 'node:test';
import { routes, type RouteDef } from '@damox/contracts';
import { loadConfig } from '../src/config';
import { createContext, type AppContext } from '../src/context';
import { createApp } from '../src/http/app';
import {
  COMPLETE_CARD,
  ContractChecker,
  TestClient,
  createTestContext,
  createUser,
  deterministicBytes,
  putParts,
  sha256Of,
  startMockOidc,
  testEnv,
  verifyAsWorker,
  type MockOidc,
} from '../src/testing/index';

const OPENAPI_FILE = new URL('../../../packages/contracts/openapi/v1.json', import.meta.url);
const document = JSON.parse(readFileSync(OPENAPI_FILE, 'utf8'));

let oidc: MockOidc;
let ctx: AppContext;
let checker: ContractChecker;
let api: TestClient;

before(async () => {
  oidc = await startMockOidc();
  ctx = await createTestContext({
    OIDC_ISSUER: oidc.issuer,
    OIDC_CLIENT_ID: oidc.clientId,
    OIDC_CLIENT_SECRET: oidc.clientSecret,
    OIDC_PROVIDER_ID: 'mock',
  });
  checker = new ContractChecker();
  const app = createApp(ctx);
  api = new TestClient((request) => app.fetch(request), { origin: ctx.config.publicBaseUrl, checker });
});
after(async () => {
  await ctx.close();
  await oidc.close();
});

test('OpenAPI 文档与路由表一致，接口对外提供的就是仓库里的这份文档', async () => {
  assert.equal(document.openapi, '3.1.0');
  const operations: Array<{ id: string; method: string; path: string }> = [];
  for (const [path, methods] of Object.entries<Record<string, { operationId: string }>>(document.paths)) {
    for (const [method, operation] of Object.entries(methods)) operations.push({ id: operation.operationId, method, path });
  }
  assert.equal(operations.length, 51);
  assert.equal(new Set(operations.map((operation) => operation.id)).size, 51, 'operationId 不能重复');
  assert.deepEqual(operations.map((operation) => operation.id).sort(), Object.keys(routes).sort());
  for (const operation of operations) {
    const route = routes[operation.id as keyof typeof routes];
    assert.equal(route.method, operation.method, operation.id);
    assert.equal(route.path, operation.path, operation.id);
  }
  // 每个响应结构都能被独立的校验器编译（引用完整、没有悬空的 $ref）。
  assert.deepEqual([...checker.operationIds].sort(), Object.keys(routes).sort());

  const served = await api.raw('GET', '/openapi.json');
  assert.equal(served.status, 200);
  assert.match(served.headers.get('cache-control') ?? '', /public/);
  // 文档里有中文说明：注明编码，并且排好版，直接在浏览器里打开也能读。
  assert.equal(served.headers.get('content-type'), 'application/json; charset=utf-8');
  const text = await served.text();
  assert.ok(text.includes('\n  "openapi": "3.1.0"'), '文档应当是排好版的 JSON');
  assert.deepEqual(JSON.parse(text), document);
});

test('文档里的每个字段、参数和数据结构都有说明', () => {
  const missing: string[] = [];
  const visit = (schema: unknown, owner: string): void => {
    if (!schema || typeof schema !== 'object') return;
    const node = schema as { properties?: Record<string, { description?: string }>; items?: unknown; anyOf?: unknown[] };
    for (const [name, property] of Object.entries(node.properties ?? {})) {
      if (!property.description) missing.push(`${owner}.${name}`);
      visit(property, `${owner}.${name}`);
    }
    visit(node.items, `${owner}[]`);
    for (const option of node.anyOf ?? []) visit(option, owner);
  };
  for (const [name, schema] of Object.entries<{ description?: string }>(document.components.schemas)) {
    if (!schema.description) missing.push(name);
    visit(schema, name);
  }
  for (const methods of Object.values<Record<string, { operationId: string; parameters?: Array<{ $ref?: string; name?: string; description?: string }> }>>(document.paths)) {
    for (const operation of Object.values(methods)) {
      for (const parameter of operation.parameters ?? []) {
        if (!parameter.$ref && !parameter.description) missing.push(`${operation.operationId} 的参数 ${parameter.name}`);
      }
    }
  }
  assert.deepEqual(missing, [], '这些地方还没有说明（在 packages/contracts/src/schemas.ts 里用 .describe() 补上）');
});

test('50 个接口各调用一遍，响应全部符合 OpenAPI 定义', async () => {
  const seenRedirects = new Set<string>();
  const cookieFrom = (response: Response, name: string) =>
    response.headers.getSetCookie().find((item) => item.startsWith(`${name}=`))?.split(';')[0];

  // ---- 登录与注册 ----
  await api.expect(200, 'GET', '/meta');
  const start = await api.raw('GET', '/auth/login/mock', { query: { returnTo: '/new' } });
  assert.equal(start.status, 302);
  seenRedirects.add('startLogin');
  const authorize = new URL(start.headers.get('location')!);
  authorize.searchParams.set('as', 'contract-1:Contract User');
  const callbackUrl = new URL((await fetch(authorize, { redirect: 'manual' })).headers.get('location')!);
  const callback = await api.as(cookieFrom(start, 'damox_oauth')).raw('GET', '/auth/callback/mock', {
    query: Object.fromEntries(callbackUrl.searchParams),
  });
  assert.equal(callback.status, 302);
  seenRedirects.add('authCallback');
  const pending = api.as(cookieFrom(callback, 'damox_session'));
  assert.equal((await pending.expect(200, 'GET', '/session')).state, 'signup_pending');
  const signup = await pending.request('POST', '/auth/signup', { body: { handle: 'contract', acceptTerms: true } });
  assert.equal(signup.status, 201);
  const a = api.as(signup.headers.getSetCookie().find((item) => item.startsWith('damox_session='))!.split(';')[0]);
  await a.expect(200, 'GET', '/me');
  await a.expect(200, 'PATCH', '/me', { body: { displayName: '契约测试', bio: '逐个接口核对' } });

  // ---- 仓库与草稿 ----
  const repo = await a.expect(201, 'POST', '/repos', { body: { name: 'Contract-Model', summary: '契约验收用的模型', task: 'chat' } });
  await a.expect(200, 'GET', '/repos/contract/contract-model');
  await a.expect(200, 'PATCH', `/repos/${repo.id}`, { body: { task: 'summarization' }, ifMatch: repo.revision });
  await a.expect(200, 'GET', '/me/repos');
  const draft = await a.expect(201, 'POST', `/repos/${repo.id}/releases`, { body: { version: 'v1.0.0' } });
  await a.expect(200, 'GET', `/releases/${draft.id}`);
  await a.expect(200, 'PATCH', `/releases/${draft.id}`, { body: { license: 'apache-2.0', card: COMPLETE_CARD }, ifMatch: draft.revision });

  // ---- 上传协议 ----
  const bytes = deterministicBytes(5 * 1024 * 1024 + 321, 4242);
  const created = await a.expect(201, 'POST', `/releases/${draft.id}/uploads`, {
    body: { path: 'model.gguf', sizeBytes: bytes.length, sha256: sha256Of(bytes) },
    key: 'contract-upload-1',
  });
  const parts = await putParts(a, created.upload.id, created.upload, bytes);
  const resumed = await a.expect(200, 'GET', `/uploads/${created.upload.id}`);
  assert.equal(resumed.uploadedParts.length, 2);
  await a.expect(202, 'POST', `/uploads/${created.upload.id}/complete`, { body: { sha256: sha256Of(bytes), parts } });
  assert.equal(await verifyAsWorker(ctx, created.upload.id, bytes), 'ready');
  // 相同内容换个路径：直接复用（200）。
  const reused = await a.expect(200, 'POST', `/releases/${draft.id}/uploads`, {
    body: { path: 'copy.gguf', sizeBytes: bytes.length, sha256: sha256Of(bytes) },
  });
  await a.expect(204, 'DELETE', `/releases/${draft.id}/files/${reused.file.id}`);
  const aborted = await a.expect(201, 'POST', `/releases/${draft.id}/uploads`, { body: { path: 'config.json', sizeBytes: 20 } });
  await a.expect(204, 'DELETE', `/uploads/${aborted.upload.id}`);

  // ---- 发布与读取 ----
  const published = await a.expect(200, 'POST', `/releases/${draft.id}/publish`, { body: { expectedLatestReleaseId: null } });
  await api.expect(200, 'GET', `/releases/${draft.id}/manifest`);
  await api.expect(200, 'GET', '/repos/contract/contract-model/releases/v1.0.0');
  await api.expect(200, 'GET', '/repos/contract/contract-model/releases');
  await api.expect(200, 'GET', '/repos', { query: { q: '契约', task: 'summarization', format: 'gguf', license: 'apache-2.0', sort: 'stars' } });
  await api.expect(200, 'GET', '/users/contract');

  // ---- 星标 ----
  const other = await createUser(ctx, 'reader');
  const b = api.as(other.cookie);
  await b.expect(200, 'PUT', `/repos/${repo.id}/star`);
  await b.expect(200, 'GET', '/me/stars');
  await b.expect(200, 'DELETE', `/repos/${repo.id}/star`);

  // ---- 下载 ----
  const fileId = published.files[0].id;
  const grant = await api.expect(200, 'GET', `/releases/${draft.id}/files/${fileId}/download`);
  assert.equal(sha256Of(new Uint8Array(await (await fetch(grant.url)).arrayBuffer())), sha256Of(bytes));
  await api.expect(204, 'POST', `/downloads/${grant.sessionId}/complete`);
  // 命令行用的直接下载：跳转到短期地址，内容与清单一致。
  const direct = await api.raw('GET', `/releases/${draft.id}/files/${fileId}/content`);
  assert.equal(direct.status, 302);
  assert.equal(direct.headers.get('cache-control'), 'no-store');
  assert.equal(sha256Of(new Uint8Array(await (await fetch(direct.headers.get('location')!)).arrayBuffer())), sha256Of(bytes));
  seenRedirects.add('downloadFile');

  // ---- 举报与管理 ----
  const receipt = await b.expect(201, 'POST', '/reports', {
    body: { targetType: 'release', targetId: draft.id, category: 'other', details: '契约验收：这是一条测试举报。' },
  });
  await api.expect(200, 'GET', `/reports/${receipt.id}`, { query: { code: receipt.trackingCode } });
  const boss = await createUser(ctx, 'boss', { role: 'admin' });
  const admin = api.as(boss.cookie);
  await admin.expect(200, 'GET', '/admin/reports', { query: { status: 'open' } });
  await admin.expect(200, 'POST', `/admin/reports/${receipt.id}/decision`, { body: { action: 'dismiss', reason: '测试举报，无需处理' } });
  await admin.expect(200, 'GET', '/admin/repos', { query: { q: 'contract' } });
  await admin.expect(200, 'POST', `/admin/releases/${draft.id}/takedown`, { body: { reason: '契约验收：下架版本' } });
  await admin.expect(200, 'POST', `/admin/releases/${draft.id}/restore`, { body: { reason: '契约验收：恢复版本' } });
  await admin.expect(200, 'POST', `/admin/repos/${repo.id}/takedown`, { body: { reason: '契约验收：下架仓库' } });
  await admin.expect(200, 'POST', `/admin/repos/${repo.id}/restore`, { body: { reason: '契约验收：恢复仓库' } });
  await admin.expect(200, 'GET', '/admin/users', { query: { q: 'reader' } });
  await admin.expect(200, 'POST', `/admin/users/${other.id}/freeze`, { body: { reason: '契约验收：冻结' } });
  await admin.expect(200, 'POST', `/admin/users/${other.id}/unfreeze`, { body: { reason: '契约验收：解冻' } });
  await admin.expect(200, 'PUT', `/admin/users/${other.id}/quota`, { body: { storageLimitBytes: 1024, reason: '契约验收：调整配额' } });
  await admin.expect(200, 'GET', '/admin/audit', { query: { limit: 5 } });
  await admin.expect(200, 'GET', '/admin/stats');

  // ---- 删除与退出 ----
  await a.expect(204, 'DELETE', `/releases/${draft.id}`);
  await a.expect(204, 'DELETE', `/repos/${repo.id}`);
  await b.expect(204, 'POST', '/auth/logout');
  await a.expect(204, 'POST', '/me/deletion', { body: { confirmHandle: 'contract' } });

  // ---- 覆盖面：每个接口的成功响应都核对过 ----
  const missing: string[] = [];
  for (const [id, route] of Object.entries(routes)) {
    if (route.status === 302) {
      if (!seenRedirects.has(id)) missing.push(id);
      continue;
    }
    const statuses: number[] = [route.status, ...((route as RouteDef).altStatuses ?? [])];
    if (!statuses.some((status) => checker.seen.has(`${id} ${status}`))) missing.push(id);
  }
  assert.deepEqual(missing, [], `这些接口没有被核对到：${missing.join('、')}`);
});

test('错误响应使用统一结构，并带有与响应头一致的请求编号', async () => {
  const cases: Array<[string, string, number, string, unknown?]> = [
    ['GET', '/me', 401, 'unauthenticated'],
    ['GET', '/repos/nobody/nothing', 404, 'not_found'],
    ['GET', '/releases/not-a-uuid', 404, 'not_found'],
    ['GET', '/repos', 422, 'invalid_query'],
    ['POST', '/repos', 401, 'unauthenticated', { name: 'x', summary: 'y', task: 'chat' }],
  ];
  for (const [method, path, status, code, body] of cases) {
    const response = await api.request(method, path, { body, query: code === 'invalid_query' ? { limit: 0 } : undefined });
    assert.equal(response.status, status, `${method} ${path}`);
    assert.equal(response.body.error.code, code);
    assert.equal(typeof response.body.error.message, 'string');
    assert.equal(response.body.error.requestId, response.headers.get('x-request-id'));
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
    // 错误说明是中文：注明编码，直接在浏览器里打开接口地址时不会显示成乱码。
    assert.equal(response.headers.get('content-type'), 'application/json; charset=utf-8', `${method} ${path}`);
  }
  // 成功的响应同样注明编码。
  const meta = await api.raw('GET', '/meta');
  assert.equal(meta.headers.get('content-type'), 'application/json; charset=utf-8');
  // 不存在的接口。
  const unknown = await api.raw('GET', '/nope');
  assert.equal(unknown.status, 404);
  assert.equal(unknown.headers.get('content-type'), 'application/json; charset=utf-8');
  assert.equal(((await unknown.json()) as { error: { code: string } }).error.code, 'not_found');
  // 请求体过大。
  const user = await createUser(ctx, 'bulky');
  const huge = await api.as(user.cookie).request('POST', '/repos', { rawBody: JSON.stringify({ name: 'x', summary: 'y'.repeat(1_100_000), task: 'chat' }) });
  assert.equal(huge.status, 413);
  assert.equal(huge.body.error.code, 'request_too_large');
  // JSON 之外的内容类型。
  const form = await api.as(user.cookie).request('POST', '/repos', { rawBody: 'name=x', headers: { 'content-type': 'application/x-www-form-urlencoded' } });
  assert.equal(form.status, 400);
  assert.equal(form.body.error.code, 'unsupported_content_type');
});

test('跨源访问只对列出的来源开放', async () => {
  const cross = await createTestContext({ ALLOWED_ORIGINS: 'https://staging.example.com' });
  try {
    const app = createApp(cross);
    const preflight = await app.fetch(
      new Request('http://api.test/v1/repos', { method: 'OPTIONS', headers: { origin: 'https://staging.example.com', 'access-control-request-method': 'POST' } }),
    );
    assert.equal(preflight.status, 204);
    assert.equal(preflight.headers.get('access-control-allow-origin'), 'https://staging.example.com');
    assert.equal(preflight.headers.get('access-control-allow-credentials'), 'true');
    assert.match(preflight.headers.get('access-control-allow-headers') ?? '', /Idempotency-Key/);
    const denied = await app.fetch(new Request('http://api.test/v1/repos', { method: 'OPTIONS', headers: { origin: 'https://evil.example' } }));
    assert.equal(denied.headers.get('access-control-allow-origin'), null);
    const read = await app.fetch(new Request('http://api.test/v1/repos', { headers: { origin: 'https://evil.example' } }));
    assert.equal(read.status, 200);
    assert.equal(read.headers.get('access-control-allow-origin'), null);
  } finally {
    await cross.close();
  }
});

test('后端还没接入时：不编造数据，明确说明哪一部分不可用', async () => {
  const bare = createContext(
    loadConfig({ DAMOX_ENV: 'test', PUBLIC_BASE_URL: 'http://localhost:3000', APP_SECRET: 'test-app-secret', LOG_LEVEL: 'silent' }),
  );
  try {
    const app = createApp(bare);
    const client = new TestClient((request) => app.fetch(request), { origin: 'http://localhost:3000', checker });
    const meta = await client.expect(200, 'GET', '/meta');
    assert.equal(meta.features.storageConfigured, false);
    assert.deepEqual(meta.features.authProviders, []);
    const list = await client.request('GET', '/repos');
    assert.equal(list.status, 503);
    assert.equal(list.body.error.code, 'database_not_configured');
    assert.equal((await client.expect(200, 'GET', '/session')).state, 'anonymous');
    const ready = await app.fetch(new Request('http://api.test/v1/readyz'));
    assert.equal(ready.status, 503);
    assert.deepEqual(((await ready.json()) as { checks: unknown }).checks, { database: 'not_configured', storage: 'not_configured' });
    assert.equal((await app.fetch(new Request('http://api.test/v1/healthz'))).status, 200);
  } finally {
    await bare.close();
  }

  // 数据库连不上：503 加重试提示，而不是 500。
  const down = createContext(loadConfig(testEnv({ DATABASE_URL: 'postgres://damox@127.0.0.1:9/none', LOG_LEVEL: 'silent' })));
  try {
    const app = createApp(down);
    const client = new TestClient((request) => app.fetch(request), { origin: 'http://localhost:3000', checker });
    const list = await client.request('GET', '/repos');
    assert.equal(list.status, 503);
    assert.equal(list.body.error.code, 'database_unavailable');
    assert.ok(Number(list.headers.get('retry-after')) > 0);
    const ready = await app.fetch(new Request('http://api.test/readyz'));
    assert.equal(((await ready.json()) as { checks: { database: string } }).checks.database, 'unavailable');
  } finally {
    await down.close();
  }
});

test('挂在网页同源的 /api 下时，路径与来源校验照常工作', async () => {
  const app = createApp(ctx, { mountPath: '/api' });
  const mounted = new TestClient((request) => app.fetch(request), { origin: ctx.config.publicBaseUrl, basePath: '/api', checker });
  assert.equal((await mounted.expect(200, 'GET', '/meta')).apiVersion, 'v1');
  await mounted.expect(200, 'GET', '/repos');
  assert.equal((await app.fetch(new Request('http://web.test/api/v1/healthz'))).status, 200);
  assert.equal((await app.fetch(new Request('http://web.test/v1/meta'))).status, 404);
  const user = await createUser(ctx, 'mounted');
  await mounted.as(user.cookie).expect(201, 'POST', '/repos', { body: { name: 'mounted', summary: '同源挂载', task: 'chat' } });
  const foreign = await mounted.as(user.cookie).request('POST', '/repos', { body: { name: 'm2', summary: 'x', task: 'chat' }, noOrigin: true, headers: { origin: 'https://evil.example' } });
  assert.equal(foreign.status, 403);
});
