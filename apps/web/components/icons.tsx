/**
 * 本站自绘的图标：16×16 网格，线条图标，颜色跟随文字。
 */
import type { ReactNode } from 'react';

const PATHS = {
  search: <path d="M7 12.5a5.5 5.5 0 1 1 0-11 5.5 5.5 0 0 1 0 11Zm4-1.5 3.5 3.5" />,
  star: <path d="m8 1.8 1.9 3.9 4.3.6-3.1 3 .7 4.3L8 11.6l-3.8 2 .7-4.3-3.1-3 4.3-.6L8 1.8Z" />,
  download: <path d="M8 2v8m0 0L4.8 6.8M8 10l3.2-3.2M2.5 12.5v1h11v-1" />,
  upload: <path d="M8 11V3m0 0L4.8 6.2M8 3l3.2 3.2M2.5 12.5v1h11v-1" />,
  file: <path d="M4 1.5h5l3 3v10H4v-13Zm5 0v3h3" />,
  tag: <path d="M2 2h5.5l6.5 6.5-5.5 5.5L2 7.5V2Zm3 3h.01" />,
  copy: <path d="M5.5 5.5v-3h8v8h-3m-8-5h8v8h-8v-8Z" />,
  check: <path d="m3 8.5 3.2 3.2L13 4.8" />,
  x: <path d="m3.5 3.5 9 9m0-9-9 9" />,
  plus: <path d="M8 2.5v11m-5.5-5.5h11" />,
  alert: <path d="M8 1.8 14.8 14H1.2L8 1.8Zm0 4.7v3.5m0 2h.01" />,
  info: <path d="M8 14.5a6.5 6.5 0 1 1 0-13 6.5 6.5 0 0 1 0 13Zm0-7v3.5m0-6h.01" />,
  sun: (
    <path d="M8 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6Zm0-10v1.5m0 11V15M1 8h1.5m11 0H15M3 3l1.1 1.1m7.8 7.8L13 13M3 13l1.1-1.1m7.8-7.8L13 3" />
  ),
  moon: <path d="M13.5 9.5A6 6 0 0 1 6.5 2.5a6 6 0 1 0 7 7Z" />,
  monitor: <path d="M1.5 2.5h13v8h-13v-8Zm4 11h5m-2.5-3v3" />,
  pause: <path d="M5 3v10m6-10v10" />,
  play: <path d="M4.5 2.5v11l9-5.5-9-5.5Z" />,
  retry: <path d="M13.5 8a5.5 5.5 0 1 1-1.6-3.9M13.5 2v3h-3" />,
  trash: <path d="M2.5 4h11M6 4V2.5h4V4m-6.5 0 .7 9.5h7.6l.7-9.5M6.5 6.5v4.5m3-4.5v4.5" />,
  chevronDown: <path d="m3.5 6 4.5 4.5L12.5 6" />,
  chevronRight: <path d="m6 3.5 4.5 4.5L6 12.5" />,
  external: <path d="M9.5 2.5h4v4m0-4L7.5 8.5m-2-5h-3v10h10v-3" />,
  link: <path d="M6.8 9.2a3 3 0 0 0 4.2 0l2.3-2.3a3 3 0 0 0-4.2-4.2l-.8.8m-.1 3.3a3 3 0 0 0-4.2 0l-2.3 2.3a3 3 0 0 0 4.2 4.2l.8-.8" />,
  shield: <path d="M8 1.5 13.5 3.5v4c0 3.3-2.2 5.8-5.5 7-3.3-1.2-5.5-3.7-5.5-7v-4L8 1.5Z" />,
  user: <path d="M8 8a3 3 0 1 0 0-6 3 3 0 0 0 0 6Zm-5.5 6.5c.4-2.6 2.6-4.5 5.5-4.5s5.1 1.9 5.5 4.5" />,
  clock: <path d="M8 14.5a6.5 6.5 0 1 1 0-13 6.5 6.5 0 0 1 0 13Zm0-10.5v4l2.5 1.5" />,
  scale: <path d="M8 2v12m-4 0h8M3 4.5h10M3 4.5l-2 5h4l-2-5Zm10 0-2 5h4l-2-5Z" />,
  cpu: <path d="M4 4h8v8H4V4Zm2.5 2.5h3v3h-3v-3ZM6 1.5V4m4-2.5V4M6 12v2.5m4-2.5v2.5M1.5 6H4m-2.5 4H4m8-4h2.5M12 10h2.5" />,
  box: <path d="M8 1.5 14 4.5v7L8 14.5 2 11.5v-7L8 1.5Zm0 6 6-3M8 7.5l-6-3m6 3v7" />,
  flag: <path d="M3 14.5v-12h9l-2 3.5 2 3.5H3" />,
  gear: (
    <path d="M8 10.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5Zm5.2-1.3 1.3 1-1.4 2.4-1.6-.6a5.4 5.4 0 0 1-1.3.8l-.3 1.7H7.1l-.3-1.7a5.4 5.4 0 0 1-1.3-.8l-1.6.6-1.4-2.4 1.3-1a5.3 5.3 0 0 1 0-1.6l-1.3-1 1.4-2.4 1.6.6c.4-.3.8-.6 1.3-.8l.3-1.7h2.8l.3 1.7c.5.2.9.5 1.3.8l1.6-.6 1.4 2.4-1.3 1c.1.5.1 1.1 0 1.6Z" />
  ),
  filter: <path d="M2 3h12l-4.5 5.5v4.5l-3-1.5v-3L2 3Z" />,
  logout: <path d="M6 2.5H2.5v11H6m4.5-8.5 3 3-3 3m3-3H6" />,
  offline: <path d="M1.5 5.5a10 10 0 0 1 13 0M4 8.5a6 6 0 0 1 8 0m-5.5 3a2.5 2.5 0 0 1 3 0M2 1.5l12 13" />,
  list: <path d="M5.5 4h9m-9 4h9m-9 4h9M2 4h.01M2 8h.01M2 12h.01" />,
  edit: <path d="M10.5 2.5l3 3-8 8h-3v-3l8-8Z" />,
} satisfies Record<string, ReactNode>;

export type IconName = keyof typeof PATHS;

export function Icon({
  name,
  size = 16,
  label,
  filled = false,
}: {
  name: IconName;
  size?: number;
  /** 图标单独表达含义时提供文字说明；作为装饰时不传。 */
  label?: string;
  filled?: boolean;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill={filled ? 'currentColor' : 'none'}
      stroke="currentColor"
      strokeWidth="1.4"
      strokeLinecap="round"
      strokeLinejoin="round"
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      focusable="false"
    >
      {PATHS[name]}
    </svg>
  );
}

/** 站标：一柄悬着的剑，取自名字的由来。 */
export function BrandMark({ size = 22 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true" focusable="false">
      <path d="M12 1.5v3" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeDasharray="1 1.6" />
      <path d="M8.5 6h7" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
      <path d="M12 4.5v2" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
      <path d="M10.4 7h3.2v10.5L12 22l-1.6-4.5V7Z" fill="currentColor" />
    </svg>
  );
}
