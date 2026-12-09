import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { BrandMark, Icon } from '@/components/icons';
import { Notice } from '@/components/ui';
import { getMeta, getSessionView } from '@/lib/server/api';
import { safeReturnTo } from '@/lib/urls';

export const metadata: Metadata = { title: '登录', robots: { index: false, follow: false } };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

const ERRORS: Record<string, string> = {
  rate_limited: '登录尝试太频繁，请过一会儿再试。',
  provider_error: '登录方没有返回有效的结果，请重试。如果一直失败，可能是登录方暂时不可用。',
  invalid_state: '这次登录已经失效（页面停留太久，或者是从别处打开的链接）。请重新点击登录。',
  access_denied: '你在登录方那里取消了授权，所以没有登录。',
  registration_closed: '注册尚未开放：目前只有已经注册的账号可以登录。',
  unknown_provider: '不支持这种登录方式。',
};

const first = (value: string | string[] | undefined): string | undefined => (Array.isArray(value) ? value[0] : value);

export default async function LoginPage({ searchParams }: { searchParams: SearchParams }) {
  const raw = await searchParams;
  const returnTo = safeReturnTo(first(raw.returnTo));
  const errorCode = first(raw.error);
  const [{ session, degraded }, meta] = await Promise.all([getSessionView(), getMeta()]);

  if (session.state === 'authenticated') redirect(returnTo === '/' ? '/explore' : returnTo);
  if (session.state === 'signup_pending') {
    redirect(returnTo === '/' ? '/welcome' : `/welcome?returnTo=${encodeURIComponent(returnTo)}`);
  }

  const providers = meta?.features.authProviders ?? [];
  const query = returnTo === '/' ? '' : `?returnTo=${encodeURIComponent(returnTo)}`;

  return (
    <div className="container container-narrow">
      <div className="auth-card stack stack-lg">
        <header className="stack stack-sm auth-head">
          <BrandMark size={48} />
          <h1>登录 Damox</h1>
          <p className="muted">登录后可以收藏模型、创建仓库和发布版本。浏览和下载不需要登录。</p>
        </header>

        {errorCode ? (
          <Notice kind="danger" role="alert">
            {ERRORS[errorCode] ?? '登录没有成功，请重试。'}
          </Notice>
        ) : null}

        {degraded ? (
          <Notice kind="warn" role="status">
            {degraded === 'database_not_configured'
              ? '服务尚未接入数据库，暂时不能登录。'
              : '服务暂时读取不到登录状态，请稍后刷新重试。'}
          </Notice>
        ) : providers.length === 0 ? (
          <Notice kind="warn" role="status">
            <strong>尚未接入登录方式。</strong>
            站点还没有配置第三方登录，暂时不能登录。浏览和下载不受影响。
          </Notice>
        ) : (
          <div className="stack">
            {providers.map((provider) => (
              // 这是接口地址（会跳转到登录方），必须是整页跳转，不能用站内路由。
              <a
                key={provider.id}
                className="btn btn-primary btn-lg btn-block"
                href={`/api/v1/auth/login/${encodeURIComponent(provider.id)}${query}`}
                data-testid={`login-${provider.id}`}
              >
                <Icon name="user" />
                使用 {provider.name} 登录
              </a>
            ))}
            {meta && !meta.features.registrationOpen ? (
              <p className="meta">注册尚未开放：已有账号可以登录，新用户暂时不能注册。</p>
            ) : (
              <p className="meta">第一次登录会请你选定一个用户名，并确认服务条款。</p>
            )}
          </div>
        )}

        <p className="meta">
          本站不保存密码，只从登录方取得账号标识和公开的名称。详见 <Link href="/privacy">隐私说明</Link> 与{' '}
          <Link href="/terms">服务条款</Link>。
        </p>
        <p>
          <Link href={returnTo === '/' ? '/explore' : returnTo}>暂不登录，继续浏览</Link>
        </p>
      </div>
    </div>
  );
}
