import type { Metadata } from 'next';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { RepoModeration } from '@/components/admin-actions';
import { Icon } from '@/components/icons';
import { RepoStateBadge } from '@/components/repo-list';
import { RepoTabs, type RepoTab } from '@/components/repo-tabs';
import { StarButton } from '@/components/star-button';
import { Notice } from '@/components/ui';
import { formatDateTime } from '@/lib/format';
import { getSession } from '@/lib/server/api';
import { failureTitle, loadRepo, peekRepo, type RepoParams } from '@/lib/server/loaders';
import { siteIndexable } from '@/lib/site';
import { releasePath, repoPath, userPath } from '@/lib/urls';

export async function generateMetadata({ params }: { params: RepoParams }): Promise<Metadata> {
  const result = await peekRepo(params);
  if (!result.ok) {
    const title = failureTitle(result.error, '仓库');
    return { ...(title ? { title } : {}), robots: { index: false, follow: false } };
  }
  const repo = result.data;
  const fullName = `${repo.owner.handle}/${repo.name}`;
  const path = repoPath(repo.owner.handle, repo.slug);
  const description = repo.summary || `${fullName} 的模型卡、文件与版本。`;
  const indexable = siteIndexable() && repo.published && repo.state === 'active';
  return {
    title: { default: fullName, template: `%s · ${fullName} · Damox` },
    description,
    alternates: { canonical: path },
    robots: indexable ? { index: true, follow: true } : { index: false, follow: false },
    openGraph: { type: 'website', title: fullName, description, url: path },
    twitter: { card: 'summary_large_image', title: fullName, description },
  };
}

export default async function RepoLayout({ children, params }: { children: ReactNode; params: RepoParams }) {
  const { repo } = await loadRepo(params, null);
  // 读取失败时由页面自己渲染对应的状态（无权限、已下架、服务不可用）。
  if (!repo) return <>{children}</>;

  const owner = repo.owner.handle;
  const base = repoPath(owner, repo.slug);
  const isAdmin = (await getSession()).user?.role === 'admin';
  const tabs: RepoTab[] = [
    { href: base, label: 'Model Card', icon: 'file' },
    { href: `${base}/files`, label: 'Files', icon: 'list' },
    { href: `${base}/releases`, label: 'Releases', icon: 'tag' },
  ];
  if (repo.viewer.canEdit) {
    tabs.push({ href: `${base}/draft`, label: repo.draftReleaseId ? '草稿' : '新版本', icon: 'edit' });
  }
  // 下架期间所有者仍然可以进入设置（例如删除仓库）。
  if (repo.viewer.isOwner) tabs.push({ href: `${base}/settings`, label: '设置', icon: 'gear' });

  return (
    <div className="container">
      <header className="stack stack-sm repo-header">
        <div className="row row-between">
          <h1 className="breadcrumb">
            <Icon name="box" size={20} />
            <Link href={userPath(owner)}>{owner}</Link>
            <span className="sep" aria-hidden="true">
              /
            </span>
            <strong>
              <Link href={base}>{repo.name}</Link>
            </strong>
            <RepoStateBadge repo={repo} />
          </h1>
          <div className="row">
            <StarButton
              repoId={repo.id}
              initialStarred={repo.viewer.starred}
              initialCount={repo.starCount}
              disabled={repo.state !== 'active' || !repo.published}
            />
            {repo.latestVersion && repo.state === 'active' ? (
              <Link className="btn btn-primary" href={`${releasePath(owner, repo.slug, repo.latestVersion)}#download`}>
                <Icon name="download" />
                下载
              </Link>
            ) : null}
            {isAdmin ? <RepoModeration repoId={repo.id} fullName={`${owner}/${repo.name}`} state={repo.state} /> : null}
          </div>
        </div>
        {repo.summary ? <p>{repo.summary}</p> : null}
        {repo.moderation ? (
          <Notice kind="danger">
            <strong>这个仓库已被下架</strong>（{formatDateTime(repo.moderation.takenDownAt)}）。理由：{repo.moderation.reason}
            <br />
            下架期间其他人无法浏览和下载；如有异议，请通过举报页留下的联系方式申诉。
          </Notice>
        ) : null}
      </header>
      <RepoTabs tabs={tabs} base={base} />
      {children}
    </div>
  );
}
