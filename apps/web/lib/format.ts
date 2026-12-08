/** 展示用的格式化：数量、日期与相对时间。 */
import { FORMAT_LABELS, LICENSES, TASK_LABELS, formatBytes } from '@damox/contracts';

export { formatBytes };

const compact = new Intl.NumberFormat('zh-CN', { notation: 'compact', maximumFractionDigits: 1 });
const plain = new Intl.NumberFormat('zh-CN');

export function formatCount(value: number): string {
  return value >= 10_000 ? compact.format(value) : plain.format(value);
}

/** YYYY-MM-DD（UTC）。 */
export function formatDate(iso: string): string {
  return iso.slice(0, 10);
}

/** YYYY-MM-DD HH:mm UTC。 */
export function formatDateTime(iso: string): string {
  return `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC`;
}

export function relativeTime(iso: string, now: Date = new Date()): string {
  const then = Date.parse(iso);
  if (Number.isNaN(then)) return '';
  const seconds = Math.round((now.getTime() - then) / 1000);
  if (seconds < 45) return '刚刚';
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} 分钟前`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} 小时前`;
  const days = Math.round(hours / 24);
  if (days < 30) return `${days} 天前`;
  const months = Math.round(days / 30);
  if (months < 12) return `${months} 个月前`;
  return formatDate(iso);
}

export function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '';
  if (seconds < 60) return `${Math.max(1, Math.round(seconds))} 秒`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} 分钟`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest ? `${hours} 小时 ${rest} 分钟` : `${hours} 小时`;
}

/** 比例（0 到 1）写成百分数，保留一位小数；没有数据时显示破折号。 */
export function formatRate(rate: number | null): string {
  if (rate === null || !Number.isFinite(rate)) return '—';
  const percent = Math.round(Math.min(1, Math.max(0, rate)) * 1000) / 10;
  return `${percent}%`;
}

export function formatPercent(done: number, total: number): string {
  // 总量未知或数值不正常时显示 0%，不把 NaN 显示给人看。
  if (!(total > 0) || !Number.isFinite(done)) return '0%';
  const ratio = Math.min(1, Math.max(0, done / total));
  // 没传完之前不显示 100%。
  const percent = ratio >= 1 ? 100 : Math.min(99, Math.floor(ratio * 100));
  return `${percent}%`;
}

/** 只查表里自己的条目：「constructor」「toString」这类名字不能查到对象原型上去。 */
function lookup<T>(table: Record<string, T>, key: string): T | undefined {
  return Object.prototype.hasOwnProperty.call(table, key) ? table[key] : undefined;
}

export function taskLabel(task: string): string {
  return lookup<{ zh: string }>(TASK_LABELS, task)?.zh ?? task;
}

export function formatLabel(format: string): string {
  return lookup<string>(FORMAT_LABELS, format) ?? format;
}

export function licenseLabel(license: string | null, customName?: string | null): string {
  if (!license) return '未选择';
  if (license === 'other') return customName?.trim() || '其他许可证';
  const info = lookup<{ spdx: string | null; name: string }>(LICENSES, license);
  return info?.spdx ?? info?.name ?? license;
}

export function shortDigest(sha256: string): string {
  return `${sha256.slice(0, 12)}…${sha256.slice(-6)}`;
}
