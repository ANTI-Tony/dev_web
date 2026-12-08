import type { Metadata } from 'next';
import Link from 'next/link';
import { FileTable } from '@/components/file-table';
import { EmptyState, FailureView, Notice } from '@/components/ui';
import { formatBytes } from '@/lib/format';
import { getReleaseByVersion } from '@/lib/server/api';
import { loadRepo, type RepoParams } from '@/lib/server/loaders';
import { releasePath, repoPath } from '@/lib/urls';

export const metadata: Metadata = { title: 'Files' };

/** 最新版本的文件：路径、大小、SHA-256 与下载。 */
export default async function FilesPage({ params }: { params: RepoParams }) {
  const { repo, failure, owner, slug } = await loadRepo(params, '/files');
  if (!repo) return <FailureView failure={failure!} subject="仓库" returnTo={`${repoPath(owner, slug)}/files`} />;
  const base = repoPath(owner, slug);

  if (!repo.latestVersion) {
    return (
      <div className="box">
        <EmptyState icon="file" title="还没有文件">
          发布第一个版本之后，这里会列出它的全部文件。
        </EmptyState>
      </div>
    );
  }

  const release = await getReleaseByVersion(owner, slug, repo.latestVersion);
  if (!release.ok) {
    return (
      <Notice kind="warn" role="alert">
        <strong>文件列表没有加载出来。</strong>
        {release.error.message} <Link href={`${base}/files`}>重试</Link>
      </Notice>
    );
  }
  const files = release.data.manifest?.files ?? [];

  return (
    <div className="stack">
      <div className="row row-between">
        <p className="meta">
          版本{' '}
          <Link className="mono" href={releasePath(owner, slug, repo.latestVersion)}>
            {repo.latestVersion}
          </Link>{' '}
          · {files.length} 个文件 · 共 {formatBytes(release.data.totalSizeBytes)}
        </p>
        <Link className="btn btn-sm" href={`${releasePath(owner, slug, repo.latestVersion)}#download`}>
          下载整个版本
        </Link>
      </div>
      <FileTable releaseId={release.data.id} files={files} downloadable={repo.state === 'active'} />
      <p className="meta">
        下载后可以用 <code className="mono">shasum -a 256 文件名</code>（Windows 上是{' '}
        <code className="mono">certutil -hashfile 文件名 SHA256</code>）核对摘要。
      </p>
    </div>
  );
}
