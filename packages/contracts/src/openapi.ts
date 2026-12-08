/**
 * 由路由表和数据结构生成 OpenAPI 3.1 文档。
 * 生成结果写入 openapi/v1.json 并纳入版本管理，见 scripts/generate.ts。
 */
import { z } from 'zod';
import { ERROR_STATUS_DESCRIPTIONS, TAGS, routes, type RouteDef } from './routes';
import './schemas';

/** 契约版本。接口有不兼容变更时升主版本并换路径前缀。 */
export const CONTRACT_VERSION = '1.0.0';

export const SESSION_COOKIE_NAME = '__Host-damox_session';

type Json = Record<string, unknown>;

const COMPONENT_PREFIX = '#/components/schemas/';

/** 去掉 zod 输出里对文档没有帮助的噪声，并把内部引用改写到 components。 */
function clean(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(clean);
  if (node === null || typeof node !== 'object') return node;
  const source = node as Json;
  const result: Json = {};
  for (const [key, value] of Object.entries(source)) {
    if (key === '$schema' || key === '$id' || key === '$defs') continue;
    if (key === 'pattern' && (source.format === 'uuid' || source.format === 'date-time' || source.format === 'email')) {
      continue;
    }
    if (key === 'maximum' && value === Number.MAX_SAFE_INTEGER) continue;
    if (key === 'minimum' && value === Number.MIN_SAFE_INTEGER) continue;
    if (key === '$ref' && typeof value === 'string' && value.startsWith('#/$defs/')) {
      result[key] = COMPONENT_PREFIX + value.slice('#/$defs/'.length);
      continue;
    }
    result[key] = clean(value);
  }
  return result;
}

function registeredId(schema: z.ZodType): string | undefined {
  const meta = z.globalRegistry.get(schema) as { id?: string } | undefined;
  return meta?.id;
}

function toSchema(schema: z.ZodType, io: 'input' | 'output'): Json {
  const id = registeredId(schema);
  if (id) return { $ref: COMPONENT_PREFIX + id };
  return clean(z.toJSONSchema(schema, { target: 'draft-2020-12', io, unrepresentable: 'any' })) as Json;
}

function isOptionalInput(schema: z.ZodType): boolean {
  return schema.safeParse(undefined).success;
}

function parametersFrom(shape: Record<string, z.ZodType>, location: 'path' | 'query'): Json[] {
  return Object.entries(shape).map(([name, schema]) => {
    const json = toSchema(schema, 'input');
    const description = typeof json.description === 'string' ? json.description : undefined;
    const parameter: Json = {
      name,
      in: location,
      required: location === 'path' ? true : !isOptionalInput(schema),
      schema: json,
    };
    if (description) parameter.description = description;
    return parameter;
  });
}

function errorResponse(status: number): Json {
  return {
    description: ERROR_STATUS_DESCRIPTIONS[status] ?? '错误',
    content: { 'application/json': { schema: { $ref: `${COMPONENT_PREFIX}Error` } } },
  };
}

function operationFor(route: RouteDef): Json {
  const parameters: Json[] = [];
  if (route.params) parameters.push(...parametersFrom(route.params.shape as Record<string, z.ZodType>, 'path'));
  if (route.query) parameters.push(...parametersFrom(route.query.shape as Record<string, z.ZodType>, 'query'));
  if (route.idempotent) parameters.push({ $ref: '#/components/parameters/IdempotencyKey' });
  if (route.ifMatch) parameters.push({ $ref: '#/components/parameters/IfMatch' });

  const responses: Record<string, Json> = {};
  const successStatuses = [route.status, ...(route.altStatuses ?? [])];
  for (const status of successStatuses) {
    if (status === 302) {
      responses[String(status)] = {
        description: '跳转',
        headers: { Location: { schema: { type: 'string' } } },
      };
    } else if (route.response) {
      responses[String(status)] = {
        description: '成功',
        headers: { 'X-Request-Id': { $ref: '#/components/headers/RequestId' } },
        content: { 'application/json': { schema: toSchema(route.response, 'output') } },
      };
    } else {
      responses[String(status)] = {
        description: '成功，无返回内容',
        headers: { 'X-Request-Id': { $ref: '#/components/headers/RequestId' } },
      };
    }
  }

  const errorStatuses = new Set<number>(route.errors);
  if (route.auth === 'user' || route.auth === 'admin') {
    errorStatuses.add(401);
    errorStatuses.add(403);
  }
  // 写请求要通过来源校验；带请求体的可能因为格式错误被拒；路径参数不合法等同于资源不存在。
  if (route.method !== 'get') errorStatuses.add(403);
  if (route.body) errorStatuses.add(400);
  if (route.params) errorStatuses.add(404);
  // 跳转型的接口（登录）被限流时跳回登录页并带上原因，不返回 429。
  if (route.status !== 302) errorStatuses.add(429);
  errorStatuses.add(500);
  errorStatuses.add(503);
  for (const status of [...errorStatuses].sort((a, b) => a - b)) {
    responses[String(status)] = errorResponse(status);
  }

  const operation: Json = {
    operationId: route.id,
    tags: [route.tag],
    summary: route.summary,
  };
  if (route.description) operation.description = route.description;
  if (parameters.length > 0) operation.parameters = parameters;
  if (route.body) {
    operation.requestBody = {
      required: true,
      content: { 'application/json': { schema: toSchema(route.body, 'input') } },
    };
  }
  operation.responses = responses;
  if (route.auth === 'user' || route.auth === 'admin') operation.security = [{ sessionCookie: [] }];
  else if (route.auth === 'optional') operation.security = [{}, { sessionCookie: [] }];
  else operation.security = [];
  if (route.auth === 'admin') operation['x-required-role'] = 'admin';
  return operation;
}

export function buildOpenApiDocument(): Json {
  const registry = z.toJSONSchema(z.globalRegistry, {
    target: 'draft-2020-12',
    io: 'output',
    unrepresentable: 'any',
    uri: (id: string) => COMPONENT_PREFIX + id,
  }) as { schemas: Record<string, unknown> };

  const schemas: Record<string, unknown> = {};
  for (const name of Object.keys(registry.schemas).sort()) {
    schemas[name] = clean(registry.schemas[name]);
  }

  const paths: Record<string, Json> = {};
  for (const route of Object.values(routes) as RouteDef[]) {
    const item = (paths[route.path] ??= {});
    item[route.method] = operationFor(route);
  }

  return {
    openapi: '3.1.0',
    info: {
      title: 'damox.dev API',
      version: CONTRACT_VERSION,
      description: [
        'damox.dev 小模型社区的 HTTP/JSON 接口。',
        '',
        '通用约定：',
        '- 资源 ID 是稳定的 UUID；时间一律为 UTC 的 ISO 8601 字符串。',
        '- 每个响应都带 `X-Request-Id`；错误响应体里也有 `requestId`。',
        '- 列表使用游标分页：把上一页的 `nextCursor` 原样传回 `cursor`。',
        '- 写请求可带 `Idempotency-Key`（标注了该请求头的接口）；修改类请求用 `If-Match` 携带版本戳。',
        '- 浏览器会话使用 Secure、HttpOnly 的 Cookie；写请求校验 `Origin`，跨站请求会被拒绝。',
        '- 错误：401 需要登录，403 无权，404 不存在或不可见，409 并发冲突，410 已下架，413 超限，422 内容无效，429 限流并在 `Retry-After` 给出重试提示。',
      ].join('\n'),
    },
    servers: [
      { url: '/api/v1', description: '与网页同源（默认部署方式）' },
      { url: 'https://api.damox.dev/v1', description: '独立部署的 API 域名' },
    ],
    tags: TAGS.map((tag) => ({ ...tag })),
    paths,
    components: {
      schemas,
      securitySchemes: {
        sessionCookie: {
          type: 'apiKey',
          in: 'cookie',
          name: SESSION_COOKIE_NAME,
          description: '登录后由服务端设置的会话 Cookie（Secure、HttpOnly、SameSite=Lax）。',
        },
      },
      parameters: {
        IdempotencyKey: {
          name: 'Idempotency-Key',
          in: 'header',
          required: false,
          description: '客户端生成的唯一键（建议 UUID）。相同的键重试得到相同的结果；同一个键配不同的请求内容返回 422。',
          schema: { type: 'string', minLength: 8, maxLength: 128 },
        },
        IfMatch: {
          name: 'If-Match',
          in: 'header',
          required: true,
          description: '资源当前的版本戳（响应里的 revision）。与服务端不一致返回 409。',
          schema: { type: 'string', maxLength: 32 },
        },
      },
      headers: {
        RequestId: { description: '本次请求的唯一标识，排查问题时提供。', schema: { type: 'string' } },
      },
    },
  };
}
