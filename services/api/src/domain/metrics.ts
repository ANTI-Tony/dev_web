/**
 * 运行计数：接口请求数与服务端错误数、浏览器上报的分片上传次数与失败次数。
 *
 * 计数先在进程里按 5 分钟一格累加，再写进 metric_counters。写入有最小间隔：
 * 请求密集时十几秒才写一次，请求稀疏时每次都写。进程在两次写入之间消失时，这十几秒的计数会丢，
 * 成功和失败丢得一样多，不影响比例。
 */
import { sql } from 'kysely';
import type { Db } from '../db/connection';

export type MetricName = 'api.requests' | 'api.server_errors' | 'parts.attempts' | 'parts.failures';

export const METRIC_NAMES: readonly MetricName[] = ['api.requests', 'api.server_errors', 'parts.attempts', 'parts.failures'];

/** 一格的长度。 */
export const METRIC_BUCKET_SECONDS = 300;
/** 两次写入之间至少隔这么久。 */
export const METRIC_FLUSH_INTERVAL_MS = 10_000;

/** 这个时刻落在哪一格（格子的起点，UTC）。 */
export function metricBucket(at: Date): Date {
  const size = METRIC_BUCKET_SECONDS * 1000;
  return new Date(Math.floor(at.getTime() / size) * size);
}

/**
 * 这些 5xx 是功能被主动停用或还没有接入时的固定答复，不是出了故障，不计入服务端错误：
 * 否则预算触顶暂停上传的那段时间，错误率会一直很高。
 */
const DELIBERATE_UNAVAILABLE = new Set(['uploads_paused']);

export function isServerError(status: number, code: string | undefined): boolean {
  if (status < 500) return false;
  if (code && (DELIBERATE_UNAVAILABLE.has(code) || code.endsWith('_not_configured'))) return false;
  return true;
}

export class MetricsRecorder {
  /** 键是「格子起点的毫秒数 + 名字」：晚写入的计数仍然记在事情发生的那一格里。 */
  private readonly counts = new Map<string, { bucket: number; name: MetricName; hits: number }>();
  private lastFlushAt = Number.NEGATIVE_INFINITY;
  private flushing: Promise<void> | null = null;

  add(name: MetricName, at: Date, times = 1): void {
    if (!Number.isFinite(times) || times <= 0) return;
    this.bump(metricBucket(at).getTime(), name, Math.floor(times));
  }

  private bump(bucket: number, name: MetricName, hits: number): void {
    const key = `${bucket}:${name}`;
    const entry = this.counts.get(key);
    if (entry) entry.hits += hits;
    else this.counts.set(key, { bucket, name, hits });
  }

  get size(): number {
    return this.counts.size;
  }

  /** 还没有写入数据库的计数，按名字合计。 */
  snapshot(): Partial<Record<MetricName, number>> {
    const totals: Partial<Record<MetricName, number>> = {};
    for (const { name, hits } of this.counts.values()) totals[name] = (totals[name] ?? 0) + hits;
    return totals;
  }

  /**
   * 把累计的计数写进数据库。距上次写入不到最小间隔时先攒着（force 时立即写）。
   * 写入失败时计数留在进程里，下次再写：数据库短暂不可用期间的错误不会被漏记。
   */
  async flush(db: Db, now: Date, options: { force?: boolean } = {}): Promise<boolean> {
    if (this.counts.size === 0) return false;
    if (!options.force && now.getTime() - this.lastFlushAt < METRIC_FLUSH_INTERVAL_MS) return false;
    if (this.flushing) {
      await this.flushing.catch(() => undefined);
      if (this.counts.size === 0) return false;
    }
    const entries = [...this.counts.values()];
    this.counts.clear();
    this.lastFlushAt = now.getTime();
    // 包成异步函数：组装语句时就抛出的错误也走下面的恢复，不会把计数丢掉。
    const write = (async () => {
      await db
        .insertInto('metric_counters')
        .values(entries.map(({ bucket, name, hits }) => ({ bucket_start: new Date(bucket), name, hits })))
        .onConflict((oc) =>
          oc.columns(['bucket_start', 'name']).doUpdateSet({ hits: sql<number>`metric_counters.hits + excluded.hits` }),
        )
        .execute();
    })();
    this.flushing = write;
    try {
      await write;
      return true;
    } catch (error) {
      for (const { bucket, name, hits } of entries) this.bump(bucket, name, hits);
      throw error;
    } finally {
      this.flushing = null;
    }
  }
}

export type MetricTotals = Record<MetricName, number>;

/** since 所在的那一格起，到现在为止的合计。 */
export async function readMetricTotals(db: Db, since: Date): Promise<MetricTotals> {
  const rows = await db
    .selectFrom('metric_counters')
    .select((eb) => ['name', eb.fn.sum<number>('hits').as('hits')])
    .where('bucket_start', '>=', metricBucket(since))
    .groupBy('name')
    .execute();
  const totals = Object.fromEntries(METRIC_NAMES.map((name) => [name, 0])) as MetricTotals;
  for (const row of rows) {
    if ((METRIC_NAMES as readonly string[]).includes(row.name)) totals[row.name as MetricName] = Number(row.hits);
  }
  return totals;
}

/** 比例，保留四位小数；分母为 0 时没有意义，返回 null。 */
export function ratio(part: number, whole: number): number | null {
  if (whole <= 0) return null;
  return Math.round((Math.min(part, whole) / whole) * 10_000) / 10_000;
}
