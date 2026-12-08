import type { Metadata } from 'next';
import Link from 'next/link';
import { RepoSettings } from '@/components/repo-settings';
import { FailureView, StatePage } from '@/components/ui';
import { getSession } from '@/lib/server/api';
import { loadRepo, type RepoParams } from '@/lib/server/loaders';
import { loginPath, repoPath } from '@/lib/urls';

export const metadata: Metadata = { title: '设置', robots: { index: false, follow: false } };

export default async function RepoSettingsPage({ params }: { params: RepoParams }) {
  const { repo, failure, owner, slug } = await loadRepo(params, '/settings');
  const here = `${repoPath(owner, slug)}/settings`;
  if (!repo) return <FailureView failure={failure!} subject="仓库" returnTo={here} />;
  if (!repo.viewer.isOwner) {
    const session = await getSession();
    return session.state !== 'authenticated' ? (
      <StatePage
        icon="user"
        title="需要先登录"
        actions={
          <Link className="btn btn-primary" href={loginPath(here)}>
            登录
          </Link>
        }
      >
        登录后才能修改自己仓库的设置。
      </StatePage>
    ) : (
      <StatePage
        icon="shield"
        title="没有权限"
        actions={
          <Link className="btn" href={repoPath(owner, slug)}>
            回到仓库
          </Link>
        }
      >
        只有仓库的所有者可以修改设置。
      </StatePage>
    );
  }
  return <RepoSettings key={repo.revision} repo={repo} />;
}
