/**
 * 页头搜索框的内容由当前地址决定：只有在探索页上，才带着地址里的搜索词和筛选条件；
 * 在别的页面上是空的。服务端渲染和浏览器里的同步用的是这同一套规则。
 */

/** 代理（proxy.ts）把当前请求的路径和查询串写进这个请求头：布局拿不到查询参数，只能这样知道。 */
export const CURRENT_URL_HEADER = 'x-damox-url';

/** 换搜索词时保留下来的筛选与排序。 */
const KEPT_PARAMS = ['task', 'format', 'license', 'sort'] as const;

export interface HeaderSearch {
  /** 搜索框里显示的词。 */
  q: string;
  /** 跟着表单一起提交的筛选条件。 */
  kept: Array<{ name: string; value: string }>;
}

const EMPTY: HeaderSearch = { q: '', kept: [] };

export function headerSearch(pathname: string, params: { get(name: string): string | null }): HeaderSearch {
  if (pathname !== '/explore') return EMPTY;
  const kept = KEPT_PARAMS.flatMap((name) => {
    const value = params.get(name);
    return value ? [{ name, value }] : [];
  });
  return { q: params.get('q') ?? '', kept };
}

/** 服务端：从请求头里的地址读。读不出来（没有经过代理的请求）就当作不在探索页上。 */
export function headerSearchFromUrl(url: string | null | undefined): HeaderSearch {
  if (!url || !url.startsWith('/')) return EMPTY;
  try {
    const parsed = new URL(url, 'http://localhost');
    return headerSearch(parsed.pathname, parsed.searchParams);
  } catch {
    return EMPTY;
  }
}
