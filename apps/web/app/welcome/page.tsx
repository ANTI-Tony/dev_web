import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { SignupForm } from '@/components/signup-form';
import { Notice, StatePage } from '@/components/ui';
import { getMeta, getSessionView } from '@/lib/server/api';
import { loginPath, safeReturnTo } from '@/lib/urls';

export const metadata: Metadata = { title: '完成注册', robots: { index: false, follow: false } };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export default async function WelcomePage({ searchParams }: { searchParams: SearchParams }) {
  const raw = (await searchParams).returnTo;
  const returnTo = safeReturnTo(Array.isArray(raw) ? raw[0] : raw);
  const [{ session, degraded }, meta] = await Promise.all([getSessionView(), getMeta()]);

  if (session.state === 'authenticated') redirect(returnTo === '/' ? '/explore' : returnTo);
  if (degraded) {
    return (
      <StatePage icon="info" title="服务尚未接入" code={degraded}>
        服务暂时读取不到登录状态，无法完成注册。
      </StatePage>
    );
  }
  if (session.state !== 'signup_pending' || !session.signup) {
    return (
      <StatePage
        icon="user"
        title="请先登录"
        actions={
          <Link className="btn btn-primary" href={loginPath(returnTo)}>
            登录
          </Link>
        }
      >
        先通过登录方完成登录，再来选定用户名。
      </StatePage>
    );
  }
  const providerName =
    meta?.features.authProviders.find((provider) => provider.id === session.signup!.provider)?.name ?? session.signup.provider;

  return (
    <div className="container container-narrow">
      <div className="auth-card stack stack-lg">
        <header className="stack stack-sm">
          <h1>完成注册</h1>
        </header>
        {meta && !meta.features.registrationOpen ? (
          <Notice kind="warn" role="status">
            注册尚未开放。只有预先登记的管理员账号可以完成注册。
          </Notice>
        ) : null}
        <SignupForm
          suggestedHandle={session.signup.suggestedHandle}
          suggestedName={session.signup.displayName}
          provider={providerName}
          returnTo={returnTo}
        />
      </div>
    </div>
  );
}
