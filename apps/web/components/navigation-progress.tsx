'use client';

/**
 * 页面切换时的加载提示：顶部一条细进度条，外加给读屏软件的一句「正在加载」。
 *
 * 不用骨架屏式的流式占位，是为了让服务器在知道页面存不存在之后再开始响应：
 * 这样不存在的仓库、用户和版本返回的是真正的 404，而不是先 200 再在页面里说找不到。
 */
import { usePathname, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState } from 'react';

/** 超过这么久还没有切换完成就收起提示，避免卡在屏幕上（例如点击被别的处理拦下了）。 */
const GIVE_UP_MS = 15_000;

function Progress() {
  const pathname = usePathname();
  const search = useSearchParams().toString();
  const [active, setActive] = useState(false);

  // 地址变了，说明新页面已经渲染出来。
  useEffect(() => {
    setActive(false);
  }, [pathname, search]);

  useEffect(() => {
    if (!active) return;
    const timer = window.setTimeout(() => setActive(false), GIVE_UP_MS);
    return () => window.clearTimeout(timer);
  }, [active]);

  useEffect(() => {
    const onClick = (event: MouseEvent) => {
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const target = event.target instanceof Element ? event.target.closest('a[href]') : null;
      if (!(target instanceof HTMLAnchorElement)) return;
      if (target.target && target.target !== '_self') return;
      if (target.hasAttribute('download')) return;
      let url: URL;
      try {
        url = new URL(target.href, window.location.href);
      } catch {
        return;
      }
      if (url.origin !== window.location.origin) return;
      // 只换了锚点，或者点的就是当前页：不会有加载。
      if (url.pathname === window.location.pathname && url.search === window.location.search) return;
      setActive(true);
    };
    const onSubmit = (event: SubmitEvent) => {
      const form = event.target;
      if (!(form instanceof HTMLFormElement) || event.defaultPrevented) return;
      if ((form.getAttribute('method') ?? 'get').toLowerCase() === 'get') setActive(true);
    };
    // 浏览器从往返缓存里恢复页面时，之前的状态可能还停在「加载中」。
    const onPageShow = () => setActive(false);
    document.addEventListener('click', onClick, true);
    document.addEventListener('submit', onSubmit);
    window.addEventListener('pageshow', onPageShow);
    return () => {
      document.removeEventListener('click', onClick, true);
      document.removeEventListener('submit', onSubmit);
      window.removeEventListener('pageshow', onPageShow);
    };
  }, []);

  return (
    <>
      <div className="nav-progress" data-active={active ? 'true' : 'false'} data-testid="nav-progress" aria-hidden="true">
        <div className="nav-progress-bar" />
      </div>
      <div className="visually-hidden" role="status" aria-live="polite">
        {active ? '正在加载…' : ''}
      </div>
    </>
  );
}

export function NavigationProgress() {
  return (
    <Suspense fallback={null}>
      <Progress />
    </Suspense>
  );
}
