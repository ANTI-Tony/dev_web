import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { openapiDocument } from './generated/openapi';
import { buildOpenApiDocument } from './openapi';
import { routes, type RouteDef } from './routes';

const here = dirname(fileURLToPath(import.meta.url));
const document = buildOpenApiDocument() as {
  openapi: string;
  paths: Record<string, Record<string, Operation>>;
  components: { schemas: Record<string, unknown>; parameters?: Record<string, unknown> };
};

interface Operation {
  operationId: string;
  tags: string[];
  summary: string;
  security?: unknown[];
  parameters?: Array<{ name?: string; in?: string; $ref?: string }>;
  requestBody?: unknown;
  responses: Record<string, { content?: Record<string, { schema?: { $ref?: string } }> }>;
}

const allRoutes = Object.values(routes) as RouteDef[];

test('路由表里的每个接口都出现在文档里，operationId 不重复', () => {
  const seen = new Set<string>();
  for (const [id, route] of Object.entries(routes) as Array<[string, RouteDef]>) {
    assert.equal(route.id, id, '路由表的键与 operationId 一致');
    const operation = document.paths[route.path]?.[route.method];
    assert.ok(operation, `${route.method.toUpperCase()} ${route.path} 不在文档里`);
    assert.equal(operation.operationId, id);
    assert.ok(!seen.has(id), `operationId 重复：${id}`);
    seen.add(id);
    assert.ok(operation.summary.length > 0, `${id} 缺少摘要`);
    assert.ok(operation.responses[String(route.status)], `${id} 缺少 ${route.status} 响应`);
  }
  const documented = Object.values(document.paths).reduce((total, item) => total + Object.keys(item).length, 0);
  assert.equal(documented, allRoutes.length, '文档里不应有路由表之外的接口');
});

test('同一个方法和路径不会被定义两次', () => {
  const keys = allRoutes.map((route) => `${route.method} ${route.path}`);
  assert.equal(new Set(keys).size, keys.length);
});

test('路径里的每个占位符都有对应的参数定义', () => {
  for (const route of allRoutes) {
    const placeholders = [...route.path.matchAll(/\{(\w+)\}/g)].map((match) => match[1]);
    const declared = route.params ? Object.keys(route.params.shape) : [];
    assert.deepEqual([...declared].sort(), [...placeholders].sort(), `${route.id} 的路径参数与定义不一致`);
  }
});

test('需要登录的接口声明了会话鉴权和 401；管理接口另有 403', () => {
  for (const route of allRoutes) {
    const operation = document.paths[route.path]![route.method]!;
    if (route.auth === 'user' || route.auth === 'admin') {
      assert.ok(operation.security && operation.security.length > 0, `${route.id} 没有声明鉴权`);
      assert.ok(operation.responses['401'], `${route.id} 缺少 401`);
    }
    if (route.auth === 'admin') {
      assert.ok(operation.responses['403'], `${route.id} 缺少 403`);
      assert.ok(route.path.startsWith('/admin/'), `${route.id} 是管理接口，路径应在 /admin 下`);
    }
    if (route.path.startsWith('/admin/')) assert.equal(route.auth, 'admin', `${route.id} 在 /admin 下却不要求管理员`);
  }
});

test('错误响应统一使用 Error 结构', () => {
  for (const route of allRoutes) {
    const operation = document.paths[route.path]![route.method]!;
    for (const [status, response] of Object.entries(operation.responses)) {
      if (Number(status) < 400) continue;
      const ref = response.content?.['application/json']?.schema?.$ref;
      assert.equal(ref, '#/components/schemas/Error', `${route.id} 的 ${status} 响应`);
    }
  }
});

test('幂等键与版本戳请求头只出现在声明了它们的接口上', () => {
  for (const route of allRoutes) {
    const operation = document.paths[route.path]![route.method]!;
    const refs = (operation.parameters ?? []).map((parameter) => parameter.$ref ?? parameter.name ?? '');
    const hasIdempotency = refs.some((ref) => ref.includes('IdempotencyKey') || ref === 'Idempotency-Key');
    const hasIfMatch = refs.some((ref) => ref.includes('IfMatch') || ref === 'If-Match');
    assert.equal(hasIdempotency, Boolean(route.idempotent), `${route.id} 的 Idempotency-Key`);
    assert.equal(hasIfMatch, Boolean(route.ifMatch), `${route.id} 的 If-Match`);
    if (route.idempotent) assert.notEqual(route.method, 'get', `${route.id}：读取接口不需要幂等键`);
  }
});

test('文档里引用的数据结构都存在', () => {
  const text = JSON.stringify(document);
  const names = new Set([...text.matchAll(/#\/components\/schemas\/(\w+)/g)].map((match) => match[1]!));
  for (const name of names) assert.ok(name in document.components.schemas, `引用了不存在的结构 ${name}`);
});

test('纳入版本管理的生成产物与当前契约一致', () => {
  const onDisk = JSON.parse(readFileSync(resolve(here, '../openapi/v1.json'), 'utf8'));
  const message = '生成产物已过期：运行 npm run contracts:generate 后提交。';
  assert.deepEqual(onDisk, JSON.parse(JSON.stringify(document)), message);
  assert.deepEqual(openapiDocument, JSON.parse(JSON.stringify(document)), message);
});
