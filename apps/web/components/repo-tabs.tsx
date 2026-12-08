'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Icon, type IconName } from './icons';

export interface RepoTab {
  href: string;
  label: string;
  icon: IconName;
  /** 当前路径以这些前缀之一开头时也算选中。 */
  match?: string[];
  count?: number | null;
}

export function RepoTabs({ tabs, base }: { tabs: RepoTab[]; base: string }) {
  const pathname = usePathname();
  return (
    <nav className="tabs" aria-label="仓库导航">
      {tabs.map((tab) => {
        const active =
          tab.href === base
            ? pathname === base
            : pathname === tab.href || pathname.startsWith(`${tab.href}/`) || (tab.match ?? []).some((p) => pathname.startsWith(p));
        return (
          <Link key={tab.href} className="tab" href={tab.href} aria-current={active ? 'page' : undefined}>
            <Icon name={tab.icon} />
            {tab.label}
            {tab.count !== null && tab.count !== undefined ? <span className="btn-count">{tab.count}</span> : null}
          </Link>
        );
      })}
    </nav>
  );
}
