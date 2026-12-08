/** 服务条款与隐私说明里引用的实际数值：限额、有效期与保留期限，全部取自运行配置，避免文字与行为不一致。 */
import { DEFAULT_LIMITS } from '@damox/contracts';
import { RETENTION_DAYS } from '@damox/jobs';
import { getMeta } from './api';
import { getBackend, upstreamUrl } from './backend';

export interface PolicyFacts {
  maxFileBytes: number;
  maxReleaseBytes: number;
  accountBytes: number;
  maxFilesPerRelease: number;
  uploadSessionHours: number;
  downloadUrlMinutes: number;
  sessionDays: number;
  blobGraceDays: number;
  retention: typeof RETENTION_DAYS;
}

export async function getPolicyFacts(): Promise<PolicyFacts> {
  const meta = await getMeta();
  let sessionDays = 30;
  let blobGraceDays = 7;
  if (!upstreamUrl()) {
    try {
      const { config } = getBackend().ctx;
      sessionDays = Math.round(config.auth.sessionTtlSeconds / 86_400);
      blobGraceDays = Math.round(config.limits.blobGcGraceSeconds / 86_400);
    } catch {
      // 读不到运行配置时使用默认值。
    }
  }
  return {
    maxFileBytes: meta?.limits.maxFileBytes ?? DEFAULT_LIMITS.maxFileBytes,
    maxReleaseBytes: meta?.limits.maxReleaseBytes ?? DEFAULT_LIMITS.maxReleaseBytes,
    accountBytes: meta?.limits.accountBytes ?? DEFAULT_LIMITS.accountBytes,
    maxFilesPerRelease: meta?.limits.maxFilesPerRelease ?? DEFAULT_LIMITS.maxFilesPerRelease,
    uploadSessionHours: Math.round((meta?.limits.uploadSessionTtlSeconds ?? 24 * 3600) / 3600),
    downloadUrlMinutes: Math.max(1, Math.round((meta?.limits.downloadUrlTtlSeconds ?? 300) / 60)),
    sessionDays,
    blobGraceDays,
    retention: RETENTION_DAYS,
  };
}
