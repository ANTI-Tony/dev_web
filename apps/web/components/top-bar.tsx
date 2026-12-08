import Link from 'next/link';
import { Suspense } from 'react';
import { loginPath } from '@/lib/urls';
import type { SessionInfo } from '@/lib/types';
import { BrandMark, Icon } from './icons';
import { ThemeToggle, TopSearch, UserMenu, type ThemeChoice } from './top-bar-client';

function SearchFallback() {
  return (
    <form action="/explore" method="get" role="search" className="topbar-search">
      <Icon name="search" />
      <input
        className="input"
        type="search"
        name="q"
        placeholder="搜索模型、发布者或用途"
        aria-label="搜索仓库"
        maxLength={200}
        autoComplete="off"
      />
    </form>
  );
}

export function TopBar({ session, theme }: { session: SessionInfo; theme: ThemeChoice }) {
  const user = session.user;
  return (
    <header className="topbar">
      <div className="container topbar-inner">
        <Link href="/explore" className="brand" aria-label="Damox 首页">
          <BrandMark />
          <span>Damox</span>
          <small>dev</small>
        </Link>
        <Suspense fallback={<SearchFallback />}>
          <TopSearch />
        </Suspense>
        <nav className="topbar-actions" aria-label="主导航">
          <Link className="nav-link only-desktop" href="/explore">
            探索
          </Link>
          <ThemeToggle initial={theme} />
          <Link className="btn btn-sm" href="/new">
            <Icon name="plus" />
            新建
          </Link>
          {user ? (
            <UserMenu handle={user.handle} displayName={user.displayName} isAdmin={user.role === 'admin'} />
          ) : session.state === 'signup_pending' ? (
            <Link className="btn btn-sm btn-primary" href="/welcome">
              完成注册
            </Link>
          ) : (
            <Link className="btn btn-sm btn-primary" href={loginPath()}>
              登录
            </Link>
          )}
        </nav>
      </div>
    </header>
  );
}
