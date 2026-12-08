/**
 * 独立运行的 API 服务（api.damox.dev/v1）。
 * 与网页同源挂载时不使用这个入口，见 apps/web。
 */
import { serve } from '@hono/node-server';
import { loadConfig } from './config';
import { createContext } from './context';
import { createApp } from './http/app';

const config = loadConfig();
const ctx = createContext(config);
const app = createApp(ctx);
const port = Number(process.env.PORT ?? 8787);

const server = serve({ fetch: app.fetch, port, hostname: process.env.HOST ?? '0.0.0.0' }, (info) => {
  ctx.log.info('API 已启动', { port: info.port, env: config.env, publicBaseUrl: config.publicBaseUrl });
});

let stopping = false;
async function shutdown(signal: string): Promise<void> {
  if (stopping) return;
  stopping = true;
  ctx.log.info('正在停止', { signal });
  // 不再接受新连接，等进行中的请求结束后再断开数据库。
  server.close(async () => {
    await ctx.close().catch(() => undefined);
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 15_000).unref();
}
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
