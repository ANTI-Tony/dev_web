import type { MetadataRoute } from 'next';
import { getBackendPublicUrl } from '@/lib/server/site';
import { siteIndexable } from '@/lib/site';

export const dynamic = 'force-dynamic';

/**
 * 真实端到端链路验收通过、SITE_INDEXABLE 打开之前，整站不让搜索引擎抓取。
 * 打开之后也不抓取接口、账号页、管理页和草稿。
 */
export default function robots(): MetadataRoute.Robots {
  if (!siteIndexable()) return { rules: { userAgent: '*', disallow: '/' } };
  return {
    rules: {
      userAgent: '*',
      allow: '/',
      disallow: ['/api/', '/admin', '/settings', '/new', '/stars', '/login', '/welcome', '/*/draft', '/*/settings', '/healthz'],
    },
    sitemap: `${getBackendPublicUrl()}/sitemap.xml`,
  };
}
