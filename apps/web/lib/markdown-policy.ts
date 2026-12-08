/**
 * 发布者写的 Markdown 里，哪些链接可以点、哪些图片可以加载。
 * 纯判断，不依赖页面；渲染在 components/markdown.tsx。
 */

/**
 * 链接只保留 http、https、mailto 和页内锚点，其余（javascript:、data:、相对路径等）一律不作为链接。
 * 返回的是解析后的规范地址：检查的和最后写进页面的是同一个值。
 */
export function safeLink(href: string | undefined): string | null {
  if (!href) return null;
  if (href.startsWith('#')) return href;
  try {
    const url = new URL(href);
    return url.protocol === 'https:' || url.protocol === 'http:' || url.protocol === 'mailto:' ? url.href : null;
  } catch {
    return null;
  }
}

/**
 * 外链图片只有来源在允许名单里才加载。名单里的写法是 example.com 或 *.example.com（见 parseImageHosts）。
 * 只接受 HTTPS、默认端口、不带账号密码的地址：内容安全策略只放行这样的来源，
 * 其余的即使放进页面也会被浏览器拦下，留下一个裂开的图标。
 */
export function imageAllowed(src: string | undefined, hosts: readonly string[]): boolean {
  if (!src) return false;
  try {
    const url = new URL(src);
    if (url.protocol !== 'https:') return false;
    if (url.port !== '' || url.username !== '' || url.password !== '') return false;
    const host = url.hostname.toLowerCase();
    return hosts.some((allowed) =>
      allowed.startsWith('*.') ? host.endsWith(allowed.slice(1)) && host.length > allowed.length - 1 : host === allowed,
    );
  } catch {
    return false;
  }
}
