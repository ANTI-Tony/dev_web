/** 站点的对外地址：永久链接、分享卡和站点地图都以它为准。 */
import { getBackend, upstreamUrl } from './backend';

export function getBackendPublicUrl(): string {
  const explicit = process.env.PUBLIC_BASE_URL?.trim().replace(/\/+$/, '');
  if (explicit) return explicit;
  if (upstreamUrl()) {
    const host = process.env.VERCEL_PROJECT_PRODUCTION_URL ?? process.env.VERCEL_URL;
    return host ? `https://${host}` : 'http://localhost:3000';
  }
  try {
    return getBackend().ctx.config.publicBaseUrl;
  } catch {
    return 'http://localhost:3000';
  }
}
