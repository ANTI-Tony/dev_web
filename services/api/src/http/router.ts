/**
 * 按契约里的路由表注册处理函数。
 *
 * 每个请求在进入处理函数之前完成：鉴权、路径与查询参数校验、请求体校验、
 * Idempotency-Key 与 If-Match 的格式检查。处理函数返回的数据在测试环境里
 * 还会按契约校验一遍，保证实现与 OpenAPI 文档一致。
 */
import type { Context, Hono } from 'hono';
import type { z } from 'zod';
import { zhCN } from 'zod/locales';
import { routes, type RouteDef, type RouteId } from '@damox/contracts';
import type { AppContext } from '../context';
import { AppError, errors, type ErrorIssue } from '../lib/errors';
import type { Logger } from '../lib/logger';
import { ANONYMOUS, resolveAuth, type Auth, type AuthUser } from './session';

export type HonoEnv = { Variables: { requestId: string; routeId: string; errorCode?: string } };

/** 需要指定状态码或附加响应头时，处理函数返回它。 */
export class Reply<T> {
  constructor(
    readonly status: number,
    readonly body: T,
    readonly headers: Record<string, string> = {},
  ) {}
}

type InputOf<R, K extends 'params' | 'query' | 'body'> = R extends { [P in K]: infer T extends z.ZodType }
  ? z.output<T>
  : undefined;

type OutputOf<R> = R extends { response: infer T extends z.ZodType } ? z.output<T> : void;

export interface RouteRequest<R extends RouteDef = RouteDef> {
  ctx: AppContext;
  c: Context<HonoEnv>;
  requestId: string;
  log: Logger;
  auth: Auth;
  /** 需要登录的接口保证非空。 */
  user: R extends { auth: 'user' | 'admin' } ? AuthUser : AuthUser | null;
  params: InputOf<R, 'params'>;
  query: InputOf<R, 'query'>;
  body: InputOf<R, 'body'>;
  /** 客户端提供的幂等键；没有提供时为 null。 */
  idempotencyKey: string | null;
  /** If-Match 携带的版本戳。 */
  ifMatch: R extends { ifMatch: true } ? number : null;
}

export type Handler<R extends RouteDef = RouteDef> = (
  request: RouteRequest<R>,
) => Promise<OutputOf<R> | Reply<OutputOf<R>> | Response>;

export type Handlers = { [K in RouteId]: Handler<(typeof routes)[K]> };

const IDEMPOTENCY_KEY_PATTERN = /^[A-Za-z0-9_\-:.]{8,128}$/;

/** 校验不通过时的默认说明用中文（结构里自带说明的字段不受影响）。只在这里的解析上生效，不改全局设置。 */
const PARSE_OPTIONS = { error: zhCN().localeError };

function issuesOf(error: z.ZodError, prefix: string): ErrorIssue[] {
  return error.issues.slice(0, 50).map((issue) => ({
    path: [prefix, ...issue.path.map(String)].filter(Boolean).join('.'),
    code: issue.code ?? 'invalid',
    message: issue.message,
  }));
}

async function readJsonBody(c: Context<HonoEnv>): Promise<unknown> {
  const raw = await c.req.text();
  if (raw.length === 0) return {};
  const contentType = c.req.header('content-type') ?? '';
  if (!/^application\/json\b/i.test(contentType)) {
    throw new AppError(400, 'unsupported_content_type', '请求体需要是 JSON，并带上 Content-Type: application/json。');
  }
  try {
    return JSON.parse(raw);
  } catch {
    throw new AppError(400, 'invalid_json', '请求体不是合法的 JSON。');
  }
}

function parseIfMatch(header: string | undefined): number {
  if (!header) {
    throw errors.invalid('precondition_required', '修改请求需要在 If-Match 请求头里带上当前的版本戳。');
  }
  const value = Number(header.trim().replace(/^W\//, '').replace(/^"|"$/g, ''));
  if (!Number.isSafeInteger(value) || value < 1) {
    throw errors.invalid('invalid_if_match', 'If-Match 的内容应当是读取时得到的版本戳。');
  }
  return value;
}

async function runRoute(
  ctx: AppContext,
  route: RouteDef,
  handler: Handler,
  c: Context<HonoEnv>,
): Promise<Response> {
  const requestId = c.get('requestId');
  c.set('routeId', route.id);

  let auth: Auth = ANONYMOUS;
  if (route.auth !== 'public') auth = await resolveAuth(ctx, c);
  if (route.auth === 'user' || route.auth === 'admin') {
    if (auth.kind === 'anonymous') throw errors.unauthenticated();
    if (auth.kind === 'pending') throw errors.signupRequired();
    if (route.auth === 'admin') {
      if (auth.user.role !== 'admin') throw errors.forbidden('这个操作需要管理员权限。', 'admin_required');
      if (auth.user.accountState !== 'active') throw errors.accountFrozen();
    }
  }

  let params: unknown;
  if (route.params) {
    const parsed = route.params.safeParse(c.req.param(), PARSE_OPTIONS);
    // 路径参数不合法（例如 ID 不是 UUID）意味着这个资源不可能存在。
    if (!parsed.success) throw errors.notFound();
    params = parsed.data;
  }

  let query: unknown;
  if (route.query) {
    const parsed = route.query.safeParse(c.req.query(), PARSE_OPTIONS);
    if (!parsed.success) {
      throw errors.invalid('invalid_query', '查询参数无效。', { issues: issuesOf(parsed.error, '') });
    }
    query = parsed.data;
  }

  let body: unknown;
  if (route.body) {
    const parsed = route.body.safeParse(await readJsonBody(c), PARSE_OPTIONS);
    if (!parsed.success) {
      throw errors.invalid('invalid_request', '提交的内容无效，请按提示修改。', { issues: issuesOf(parsed.error, '') });
    }
    body = parsed.data;
  }

  let idempotencyKey: string | null = null;
  if (route.idempotent) {
    const header = c.req.header('idempotency-key');
    if (header !== undefined) {
      if (!IDEMPOTENCY_KEY_PATTERN.test(header)) {
        throw errors.invalid('invalid_idempotency_key', 'Idempotency-Key 应为 8–128 位的字母、数字或 - _ : . 。');
      }
      idempotencyKey = header;
    }
  }

  const ifMatch = route.ifMatch ? parseIfMatch(c.req.header('if-match')) : null;

  const request = {
    ctx,
    c,
    requestId,
    log: ctx.log.child({ requestId, route: route.id }),
    auth,
    user: auth.kind === 'user' ? auth.user : null,
    params,
    query,
    body,
    idempotencyKey,
    ifMatch,
  } as RouteRequest;

  const result = await handler(request);
  if (result instanceof Response) return result;

  let status: number = route.status;
  let payload: unknown = result;
  let headers: Record<string, string> = {};
  if (result instanceof Reply) {
    status = result.status;
    payload = result.body;
    headers = result.headers;
  }
  for (const [name, value] of Object.entries(headers)) c.header(name, value);

  if (!route.response) return c.body(null, status as 204);

  if (ctx.config.validateResponses) {
    const allowed = [route.status, ...(route.altStatuses ?? [])];
    const check = route.response.safeParse(payload);
    if (!check.success || !allowed.includes(status)) {
      throw new AppError(500, 'response_contract_violation', `接口 ${route.id} 的响应与契约不一致。`, {
        details: {
          status,
          issues: check.success ? [] : issuesOf(check.error, ''),
        },
      });
    }
  }
  return c.json(payload as never, status as 200);
}

export function registerRoutes(app: Hono<HonoEnv>, ctx: AppContext, handlers: Handlers): void {
  for (const [id, route] of Object.entries(routes) as Array<[RouteId, RouteDef]>) {
    const path = `/v1${route.path.replace(/\{(\w+)\}/g, ':$1')}`;
    const handler = handlers[id] as unknown as Handler;
    app.on(route.method.toUpperCase(), path, (c) => runRoute(ctx, route, handler, c));
  }
}
