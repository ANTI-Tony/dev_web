/**
 * HTTP 应用：把契约里的路由表接到各模块的处理函数上，并统一处理
 * 请求编号、来源校验、请求体大小、错误结构、访问日志与对象存储操作计数。
 *
 * 同一个应用有两种部署方式：
 * - 独立服务（src/server.ts），对外是 api.damox.dev/v1；
 * - 挂在网页同源的 /api 下（apps/web），这时浏览器的会话 Cookie 只属于网页所在的主机。
 */
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { HTTPException } from 'hono/http-exception';
import { sql } from 'kysely';
import { openapiDocument } from '@damox/contracts/openapi';
import type { AppContext } from '../context';
import { pgErrorCode } from '../db/connection';
import { isServerError } from '../domain/metrics';
import { randomToken } from '../lib/crypto';
import { AppError, errors, isAppError } from '../lib/errors';
import { adminHandlers } from '../modules/admin';
import { authHandlers } from '../modules/auth';
import { downloadHandlers } from '../modules/downloads';
import { releaseHandlers } from '../modules/releases';
import { repoHandlers } from '../modules/repos';
import { reportHandlers } from '../modules/reports';
import { uploadHandlers } from '../modules/uploads';
import { userHandlers } from '../modules/users';
import { StorageError } from '../storage/s3';
import { registerRoutes, type Handlers, type HonoEnv } from './router';

export const handlers: Handlers = {
  ...authHandlers,
  ...userHandlers,
  ...repoHandlers,
  ...releaseHandlers,
  ...uploadHandlers,
  ...downloadHandlers,
  ...reportHandlers,
  ...adminHandlers,
};

const UNSAFE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const MAX_BODY_BYTES = 1024 * 1024;
const JSON_CONTENT_TYPE = 'application/json; charset=utf-8';

/** 契约文档排好版输出：它也是给人看的，直接在浏览器里打开时应当能读。 */
const OPENAPI_TEXT = `${JSON.stringify(openapiDocument, null, 2)}\n`;

const CONNECTION_ERROR_CODES = new Set(['ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'ENOTFOUND', 'EPIPE', '57P01', '57P02', '57P03', '53300']);

function isDatabaseUnavailable(error: unknown): boolean {
  const code = pgErrorCode(error);
  if (code && (CONNECTION_ERROR_CODES.has(code) || code.startsWith('08'))) return true;
  const message = error instanceof Error ? error.message : '';
  return /Connection terminated|timeout exceeded when trying to connect|connection timeout|too many clients/i.test(message);
}

function toAppError(error: unknown): AppError {
  if (isAppError(error)) return error;
  if (error instanceof HTTPException) {
    if (error.status === 413) return new AppError(413, 'request_too_large', '请求内容过大。');
    return new AppError(error.status, 'bad_request', '请求无法处理。');
  }
  if (error instanceof StorageError) {
    return errors.unavailable('storage_unavailable', '对象存储暂时不可用，请稍后重试。', 5);
  }
  if (isDatabaseUnavailable(error)) {
    return errors.unavailable('database_unavailable', '数据库暂时不可用，请稍后重试。', 5);
  }
  return new AppError(500, 'internal_error', '服务内部出错了。可以稍后重试；如果一直出现，请带上请求编号反馈。');
}

export interface AppOptions {
  /** 挂载前缀，例如挂在网页同源时是 /api。接口路径是 `${mountPath}/v1/...`。 */
  mountPath?: string;
}

const PROBE_PATH = /\/(healthz|readyz)$/;

export function createApp(ctx: AppContext, options: AppOptions = {}): Hono<HonoEnv> {
  const base = (options.mountPath ?? '').replace(/\/+$/, '');
  const app = new Hono<HonoEnv>();
  const allowedOrigins = new Set(ctx.config.allowedOrigins);

  app.use('*', async (c, next) => {
    const started = performance.now();
    const requestId = `req_${randomToken(12)}`;
    c.set('requestId', requestId);
    c.set('routeId', 'unmatched');
    c.header('X-Request-Id', requestId);
    // 响应大多与当前用户有关，授权类响应更不能被缓存；公开文档单独放开。
    c.header('Cache-Control', 'no-store');
    c.header('X-Content-Type-Options', 'nosniff');

    // 跨源访问只对明确列出的来源开放（网页与 API 分开部署时用得到）。
    const origin = c.req.header('origin');
    if (origin && allowedOrigins.has(origin)) {
      c.header('Access-Control-Allow-Origin', origin);
      c.header('Access-Control-Allow-Credentials', 'true');
      c.header('Access-Control-Expose-Headers', 'X-Request-Id, Retry-After, Idempotent-Replayed');
      c.header('Vary', 'Origin');
      if (c.req.method === 'OPTIONS') {
        c.header('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
        c.header('Access-Control-Allow-Headers', 'Content-Type, Idempotency-Key, If-Match');
        c.header('Access-Control-Max-Age', '600');
        return c.body(null, 204);
      }
    }

    await next();

    // JSON 一律注明 UTF-8。程序按规范本来就当 UTF-8 解析；注明是为了有人直接在浏览器里
    // 打开接口地址时，中文的说明和错误信息不会被按别的编码显示成乱码。
    if (c.res.headers.get('content-type') === 'application/json') {
      c.res.headers.set('content-type', JSON_CONTENT_TYPE);
    }

    if (ctx.storageOps.size > 0) {
      await ctx.storageOps.flush(ctx.db, ctx.now()).catch((error) => {
        ctx.log.warn('对象存储操作计数写入失败', { requestId, error });
      });
    }
    // 运行计数：每个请求计一次，服务端出错的另计一次。没有接入数据库时不记；
    // 探活请求不是用户的请求，也不记（它们失败与否由探活本身反映）。
    if (ctx.config.database.url && !PROBE_PATH.test(c.req.path)) {
      const at = ctx.now();
      ctx.metrics.add('api.requests', at);
      if (isServerError(c.res.status, c.get('errorCode'))) ctx.metrics.add('api.server_errors', at);
      await ctx.metrics.flush(ctx.db, at).catch((error) => {
        ctx.log.warn('运行计数写入失败', { requestId, error });
      });
    }
    ctx.log.info('request', {
      requestId,
      method: c.req.method,
      route: c.get('routeId'),
      // 只记路径：查询串里可能有授权码或查询凭证。
      path: c.req.path,
      status: c.res.status,
      durationMs: Math.round(performance.now() - started),
    });
  });

  // 写请求必须来自允许的来源。会话 Cookie 是 SameSite=Lax，这里再加一道来源校验，两者一起防范 CSRF。
  app.use('*', async (c, next) => {
    if (UNSAFE_METHODS.has(c.req.method)) {
      const origin = c.req.header('origin');
      if (!origin || !allowedOrigins.has(origin)) {
        throw errors.forbidden('请求来源不在允许的范围内。', 'origin_not_allowed');
      }
    }
    await next();
  });

  app.use(
    '*',
    bodyLimit({
      maxSize: MAX_BODY_BYTES,
      onError: () => {
        throw new AppError(413, 'request_too_large', '请求内容过大。');
      },
    }),
  );

  app.onError((error, c) => {
    const requestId = c.get('requestId') ?? 'unknown';
    const appError = toAppError(error);
    c.set('errorCode', appError.code);
    if (appError.status >= 500) {
      ctx.log.error('请求处理失败', {
        requestId,
        route: c.get('routeId'),
        code: appError.code,
        details: appError.details,
        error: appError === error ? undefined : error,
      });
    }
    if (appError.retryAfterSeconds !== undefined) c.header('Retry-After', String(appError.retryAfterSeconds));
    c.header('X-Request-Id', requestId);
    c.header('Cache-Control', 'no-store');
    return c.json(
      {
        error: {
          code: appError.code,
          message: appError.message,
          requestId,
          ...(appError.details ? { details: appError.details } : {}),
          ...(appError.issues ? { issues: appError.issues } : {}),
          ...(appError.retryAfterSeconds !== undefined ? { retryAfterSeconds: appError.retryAfterSeconds } : {}),
        },
      },
      appError.status as 400,
    );
  });

  app.notFound((c) => {
    const requestId = c.get('requestId') ?? 'unknown';
    return c.json({ error: { code: 'not_found', message: '没有这个接口。', requestId } }, 404);
  });

  const health = new Hono<HonoEnv>();
  health.get('/healthz', (c) => c.json({ status: 'ok' }));
  health.get('/readyz', async (c) => {
    const checks: Record<string, 'ok' | 'not_configured' | 'unavailable'> = {
      database: ctx.config.database.url ? 'ok' : 'not_configured',
      storage: ctx.store ? 'ok' : 'not_configured',
    };
    if (ctx.config.database.url) {
      try {
        await sql`select 1`.execute(ctx.db);
      } catch {
        checks.database = 'unavailable';
      }
    }
    const ready = checks.database === 'ok' && checks.storage === 'ok';
    return c.json({ status: ready ? 'ready' : 'not_ready', checks }, ready ? 200 : 503);
  });
  app.route(`${base}/`, health);
  app.route(`${base}/v1`, health);

  app.get(`${base}/v1/openapi.json`, (c) => {
    c.header('Cache-Control', 'public, max-age=300');
    return c.body(OPENAPI_TEXT, 200, { 'Content-Type': JSON_CONTENT_TYPE });
  });

  if (base) {
    const prefixed = new Hono<HonoEnv>();
    registerRoutes(prefixed, ctx, handlers);
    app.route(base, prefixed);
  } else {
    registerRoutes(app, ctx, handlers);
  }
  return app;
}
