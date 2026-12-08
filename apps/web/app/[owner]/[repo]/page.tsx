import Link from 'next/link';
import { CardView } from '@/components/card-view';
import { Icon } from '@/components/icons';
import { RepoSidebar } from '@/components/repo-sidebar';
import { EmptyState, FailureView, Notice } from '@/components/ui';
import { getReleaseByVersion } from '@/lib/server/api';
import { loadRepo, type RepoParams } from '@/lib/server/loaders';
import { markdownImageHosts } from '@/lib/site';
import { repoPath } from '@/lib/urls';

/** 仓库首页：最新版本的模型卡。 */
export default async function RepoPage({ params }: { params: RepoParams }) {
  const { repo, failure, owner, slug } = await loadRepo(params, '');
  if (!repo) return <FailureView failure={failure!} subject="仓库" returnTo={repoPath(owner, slug)} />;
  const base = repoPath(owner, slug);

  if (!repo.latestVersion) {
    return (
      <div className="box">
        <EmptyState
          icon="tag"
          title="还没有发布版本"
          actions={
            repo.viewer.canEdit ? (
              <Link className="btn btn-primary" href={`${base}/draft`}>
                <Icon name="edit" />
                {repo.draftReleaseId ? '继续编辑草稿' : '创建第一个版本'}
              </Link>
            ) : null
          }
        >
          {repo.viewer.canEdit
            ? '仓库在发布第一个版本之前只有你自己能看到。上传权重、补全模型卡后即可发布。'
            : '这个仓库目前没有可以浏览的版本。'}
        </EmptyState>
      </div>
    );
  }

  const release = await getReleaseByVersion(owner, slug, repo.latestVersion);
  if (!release.ok) {
    return (
      <Notice kind="warn" role="alert">
        <strong>模型卡没有加载出来。</strong>
        {release.error.message} <Link href={base}>重试</Link>
      </Notice>
    );
  }

  return (
    <div className="split split-right">
      <article aria-label="模型卡">
        <CardView card={release.data.card} task={repo.task} imageHosts={markdownImageHosts()} />
      </article>
      <RepoSidebar repo={repo} release={release.data} />
    </div>
  );
}
