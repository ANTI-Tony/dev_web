import type { Metadata } from 'next';
import Link from 'next/link';
import { ReleaseModeration } from '@/components/admin-actions';
import { CardView, DeviceList } from '@/components/card-view';
import { CliDownload } from '@/components/cli-download';
import { CopyButton } from '@/components/copy-button';
import { DownloadAll } from '@/components/download';
import { FileTable } from '@/components/file-table';
import { Icon } from '@/components/icons';
import { RemoveReleaseButton } from '@/components/release-actions';
import { LicenseLine } from '@/components/repo-sidebar';
import { FailureView, Notice } from '@/components/ui';
import { VerifyDownloads } from '@/components/verify-downloads';
import { buildDownloadScript, scriptFileName } from '@/lib/download-script';
import { formatBytes, formatDateTime } from '@/lib/format';
import { getReleaseByVersion, getSession } from '@/lib/server/api';
import { decodeSegment, failureTitle, loadRepo, notFoundIfMissing, peekRepo } from '@/lib/server/loaders';
import { getBackendPublicUrl } from '@/lib/server/site';
import { markdownImageHosts } from '@/lib/site';
import { releasePath, repoPath } from '@/lib/urls';

type Params = Promise<{ owner: string; repo: string; version: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const raw = await params;
  const version = decodeSegment(raw.version);
  const repo = await peekRepo(params);
  // 仓库本身读不到时，标题由上一层（仓库布局）给出。
  if (!repo.ok) return {};
  // 与页面用的是同一次读取（按请求缓存），不会多查一遍。
  const release = await getReleaseByVersion(repo.data.owner.handle, repo.data.slug, version);
  if (!release.ok) return { title: failureTitle(release.error, '版本') ?? `版本 ${version}`, robots: { index: false, follow: false } };
  return { title: `版本 ${version}` };
}

/** 版本页：固定的文件清单、永久链接与整版下载。 */
export default async function ReleasePage({ params }: { params: Params }) {
  const raw = await params;
  const version = decodeSegment(raw.version);
  const { repo, failure, owner, slug } = await loadRepo(params, `/releases/${encodeURIComponent(version)}`);
  if (!repo) {
    return <FailureView failure={failure!} subject="仓库" returnTo={releasePath(owner, slug, version)} />;
  }
  const result = await getReleaseByVersion(owner, slug, version);
  notFoundIfMissing(result);
  if (!result.ok) return <FailureView failure={result.error} subject="版本" returnTo={releasePath(owner, slug, version)} />;

  const release = result.data;
  const isAdmin = (await getSession()).user?.role === 'admin';
  const manifest = release.manifest;
  const files = manifest?.files ?? [];
  const available = release.state === 'published' && repo.state === 'active';
  const permalink = release.permalink ?? '';
  const manifestUrl = `/api/v1/releases/${release.id}/manifest`;
  const cli =
    available && release.version
      ? buildDownloadScript({
          apiBaseUrl: `${getBackendPublicUrl()}/api/v1`,
          releaseId: release.id,
          owner,
          // 用地址里的名字（小写、只有字母数字和连字符）而不是显示名：保存目录和脚本文件名才是确定的，
          // 显示名是中文或带大写时也一样，在区分大小写的文件系统上不会对不上。
          repo: slug,
          version: release.version,
          permalink,
          files,
        })
      : null;

  return (
    <div className="stack stack-lg">
      <header className="stack stack-sm">
        <div className="row row-between">
          <h2 className="row">
            <Icon name="tag" size={18} />
            <span className="mono" data-testid="release-version">
              {release.version}
            </span>
            {release.isLatest ? <span className="badge badge-ok">最新</span> : null}
            {release.state === 'removed' ? <span className="badge badge-warn">已撤下</span> : null}
            {release.state === 'taken_down' ? <span className="badge badge-danger">已下架</span> : null}
          </h2>
          <span className="row">
            {repo.viewer.isOwner && release.state === 'published' && release.version ? (
              <RemoveReleaseButton releaseId={release.id} version={release.version} />
            ) : null}
            {isAdmin ? (
              <ReleaseModeration
                releaseId={release.id}
                label={`${owner}/${repo.name} 的版本 ${release.version ?? ''}`}
                state={release.state}
                compact
              />
            ) : null}
          </span>
        </div>
        <p className="meta">
          {release.publishedAt ? `发布于 ${formatDateTime(release.publishedAt)} · ` : ''}
          {release.fileCount} 个文件 · 共 {formatBytes(release.totalSizeBytes)}
          {' · '}
          <Link href={`${repoPath(owner, slug)}/releases`}>全部版本</Link>
        </p>
        {release.removal ? (
          <Notice kind={release.removal.by === 'admin' ? 'danger' : 'warn'}>
            这个版本已于 {formatDateTime(release.removal.at)}
            {release.removal.by === 'admin' ? '被管理员下架' : '由发布者撤下'}
            {release.removal.reason ? `。理由：${release.removal.reason}` : ''}。其他人已经无法浏览和下载它。
          </Notice>
        ) : null}
      </header>

      <section aria-labelledby="permalink-title" className="box">
        <div className="box-header">
          <h3 id="permalink-title">永久链接</h3>
          <span className="meta">版本发布后内容不再变化，这个地址始终指向同一份清单。</span>
        </div>
        <div className="box-body row">
          <code className="mono grow" data-testid="permalink">
            {permalink}
          </code>
          <CopyButton text={permalink} label="复制永久链接">
            复制
          </CopyButton>
        </div>
      </section>

      {available ? (
        <section aria-labelledby="download-title" className="stack stack-sm">
          <h3 id="download-title">下载</h3>
          <DownloadAll releaseId={release.id} files={files} totalSizeBytes={release.totalSizeBytes} />
          {cli && release.version ? (
            <CliDownload script={cli.script} fileName={scriptFileName(slug, release.version)} skipped={cli.skipped} />
          ) : null}
        </section>
      ) : null}

      <section aria-labelledby="manifest-title" className="stack stack-sm">
        <div className="row row-between">
          <h3 id="manifest-title">文件清单</h3>
          <a className="meta" href={manifestUrl}>
            查看 manifest（JSON） <Icon name="external" size={12} />
          </a>
        </div>
        <FileTable releaseId={release.id} files={files} downloadable={available} />
        {available ? <VerifyDownloads files={files} /> : null}
      </section>

      <div className="split split-right">
        <article aria-label="这个版本的模型卡">
          <CardView card={release.card} task={repo.task} imageHosts={markdownImageHosts()} />
        </article>
        <aside aria-label="版本信息">
          <section className="side-section">
            <h3>许可证</h3>
            <LicenseLine license={release.license} licenseName={release.licenseName} licenseUrl={release.licenseUrl} />
          </section>
          <section className="side-section">
            <h3>实测设备</h3>
            <DeviceList devices={release.card.devices} />
          </section>
          <section className="side-section">
            <Link
              className="meta row row-nowrap"
              href={`/report?repo=${encodeURIComponent(`${owner}/${slug}`)}&version=${encodeURIComponent(release.version ?? '')}`}
            >
              <Icon name="flag" size={14} />
              举报这个版本
            </Link>
          </section>
        </aside>
      </div>
    </div>
  );
}
