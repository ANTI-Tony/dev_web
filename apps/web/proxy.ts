/**
 * 每个页面请求生成一次性随机数，并据此设置内容安全策略。
 * Next.js 从请求头里的策略读出随机数，自动加到它输出的脚本标签上。
 * 另外把当前请求的地址转给页面（见 lib/header-search.ts）。
 */
import { NextResponse, type NextRequest } from 'next/server';
import { buildCsp, originOf, parseImageHosts } from './lib/csp';
import { CURRENT_URL_HEADER } from './lib/header-search';

export function proxy(request: NextRequest): NextResponse {
  const nonce = Buffer.from(crypto.randomUUID()).toString('base64');
  const storageOrigins = [originOf(process.env.S3_PUBLIC_ENDPOINT), originOf(process.env.S3_ENDPOINT)].filter(
    (origin): origin is string => origin !== null,
  );
  const forwardedProto = request.headers.get('x-forwarded-proto');
  const secure = (forwardedProto ?? request.nextUrl.protocol.replace(':', '')) === 'https';
  const csp = buildCsp({
    nonce,
    dev: process.env.NODE_ENV === 'development',
    secure,
    storageOrigins,
    imageHosts: parseImageHosts(process.env.MARKDOWN_IMAGE_HOSTS),
  });

  const requestHeaders = new Headers(request.headers);
  requestHeaders.set('x-nonce', nonce);
  requestHeaders.set('content-security-policy', csp);
  // 页头的搜索框在服务端渲染时要按当前地址填好，而布局拿不到查询参数。
  requestHeaders.set(CURRENT_URL_HEADER, `${request.nextUrl.pathname}${request.nextUrl.search}`);

  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set('content-security-policy', csp);
  if (secure) response.headers.set('strict-transport-security', 'max-age=63072000; includeSubDomains');
  return response;
}

export const config = {
  matcher: [
    {
      // 接口有自己的响应头；静态资源不需要策略。
      source: '/((?!api/|_next/static|_next/image|favicon.ico|icon.svg|apple-icon.png|robots.txt|sitemap.xml).*)',
      missing: [
        { type: 'header', key: 'next-router-prefetch' },
        { type: 'header', key: 'purpose', value: 'prefetch' },
      ],
    },
  ],
};
