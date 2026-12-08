import type { Metadata } from 'next';
import Link from 'next/link';
import { Icon } from '@/components/icons';
import { RepoList } from '@/components/repo-list';
import { EmptyState, FailureView, Pager, StatePage } from '@/components/ui';
import { getSessionView, listMyStars } from '@/lib/server/api';
import { loginPath, withCursor } from '@/lib/urls';

export const metadata: Metadata = { title: '我的收藏', robots: { index: false, follow: false } };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

/** 收藏：点过星标的仓库。数据在服务端，换设备登录后看到的是同一份。 */
export default async function StarsPage({ searchParams }: { searchParams: SearchParams }) {
  const rawCursor = (await searchParams).cursor;
  const cursor = (Array.isArray(rawCursor) ? rawCursor[0] : rawCursor)?.slice(0, 512) || undefined;
  const { session, degraded } = await getSessionView();
  if (degraded) {
    return (
      <StatePage icon="info" title="服务尚未接入" code={degraded}>
        服务暂时读取不到登录状态，无法显示收藏。
      </StatePage>
    );
  }
  if (session.state !== 'authenticated') {
    return (
      <StatePage
        icon="star"
        title="登录后查看收藏"
        actions={
          <Link className="btn btn-primary" href={session.state === 'signup_pending' ? '/welcome?returnTo=%2Fstars' : loginPath('/stars')}>
            {session.state === 'signup_pending' ? '完成注册' : '登录'}
          </Link>
        }
      >
        收藏保存在你的账号里，换一台设备登录也能看到。
      </StatePage>
    );
  }
  const result = await listMyStars(cursor);
  if (!result.ok) return <FailureView failure={result.error} subject="收藏列表" returnTo="/stars" />;

  return (
    <div className="container stack stack-lg">
      <header className="page-header">
        <div>
          <h1>我的收藏</h1>
          <p className="meta">按收藏时间从新到旧排列。被下架或删除的仓库不会出现在这里。</p>
        </div>
      </header>
      {result.data.items.length === 0 ? (
        <div className="box">
          {cursor ? (
            <EmptyState
              title="这一页没有内容"
              actions={
                <Link className="btn" href="/stars">
                  回到第一页
                </Link>
              }
            />
          ) : (
            <EmptyState
              icon="star"
              title="还没有收藏"
              actions={
                <Link className="btn btn-primary" href="/explore">
                  <Icon name="search" />
                  去探索
                </Link>
              }
            >
              在仓库页点 Star，它就会出现在这里。
            </EmptyState>
          )}
        </div>
      ) : (
        <>
          <RepoList repos={result.data.items} />
          <Pager firstHref={cursor ? '/stars' : null} nextHref={result.data.nextCursor ? withCursor('/stars', result.data.nextCursor) : null} />
        </>
      )}
    </div>
  );
}
