import type { Metadata } from 'next';
import Link from 'next/link';
import { AccountSettings } from '@/components/account-settings';
import { StatePage } from '@/components/ui';
import { getSessionView } from '@/lib/server/api';
import { loginPath } from '@/lib/urls';

export const metadata: Metadata = { title: '账号设置', robots: { index: false, follow: false } };

export default async function SettingsPage() {
  const { session, degraded } = await getSessionView();
  if (degraded) {
    return (
      <StatePage icon="info" title="服务尚未接入" code={degraded}>
        服务暂时读取不到登录状态，无法显示账号设置。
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
          <Link className="btn btn-primary" href={session.state === 'signup_pending' ? '/welcome?returnTo=%2Fsettings' : loginPath('/settings')}>
            {session.state === 'signup_pending' ? '完成注册' : '登录'}
          </Link>
        }
      >
        登录后才能修改账号设置。
      </StatePage>
    );
  }
  return (
    <div className="container container-narrow stack stack-lg">
      <header className="page-header">
        <h1>账号设置</h1>
      </header>
      <AccountSettings me={user} />
    </div>
  );
}
