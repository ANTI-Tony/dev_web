import type { Metadata } from 'next';
import Link from 'next/link';
import { FORMAT_LABELS, LICENSES, LICENSE_IDS, TASK_IDS, TASK_LABELS, WEIGHT_FORMATS } from '@damox/contracts';
import { Icon } from '@/components/icons';
import { RepoList } from '@/components/repo-list';
import { EmptyState, Notice, Pager } from '@/components/ui';
import { licenseLabel, taskLabel, formatLabel } from '@/lib/format';
import { listRepos } from '@/lib/server/api';
import { exploreHref, parseExploreQuery, type ExploreQuery } from '@/lib/urls';

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export async function generateMetadata({ searchParams }: { searchParams: SearchParams }): Promise<Metadata> {
  const query = parseExploreQuery(await searchParams);
  const filtered = Boolean(query.q || query.task || query.format || query.license || query.cursor);
  return {
    title: query.q ? `搜索「${query.q}」` : '探索',
    description: '按任务、格式和许可证浏览公开的小模型仓库。',
    // 带筛选或翻页的结果页不单独收录。
    ...(filtered ? { robots: { index: false, follow: true } } : {}),
  };
}

function FilterGroup({
  title,
  name,
  options,
  query,
}: {
  title: string;
  name: 'task' | 'format' | 'license';
  options: Array<{ value: string; label: string }>;
  query: ExploreQuery;
}) {
  const active = query[name];
  return (
    <div className="filter-group">
      <h2>
        {title}
        {active ? <Link href={exploreHref(query, { [name]: null })}>清除</Link> : null}
      </h2>
      <ul>
        {options.map((option) => {
          const selected = option.value === active;
          return (
            <li key={option.value}>
              <Link
                className="filter-option"
                href={exploreHref(query, { [name]: selected ? null : option.value })}
                aria-current={selected ? 'true' : undefined}
              >
                <span>{option.label}</span>
                {selected ? <Icon name="check" size={14} /> : null}
              </Link>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function Filters({ query }: { query: ExploreQuery }) {
  return (
    <>
      <FilterGroup
        title="任务"
        name="task"
        query={query}
        options={TASK_IDS.map((value) => ({ value, label: TASK_LABELS[value].zh }))}
      />
      <FilterGroup
        title="格式"
        name="format"
        query={query}
        options={WEIGHT_FORMATS.map((value) => ({ value, label: FORMAT_LABELS[value] }))}
      />
      <FilterGroup
        title="许可证"
        name="license"
        query={query}
        options={LICENSE_IDS.map((value) => ({ value, label: LICENSES[value].spdx ?? LICENSES[value].name }))}
      />
    </>
  );
}

export default async function ExplorePage({ searchParams }: { searchParams: SearchParams }) {
  const query = parseExploreQuery(await searchParams);
  const result = await listRepos({ ...query, limit: 20 });
  const activeFilters = [
    query.q ? `搜索「${query.q}」` : null,
    query.task ? `任务：${taskLabel(query.task)}` : null,
    query.format ? `格式：${formatLabel(query.format)}` : null,
    query.license ? `许可证：${licenseLabel(query.license)}` : null,
  ].filter((item): item is string => item !== null);
  const filterCount = [query.task, query.format, query.license].filter(Boolean).length;

  return (
    <div className="container">
      <div className="page-header">
        <div>
          <h1>探索小模型</h1>
          <p className="meta">每个仓库都有许可证、模型卡和经过校验的权重文件。</p>
        </div>
      </div>
      <div className="split">
        <aside aria-label="筛选条件">
          <div className="only-desktop">
            <Filters query={query} />
          </div>
          <details className="only-mobile box">
            <summary className="box-header">
              <span className="row row-nowrap">
                <Icon name="filter" />
                筛选{filterCount > 0 ? `（已选 ${filterCount} 项）` : ''}
              </span>
            </summary>
            <div className="box-body">
              <Filters query={query} />
            </div>
          </details>
        </aside>
        <section aria-label="搜索结果" className="stack">
          <div className="row row-between">
            <div className="meta" data-testid="active-filters">
              {activeFilters.length > 0 ? (
                <>
                  {activeFilters.join(' · ')}
                  {' · '}
                  <Link href={exploreHref({ sort: query.sort })}>清除全部</Link>
                </>
              ) : (
                '全部公开仓库'
              )}
            </div>
            <div className="segmented" role="group" aria-label="排序方式">
              <Link href={exploreHref(query, { sort: null })} aria-current={query.sort !== 'stars' ? 'true' : undefined}>
                <Icon name="clock" size={14} />
                最近更新
              </Link>
              <Link href={exploreHref(query, { sort: 'stars' })} aria-current={query.sort === 'stars' ? 'true' : undefined}>
                <Icon name="star" size={14} />
                Star 最多
              </Link>
            </div>
          </div>

          {!result.ok ? (
            <Notice kind={result.error.status >= 500 ? 'warn' : 'danger'} role="alert">
              <p>
                <strong>仓库列表没有加载出来。</strong>
                {result.error.message}
              </p>
              <p className="meta">
                <Link href={exploreHref(query)}>重试</Link>
                {query.cursor ? (
                  <>
                    {' · '}
                    <Link href={exploreHref(query, { cursor: null })}>回到第一页</Link>
                  </>
                ) : null}
                {result.error.requestId ? ` · 请求编号 ${result.error.requestId}` : ''}
              </p>
            </Notice>
          ) : result.data.items.length === 0 ? (
            <div className="box">
              {activeFilters.length > 0 || query.cursor ? (
                <EmptyState
                  icon="search"
                  title="没有符合条件的仓库"
                  actions={
                    <Link className="btn" href={exploreHref({ sort: query.sort })}>
                      清除搜索与筛选
                    </Link>
                  }
                >
                  换个关键词，或者放宽筛选条件再试试。
                </EmptyState>
              ) : (
                <EmptyState
                  title="还没有公开的模型"
                  actions={
                    <Link className="btn btn-primary" href="/new">
                      <Icon name="plus" />
                      发布第一个模型
                    </Link>
                  }
                >
                  这里只展示真实发布的仓库。成为第一个发布者吧。
                </EmptyState>
              )}
            </div>
          ) : (
            <>
              <RepoList repos={result.data.items} />
              <Pager
                firstHref={query.cursor ? exploreHref(query, { cursor: null }) : null}
                nextHref={result.data.nextCursor ? exploreHref(query, { cursor: result.data.nextCursor }) : null}
              />
            </>
          )}
        </section>
      </div>
    </div>
  );
}
