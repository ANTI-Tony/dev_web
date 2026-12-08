'use client';

import { useEffect, useRef, useState } from 'react';
import { Icon } from './icons';

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // 剪贴板接口不可用（非安全上下文或被拒绝）时退回到选中文本再复制。
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.className = 'visually-hidden';
    document.body.appendChild(area);
    area.select();
    let done = false;
    try {
      done = document.execCommand('copy');
    } catch {
      done = false;
    }
    area.remove();
    return done;
  }
}

export function CopyButton({
  text,
  label,
  children,
  className = 'btn btn-sm',
}: {
  text: string;
  /** 给读屏软件的说明，例如「复制永久链接」。 */
  label: string;
  children?: React.ReactNode;
  className?: string;
}) {
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle');
  const timer = useRef<number | null>(null);
  useEffect(() => () => void (timer.current && window.clearTimeout(timer.current)), []);

  async function copy() {
    const ok = await copyText(text);
    setState(ok ? 'copied' : 'failed');
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setState('idle'), 2000);
  }

  return (
    <button type="button" className={className} onClick={copy} aria-label={label} title={label}>
      <Icon name={state === 'copied' ? 'check' : 'copy'} size={14} />
      {children}
      <span className={children ? '' : 'visually-hidden'} aria-live="polite">
        {state === 'copied' ? (children ? '' : '已复制') : state === 'failed' ? '复制失败' : ''}
      </span>
      {children && state === 'copied' ? <span className="visually-hidden">已复制</span> : null}
    </button>
  );
}
