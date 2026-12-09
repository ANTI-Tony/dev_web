'use client';

import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { api, errorMessage, unwrap } from '@/lib/client/api';
import { headerSearch } from '@/lib/header-search';
import { userPath } from '@/lib/urls';
import { Icon, type IconName } from './icons';
import { useToast } from './providers';

/**
 * 让页头的搜索框跟着地址走。站内跳转时布局不会重新渲染，所以搜索词和要保留的筛选条件
 * 得在浏览器里同步：这个组件渲染在搜索表单里面，输出随表单提交的筛选条件，并在地址里的
 * 搜索词变化时改写输入框。输入框本身由服务端渲染（见 top-bar.tsx）。
 */
export function SearchSync() {
  const pathname = usePathname();
  const params = useSearchParams();
  const { q, kept } = headerSearch(pathname, params);
  const anchor = useRef<HTMLInputElement>(null);
  const shown = useRef<string | null>(null);
  useEffect(() => {
    const input = anchor.current?.form?.elements.namedItem('q');
    if (!(input instanceof HTMLInputElement)) return;
    if (shown.current === null) {
      // 刚接管：服务端已经按地址填好了，而且用户可能已经在打字。只有它没填对、用户也没动过时才补上。
      shown.current = q;
      if (input.value === input.defaultValue && input.value !== q) input.value = q;
      return;
    }
    if (shown.current === q) return;
    // 地址里的搜索词变了（站内跳转、前进后退）：输入框跟着变。
    shown.current = q;
    input.value = q;
  }, [q]);
  return (
    <>
      {kept.map(({ name, value }) => (
        <input key={name} type="hidden" name={name} value={value} />
      ))}
      {/* 不提交任何东西，只用来找到所在的表单。 */}
      <input ref={anchor} type="hidden" disabled />
    </>
  );
}

export type ThemeChoice = 'light' | 'dark' | 'system';

const THEME_ORDER: ThemeChoice[] = ['light', 'dark', 'system'];
const THEME_LABEL: Record<ThemeChoice, string> = { light: '浅色', dark: '深色', system: '跟随系统' };
const THEME_ICON: Record<ThemeChoice, IconName> = { light: 'sun', dark: 'moon', system: 'monitor' };

/** 在浅色、深色、跟随系统之间切换。选择记在 Cookie 里，服务端渲染时直接用，不会闪一下。 */
export function ThemeToggle({ initial }: { initial: ThemeChoice }) {
  const [theme, setTheme] = useState<ThemeChoice>(initial);
  const next = THEME_ORDER[(THEME_ORDER.indexOf(theme) + 1) % THEME_ORDER.length]!;
  return (
    <button
      type="button"
      className="btn btn-ghost btn-sm btn-icon"
      title={`主题：${THEME_LABEL[theme]}（点击切换到${THEME_LABEL[next]}）`}
      aria-label={`主题：${THEME_LABEL[theme]}。切换到${THEME_LABEL[next]}`}
      onClick={() => {
        setTheme(next);
        document.documentElement.dataset.theme = next;
        document.cookie = `damox_theme=${next}; Path=/; Max-Age=31536000; SameSite=Lax`;
      }}
    >
      <Icon name={THEME_ICON[theme]} />
    </button>
  );
}

export function UserMenu({
  handle,
  displayName,
  isAdmin,
}: {
  handle: string;
  displayName: string;
  isAdmin: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const router = useRouter();
  const pathname = usePathname();
  const toast = useToast();

  // 换页后收起。
  useEffect(() => setOpen(false), [pathname]);

  useEffect(() => {
    if (!open) return;
    const onPointer = (event: PointerEvent) => {
      if (!wrap.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false);
        button.current?.focus();
      }
    };
    document.addEventListener('pointerdown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  async function logout() {
    setBusy(true);
    try {
      await unwrap(api.POST('/auth/logout'));
      setOpen(false);
      router.push('/explore');
      router.refresh();
    } catch (error) {
      toast(errorMessage(error), 'danger');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="menu-wrap" ref={wrap}>
      <button
        ref={button}
        type="button"
        className="btn btn-ghost btn-sm btn-icon"
        aria-expanded={open}
        aria-controls="user-menu"
        aria-label={`账号菜单（${handle}）`}
        onClick={() => setOpen((value) => !value)}
      >
        <span className="avatar" aria-hidden="true">
          {handle.slice(0, 1)}
        </span>
        <Icon name="chevronDown" size={12} />
      </button>
      {open ? (
        <div className="menu" id="user-menu">
          <div className="menu-header">
            <div className="truncate">
              <strong>{displayName || handle}</strong>
            </div>
            <div className="meta mono truncate">@{handle}</div>
          </div>
          <Link className="menu-item" href={userPath(handle)}>
            <Icon name="user" />
            我的主页
          </Link>
          <Link className="menu-item" href="/stars">
            <Icon name="star" />
            我的收藏
          </Link>
          <Link className="menu-item" href="/new">
            <Icon name="plus" />
            新建仓库
          </Link>
          <Link className="menu-item" href="/settings">
            <Icon name="gear" />
            设置
          </Link>
          {isAdmin ? (
            <Link className="menu-item" href="/admin">
              <Icon name="shield" />
              管理后台
            </Link>
          ) : null}
          <div className="menu-sep" />
          <button type="button" className="menu-item" onClick={logout} disabled={busy}>
            <Icon name="logout" />
            {busy ? '正在退出…' : '退出登录'}
          </button>
        </div>
      ) : null}
    </div>
  );
}
