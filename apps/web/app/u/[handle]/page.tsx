import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { Icon } from '@/components/icons';
import { RepoList } from '@/components/repo-list';
import { EmptyState, FailureView, Notice, Pager } from '@/components/ui';
import { formatDate } from '@/lib/format';
import { getSession, getUser, listMyRepos, listRepos } from '@/lib/server/api';
import { decodeSegment, failureTitle, notFoundIfMissing } from '@/lib/server/loaders';
import { siteIndexable } from '@/lib/site';
import { userPath, withCursor } from '@/lib/urls';

type Params = Promise<{ handle: string }>;
type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const handle = decodeSegment((await params).handle);
  const result = await getUser(handle);
  if (!result.ok) return { title: failureTitle(result.error, '账号') ?? handle, robots: { index: false, follow: false } };
  const user = result.data;
  const name = user.displayName && user.displayName !== user.handle ? `${user.displayName}（${user.handle}）` : user.handle;
  return {
    title: name,
    description: user.bio || `${user.handle} 在 Damox 发布的小模型。`,
    alternates: { canonical: userPath(user.handle) },
    robots: siteIndexable() && user.publicRepoCount > 0 ? { index: true, follow: true } : { index: false, follow: true },
  };
}

/** 个人主页：公开仓库与个人简介；本人还能看到自己的草稿。 */
export default async function UserPage({ params, searchParams }: { params: Params; searchParams: SearchParams }) {
  const handle = decodeSegment((await params).handle);
  const rawCursor = (await searchParams).cursor;
  const cursor = (Array.isArray(rawCursor) ? rawCursor[0] : rawCursor)?.slice(0, 512) || undefined;

  const result = await getUser(handle);
  notFoundIfMissing(result);
  if (!result.ok) return <FailureView failure={result.error} subject="用户" returnTo={userPath(handle)} />;
  const user = result.data;
  if (user.handle !== handle) redirect(withCursor(userPath(user.handle), cursor ?? null));

  const session = await getSession();
  const isSelf = session.user?.id === user.id;
  // 本人看到的是自己的全部仓库（含草稿与被下架的）；其他人只看到已公开的。
  const repos = isSelf ? await listMyRepos(cursor) : await listRepos({ owner: user.handle, limit: 20, cursor });
  const base = userPath(user.handle);

  return (
    <div className="container stack stack-lg">
      <header className="row row-nowrap profile-header">
        <span className="avatar avatar-lg" aria-hidden="true">
          {user.handle.slice(0, 1).toUpperCase()}
        </span>
        <div className="stack stack-sm grow">
          <h1>
            {user.displayName || user.handle} <span className="muted mono">@{user.handle}</span>
          </h1>
          {user.bio ? <p className="bio">{user.bio}</p> : isSelf ? <p className="muted">还没有填写个人简介。</p> : null}
          <p className="meta row">
            <span>
              <Icon name="box" size={14} /> {user.publicRepoCount} 个公开仓库
            </span>
            <span>
              <Icon name="clock" size={14} /> {formatDate(user.createdAt)} 加入
            </span>
          </p>
        </div>
        {isSelf ? (
          <div className="row">
            <Link className="btn" href="/settings">
              <Icon name="gear" size={14} />
              编辑资料
            </Link>
            <Link className="btn" href="/stars">
              <Icon name="star" size={14} />
              我的收藏
            </Link>
          </div>
        ) : null}
      </header>

      <section className="stack" aria-labelledby="repos-title">
        <div className="row row-between">
          <h2 id="repos-title" className="section-title">
            {isSelf ? '我的仓库' : '公开仓库'}
          </h2>
          {isSelf ? (
            <Link className="btn btn-primary btn-sm" href="/new">
              <Icon name="plus" size={14} />
              新建仓库
            </Link>
          ) : null}
        </div>
        {isSelf ? <p className="meta">草稿只有你自己能看到；发布后才会出现在探索页和别人眼中的这个页面上。</p> : null}
        {!repos.ok ? (
          <Notice kind="warn" role="alert">
            仓库列表没有加载出来。{repos.error.message} <Link href={base}>重试</Link>
          </Notice>
        ) : repos.data.items.length === 0 ? (
          <div className="box">
            {cursor ? (
              <EmptyState
                title="这一页没有内容"
                actions={
                  <Link className="btn" href={base}>
                    回到第一页
                  </Link>
                }
              />
            ) : isSelf ? (
              <EmptyState
                title="还没有仓库"
                actions={
                  <Link className="btn btn-primary" href="/new">
                    <Icon name="plus" />
                    创建第一个仓库
                  </Link>
                }
              >
                创建仓库、上传权重并填写模型卡，确认后发布。
              </EmptyState>
            ) : (
              <EmptyState title="还没有公开的仓库">{user.handle} 还没有发布任何模型。</EmptyState>
            )}
          </div>
        ) : (
          <>
            <RepoList repos={repos.data.items} showState={isSelf} />
            <Pager firstHref={cursor ? base : null} nextHref={repos.data.nextCursor ? withCursor(base, repos.data.nextCursor) : null} />
          </>
        )}
      </section>
    </div>
  );
}
