/**
 * 常驻的任务执行者，跑在容器里。
 *
 * 环境变量与 API 相同（DATABASE_URL、S3_*、ALERT_WEBHOOK_URL 等，见 .env.example），另有：
 *   WORKER_CONCURRENCY    同时执行几个任务，默认 2
 *   WORKER_POLL_MS        调度循环的间隔，默认 2000
 *   WORKER_IDLE_MAX_MS    队列空闲时执行循环最长多久看一次，默认 10000
 *   WORKER_LEASE_SECONDS  任务租约，默认 120
 *   WORKER_MAX_BYTES      只处理不超过这个大小的文件（不设则不限）
 *   PORT                  设置后在这个端口提供 /healthz，给容器平台做健康检查
 *
 * 收到 SIGTERM / SIGINT 后停止领取新任务；正在执行的任务放回队列（不计入失败次数），然后退出。
 */
import { createServer } from 'node:http';
import { hostname } from 'node:os';
import { setTimeout as sleep } from 'node:timers/promises';
import { createContext, createLogger, loadConfig, randomToken } from '@damox/api';
import { jobsPaused } from './flags';
import { reclaimExpired } from './queue';
import { relayOutbox } from './relay';
import { handleDead, runNext } from './runner';
import { enqueueDue } from './scheduler';

function positiveInt(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value <= 0) throw new Error(`配置错误：${name} 应为正整数`);
  return value;
}

async function main(): Promise<void> {
  const config = loadConfig(process.env);
  const log = createLogger(config.logLevel, { service: 'jobs', env: config.env });
  if (!config.database.url) {
    log.error('没有设置 DATABASE_URL，worker 无法启动。');
    process.exit(1);
  }
  if (!config.storage) log.warn('没有接入对象存储：校验、清理、回收与对账任务不会执行。');

  const ctx = createContext(config, { log });
  const concurrency = positiveInt('WORKER_CONCURRENCY', 2);
  const pollMs = positiveInt('WORKER_POLL_MS', 2000);
  const idleMaxMs = Math.max(pollMs, positiveInt('WORKER_IDLE_MAX_MS', 10_000));
  const leaseSeconds = positiveInt('WORKER_LEASE_SECONDS', 120);
  const maxSizeHint = process.env.WORKER_MAX_BYTES ? positiveInt('WORKER_MAX_BYTES', 0) : undefined;
  const workerId = `${hostname()}-${process.pid}-${randomToken(4)}`;

  const stop = new AbortController();
  const state = { paused: false, lastTickAt: Date.now(), lastError: null as string | null };
  let wakers: Array<() => void> = [];
  const wakeAll = () => {
    const pending = wakers;
    wakers = [];
    for (const wake of pending) wake();
  };
  /** 等一会儿；有新任务进来或者要退出时提前结束。 */
  const idle = (ms: number) =>
    new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, ms);
      wakers.push(() => {
        clearTimeout(timer);
        resolve();
      });
    });
  stop.signal.addEventListener('abort', wakeAll, { once: true });

  const tickLoop = async () => {
    while (!stop.signal.aborted) {
      try {
        state.paused = (await jobsPaused(ctx)) !== null;
        if (!state.paused) {
          const reclaimed = await reclaimExpired(ctx.db, ctx.now());
          for (const job of reclaimed.dead) await handleDead(ctx, job);
          const relayed = await relayOutbox(ctx);
          const scheduled = await enqueueDue(ctx);
          if (reclaimed.requeued + relayed.enqueued + scheduled > 0) wakeAll();
        }
        state.lastTickAt = Date.now();
        state.lastError = null;
      } catch (error) {
        state.lastError = error instanceof Error ? error.message : String(error);
        log.error('调度循环出错', { error });
      }
      await sleep(pollMs, undefined, { signal: stop.signal }).catch(() => undefined);
    }
  };

  const runLoop = async (index: number) => {
    let wait = pollMs;
    while (!stop.signal.aborted) {
      try {
        if (state.paused) {
          await idle(idleMaxMs);
          continue;
        }
        const ran = await runNext(ctx, { workerId: `${workerId}#${index}`, leaseSeconds, maxSizeHint, signal: stop.signal });
        if (ran) {
          wait = pollMs;
          continue;
        }
        await idle(wait);
        wait = Math.min(idleMaxMs, Math.round(wait * 1.5));
      } catch (error) {
        log.error('执行循环出错', { error });
        await idle(5000);
      }
    }
  };

  const server = process.env.PORT
    ? createServer((request, response) => {
        const healthy = Date.now() - state.lastTickAt < Math.max(60_000, pollMs * 10);
        const body = JSON.stringify({
          status: healthy ? 'ok' : 'stalled',
          workerId,
          paused: state.paused,
          lastTickAgeMs: Date.now() - state.lastTickAt,
          lastError: state.lastError,
        });
        response.writeHead(request.url === '/healthz' ? (healthy ? 200 : 503) : 404, { 'content-type': 'application/json' });
        response.end(request.url === '/healthz' ? body : '{"error":"not_found"}');
      }).listen(Number(process.env.PORT), process.env.HOST ?? '0.0.0.0')
    : null;

  const shutdown = (signal: string) => {
    if (stop.signal.aborted) return;
    log.info('收到退出信号，停止领取新任务', { signal });
    stop.abort('shutdown');
    // 正在执行的任务会被要求停下并放回队列；超过这个时间还没停就直接退出，租约到期后任务会被收回。
    setTimeout(() => process.exit(0), 25_000).unref();
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));

  log.info('worker 已启动', { workerId, concurrency, pollMs, leaseSeconds, storage: Boolean(config.storage) });
  await Promise.all([tickLoop(), ...Array.from({ length: concurrency }, (_, index) => runLoop(index + 1))]);
  server?.close();
  await ctx.close();
  log.info('worker 已退出', { workerId });
}

main().catch((error) => {
  process.stderr.write(`${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`);
  process.exit(1);
});
