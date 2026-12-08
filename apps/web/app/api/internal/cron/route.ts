/**
 * 定时入口：处理到期的定时任务和积压的异步任务。
 * 由部署平台的定时器调用，请求必须带 `Authorization: Bearer <CRON_SECRET>`。
 */
import { timingSafeEqual } from 'node:crypto';
import { drainBudgetMs, runDrain, upstreamUrl } from '@/lib/server/backend';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });
}

function authorized(request: Request, secret: string): boolean {
  const header = request.headers.get('authorization') ?? '';
  const expected = Buffer.from(`Bearer ${secret}`);
  const actual = Buffer.from(header);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

export async function GET(request: Request): Promise<Response> {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret) return json(503, { error: { code: 'cron_not_configured', message: '尚未设置 CRON_SECRET。' } });
  if (!authorized(request, secret)) return json(401, { error: { code: 'unauthorized', message: '凭证无效。' } });
  if (upstreamUrl()) return json(200, { skipped: 'API 独立部署，异步任务由 worker 处理。' });
  const result = await runDrain(drainBudgetMs());
  return json(200, { ok: true, result });
}
