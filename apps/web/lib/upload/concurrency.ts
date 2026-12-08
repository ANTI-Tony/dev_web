/**
 * 同一个文件同时上传多少个分片。
 *
 * 桌面浏览器默认 4，移动浏览器默认 2；浏览器报告网络较差或用户开了省流量时再往下调。
 * 这里只给出起点：上传过程中如果分片反复失败，引擎还会自己临时减少并发（见 engine.ts）。
 */

export const DESKTOP_PART_CONCURRENCY = 4;
export const MOBILE_PART_CONCURRENCY = 2;

export interface NetworkHints {
  mobile: boolean;
  /** navigator.connection.effectiveType：slow-2g、2g、3g、4g。 */
  effectiveType?: string;
  /** 用户在系统或浏览器里开了省流量。 */
  saveData?: boolean;
  /** 浏览器估计的下行带宽（Mbps）。只有部分浏览器提供，且有上限和取整。 */
  downlinkMbps?: number;
}

export function recommendedPartConcurrency(hints: NetworkHints): number {
  const base = hints.mobile ? MOBILE_PART_CONCURRENCY : DESKTOP_PART_CONCURRENCY;
  const downlink = hints.downlinkMbps !== undefined && hints.downlinkMbps > 0 ? hints.downlinkMbps : null;
  if (hints.saveData) return 1;
  if (hints.effectiveType === 'slow-2g' || hints.effectiveType === '2g') return 1;
  if (downlink !== null && downlink < 1.5) return 1;
  if (hints.effectiveType === '3g') return Math.min(base, 2);
  if (downlink !== null && downlink < 5) return Math.min(base, 2);
  return base;
}

export interface NavigatorLike {
  userAgent?: string;
  platform?: string;
  maxTouchPoints?: number;
  userAgentData?: { mobile?: boolean };
  connection?: { effectiveType?: string; saveData?: boolean; downlink?: number };
}

/** 是不是手机或平板上的浏览器。 */
export function isMobileBrowser(nav: NavigatorLike): boolean {
  if (typeof nav.userAgentData?.mobile === 'boolean' && nav.userAgentData.mobile) return true;
  const agent = nav.userAgent ?? '';
  if (/Android|iPhone|iPad|iPod|Mobile|HarmonyOS/i.test(agent)) return true;
  // iPadOS 的 Safari 默认自称是 Mac，只能靠触摸点数区分。
  return /Mac/i.test(nav.platform ?? agent) && (nav.maxTouchPoints ?? 0) > 1;
}

export function networkHints(nav: NavigatorLike): NetworkHints {
  return {
    mobile: isMobileBrowser(nav),
    effectiveType: nav.connection?.effectiveType,
    saveData: nav.connection?.saveData,
    downlinkMbps: nav.connection?.downlink,
  };
}
