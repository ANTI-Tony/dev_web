/**
 * 服务端渲染时读取业务数据：与浏览器走的是同一套 /api/v1 接口，只是不经过网络。
 * 访客的 Cookie 原样带上，所以看到的内容与权限和浏览器里完全一致。
 */
import { cache } from 'react';
import { headers } from 'next/headers';
import createClient from 'openapi-fetch';
import { failureFrom, type Result } from '../api-error';
import type {
  AdminReport,
  AdminUser,
  AuditEvent,
  Meta,
  OpsStats,
  ReleaseDetail,
  ReleasePage,
  RepoDetail,
  RepoPage,
  SessionInfo,
  UserProfile,
  paths,
} from '../types';
import { dispatchApi } from './backend';

const FORWARDED_HEADERS = ['cookie', 'user-agent', 'accept-language', 'x-forwarded-for', 'x-real-ip'];

export const serverClient = cache(async () => {
  const incoming = await headers();
  return createClient<paths>({
    baseUrl: 'http://damox.internal/api/v1',
    fetch: async (request: Request) => {
      const outgoing = new Headers(request.headers);
      for (const name of FORWARDED_HEADERS) {
        const value = incoming.get(name);
        if (value) outgoing.set(name, value);
      }
      return dispatchApi(new Request(request, { headers: outgoing }));
    },
  });
});

/**
 * 不带任何访客身份的读取：站点地图、分享卡这类给爬虫看的内容用它，
 * 保证拿到的只有公开数据，也不依赖当前请求。
 */
export function anonymousClient() {
  return createClient<paths>({
    baseUrl: 'http://damox.internal/api/v1',
    fetch: (request: Request) => dispatchApi(request),
  });
}

interface FetchOutcome<T> {
  data?: T;
  error?: unknown;
  response: Response;
}

export async function settle<T>(call: Promise<FetchOutcome<T>>): Promise<Result<T>> {
  try {
    const { data, error, response } = await call;
    if (response.ok) return { ok: true, data: data as T };
    return { ok: false, error: failureFrom(response.status, error, response.headers.get('x-request-id')) };
  } catch (thrown) {
    console.error('读取接口数据失败', thrown);
    return {
      ok: false,
      error: {
        status: 500,
        code: 'backend_unavailable',
        message: '服务暂时无法提供数据，请稍后重试。',
        requestId: null,
      },
    };
  }
}

const ANONYMOUS: SessionInfo = { state: 'anonymous', user: null, signup: null };

export interface SessionView {
  session: SessionInfo;
  /** 读取登录状态失败时的错误码（例如数据库尚未接入）；正常为 null。 */
  degraded: string | null;
}

export const getSessionView = cache(async (): Promise<SessionView> => {
  const client = await serverClient();
  const result = await settle<SessionInfo>(client.GET('/session'));
  if (result.ok) return { session: result.data, degraded: null };
  return { session: ANONYMOUS, degraded: result.error.code };
});

export async function getSession(): Promise<SessionInfo> {
  return (await getSessionView()).session;
}

export const getMeta = cache(async (): Promise<Meta | null> => {
  const client = await serverClient();
  const result = await settle<Meta>(client.GET('/meta'));
  return result.ok ? result.data : null;
});

export const getRepo = cache(async (owner: string, slug: string): Promise<Result<RepoDetail>> => {
  const client = await serverClient();
  return settle<RepoDetail>(client.GET('/repos/{owner}/{slug}', { params: { path: { owner, slug } } }));
});

export const getReleaseByVersion = cache(
  async (owner: string, slug: string, version: string): Promise<Result<ReleaseDetail>> => {
    const client = await serverClient();
    return settle<ReleaseDetail>(
      client.GET('/repos/{owner}/{slug}/releases/{version}', { params: { path: { owner, slug, version } } }),
    );
  },
);

export const getRelease = cache(async (id: string): Promise<Result<ReleaseDetail>> => {
  const client = await serverClient();
  return settle<ReleaseDetail>(client.GET('/releases/{id}', { params: { path: { id } } }));
});

export async function listReleases(owner: string, slug: string, cursor?: string): Promise<Result<ReleasePage>> {
  const client = await serverClient();
  return settle<ReleasePage>(
    client.GET('/repos/{owner}/{slug}/releases', {
      params: { path: { owner, slug }, query: { cursor, limit: 30 } },
    }),
  );
}

export interface RepoQuery {
  q?: string;
  task?: string;
  format?: string;
  license?: string;
  owner?: string;
  sort?: 'updated' | 'stars';
  cursor?: string;
  limit?: number;
}

export async function listRepos(query: RepoQuery): Promise<Result<RepoPage>> {
  const client = await serverClient();
  return settle<RepoPage>(client.GET('/repos', { params: { query: query as never } }));
}

export const getUser = cache(async (handle: string): Promise<Result<UserProfile>> => {
  const client = await serverClient();
  return settle<UserProfile>(client.GET('/users/{handle}', { params: { path: { handle } } }));
});

export async function listMyRepos(cursor?: string): Promise<Result<RepoPage>> {
  const client = await serverClient();
  return settle<RepoPage>(client.GET('/me/repos', { params: { query: { cursor, limit: 50 } } }));
}

export async function listMyStars(cursor?: string): Promise<Result<RepoPage>> {
  const client = await serverClient();
  return settle<RepoPage>(client.GET('/me/stars', { params: { query: { cursor, limit: 20 } } }));
}

// ---------------------------------------------------------------------------
// 管理后台
// ---------------------------------------------------------------------------


export interface Page<T> {
  items: T[];
  nextCursor: string | null;
}

export async function adminListReports(query: { status?: string; cursor?: string }): Promise<Result<Page<AdminReport>>> {
  const client = await serverClient();
  return settle<Page<AdminReport>>(
    client.GET('/admin/reports', { params: { query: { ...query, limit: 20 } as never } }),
  );
}

export async function adminListRepos(query: { state?: string; q?: string; cursor?: string }): Promise<Result<RepoPage>> {
  const client = await serverClient();
  return settle<RepoPage>(client.GET('/admin/repos', { params: { query: { ...query, limit: 30 } as never } }));
}

export async function adminListUsers(query: { q?: string; cursor?: string }): Promise<Result<Page<AdminUser>>> {
  const client = await serverClient();
  return settle<Page<AdminUser>>(client.GET('/admin/users', { params: { query: { ...query, limit: 30 } } }));
}

export async function adminListAudit(query: {
  objectType?: string;
  objectId?: string;
  action?: string;
  cursor?: string;
}): Promise<Result<Page<AuditEvent>>> {
  const client = await serverClient();
  return settle<Page<AuditEvent>>(client.GET('/admin/audit', { params: { query: { ...query, limit: 50 } } }));
}

export async function adminGetStats(): Promise<Result<OpsStats>> {
  const client = await serverClient();
  return settle<OpsStats>(client.GET('/admin/stats'));
}
