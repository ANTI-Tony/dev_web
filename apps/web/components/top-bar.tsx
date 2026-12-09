import Link from 'next/link';
import { Suspense } from 'react';
import type { HeaderSearch } from '@/lib/header-search';
import { loginPath } from '@/lib/urls';
import type { SessionInfo } from '@/lib/types';
import { BrandMark, Icon } from './icons';
import { SearchSync, ThemeToggle, UserMenu, type ThemeChoice } from './top-bar-client';

/** 换搜索词时保留的筛选条件，跟着表单一起提交。 */
function KeptFilters({ kept }: { kept: HeaderSearch['kept'] }) {
  return kept.map(({ name, value }) => <input key={name} type="hidden" name={name} value={value} />);
}

/**
 * 全局搜索。在探索页上保留当前的筛选与排序，只替换搜索词。
 *
 * 输入框由服务端按当前地址直接渲染好，不放进下面的 Suspense：流式渲染时 Suspense 里的内容
 * 是先出占位、几百毫秒后整块换成正式的，输入框要是在里面，换的那一刻焦点和已经打的字都会丢
 * （刚打开页面就开始搜索的人正好撞上）。Suspense 里只留看不见的部分。
 */
function TopSearch({ search }: { search: HeaderSearch }) {
  return (
    <form action="/explore" method="get" role="search" className="topbar-search">
      <Icon name="search" />
      <input
        className="input"
        type="search"
        name="q"
        defaultValue={search.q}
        placeholder="搜索模型、发布者或用途"
        aria-label="搜索仓库"
        maxLength={200}
        autoComplete="off"
        enterKeyHint="search"
      />
      <Suspense fallback={<KeptFilters kept={search.kept} />}>
        <SearchSync />
      </Suspense>
    </form>
  );
}

export function TopBar({ session, theme, search }: { session: SessionInfo; theme: ThemeChoice; search: HeaderSearch }) {
  const user = session.user;
  return (
    <header className="topbar">
      <div className="container topbar-inner">
        <Link href="/explore" className="brand" aria-label="Damox 首页">
          <BrandMark />
          <span>Damox</span>
          <small>dev</small>
        </Link>
        <TopSearch search={search} />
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
