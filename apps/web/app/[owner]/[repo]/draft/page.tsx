import type { Metadata } from 'next';
import Link from 'next/link';
import { DraftEditor, NewDraftForm } from '@/components/draft/draft-editor';
import { FailureView, Notice, StatePage } from '@/components/ui';
import { getRelease, getSession } from '@/lib/server/api';
import { loadRepo, type RepoParams } from '@/lib/server/loaders';
import { markdownImageHosts } from '@/lib/site';
import { loginPath, repoPath } from '@/lib/urls';

export const metadata: Metadata = { title: '草稿', robots: { index: false, follow: false } };

/** 草稿：只有仓库所有者能看到。没有草稿时在这里新建一个版本。 */
export default async function DraftPage({ params }: { params: RepoParams }) {
  const { repo, failure, owner, slug } = await loadRepo(params, '/draft');
  const here = `${repoPath(owner, slug)}/draft`;
  if (!repo) return <FailureView failure={failure!} subject="仓库" returnTo={here} />;

  if (!repo.viewer.isOwner) {
    const session = await getSession();
    if (session.state !== 'authenticated') {
      return (
        <StatePage
          icon="user"
          title="需要先登录"
          actions={
            <Link className="btn btn-primary" href={loginPath(here)}>
              登录
            </Link>
          }
        >
          登录后才能编辑自己仓库的草稿。
        </StatePage>
      );
    }
    return (
      <StatePage
        icon="shield"
        title="没有权限"
        actions={
          <Link className="btn" href={repoPath(owner, slug)}>
            回到仓库
          </Link>
        }
      >
        只有仓库的所有者可以编辑草稿和发布版本。
      </StatePage>
    );
  }

  if (repo.state !== 'active') {
    return (
      <Notice kind="danger">
        仓库处于下架状态，暂时不能新建或修改草稿。如有异议，请通过举报页留下的联系方式申诉。
      </Notice>
    );
  }

  if (!repo.draftReleaseId) return <NewDraftForm repo={repo} />;

  const release = await getRelease(repo.draftReleaseId);
  if (!release.ok) return <FailureView failure={release.error} subject="草稿" returnTo={here} />;
  if (release.data.state !== 'draft') return <NewDraftForm repo={repo} />;

  return <DraftEditor key={release.data.id} repo={repo} initialRelease={release.data} imageHosts={markdownImageHosts()} />;
}
