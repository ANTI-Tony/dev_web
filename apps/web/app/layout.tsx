import type { Metadata, Viewport } from 'next';
import { cookies, headers } from 'next/headers';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { NavigationProgress } from '@/components/navigation-progress';
import { AppProviders, OfflineBanner } from '@/components/providers';
import { TopBar } from '@/components/top-bar';
import type { ThemeChoice } from '@/components/top-bar-client';
import { CURRENT_URL_HEADER, headerSearchFromUrl } from '@/lib/header-search';
import { getBackendPublicUrl } from '@/lib/server/site';
import { getMeta, getSessionView } from '@/lib/server/api';
import { SITE_DESCRIPTION, SITE_NAME, SITE_TAGLINE, siteIndexable } from '@/lib/site';
import './globals.css';

export async function generateMetadata(): Promise<Metadata> {
  const indexable = siteIndexable();
  return {
    metadataBase: new URL(getBackendPublicUrl()),
    title: { default: `${SITE_NAME} · ${SITE_TAGLINE}`, template: `%s · ${SITE_NAME}` },
    description: SITE_DESCRIPTION,
    applicationName: SITE_NAME,
    robots: indexable ? { index: true, follow: true } : { index: false, follow: false },
    openGraph: {
      type: 'website',
      siteName: SITE_NAME,
      title: `${SITE_NAME} · ${SITE_TAGLINE}`,
      description: SITE_DESCRIPTION,
      locale: 'zh_CN',
    },
    twitter: { card: 'summary_large_image' },
    formatDetection: { telephone: false, email: false, address: false },
  };
}

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  // 键盘弹出时让页面可用高度跟着缩小，底部的主按钮不会被键盘挡住。
  interactiveWidget: 'resizes-content',
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#f7f8fa' },
    { media: '(prefers-color-scheme: dark)', color: '#161a20' },
  ],
};

const ENVIRONMENT_NOTE: Record<string, string> = {
  local: '本地开发环境：这里的数据只用于开发测试。',
  test: '自动化测试环境：这里的数据只用于测试。',
  staging: '预发布环境：这里的数据只用于测试，可能随时清空。',
};

function readTheme(value: string | undefined): ThemeChoice {
  return value === 'dark' || value === 'system' ? value : 'light';
}

export default async function RootLayout({ children }: { children: ReactNode }) {
  const [{ session, degraded }, meta, cookieStore, requestHeaders] = await Promise.all([getSessionView(), getMeta(), cookies(), headers()]);
  const theme = readTheme(cookieStore.get('damox_theme')?.value);
  const search = headerSearchFromUrl(requestHeaders.get(CURRENT_URL_HEADER));
  const user = session.user;
  const environmentNote = meta ? ENVIRONMENT_NOTE[meta.environment] : undefined;

  return (
    <html lang="zh-CN" data-theme={theme}>
      <body>
        <a className="skip-link" href="#main">
          跳到正文
        </a>
        <AppProviders session={session} meta={meta}>
          <NavigationProgress />
          <TopBar session={session} theme={theme} search={search} />
          <OfflineBanner />
          {environmentNote ? (
            <div className="banner banner-info">
              <div className="container">{environmentNote}</div>
            </div>
          ) : null}
          {degraded ? (
            <div className="banner banner-warn" role="status">
              <div className="container">
                {degraded === 'database_not_configured'
                  ? '服务尚未接入数据库：页面可以打开，但暂时没有任何数据，也不能登录。'
                  : '服务暂时读取不到登录状态和数据，请稍后刷新重试。'}
              </div>
            </div>
          ) : null}
          {user?.accountState === 'frozen' ? (
            <div className="banner banner-danger" role="status">
              <div className="container">
                你的账号已被冻结{user.frozenReason ? `：${user.frozenReason}` : ''}。仍可浏览和下载，但不能上传、发布或修改内容。
              </div>
            </div>
          ) : null}
          {user && meta?.features.uploadsPaused ? (
            <div className="banner banner-warn" role="status">
              <div className="container">新上传已暂停（存储预算达到上限）。已发布内容的浏览和下载不受影响。</div>
            </div>
          ) : null}
          <main id="main" className="page">
            {children}
          </main>
          <footer className="footer">
            <div className="container footer-inner">
              <span>
                © {new Date().getUTCFullYear()} {SITE_NAME} · {SITE_TAGLINE}
              </span>
              <nav className="footer-links" aria-label="页脚">
                <Link href="/terms">服务条款</Link>
                <Link href="/privacy">隐私说明</Link>
                <Link href="/licenses">许可证说明</Link>
                <Link href="/report">举报内容</Link>
                <Link href="/docs/api">API 文档</Link>
              </nav>
            </div>
          </footer>
        </AppProviders>
      </body>
    </html>
  );
}
