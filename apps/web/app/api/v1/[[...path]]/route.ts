/**
 * /api/v1 的入口：把请求交给 API（本进程内，或转发到独立部署的 API 服务）。
 */
import { dispatchApi, scheduleBackgroundWork } from '@/lib/server/backend';

export const dynamic = 'force-dynamic';
/** 响应发出后还要顺手处理异步任务，所以放宽执行时限。改动时同步调整 JOBS_DRAIN_BUDGET_SECONDS。 */
export const maxDuration = 300;

async function handle(request: Request): Promise<Response> {
  const response = await dispatchApi(request);
  scheduleBackgroundWork();
  return response;
}

export {
  handle as GET,
  handle as POST,
  handle as PUT,
  handle as PATCH,
  handle as DELETE,
  handle as OPTIONS,
  handle as HEAD,
};
