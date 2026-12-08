import type { Metadata } from 'next';
import Link from 'next/link';
import { NewRepoForm } from '@/components/new-repo-form';
import { Notice, StatePage } from '@/components/ui';
import { getSessionView } from '@/lib/server/api';
import { loginPath } from '@/lib/urls';

export const metadata: Metadata = { title: '创建仓库', robots: { index: false, follow: false } };

export default async function NewRepoPage() {
  const { session, degraded } = await getSessionView();
  if (degraded) {
    return (
      <StatePage icon="info" title="服务尚未接入" code={degraded}>
        服务还没有接入数据库，暂时不能创建仓库。
      </StatePage>
    );
  }
  if (session.state === 'signup_pending') {
    return (
      <StatePage
        icon="user"
        title="还差一步：选定用户名"
        actions={
          <Link className="btn btn-primary" href="/welcome?returnTo=%2Fnew">
            完成注册
          </Link>
        }
      >
        完成注册后就可以创建仓库。
      </StatePage>
    );
  }
  const user = session.user;
  if (!user) {
    return (
      <StatePage
        icon="user"
        title="需要先登录"
        actions={
          <Link className="btn btn-primary" href={loginPath('/new')}>
            登录
          </Link>
        }
      >
        登录后才能创建仓库和发布模型。
      </StatePage>
    );
  }
  return (
    <div className="container container-narrow stack stack-lg">
      <header className="page-header">
        <h1>创建仓库</h1>
        <p className="muted">一个仓库对应一个模型，可以发布多个版本。</p>
      </header>
      {user.accountState === 'frozen' ? (
        <Notice kind="danger" role="alert">
          账号已冻结，不能创建仓库。{user.frozenReason ? `理由：${user.frozenReason}` : ''}
        </Notice>
      ) : (
        <NewRepoForm handle={user.handle} quota={user.quota} />
      )}
    </div>
  );
}
