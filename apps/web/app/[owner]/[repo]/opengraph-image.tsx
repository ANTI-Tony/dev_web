import { FORMAT_LABELS, LICENSES, TASK_LABELS, formatBytes } from '@damox/contracts';
import { anonymousClient, settle } from '@/lib/server/api';
import { decodeSegment } from '@/lib/server/loaders';
import { shareCard, SHARE_CARD_SIZE } from '@/lib/server/share-card';
import { getBackendPublicUrl } from '@/lib/server/site';
import type { RepoDetail } from '@/lib/types';

export const alt = 'Model repository on Damox';
export const size = SHARE_CARD_SIZE;
export const contentType = 'image/png';
export const dynamic = 'force-dynamic';

/**
 * 仓库的分享卡：用户名/仓库名、任务、格式、许可证、最新版本与大小。
 * 一律按未登录访客的身份读取，所以草稿和被下架的仓库只会得到全站默认的卡片。
 */
export default async function Image({ params }: { params: Promise<{ owner: string; repo: string }> }) {
  const raw = await params;
  const host = new URL(getBackendPublicUrl()).host;
  const result = await settle<RepoDetail>(
    anonymousClient().GET('/repos/{owner}/{slug}', {
      params: { path: { owner: decodeSegment(raw.owner), slug: decodeSegment(raw.repo) } },
    }),
  );
  if (!result.ok) return shareCard({ host });
  const repo = result.data;
  const license = repo.license ? (LICENSES[repo.license].spdx ?? 'Custom license') : null;
  return shareCard({
    host,
    owner: repo.owner.handle,
    name: repo.name,
    summary: repo.summary,
    chips: [
      TASK_LABELS[repo.task].en,
      ...repo.formats.map((format) => FORMAT_LABELS[format]),
      ...(license ? [license] : []),
      ...(repo.latestVersion ? [repo.latestVersion] : []),
      ...(repo.totalSizeBytes > 0 ? [formatBytes(repo.totalSizeBytes)] : []),
    ],
  });
}
