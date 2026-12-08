/** 存活检查：进程能响应即返回 200，并说明数据库与对象存储是否已接入。不返回任何敏感信息。 */
import { sql } from 'kysely';
import { getBackend, upstreamUrl } from '@/lib/server/backend';

export const dynamic = 'force-dynamic';

export async function GET(): Promise<Response> {
  const body: Record<string, string> = { status: 'ok' };
  if (upstreamUrl()) {
    body.api = 'upstream';
  } else {
    try {
      const { ctx } = getBackend();
      body.storage = ctx.store ? 'configured' : 'not_configured';
      if (!ctx.config.database.url) {
        body.database = 'not_configured';
      } else {
        await sql`select 1`.execute(ctx.db);
        body.database = 'ok';
      }
    } catch {
      body.database = 'error';
    }
  }
  return new Response(JSON.stringify(body), {
    status: body.database === 'error' ? 503 : 200,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });
}
