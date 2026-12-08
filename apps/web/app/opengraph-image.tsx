import { shareCard, SHARE_CARD_SIZE } from '@/lib/server/share-card';
import { getBackendPublicUrl } from '@/lib/server/site';

export const alt = 'Damox — small models with verified weights';
export const size = SHARE_CARD_SIZE;
export const contentType = 'image/png';
// 卡片上有站点域名，取自运行时的配置，所以不在构建时生成。
export const dynamic = 'force-dynamic';

/** 全站默认的分享卡。 */
export default function Image() {
  return shareCard({ host: new URL(getBackendPublicUrl()).host });
}
