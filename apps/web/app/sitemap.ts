import type { MetadataRoute } from 'next';
import { anonymousClient, settle } from '@/lib/server/api';
import { getBackendPublicUrl } from '@/lib/server/site';
import { siteIndexable } from '@/lib/site';
import type { RepoPage } from '@/lib/types';
import { repoPath } from '@/lib/urls';

export const dynamic = 'force-dynamic';

/** 一份站点地图最多列这么多仓库；超过之后需要改成分片的站点地图。 */
const MAX_REPOS = 5000;
const PAGE_SIZE = 50;

/** 站点地图：固定页面加上全部公开仓库。站点尚未开放收录时为空。 */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  if (!siteIndexable()) return [];
  const base = getBackendPublicUrl();
  const entries: MetadataRoute.Sitemap = [
    { url: `${base}/explore`, changeFrequency: 'hourly', priority: 1 },
    { url: `${base}/licenses`, changeFrequency: 'monthly', priority: 0.3 },
    { url: `${base}/docs/api`, changeFrequency: 'monthly', priority: 0.3 },
    { url: `${base}/terms`, changeFrequency: 'monthly', priority: 0.2 },
    { url: `${base}/privacy`, changeFrequency: 'monthly', priority: 0.2 },
    { url: `${base}/report`, changeFrequency: 'yearly', priority: 0.1 },
  ];
  const client = anonymousClient();
  let cursor: string | undefined;
  let count = 0;
  while (count < MAX_REPOS) {
    const page = await settle<RepoPage>(
      client.GET('/repos', { params: { query: { sort: 'updated', limit: PAGE_SIZE, cursor } } }),
    );
    if (!page.ok) break;
    for (const repo of page.data.items) {
      entries.push({
        url: `${base}${repoPath(repo.owner.handle, repo.slug)}`,
        lastModified: new Date(repo.updatedAt),
        changeFrequency: 'weekly',
        priority: 0.8,
      });
      count += 1;
    }
    if (!page.data.nextCursor) break;
    cursor = page.data.nextCursor;
  }
  return entries;
}
