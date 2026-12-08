/** 站内地址的拼法，以及探索页查询参数的解析。搜索与过滤状态全部写在网址里。 */
import { LICENSE_IDS, TASK_IDS, WEIGHT_FORMATS } from '@damox/contracts';

export function repoPath(owner: string, slug: string): string {
  return `/${encodeURIComponent(owner)}/${encodeURIComponent(slug)}`;
}

export function releasePath(owner: string, slug: string, version: string): string {
  return `${repoPath(owner, slug)}/releases/${encodeURIComponent(version)}`;
}

export function userPath(handle: string): string {
  return `/u/${encodeURIComponent(handle)}`;
}

/** 登录接口接受的回跳地址长度上限（契约里的 LoginQuery.returnTo）；超过了接口会直接拒绝登录请求。 */
const RETURN_TO_MAX_LENGTH = 512;
const RETURN_TO_BASE = 'https://return-to.invalid';

/** 只接受站内路径，避免登录后被带去别的网站。 */
export function safeReturnTo(value: string | null | undefined): string {
  if (!value || !value.startsWith('/') || value.startsWith('//') || value.includes('\\')) return '/';
  if (value.length > RETURN_TO_MAX_LENGTH) return '/';
  // 浏览器解析网址时会先去掉制表符和换行："/\t/evil.example" 实际是 "//evil.example"，会跳到站外。
  // 其他控制字符也没有出现在站内路径里的理由。
  if (/[\u0000-\u001f\u007f]/.test(value)) return '/';
  try {
    // 按浏览器的规则解析一遍：必须还在同一个站点，规范化之后也不能变成以 // 开头。
    const resolved = new URL(value, RETURN_TO_BASE);
    if (resolved.origin !== RETURN_TO_BASE || resolved.pathname.startsWith('//')) return '/';
  } catch {
    return '/';
  }
  return value;
}

export function loginPath(returnTo?: string | null): string {
  const target = safeReturnTo(returnTo);
  return target === '/' ? '/login' : `/login?returnTo=${encodeURIComponent(target)}`;
}

export interface ExploreQuery {
  q?: string;
  task?: string;
  format?: string;
  license?: string;
  sort?: 'updated' | 'stars';
  cursor?: string;
}

type RawParams = Record<string, string | string[] | undefined>;

function first(value: string | string[] | undefined): string | undefined {
  const text = Array.isArray(value) ? value[0] : value;
  const trimmed = text?.trim();
  return trimmed ? trimmed : undefined;
}

function oneOf(value: string | undefined, allowed: readonly string[]): string | undefined {
  return value !== undefined && allowed.includes(value) ? value : undefined;
}

/** 不认识的取值直接忽略，不报错：旧链接和手改的网址也能打开。 */
export function parseExploreQuery(params: RawParams): ExploreQuery {
  const q = first(params.q)?.slice(0, 200);
  const sort = first(params.sort) === 'stars' ? 'stars' : undefined;
  const cursor = first(params.cursor)?.slice(0, 512);
  return {
    q,
    task: oneOf(first(params.task), TASK_IDS),
    format: oneOf(first(params.format), WEIGHT_FORMATS),
    license: oneOf(first(params.license), LICENSE_IDS),
    sort,
    cursor,
  };
}

/**
 * 在当前查询的基础上改动几项，得到新的探索页地址。
 * 改动搜索词、过滤或排序时回到第一页；只翻页时保留全部过滤条件。
 */
export function exploreHref(current: ExploreQuery, patch: Partial<Record<keyof ExploreQuery, string | null>> = {}): string {
  const next: Record<string, string | undefined> = { ...current };
  const changesFilters = Object.keys(patch).some((key) => key !== 'cursor');
  if (changesFilters) delete next.cursor;
  for (const [key, value] of Object.entries(patch)) {
    if (value === null || value === undefined || value === '') delete next[key];
    else next[key] = value;
  }
  if (next.sort === 'updated') delete next.sort;
  const search = new URLSearchParams();
  for (const key of ['q', 'task', 'format', 'license', 'sort', 'cursor']) {
    const value = next[key];
    if (value) search.set(key, value);
  }
  const text = search.toString();
  return text ? `/explore?${text}` : '/explore';
}

export function withCursor(path: string, cursor: string | null): string {
  if (!cursor) return path;
  return `${path}${path.includes('?') ? '&' : '?'}cursor=${encodeURIComponent(cursor)}`;
}
