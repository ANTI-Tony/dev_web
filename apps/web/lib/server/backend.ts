/**
 * 网页进程里的后端：API 默认与网页同源挂载在 /api/v1，直接在本进程处理；
 * 设置了 API_UPSTREAM_URL 时改为转发给独立部署的 API 服务。
 *
 * 同机部署时没有常驻的 worker，异步任务（校验、清理、回收、对账）在响应发出之后顺手处理一批，
 * 再由定时入口兜底。大文件校验超出这里的时间预算时留给容器 worker。
 */
import { after } from 'next/server';
import { createApp, createContext, loadConfig, type AppContext } from '@damox/api';
import { drainOnce, type DrainResult } from '@damox/jobs';

interface Backend {
  ctx: AppContext;
  fetch(request: Request): Response | Promise<Response>;
}

interface Slot {
  backend: Backend | null;
  workPending: boolean;
  draining: Promise<DrainResult | null> | null;
  rerun: boolean;
  lastTickAt: number;
}

const SLOT_KEY = Symbol.for('damox.web.backend');
const holder = globalThis as unknown as Record<symbol, Slot | undefined>;
const slot: Slot = (holder[SLOT_KEY] ??= {
  backend: null,
  workPending: false,
  draining: null,
  rerun: false,
  lastTickAt: 0,
});

/** 与路由文件里的 maxDuration（300 秒）配套：留出余量给收尾。 */
const DEFAULT_DRAIN_BUDGET_SECONDS = 240;
/** 没有新任务时，至少隔这么久才顺手检查一次到期的定时任务。 */
const TICK_INTERVAL_MS = 60_000;

function envSeconds(name: string, fallback: number): number {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

export function upstreamUrl(): string | null {
  const value = process.env.API_UPSTREAM_URL?.trim().replace(/\/+$/, '');
  return value ? value : null;
}

function inlineJobsEnabled(): boolean {
  const value = process.env.JOBS_INLINE?.trim().toLowerCase();
  return !(value === '0' || value === 'false' || value === 'off' || value === 'no');
}

export function getBackend(): Backend {
  if (!slot.backend) {
    const config = loadConfig();
    const ctx = createContext(config, {
      hooks: {
        onWorkEnqueued: () => {
          slot.workPending = true;
        },
      },
    });
    const app = createApp(ctx, { mountPath: '/api' });
    slot.backend = { ctx, fetch: (request) => app.fetch(request) };
  }
  return slot.backend;
}

const HOP_BY_HOP = ['connection', 'keep-alive', 'transfer-encoding', 'upgrade', 'host', 'content-length'];

async function forward(request: Request, upstream: string): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname.replace(/^\/api\/v1/, '');
  const headers = new Headers(request.headers);
  for (const name of HOP_BY_HOP) headers.delete(name);
  const hasBody = request.method !== 'GET' && request.method !== 'HEAD';
  const response = await fetch(`${upstream}${path}${url.search}`, {
    method: request.method,
    headers,
    body: hasBody ? await request.arrayBuffer() : undefined,
    redirect: 'manual',
    cache: 'no-store',
  });
  // fetch 已经解压过响应体，这两个头不再成立。
  const responseHeaders = new Headers(response.headers);
  responseHeaders.delete('content-encoding');
  responseHeaders.delete('content-length');
  return new Response(response.body, { status: response.status, headers: responseHeaders });
}

/** 处理一个发往 /api/v1 的请求。 */
export async function dispatchApi(request: Request): Promise<Response> {
  const upstream = upstreamUrl();
  if (upstream) return forward(request, upstream);
  return getBackend().fetch(request);
}

/**
 * 处理一批异步任务。同一进程里同时只跑一轮；期间又有新任务时，这一轮结束后再跑一轮。
 */
export async function runDrain(budgetMs: number): Promise<DrainResult | null> {
  if (upstreamUrl() || !inlineJobsEnabled()) return null;
  if (slot.draining) {
    slot.rerun = true;
    return slot.draining;
  }
  const { ctx } = getBackend();
  if (!ctx.config.database.url) return null;
  const started = Date.now();
  const run = (async () => {
    let result: DrainResult | null = null;
    try {
      do {
        slot.rerun = false;
        slot.workPending = false;
        slot.lastTickAt = Date.now();
        const remaining = budgetMs - (Date.now() - started);
        if (remaining < 2_000) break;
        result = await drainOnce(ctx, { budgetMs: remaining });
      } while (slot.rerun);
    } catch (error) {
      ctx.log.warn('处理异步任务时出错', { error });
    } finally {
      slot.draining = null;
    }
    return result;
  })();
  slot.draining = run;
  return run;
}

/** 在响应发出之后处理这次请求留下的异步任务；没有新任务时，定期顺手检查到期的定时任务。 */
export function scheduleBackgroundWork(): void {
  if (upstreamUrl() || !inlineJobsEnabled()) return;
  const due = slot.workPending || Date.now() - slot.lastTickAt > TICK_INTERVAL_MS;
  if (!due || slot.draining) {
    if (slot.draining && slot.workPending) slot.rerun = true;
    return;
  }
  slot.lastTickAt = Date.now();
  const budgetMs = envSeconds('JOBS_DRAIN_BUDGET_SECONDS', DEFAULT_DRAIN_BUDGET_SECONDS) * 1000;
  try {
    after(() => runDrain(budgetMs).then(() => undefined));
  } catch {
    // 不在请求上下文里（例如构建期）：不处理。
  }
}

export function drainBudgetMs(): number {
  return envSeconds('JOBS_DRAIN_BUDGET_SECONDS', DEFAULT_DRAIN_BUDGET_SECONDS) * 1000;
}
