import type { Metadata } from 'next';
import Link from 'next/link';
import { EmptyState, FailureView, Notice, Pager, TimeAgo } from '@/components/ui';
import { formatBytes, licenseLabel } from '@/lib/format';
import { listReleases } from '@/lib/server/api';
import { loadRepo, type RepoParams } from '@/lib/server/loaders';
import { releasePath, repoPath, withCursor } from '@/lib/urls';

export const metadata: Metadata = { title: 'Releases' };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export default async function ReleasesPage({ params, searchParams }: { params: RepoParams; searchParams: SearchParams }) {
  const { repo, failure, owner, slug } = await loadRepo(params, '/releases');
  if (!repo) return <FailureView failure={failure!} subject="仓库" returnTo={`${repoPath(owner, slug)}/releases`} />;
  const base = `${repoPath(owner, slug)}/releases`;
  const rawCursor = (await searchParams).cursor;
  const cursor = (Array.isArray(rawCursor) ? rawCursor[0] : rawCursor)?.slice(0, 512) || undefined;
  const releases = await listReleases(owner, slug, cursor);

  if (!releases.ok) {
    return (
      <Notice kind="warn" role="alert">
        <strong>版本列表没有加载出来。</strong>
        {releases.error.message} <Link href={base}>重试</Link>
      </Notice>
    );
  }
  if (releases.data.items.length === 0) {
    return (
      <div className="box">
        <EmptyState icon="tag" title="还没有发布版本">
          每次发布都会生成一个不可更改的版本，带有固定的文件清单和永久链接。
        </EmptyState>
      </div>
    );
  }

  return (
    <div className="stack">
      <ul className="box" aria-label="版本列表">
        {releases.data.items.map((release) => (
          <li className="box-row row row-between" key={release.id}>
            <div className="grow">
              <div className="row">
                {release.version ? (
                  <Link className="mono repo-title" href={releasePath(owner, slug, release.version)}>
                    {release.version}
                  </Link>
                ) : null}
                {release.isLatest ? <span className="badge badge-ok">最新</span> : null}
                {release.state === 'removed' ? <span className="badge badge-warn">已撤下</span> : null}
                {release.state === 'taken_down' ? <span className="badge badge-danger">已下架</span> : null}
              </div>
              <div className="repo-meta">
                {release.publishedAt ? (
                  <span>
                    <TimeAgo iso={release.publishedAt} prefix="发布于 " />
                  </span>
                ) : null}
                <span>{licenseLabel(release.license)}</span>
                <span>{release.fileCount} 个文件</span>
                <span>{formatBytes(release.totalSizeBytes)}</span>
              </div>
            </div>
            {release.version && release.state === 'published' ? (
              <Link className="btn btn-sm" href={`${releasePath(owner, slug, release.version)}#download`}>
                下载
              </Link>
            ) : null}
          </li>
        ))}
      </ul>
      <Pager firstHref={cursor ? base : null} nextHref={releases.data.nextCursor ? withCursor(base, releases.data.nextCursor) : null} />
    </div>
  );
}
