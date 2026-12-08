/**
 * 对象备份：把通过校验的权重复制到另一个桶（另一套凭证），并能从那里恢复。
 *
 * 规格的要求是「独立权限的对象备份」，并且恢复演练要覆盖同一时间点的 manifest 和实际权重。这里的做法：
 * - 内容的对象键是随机生成、从不覆盖的，所以备份是只增的：每份内容复制一次，复制时重算 SHA-256，
 *   与数据库里记录的摘要一致才写进备份桶。主桶里的内容已经坏了的，不会进备份，而是报出来。
 * - 主桶里的对象被回收之后，备份里的副本再留一段时间（BACKUP_RETENTION_DAYS）。数据库按时间点恢复到
 *   这段时间里的任何一刻，那一刻的清单引用的权重都还在备份里。加急清除的内容不等保留期，下一轮就清掉。
 * - 备份桶里的对象键 = 备份前缀 + 主桶里的对象键，恢复就是原样复制回去。
 *
 * 备份凭证只应当出现在执行备份的地方（worker 或运维用的机器）。网页函数拿不到它，也不执行这里的任何东西。
 */
import { createHash } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { sql } from 'kysely';
import {
  FLAG_BACKUP_STATE,
  S3ObjectStore,
  getFlag,
  isNoSuchKey,
  requireStore,
  setFlag,
  type AppContext,
  type BackupStateFlag,
  type ObjectStore,
} from '@damox/api';
import { MIB } from '@damox/contracts';
import { sendAlertThrottled } from './alerts';
import { Interrupted, PermanentError, type JobDefinition } from './handlers/types';

/** 不超过这个大小的对象一次写入；更大的分片写入，每片这么大（内存里同时只有一片）。 */
const DEFAULT_PART_BYTES = 32 * MIB;
/** S3 协议一个对象最多 10000 片；留一点余量。 */
const MAX_PARTS = 9000;
/** 读取对象时这么久没有新数据就断开重连。 */
const STALL_MS = 60_000;
/** 同一时间只让一轮备份在跑：这一轮的「占用」多久不更新就视为已经停了。 */
const LEASE_SECONDS = 15 * 60;
const FLAG_BACKUP_LEASE = 'backup_lease';
const PROBLEM_SAMPLES = 20;
/** 核对「没有记上的副本」时往回多看这么久：容忍执行回收的进程与执行备份的进程之间的时钟偏差。 */
const SWEEP_OVERLAP_MS = 10 * 60_000;

export type CopyOutcome = 'copied' | 'source_missing' | 'size_mismatch' | 'digest_mismatch';

export interface BackupProblem {
  blobId: string;
  objectKey: string;
  problem: 'source_missing' | 'size_mismatch' | 'digest_mismatch' | 'missing_in_backup' | 'copy_failed' | 'manifest_mismatch';
  detail?: string;
}

/** 打开备份桶。没有配置时报错：调用方应当先看 ctx.config.backup。 */
export function openBackupStore(ctx: AppContext): ObjectStore {
  const config = ctx.config.backup;
  if (!config) {
    throw new PermanentError('没有配置备份桶（BACKUP_S3_ENDPOINT、BACKUP_S3_BUCKET、BACKUP_S3_ACCESS_KEY_ID、BACKUP_S3_SECRET_ACCESS_KEY）');
  }
  // 一次请求可能要传完一整片，超时放宽。
  return new S3ObjectStore(config, { timeoutMs: 10 * 60_000 });
}

class SizeChanged extends Error {}

/**
 * 从头到尾读一个对象。连接中断时从断点续读（Range）；连续几次毫无进展才放弃。
 * 调用方已经确认过对象的大小是 sizeBytes。
 */
export async function* readObject(
  store: ObjectStore,
  key: string,
  sizeBytes: number,
  signal?: AbortSignal,
): AsyncGenerator<Uint8Array, void, void> {
  let offset = 0;
  let fruitless = 0;
  let lastError: unknown = null;
  while (offset < sizeBytes) {
    if (signal?.aborted) throw new Interrupted();
    const startedAt = offset;
    let reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
    let watchdog: NodeJS.Timeout | null = null;
    let finished = false;
    try {
      const object = await store.getObject(key, offset === 0 ? undefined : { start: offset, end: sizeBytes - 1 });
      // 续读必须拿到 206；拿到 200 说明服务端忽略了 Range，从头给了整个对象，不能接在后面。
      if (offset > 0 && object.status !== 206) throw new Error(`续读对象时期望 206，实际 ${object.status}`);
      reader = object.body.getReader();
      const active = reader;
      let lastProgress = Date.now();
      watchdog = setInterval(() => {
        if (Date.now() - lastProgress > STALL_MS || signal?.aborted) {
          void active.cancel(new Error('读取停滞')).catch(() => undefined);
        }
      }, 2_000);
      for (;;) {
        const { done, value } = await reader.read();
        if (done) {
          finished = true;
          break;
        }
        if (signal?.aborted) throw new Interrupted();
        if (offset + value.length > sizeBytes) throw new SizeChanged();
        offset += value.length;
        lastProgress = Date.now();
        yield value;
      }
    } catch (error) {
      if (error instanceof SizeChanged || isNoSuchKey(error) || error instanceof Interrupted) throw error;
      lastError = error;
    } finally {
      if (watchdog) clearInterval(watchdog);
      // 没读完就离开（出错，或者调用方不再要了）：把连接关掉，不留半开的流。
      if (reader && !finished) void reader.cancel().catch(() => undefined);
    }
    if (signal?.aborted) throw new Interrupted();
    if (offset >= sizeBytes) return;
    fruitless = offset > startedAt ? 0 : fruitless + 1;
    if (fruitless >= 4) {
      throw lastError instanceof Error ? lastError : new Error(`对象只读到 ${offset} 字节，少于记录的 ${sizeBytes} 字节`);
    }
    await sleep(Math.min(5_000, 300 * 2 ** fruitless));
  }
}

/**
 * 把一个对象从一个桶复制到另一个桶，边读边算 SHA-256，摘要与预期一致才让目标对象出现。
 * 摘要不一致、大小不符或者源对象不存在时不写目标，返回原因。
 */
export async function copyVerified(input: {
  from: ObjectStore;
  to: ObjectStore;
  fromKey: string;
  toKey: string;
  sizeBytes: number;
  sha256: string;
  signal?: AbortSignal;
  partSizeBytes?: number;
}): Promise<CopyOutcome> {
  const { from, to, fromKey, toKey, sizeBytes, sha256, signal } = input;
  const head = await from.headObject(fromKey);
  if (!head) return 'source_missing';
  if (head.sizeBytes !== sizeBytes) return 'size_mismatch';

  const partSize = Math.max(input.partSizeBytes ?? DEFAULT_PART_BYTES, Math.ceil(sizeBytes / MAX_PARTS / MIB) * MIB);
  const hash = createHash('sha256');
  try {
    if (sizeBytes <= partSize) {
      const buffer = new Uint8Array(sizeBytes);
      let offset = 0;
      for await (const chunk of readObject(from, fromKey, sizeBytes, signal)) {
        buffer.set(chunk, offset);
        offset += chunk.length;
        hash.update(chunk);
      }
      if (hash.digest('hex') !== sha256) return 'digest_mismatch';
      await to.putObject(toKey, buffer);
      return 'copied';
    }

    const uploadId = await to.createMultipartUpload(toKey);
    try {
      const parts: Array<{ partNumber: number; etag: string }> = [];
      const buffer = new Uint8Array(partSize);
      let filled = 0;
      const flush = async () => {
        const partNumber = parts.length + 1;
        parts.push({ partNumber, etag: await to.uploadPart(toKey, uploadId, partNumber, buffer.subarray(0, filled)) });
        filled = 0;
      };
      for await (const chunk of readObject(from, fromKey, sizeBytes, signal)) {
        hash.update(chunk);
        let position = 0;
        while (position < chunk.length) {
          const take = Math.min(chunk.length - position, partSize - filled);
          buffer.set(chunk.subarray(position, position + take), filled);
          filled += take;
          position += take;
          if (filled === partSize) await flush();
        }
      }
      if (filled > 0) await flush();
      if (hash.digest('hex') !== sha256) {
        await to.abortMultipartUpload(toKey, uploadId).catch(() => undefined);
        return 'digest_mismatch';
      }
      await to.completeMultipartUpload(toKey, uploadId, parts);
      return 'copied';
    } catch (error) {
      await to.abortMultipartUpload(toKey, uploadId).catch(() => undefined);
      throw error;
    }
  } catch (error) {
    if (error instanceof SizeChanged) return 'size_mismatch';
    if (isNoSuchKey(error)) return 'source_missing';
    throw error;
  }
}

/** 读出整个对象并算 SHA-256（不落盘、不占内存）。 */
export async function digestOf(store: ObjectStore, key: string, sizeBytes: number, signal?: AbortSignal): Promise<string> {
  const hash = createHash('sha256');
  for await (const chunk of readObject(store, key, sizeBytes, signal)) hash.update(chunk);
  return hash.digest('hex');
}

/** 列出桶里某个前缀下的全部对象。 */
export async function* listAll(
  store: ObjectStore,
  prefix: string,
): AsyncGenerator<{ key: string; sizeBytes: number; lastModified: Date }, void, void> {
  let cursor: string | undefined;
  do {
    const page = await store.listObjects({ prefix: prefix || undefined, cursor });
    yield* page.objects;
    cursor = page.nextCursor ?? undefined;
  } while (cursor);
}

const errorText = (error: unknown) => (error instanceof Error ? `${error.name}: ${error.message}` : String(error));

function note(problems: BackupProblem[], problem: BackupProblem): void {
  if (problems.length < PROBLEM_SAMPLES) problems.push(problem);
}

// ---------------------------------------------------------------------------
// 备份
// ---------------------------------------------------------------------------

export interface BackupOptions {
  /** 备份桶；不给时按配置打开。测试用它换成带故障的替身。 */
  backup?: ObjectStore;
  signal?: AbortSignal;
  /** 这一轮最多处理多少份内容。 */
  limit?: number;
  partSizeBytes?: number;
}

export interface BackupRunResult {
  /** 另一轮备份正在进行，这一轮什么都没做。 */
  skipped: boolean;
  examined: number;
  copied: number;
  copiedBytes: number;
  /** 备份桶里已经有、只是数据库里还没记上的。 */
  alreadyThere: number;
  /** 主桶里的内容有问题、因而没有进备份的：对象不在、大小不符、摘要不符。 */
  sourceMissing: number;
  sizeMismatch: number;
  digestMismatch: number;
  /** 复制过程出错（网络、备份桶不可用），下一轮重试。 */
  failed: number;
  /** 保留期已过（或加急清除）而从备份桶里清掉的副本。 */
  pruned: number;
  prunedBytes: number;
  /** 这一轮结束时还没有备份的内容。 */
  pending: number;
  pendingBytes: number;
  /** 被要求停下，没有处理完。 */
  stoppedEarly: boolean;
  /** 问题的样本，最多 20 条。 */
  problems: BackupProblem[];
}

/** 占用「备份进行中」的标记。返回 false 表示另一轮还在跑。 */
async function claimLease(ctx: AppContext, owner: string): Promise<boolean> {
  const now = ctx.now();
  const since = new Date(now.getTime() - LEASE_SECONDS * 1000);
  const claimed = await sql<{ key: string }>`
    INSERT INTO system_flags (key, value, updated_at)
    VALUES (${FLAG_BACKUP_LEASE}, ${JSON.stringify({ owner })}::jsonb, ${now})
    ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
    WHERE system_flags.updated_at <= ${since} OR system_flags.value->>'owner' = ${owner}
    RETURNING key
  `.execute(ctx.db);
  return claimed.rows.length > 0;
}

async function releaseLease(ctx: AppContext, owner: string): Promise<void> {
  await sql`DELETE FROM system_flags WHERE key = ${FLAG_BACKUP_LEASE} AND value->>'owner' = ${owner}`.execute(ctx.db);
}

const pendingFilter = sql`
  backed_up_at IS NULL AND deleted_at IS NULL AND deleting_at IS NULL
  AND verification_state = 'verified' AND purge_expedited = false
`;

async function pendingTotals(ctx: AppContext): Promise<{ count: number; bytes: number }> {
  const row = await sql<{ n: number; bytes: number }>`
    SELECT count(*) AS n, coalesce(sum(size_bytes), 0) AS bytes FROM blobs WHERE ${pendingFilter}
  `.execute(ctx.db);
  return { count: Number(row.rows[0]?.n ?? 0), bytes: Number(row.rows[0]?.bytes ?? 0) };
}

/**
 * 已经回收、数据库却没有记上副本的内容：去备份桶里按对象键看一眼。
 *
 * 复制和记账不在一个事务里，所以副本可能存在而数据库不知道：复制完、还没来得及记账进程就停了；
 * 或者数据库被恢复到了副本产生之前的时间点。内容还在的时候这不要紧（下一轮发现副本已经在，补记即可），
 * 但内容随后被回收的话，按记账做的清理就找不到这份副本了，它会一直留在备份桶里。这里把这个口子补上：
 * 加急清除的，副本立即删掉；普通回收的，把副本补记上，之后照常按保留期清理。
 *
 * since 之后回收的才看（每份内容只在它被回收之后的那一轮看一次）。全部看完返回 true。
 */
async function sweepUntrackedCopies(
  ctx: AppContext,
  backup: ObjectStore,
  since: Date | null,
  result: BackupRunResult,
  signal: AbortSignal | undefined,
): Promise<boolean> {
  let complete = true;
  let after: string | null = null;
  for (;;) {
    const page: Array<{ id: string; object_key: string; purge_expedited: boolean }> = (
      await sql<{ id: string; object_key: string; purge_expedited: boolean }>`
        SELECT id, object_key, purge_expedited FROM blobs
        WHERE deleted_at IS NOT NULL AND backed_up_at IS NULL
          ${since ? sql`AND deleted_at >= ${since}` : sql``}
          ${after ? sql`AND id > ${after}::uuid` : sql``}
        ORDER BY id
        LIMIT 500
      `.execute(ctx.db)
    ).rows;
    if (page.length === 0) return complete;
    for (const blob of page) {
      after = blob.id;
      if (signal?.aborted) {
        result.stoppedEarly = true;
        return false;
      }
      try {
        const key = backup.objectKey(blob.object_key);
        const copy = await backup.headObject(key);
        if (!copy) continue;
        if (blob.purge_expedited) {
          await backup.deleteObject(key);
          result.pruned += 1;
          result.prunedBytes += copy.sizeBytes;
        } else {
          await ctx.db.updateTable('blobs').set({ backed_up_at: ctx.now() }).where('id', '=', blob.id).execute();
          result.alreadyThere += 1;
        }
      } catch (error) {
        complete = false;
        result.failed += 1;
        note(result.problems, { blobId: blob.id, objectKey: blob.object_key, problem: 'copy_failed', detail: `核对副本失败：${errorText(error)}` });
      }
    }
  }
}

/**
 * 一轮备份：把还没有备份的内容复制到备份桶，再清掉保留期已过的副本。
 * 可以随时中断、随时重跑：每份内容复制成功后单独记账。
 */
export async function runBackup(ctx: AppContext, options: BackupOptions = {}): Promise<BackupRunResult> {
  const store = requireStore(ctx);
  const backup = options.backup ?? openBackupStore(ctx);
  const retentionDays = ctx.config.backup?.retentionDays ?? 35;
  const result: BackupRunResult = {
    skipped: false,
    examined: 0,
    copied: 0,
    copiedBytes: 0,
    alreadyThere: 0,
    sourceMissing: 0,
    sizeMismatch: 0,
    digestMismatch: 0,
    failed: 0,
    pruned: 0,
    prunedBytes: 0,
    pending: 0,
    pendingBytes: 0,
    stoppedEarly: false,
    problems: [],
  };

  const owner = `backup-${process.pid}-${Math.random().toString(36).slice(2, 10)}`;
  if (!(await claimLease(ctx, owner))) {
    result.skipped = true;
    return result;
  }
  // 复制一个大文件可能要很久：定时续上占用，别的执行者才不会以为这一轮已经停了。
  const beat = setInterval(() => void claimLease(ctx, owner).catch(() => undefined), (LEASE_SECONDS * 1000) / 3);

  try {
    const startedAt = ctx.now();
    const previous = await getFlag<BackupStateFlag>(ctx.db, FLAG_BACKUP_STATE);
    const sweptMs = previous?.sweptThrough ? Date.parse(previous.sweptThrough) : Number.NaN;
    const sweepSince = Number.isFinite(sweptMs) ? new Date(sweptMs - SWEEP_OVERLAP_MS) : null;
    let sweptThrough = previous?.sweptThrough;
    const limit = options.limit ?? Number.MAX_SAFE_INTEGER;
    // 内容编号按生成时间递增，所以按编号翻页就是按先后顺序；处理不了的那几份不会被反复取到。
    let after: string | null = null;
    let consecutiveFailures = 0;
    let lastFailure: unknown = null;

    scan: for (;;) {
      const page: Array<{ id: string; object_key: string; size_bytes: number; sha256: string }> = (
        await sql<{ id: string; object_key: string; size_bytes: number; sha256: string }>`
          SELECT id, object_key, size_bytes, sha256 FROM blobs
          WHERE ${pendingFilter}
            ${after ? sql`AND id > ${after}::uuid` : sql``}
          ORDER BY id
          LIMIT 200
        `.execute(ctx.db)
      ).rows;
      if (page.length === 0) break;

      for (const blob of page) {
        after = blob.id;
        if (options.signal?.aborted || result.examined >= limit) {
          result.stoppedEarly = Boolean(options.signal?.aborted);
          break scan;
        }
        result.examined += 1;
        const target = backup.objectKey(blob.object_key);
        const sizeBytes = Number(blob.size_bytes);
        try {
          const existing = await backup.headObject(target);
          let outcome: CopyOutcome | 'already_there';
          if (existing && existing.sizeBytes === sizeBytes) {
            outcome = 'already_there';
          } else {
            outcome = await copyVerified({
              from: store,
              to: backup,
              fromKey: blob.object_key,
              toKey: target,
              sizeBytes,
              sha256: blob.sha256,
              signal: options.signal,
              partSizeBytes: options.partSizeBytes,
            });
          }
          consecutiveFailures = 0;
          if (outcome === 'copied' || outcome === 'already_there') {
            await ctx.db.updateTable('blobs').set({ backed_up_at: ctx.now() }).where('id', '=', blob.id).execute();
            if (outcome === 'copied') {
              result.copied += 1;
              result.copiedBytes += sizeBytes;
            } else {
              result.alreadyThere += 1;
            }
            continue;
          }
          // 主桶里的内容有问题。先排除一种正常情况：复制期间它刚好被回收了。
          const current = await ctx.db.selectFrom('blobs').select(['deleted_at', 'deleting_at']).where('id', '=', blob.id).executeTakeFirst();
          if (!current || current.deleted_at !== null || current.deleting_at !== null) continue;
          if (outcome === 'source_missing') result.sourceMissing += 1;
          else if (outcome === 'size_mismatch') result.sizeMismatch += 1;
          else result.digestMismatch += 1;
          note(result.problems, { blobId: blob.id, objectKey: blob.object_key, problem: outcome });
        } catch (error) {
          if (error instanceof Interrupted || options.signal?.aborted) {
            result.stoppedEarly = true;
            break scan;
          }
          result.failed += 1;
          consecutiveFailures += 1;
          lastFailure = error;
          note(result.problems, { blobId: blob.id, objectKey: blob.object_key, problem: 'copy_failed', detail: errorText(error) });
          ctx.log.warn('备份一份内容时出错，下一轮重试', { blobId: blob.id, error });
          // 接连失败多半是备份桶或网络本身的问题：不再往下试，让这一轮按失败处理。
          if (consecutiveFailures >= 5) break scan;
        }
      }
    }

    // 清理：对象已经从主桶回收、保留期也过了的副本；加急清除的不等保留期。
    if (!result.stoppedEarly && consecutiveFailures < 5) {
      // 先把没有记上的副本补记或删掉，下面按记账做的清理才不会漏。全部核对完才把「核对到的时间」往前推。
      if (await sweepUntrackedCopies(ctx, backup, sweepSince, result, options.signal)) sweptThrough = startedAt.toISOString();
    }
    if (!result.stoppedEarly && consecutiveFailures < 5) {
      const cutoff = new Date(ctx.now().getTime() - retentionDays * 24 * 3600_000);
      const expired = await ctx.db
        .selectFrom('blobs')
        .select(['id', 'object_key', 'size_bytes'])
        .where('backed_up_at', 'is not', null)
        .where('deleted_at', 'is not', null)
        .where((eb) => eb.or([eb('purge_expedited', '=', true), eb('deleted_at', '<', cutoff)]))
        .orderBy('deleted_at')
        .limit(1000)
        .execute();
      for (const blob of expired) {
        if (options.signal?.aborted) {
          result.stoppedEarly = true;
          break;
        }
        try {
          await backup.deleteObject(backup.objectKey(blob.object_key));
          await ctx.db.updateTable('blobs').set({ backed_up_at: null }).where('id', '=', blob.id).execute();
          result.pruned += 1;
          result.prunedBytes += Number(blob.size_bytes);
        } catch (error) {
          result.failed += 1;
          lastFailure = error;
          note(result.problems, { blobId: blob.id, objectKey: blob.object_key, problem: 'copy_failed', detail: `清理副本失败：${errorText(error)}` });
        }
      }
    }

    const pending = await pendingTotals(ctx);
    result.pending = pending.count;
    result.pendingBytes = pending.bytes;
    const damaged = result.sourceMissing + result.sizeMismatch + result.digestMismatch;
    const state: BackupStateFlag = {
      at: ctx.now().toISOString(),
      copied: result.copied,
      copiedBytes: result.copiedBytes,
      pruned: result.pruned,
      failed: result.failed,
      damaged,
      pending: result.pending,
      stoppedEarly: result.stoppedEarly,
      ...(sweptThrough ? { sweptThrough } : {}),
    };
    await setFlag(ctx.db, FLAG_BACKUP_STATE, state, ctx.now());

    if (damaged > 0) {
      await sendAlertThrottled(ctx, 'backup.source_damaged', 6 * 3600, {
        kind: 'backup.source_damaged',
        severity: 'critical',
        title: `备份时发现主桶里有 ${damaged} 份内容不在、大小不符或摘要不符，它们没有进备份`,
        details: {
          sourceMissing: result.sourceMissing,
          sizeMismatch: result.sizeMismatch,
          digestMismatch: result.digestMismatch,
          samples: result.problems.filter((item) => item.problem !== 'copy_failed').slice(0, 5),
        },
      }).catch((error) => ctx.log.error('备份告警发送失败', { error }));
    }
    if (consecutiveFailures >= 5) {
      throw new Error(`连续 ${consecutiveFailures} 份内容备份失败，这一轮中止：${errorText(lastFailure)}`);
    }
    return result;
  } finally {
    clearInterval(beat);
    await releaseLease(ctx, owner).catch(() => undefined);
  }
}

export const backupBlobsJob: JobDefinition = {
  run: async (ctx, _payload, tools) => {
    if (!ctx.config.backup) throw new PermanentError('这个执行者没有配置备份桶，不能执行备份任务');
    return { ...(await runBackup(ctx, { signal: tools.signal })) };
  },
};

// ---------------------------------------------------------------------------
// 概况、校验（恢复演练）、恢复、清理来历不明的对象
// ---------------------------------------------------------------------------

export interface BackupStatus {
  configured: boolean;
  lastRun: BackupStateFlag | null;
  /** 应当有备份、还没有的。 */
  pending: { count: number; bytes: number };
  /** 备份桶里有副本的（数据库的记录）。 */
  backedUp: { count: number; bytes: number };
  /** 其中对象已经从主桶回收、副本还在保留期内的。 */
  retained: { count: number; bytes: number };
  /** 其中已经标了加急清除、副本还没有清掉的：下一轮备份会清。应当很快回到 0。 */
  awaitingPurge: { count: number; bytes: number };
  /** 列出备份桶之后的对照；没有配置备份或没有要求列出时为 null。 */
  bucket: {
    objects: number;
    bytes: number;
    /** 数据库记着有副本、桶里却没有或大小不对的。 */
    missing: number;
    /** 桶里有、数据库里没有任何内容对应的（数据库按时间点恢复之后会出现）。 */
    unknown: { count: number; bytes: number; samples: string[] };
  } | null;
}

export async function backupStatus(ctx: AppContext, options: { backup?: ObjectStore; list?: boolean } = {}): Promise<BackupStatus> {
  const totals = await sql<{ kind: string; n: number; bytes: number }>`
    SELECT 'backedUp' AS kind, count(*) AS n, coalesce(sum(size_bytes), 0) AS bytes FROM blobs WHERE backed_up_at IS NOT NULL
    UNION ALL
    SELECT 'retained', count(*), coalesce(sum(size_bytes), 0) FROM blobs
      WHERE backed_up_at IS NOT NULL AND deleted_at IS NOT NULL AND purge_expedited = false
    UNION ALL
    SELECT 'awaitingPurge', count(*), coalesce(sum(size_bytes), 0) FROM blobs WHERE backed_up_at IS NOT NULL AND purge_expedited = true
  `.execute(ctx.db);
  const pick = (kind: string) => {
    const row = totals.rows.find((item) => item.kind === kind);
    return { count: Number(row?.n ?? 0), bytes: Number(row?.bytes ?? 0) };
  };
  const lastRun = await ctx.db.selectFrom('system_flags').select('value').where('key', '=', FLAG_BACKUP_STATE).executeTakeFirst();
  const status: BackupStatus = {
    configured: ctx.config.backup !== null || options.backup !== undefined,
    lastRun: (lastRun?.value as BackupStateFlag | undefined) ?? null,
    pending: await pendingTotals(ctx),
    backedUp: pick('backedUp'),
    retained: pick('retained'),
    awaitingPurge: pick('awaitingPurge'),
    bucket: null,
  };
  if (!options.list || !status.configured) return status;

  const backup = options.backup ?? openBackupStore(ctx);
  const prefix = backup.objectKey('');
  const expected = new Map<string, number>();
  const known = new Set<string>();
  for (const row of await ctx.db.selectFrom('blobs').select(['object_key', 'size_bytes', 'backed_up_at']).execute()) {
    known.add(row.object_key);
    if (row.backed_up_at !== null) expected.set(row.object_key, Number(row.size_bytes));
  }
  const bucket = { objects: 0, bytes: 0, missing: 0, unknown: { count: 0, bytes: 0, samples: [] as string[] } };
  for await (const object of listAll(backup, prefix)) {
    bucket.objects += 1;
    bucket.bytes += object.sizeBytes;
    const key = object.key.slice(prefix.length);
    if (expected.get(key) === object.sizeBytes) expected.delete(key);
    if (!known.has(key)) {
      bucket.unknown.count += 1;
      bucket.unknown.bytes += object.sizeBytes;
      if (bucket.unknown.samples.length < PROBLEM_SAMPLES) bucket.unknown.samples.push(object.key);
    }
  }
  bucket.missing = expected.size;
  status.bucket = bucket;
  return status;
}

export interface VerifyOptions {
  backup?: ObjectStore;
  /** 把备份里的对象读出来重算 SHA-256。不给时只核对在不在、大小对不对。 */
  deep?: boolean;
  /** 深度校验时只抽这么多份（随机）；不给就是全部。 */
  sample?: number;
  signal?: AbortSignal;
}

export interface VerifyResult {
  ok: boolean;
  /** 数据库里这一刻应当能下载到的内容。 */
  blobs: number;
  bytes: number;
  missingInBackup: number;
  sizeMismatch: number;
  digestChecked: number;
  digestMismatch: number;
  /** 已发布版本的清单：清单里每个文件的摘要和大小，都要和它指向的内容一致。 */
  manifestReleases: number;
  manifestFiles: number;
  manifestMismatch: number;
  problems: BackupProblem[];
}

/**
 * 恢复演练用：以当前连接的数据库为准，核对备份桶里是不是有它引用的每一份权重。
 *
 * 做按时间点恢复演练时，把 DATABASE_URL 指向恢复出来的那份数据库再执行：数据库是那个时间点的清单，
 * 这里核对的就是「同一时间点的清单 + 实际权重」。带 --deep 时逐个读出备份里的对象重算 SHA-256。
 */
export async function verifyBackup(ctx: AppContext, options: VerifyOptions = {}): Promise<VerifyResult> {
  const backup = options.backup ?? openBackupStore(ctx);
  const prefix = backup.objectKey('');
  const result: VerifyResult = {
    ok: true,
    blobs: 0,
    bytes: 0,
    missingInBackup: 0,
    sizeMismatch: 0,
    digestChecked: 0,
    digestMismatch: 0,
    manifestReleases: 0,
    manifestFiles: 0,
    manifestMismatch: 0,
    problems: [],
  };

  const inBackup = new Map<string, number>();
  for await (const object of listAll(backup, prefix)) inBackup.set(object.key.slice(prefix.length), object.sizeBytes);

  // 仍被某个版本引用的内容，加上还在回收期里的：这一刻恢复之后它们都应当拿得到。
  const blobs = await ctx.db
    .selectFrom('blobs')
    .select(['id', 'object_key', 'size_bytes', 'sha256'])
    .where('deleted_at', 'is', null)
    .where('verification_state', '=', 'verified')
    .where('purge_expedited', '=', false)
    .orderBy('created_at')
    .execute();
  const present: typeof blobs = [];
  for (const blob of blobs) {
    result.blobs += 1;
    result.bytes += Number(blob.size_bytes);
    const size = inBackup.get(blob.object_key);
    if (size === undefined) {
      result.missingInBackup += 1;
      note(result.problems, { blobId: blob.id, objectKey: blob.object_key, problem: 'missing_in_backup' });
    } else if (size !== Number(blob.size_bytes)) {
      result.sizeMismatch += 1;
      note(result.problems, { blobId: blob.id, objectKey: blob.object_key, problem: 'size_mismatch', detail: `备份里是 ${size} 字节` });
    } else {
      present.push(blob);
    }
  }

  if (options.deep) {
    let chosen = present;
    if (options.sample !== undefined && options.sample < present.length) {
      // 洗牌后取前 N 个。
      chosen = [...present];
      for (let i = chosen.length - 1; i > 0; i -= 1) {
        const j = Math.floor(Math.random() * (i + 1));
        [chosen[i], chosen[j]] = [chosen[j]!, chosen[i]!];
      }
      chosen = chosen.slice(0, Math.max(0, options.sample));
    }
    for (const blob of chosen) {
      if (options.signal?.aborted) throw new Interrupted();
      const digest = await digestOf(backup, backup.objectKey(blob.object_key), Number(blob.size_bytes), options.signal);
      result.digestChecked += 1;
      if (digest !== blob.sha256) {
        result.digestMismatch += 1;
        note(result.problems, { blobId: blob.id, objectKey: blob.object_key, problem: 'digest_mismatch', detail: `备份里的摘要是 ${digest}` });
      }
    }
  }

  // 清单与内容的对应：发布后清单不再变化，它写着的摘要必须就是它指向的那份内容的摘要。
  const manifests = await ctx.db
    .selectFrom('releases')
    .select(['id', 'manifest'])
    .where('state', '=', 'published')
    .where('manifest', 'is not', null)
    .execute();
  const fileRows = await ctx.db
    .selectFrom('release_files as f')
    .innerJoin('blobs as b', 'b.id', 'f.blob_id')
    .select(['f.id', 'f.release_id', 'b.id as blob_id', 'b.object_key', 'b.sha256', 'b.size_bytes'])
    .execute();
  const byFile = new Map(fileRows.map((row) => [row.id, row]));
  for (const release of manifests) {
    result.manifestReleases += 1;
    for (const file of release.manifest?.files ?? []) {
      result.manifestFiles += 1;
      const row = byFile.get(file.id);
      if (!row || row.release_id !== release.id || row.sha256 !== file.sha256 || Number(row.size_bytes) !== file.sizeBytes) {
        result.manifestMismatch += 1;
        note(result.problems, {
          blobId: row?.blob_id ?? '',
          objectKey: row?.object_key ?? '',
          problem: 'manifest_mismatch',
          detail: `版本 ${release.id} 的清单里 ${file.path} 没有对应的内容，或摘要、大小与内容不一致`,
        });
      }
    }
  }

  result.ok = result.missingInBackup + result.sizeMismatch + result.digestMismatch + result.manifestMismatch === 0;
  return result;
}

export interface RestoreOptions {
  backup?: ObjectStore;
  /** 主桶；不给时按配置另开一个超时更宽的客户端（要往里写整片的数据）。 */
  primary?: ObjectStore;
  /** 只报告要恢复什么，不写主桶。 */
  dryRun?: boolean;
  /** 只处理这些内容；不给就是数据库里全部应当存在的内容。 */
  blobIds?: string[];
  signal?: AbortSignal;
  partSizeBytes?: number;
}

export interface RestoreResult {
  dryRun: boolean;
  examined: number;
  /** 主桶里本来就在、大小也对的。 */
  intact: number;
  /** 从备份复制回主桶的（演习模式下是「将要复制的」）。 */
  restored: number;
  restoredBytes: number;
  /** 上面这些内容的样本，最多 20 条：恢复之前可以对照着看它们属于哪些版本。 */
  restoredSamples: Array<{ blobId: string; objectKey: string; sizeBytes: number }>;
  /** 主桶里没有，备份里也没有（或备份里的内容摘要不符）：恢复不了。 */
  unrecoverable: number;
  problems: BackupProblem[];
}

/**
 * 从备份恢复：数据库说应当存在、主桶里却没有（或大小不对）的对象，从备份桶复制回去。
 * 复制时重算 SHA-256，与数据库里的摘要一致才写回主桶。
 */
export async function restoreFromBackup(ctx: AppContext, options: RestoreOptions = {}): Promise<RestoreResult> {
  const store =
    options.primary ??
    (ctx.config.storage
      ? new S3ObjectStore(ctx.config.storage, {
          timeoutMs: 10 * 60_000,
          onOperation: (operation) => ctx.storageOps.record(operation),
        })
      : requireStore(ctx));
  const backup = options.backup ?? openBackupStore(ctx);
  const result: RestoreResult = {
    dryRun: options.dryRun ?? false,
    examined: 0,
    intact: 0,
    restored: 0,
    restoredBytes: 0,
    restoredSamples: [],
    unrecoverable: 0,
    problems: [],
  };
  if (options.blobIds && options.blobIds.length === 0) return result;

  let query = ctx.db
    .selectFrom('blobs')
    .select(['id', 'object_key', 'size_bytes', 'sha256'])
    .where('deleted_at', 'is', null)
    .where('verification_state', '=', 'verified')
    .where('purge_expedited', '=', false);
  if (options.blobIds) query = query.where('id', 'in', options.blobIds);
  const blobs = await query.orderBy('created_at').execute();

  for (const blob of blobs) {
    if (options.signal?.aborted) throw new Interrupted();
    result.examined += 1;
    const sizeBytes = Number(blob.size_bytes);
    const head = await store.headObject(blob.object_key);
    if (head && head.sizeBytes === sizeBytes) {
      result.intact += 1;
      continue;
    }
    const source = backup.objectKey(blob.object_key);
    let outcome: CopyOutcome;
    if (options.dryRun) {
      const copy = await backup.headObject(source);
      outcome = !copy ? 'source_missing' : copy.sizeBytes !== sizeBytes ? 'size_mismatch' : 'copied';
    } else {
      outcome = await copyVerified({
        from: backup,
        to: store,
        fromKey: source,
        toKey: blob.object_key,
        sizeBytes,
        sha256: blob.sha256,
        signal: options.signal,
        partSizeBytes: options.partSizeBytes,
      });
    }
    if (outcome === 'copied') {
      result.restored += 1;
      result.restoredBytes += sizeBytes;
      if (result.restoredSamples.length < PROBLEM_SAMPLES) {
        result.restoredSamples.push({ blobId: blob.id, objectKey: blob.object_key, sizeBytes });
      }
      // 回收到一半时做的恢复：对象回来了，回收的中间标记也撤掉。
      if (!options.dryRun) {
        await ctx.db.updateTable('blobs').set({ deleting_at: null, backed_up_at: ctx.now() }).where('id', '=', blob.id).execute();
      }
    } else {
      result.unrecoverable += 1;
      note(result.problems, {
        blobId: blob.id,
        objectKey: blob.object_key,
        problem: outcome === 'source_missing' ? 'missing_in_backup' : outcome,
        detail: outcome === 'source_missing' ? '备份里没有这份内容' : '备份里的内容与数据库记录的大小或摘要不符',
      });
    }
  }
  return result;
}

export interface PruneUnknownResult {
  dryRun: boolean;
  examined: number;
  unknown: number;
  deleted: number;
  deletedBytes: number;
  /** 来历不明、但还不够旧，这次没有动的。 */
  kept: number;
}

/**
 * 清掉备份桶里数据库不认识的对象。它们只在数据库被恢复到更早的时间点之后出现：
 * 那之后才上传的内容，数据库里已经没有记录，备份里的副本却还在。只删足够旧的。
 */
export async function pruneUnknown(
  ctx: AppContext,
  options: { backup?: ObjectStore; olderThanDays: number; dryRun?: boolean },
): Promise<PruneUnknownResult> {
  const backup = options.backup ?? openBackupStore(ctx);
  const prefix = backup.objectKey('');
  const cutoff = ctx.now().getTime() - options.olderThanDays * 24 * 3600_000;
  const known = new Set((await ctx.db.selectFrom('blobs').select('object_key').execute()).map((row) => row.object_key));
  const result: PruneUnknownResult = { dryRun: options.dryRun ?? false, examined: 0, unknown: 0, deleted: 0, deletedBytes: 0, kept: 0 };
  for await (const object of listAll(backup, prefix)) {
    result.examined += 1;
    if (known.has(object.key.slice(prefix.length))) continue;
    result.unknown += 1;
    if (object.lastModified.getTime() > cutoff) {
      result.kept += 1;
      continue;
    }
    if (!options.dryRun) await backup.deleteObject(object.key);
    result.deleted += 1;
    result.deletedBytes += object.sizeBytes;
  }
  return result;
}
