/**
 * 上传会话的状态机。
 *
 *   uploading ──complete──▶ completing ──对象已合并──▶ verifying ──校验通过──▶ verified
 *       │                      │                         │
 *       ├─ 中止 ─▶ aborted      └─ 找不到对象 ─▶ failed     └─ 校验不过 ─▶ failed
 *       └─ 过期 ─▶ expired
 *
 * 每一步都可以重放：状态迁移在事务里完成并带状态前置条件，对象存储的调用放在事务之外，
 * 调用丢失响应或进程中途退出后，再次执行会先查对象和既有结果，再决定下一步。
 * API 的处理函数与后台任务共用这里的函数。
 */
import { partSizeFor, type UploadSession, type UploadedPart } from '@damox/contracts';
import { requireStore, type AppContext } from '../context';
import { inTransaction, isUniqueViolation, type DbOrTx } from '../db/connection';
import type { BlobInspection, UploadRow } from '../db/schema';
import { AppError, errors } from '../lib/errors';
import { newId } from '../lib/ids';
import { isNoSuchUpload, type StoredPart } from '../storage/s3';
import { audit } from './audit';
import { emit } from './outbox';
import { lockQuota, settleReservation } from './quota';
import { iso } from './repos';

export function presentUpload(
  upload: UploadRow,
  parts: { uploadedParts: UploadedPart[]; nextPartsCursor: string | null } = { uploadedParts: [], nextPartsCursor: null },
): UploadSession {
  return {
    id: upload.id,
    releaseId: upload.release_id,
    fileId: upload.release_file_id ?? upload.id,
    path: upload.path,
    sizeBytes: upload.declared_size_bytes,
    partSizeBytes: upload.part_size_bytes,
    partCount: upload.part_count,
    status: upload.state,
    expiresAt: iso(upload.expires_at),
    declaredSha256: upload.declared_sha256,
    uploadedParts: parts.uploadedParts,
    nextPartsCursor: parts.nextPartsCursor,
    failure: upload.failure_code !== null ? { code: upload.failure_code, message: upload.failure_message ?? '' } : null,
  };
}

async function lockUpload(tx: DbOrTx, uploadId: string): Promise<UploadRow | undefined> {
  return tx.selectFrom('uploads').selectAll().where('id', '=', uploadId).forUpdate().executeTakeFirst();
}

/** 把会话标记为失败，并让对应的文件条目显示失败原因。在事务里调用。 */
async function failUploadTx(
  tx: DbOrTx,
  now: Date,
  upload: UploadRow,
  failure: { code: string; message: string; fileState?: 'failed' | 'quarantined' },
): Promise<void> {
  await tx
    .updateTable('uploads')
    .set({ state: 'failed', failure_code: failure.code, failure_message: failure.message, updated_at: now })
    .where('id', '=', upload.id)
    .execute();
  if (upload.release_file_id) {
    await tx
      .updateTable('release_files')
      .set({
        state: failure.fileState ?? 'failed',
        failure_code: failure.code,
        failure_message: failure.message,
        updated_at: now,
      })
      .where('id', '=', upload.release_file_id)
      .where('state', 'in', ['uploading', 'verifying'])
      .execute();
  }
  await emit(tx, now, 'upload.cleanup', { uploadId: upload.id });
}

// ---------------------------------------------------------------------------
// 完成：复核分片 → 合并对象 → 进入校验
// ---------------------------------------------------------------------------

export interface PartProblems {
  missing: number[];
  wrongSize: Array<{ partNumber: number; expectedBytes: number; actualBytes: number }>;
  etagMismatch: number[];
}

/** 以对象存储上实际存在的分片为准，核对编号、大小与总量。 */
export function checkParts(
  upload: Pick<UploadRow, 'declared_size_bytes' | 'part_size_bytes' | 'part_count'>,
  stored: StoredPart[],
  claimed?: Array<{ partNumber: number; etag: string }>,
): PartProblems {
  const problems: PartProblems = { missing: [], wrongSize: [], etagMismatch: [] };
  const byNumber = new Map(stored.map((part) => [part.partNumber, part]));
  for (let partNumber = 1; partNumber <= upload.part_count; partNumber += 1) {
    const part = byNumber.get(partNumber);
    if (!part) {
      problems.missing.push(partNumber);
      continue;
    }
    const expectedBytes = partSizeFor(upload.declared_size_bytes, upload.part_size_bytes, partNumber);
    if (part.sizeBytes !== expectedBytes) {
      problems.wrongSize.push({ partNumber, expectedBytes, actualBytes: part.sizeBytes });
    }
  }
  if (claimed) {
    const normalize = (etag: string) => etag.replace(/^W\//, '').replace(/"/g, '');
    for (const claim of claimed) {
      const part = byNumber.get(claim.partNumber);
      if (part && normalize(part.etag) !== normalize(claim.etag)) problems.etagMismatch.push(claim.partNumber);
    }
  }
  return problems;
}

export function hasPartProblems(problems: PartProblems): boolean {
  return problems.missing.length > 0 || problems.wrongSize.length > 0 || problems.etagMismatch.length > 0;
}

export type CompletingResult =
  | { kind: 'verifying'; upload: UploadRow }
  | { kind: 'parts_invalid'; upload: UploadRow; problems: PartProblems }
  | { kind: 'failed'; upload: UploadRow }
  | { kind: 'unchanged'; upload: UploadRow };

/**
 * 处理处于 completing 的会话：核对分片、合并对象并转入校验。
 *
 * 可以安全地重复执行。上一次执行如果已经合并了对象但没能写回数据库，
 * 这一次会发现分片上传不存在，转而查看对象本身，再把状态补上。
 */
export async function finishCompleting(
  ctx: AppContext,
  uploadId: string,
  claimedParts?: Array<{ partNumber: number; etag: string }>,
): Promise<CompletingResult> {
  const store = requireStore(ctx);
  const current = await ctx.db.selectFrom('uploads').selectAll().where('id', '=', uploadId).executeTakeFirst();
  if (!current) throw errors.notFound();
  if (current.state !== 'completing') return { kind: 'unchanged', upload: current };

  let parts: StoredPart[] | null = null;
  let merged = false;
  try {
    parts = await store.listAllParts(current.object_key, current.provider_upload_id);
  } catch (error) {
    if (!isNoSuchUpload(error)) throw error;
  }

  if (parts !== null) {
    // 片号只签发 1..part_count；范围之外的分片不属于这个文件，合并时不带上，存储侧会随之丢弃。
    parts = parts.filter((part) => part.partNumber >= 1 && part.partNumber <= current.part_count);
    const problems = checkParts(current, parts, claimedParts);
    if (hasPartProblems(problems)) {
      // 回到上传中：客户端补传缺失或不符的分片后可以再次完成。
      const upload = await inTransaction(ctx.db, async (tx) => {
        const locked = await lockUpload(tx, uploadId);
        if (!locked || locked.state !== 'completing') return locked ?? current;
        return tx
          .updateTable('uploads')
          .set({ state: 'uploading', updated_at: ctx.now() })
          .where('id', '=', uploadId)
          .returningAll()
          .executeTakeFirstOrThrow();
      });
      return { kind: 'parts_invalid', upload, problems };
    }
    try {
      await store.completeMultipartUpload(
        current.object_key,
        current.provider_upload_id,
        parts.map((part) => ({ partNumber: part.partNumber, etag: part.etag })),
      );
      merged = true;
    } catch (error) {
      if (!isNoSuchUpload(error)) throw error;
    }
  }

  if (!merged) {
    // 分片上传已经不存在：要么之前合并成功了，要么被中止或过期清理了。以对象为准。
    const head = await store.headObject(current.object_key);
    if (!head || head.sizeBytes !== current.declared_size_bytes) {
      const upload = await inTransaction(ctx.db, async (tx) => {
        const locked = await lockUpload(tx, uploadId);
        if (!locked || locked.state !== 'completing') return locked ?? current;
        const failure = {
          code: 'upload_lost',
          message: '对象存储上找不到这次上传的内容，可能已被清理。请删除这个文件后重新上传。',
        };
        await failUploadTx(tx, ctx.now(), locked, failure);
        return { ...locked, state: 'failed' as const, failure_code: failure.code, failure_message: failure.message };
      });
      ctx.hooks.onWorkEnqueued?.();
      return { kind: upload.state === 'failed' ? 'failed' : 'unchanged', upload };
    }
  }

  const upload = await inTransaction(ctx.db, async (tx) => {
    const now = ctx.now();
    const locked = await lockUpload(tx, uploadId);
    if (!locked) throw errors.notFound();
    if (locked.state !== 'completing') return locked;
    if (parts !== null && parts.length > 0) {
      await tx
        .insertInto('upload_parts')
        .values(
          parts.map((part) => ({
            upload_id: uploadId,
            part_number: part.partNumber,
            etag: part.etag,
            size_bytes: part.sizeBytes,
            confirmed_at: now,
          })),
        )
        .onConflict((oc) =>
          oc.columns(['upload_id', 'part_number']).doUpdateSet((eb) => ({
            etag: eb.ref('excluded.etag'),
            size_bytes: eb.ref('excluded.size_bytes'),
            confirmed_at: eb.ref('excluded.confirmed_at'),
          })),
        )
        .execute();
    }
    if (locked.release_file_id) {
      await tx
        .updateTable('release_files')
        .set({ state: 'verifying', updated_at: now })
        .where('id', '=', locked.release_file_id)
        .where('state', '=', 'uploading')
        .execute();
    }
    await emit(tx, now, 'upload.completed', { uploadId, sizeBytes: locked.declared_size_bytes });
    return tx
      .updateTable('uploads')
      .set({ state: 'verifying', actual_bytes: locked.declared_size_bytes, completed_at: now, updated_at: now })
      .where('id', '=', uploadId)
      .returningAll()
      .executeTakeFirstOrThrow();
  });
  ctx.hooks.onWorkEnqueued?.();
  return { kind: upload.state === 'verifying' ? 'verifying' : 'unchanged', upload };
}

// ---------------------------------------------------------------------------
// 校验结果归集
// ---------------------------------------------------------------------------

export type VerificationOutcome =
  | { ok: true; sha256: string; sizeBytes: number; inspection: BlobInspection }
  | {
      ok: false;
      /** failed：内容破损或与声明不符。quarantined：内容可疑，隔离并留下审计记录。 */
      kind: 'failed' | 'quarantined';
      code: string;
      message: string;
      sha256?: string;
      sizeBytes?: number;
    };

export type FinalizeResult = 'ready' | 'deduplicated' | 'failed' | 'quarantined' | 'skipped';

async function finalizeOnce(ctx: AppContext, uploadId: string, outcome: VerificationOutcome): Promise<FinalizeResult> {
  return inTransaction(ctx.db, async (tx) => {
    const now = ctx.now();
    const upload = await lockUpload(tx, uploadId);
    if (!upload || upload.state !== 'verifying') return 'skipped';

    const file = upload.release_file_id
      ? await tx
          .selectFrom('release_files')
          .select(['id', 'state'])
          .where('id', '=', upload.release_file_id)
          .forUpdate()
          .executeTakeFirst()
      : undefined;
    const release = await tx.selectFrom('releases').select('state').where('id', '=', upload.release_id).executeTakeFirst();
    if (!file || !release || release.state !== 'draft') {
      // 校验期间文件条目或草稿被删除了：这份内容没有归属，按中止处理。
      await tx.updateTable('uploads').set({ state: 'aborted', updated_at: now }).where('id', '=', uploadId).execute();
      await emit(tx, now, 'upload.cleanup', { uploadId });
      return 'skipped';
    }

    // 与声明不符同样是失败：服务端只认自己算出来的结果。
    let result = outcome;
    if (result.ok && result.sizeBytes !== upload.declared_size_bytes) {
      result = {
        ok: false,
        kind: 'failed',
        code: 'size_mismatch',
        message: `文件实际大小是 ${result.sizeBytes} 字节，与声明的 ${upload.declared_size_bytes} 字节不一致。`,
      };
    }
    if (result.ok && upload.declared_sha256 !== null && result.sha256 !== upload.declared_sha256) {
      result = {
        ok: false,
        kind: 'failed',
        code: 'sha256_mismatch',
        message: '服务端计算的 SHA-256 与上传时声明的不一致，文件可能在传输中损坏。请删除后重新上传。',
        sha256: result.sha256,
      };
    }

    if (!result.ok) {
      await failUploadTx(tx, now, upload, { code: result.code, message: result.message, fileState: result.kind });
      if (result.kind === 'quarantined') {
        await audit(tx, now, {
          actorId: null,
          actorKind: 'system',
          action: 'file.quarantine',
          objectType: 'file',
          objectId: file.id,
          reason: result.message,
          metadata: {
            uploadId,
            repoId: upload.repo_id,
            ownerId: upload.owner_id,
            path: upload.path,
            code: result.code,
            sha256: result.sha256 ?? null,
          },
        });
      }
      return result.kind;
    }

    await lockQuota(tx, upload.owner_id);
    const existing = await tx
      .selectFrom('blobs')
      .select('id')
      .where('repo_id', '=', upload.repo_id)
      .where('sha256', '=', result.sha256)
      .where('size_bytes', '=', result.sizeBytes)
      .where('verification_state', '=', 'verified')
      .where('orphaned_at', 'is', null)
      .where('deleted_at', 'is', null)
      .forUpdate()
      .executeTakeFirst();

    let blobId: string;
    let deduplicated = false;
    if (existing) {
      // 仓库里已有相同内容：引用已有的那一份，刚传上来的对象是多余的，交给清理任务删除。
      blobId = existing.id;
      deduplicated = true;
      await settleReservation(tx, now, uploadId, { kind: 'release' }, '内容与仓库内已有文件相同，复用');
      await emit(tx, now, 'upload.cleanup', { uploadId });
    } else {
      blobId = newId(now.getTime());
      await tx
        .insertInto('blobs')
        .values({
          id: blobId,
          repo_id: upload.repo_id,
          owner_id: upload.owner_id,
          object_key: upload.object_key,
          size_bytes: result.sizeBytes,
          sha256: result.sha256,
          format: upload.format,
          inspection: JSON.stringify(result.inspection),
          created_at: now,
        })
        .execute();
      await settleReservation(tx, now, uploadId, { kind: 'commit', usedBytes: result.sizeBytes }, '校验通过');
    }

    await tx
      .updateTable('release_files')
      .set({
        state: 'ready',
        blob_id: blobId,
        sha256: result.sha256,
        failure_code: null,
        failure_message: null,
        updated_at: now,
      })
      .where('id', '=', file.id)
      .execute();
    await tx
      .updateTable('uploads')
      .set({ state: 'verified', actual_bytes: result.sizeBytes, verified_at: now, updated_at: now })
      .where('id', '=', uploadId)
      .execute();
    return deduplicated ? 'deduplicated' : 'ready';
  });
}

/**
 * 写入校验结果：通过则登记为已验证内容并把预留归集为实际用量，不通过则标记失败并安排清理。
 * 重复调用只有第一次生效。
 */
export async function finalizeVerification(
  ctx: AppContext,
  uploadId: string,
  outcome: VerificationOutcome,
): Promise<FinalizeResult> {
  try {
    return await finalizeOnce(ctx, uploadId, outcome);
  } catch (error) {
    // 同一仓库里两份相同的内容同时通过校验：后到的一方重来一次，会走到复用分支。
    if (isUniqueViolation(error, 'blobs_repo_hash_key')) return finalizeOnce(ctx, uploadId, outcome);
    throw error;
  }
}

// ---------------------------------------------------------------------------
// 中止、过期与清理
// ---------------------------------------------------------------------------

const ABORTABLE: ReadonlyArray<UploadRow['state']> = ['uploading', 'completing', 'verifying'];

/**
 * 在事务里结束一批进行中的会话（删除文件条目、删除草稿、下架、销号时使用）。
 * 对象的清除和预留的释放交给 cleanupUpload。
 */
export async function abortUploadsTx(
  tx: DbOrTx,
  now: Date,
  filter: { releaseId?: string; fileId?: string; repoId?: string; ownerId?: string },
): Promise<string[]> {
  let query = tx
    .updateTable('uploads')
    .set({ state: 'aborted', updated_at: now })
    .where('state', 'in', [...ABORTABLE]);
  if (filter.releaseId) query = query.where('release_id', '=', filter.releaseId);
  if (filter.fileId) query = query.where('release_file_id', '=', filter.fileId);
  if (filter.repoId) query = query.where('repo_id', '=', filter.repoId);
  if (filter.ownerId) query = query.where('owner_id', '=', filter.ownerId);
  if (!filter.releaseId && !filter.fileId && !filter.repoId && !filter.ownerId) {
    throw new Error('abortUploadsTx 需要至少一个筛选条件');
  }
  const rows = await query.returning('id').execute();
  for (const row of rows) await emit(tx, now, 'upload.cleanup', { uploadId: row.id });
  return rows.map((row) => row.id);
}

export type CleanupResult = 'cleaned' | 'already_clean' | 'not_applicable';

/**
 * 清除一个已结束会话留在对象存储上的内容（未完成的分片，或已合并但没有成为正式内容的对象），
 * 然后释放它预留的配额。
 *
 * 配额在对象确实清除之后才释放，所以账面上的预留始终不小于实际占用。
 * 已经成为正式内容（blobs 里有记录）的对象永远不会在这里被删除。
 */
export async function cleanupUpload(ctx: AppContext, uploadId: string): Promise<CleanupResult> {
  const store = requireStore(ctx);
  const upload = await ctx.db.selectFrom('uploads').selectAll().where('id', '=', uploadId).executeTakeFirst();
  if (!upload) return 'not_applicable';
  if (ABORTABLE.includes(upload.state)) return 'not_applicable';
  if (upload.object_removed_at !== null) return 'already_clean';

  const owned = await ctx.db.selectFrom('blobs').select('id').where('object_key', '=', upload.object_key).executeTakeFirst();
  if (owned) return 'not_applicable';

  await store.abortMultipartUpload(upload.object_key, upload.provider_upload_id);
  await store.deleteObject(upload.object_key);

  return inTransaction(ctx.db, async (tx) => {
    const now = ctx.now();
    const locked = await lockUpload(tx, uploadId);
    if (!locked || locked.object_removed_at !== null) return 'already_clean';
    // 清除期间它不可能变成正式内容：只有 verifying 状态能产生 blob，而上面已经排除了进行中的状态。
    await lockQuota(tx, locked.owner_id);
    await settleReservation(tx, now, uploadId, { kind: 'release' }, `会话结束（${locked.state}）`);
    await tx.updateTable('uploads').set({ object_removed_at: now, updated_at: now }).where('id', '=', uploadId).execute();
    return 'cleaned';
  });
}

/** 把超过期限的上传会话标记为过期。返回处理了多少个。 */
export async function expireUploads(ctx: AppContext, limit = 100): Promise<number> {
  const now = ctx.now();
  const due = await ctx.db
    .selectFrom('uploads')
    .select('id')
    .where('state', '=', 'uploading')
    .where('expires_at', '<', now)
    .orderBy('expires_at')
    .limit(limit)
    .execute();
  let expired = 0;
  for (const { id } of due) {
    const changed = await inTransaction(ctx.db, async (tx) => {
      const upload = await lockUpload(tx, id);
      if (!upload || upload.state !== 'uploading' || upload.expires_at >= ctx.now()) return false;
      const stamp = ctx.now();
      await tx
        .updateTable('uploads')
        .set({
          state: 'expired',
          failure_code: 'upload_expired',
          failure_message: '上传会话超过期限，已自动中止。',
          updated_at: stamp,
        })
        .where('id', '=', id)
        .execute();
      if (upload.release_file_id) {
        await tx
          .updateTable('release_files')
          .set({
            state: 'failed',
            failure_code: 'upload_expired',
            failure_message: '上传会话超过期限，已自动中止。请删除这个文件后重新上传。',
            updated_at: stamp,
          })
          .where('id', '=', upload.release_file_id)
          .where('state', '=', 'uploading')
          .execute();
      }
      await emit(tx, stamp, 'upload.cleanup', { uploadId: id });
      return true;
    });
    if (changed) expired += 1;
  }
  return expired;
}

export function partsInvalidError(problems: PartProblems): AppError {
  const fragments: string[] = [];
  if (problems.missing.length > 0) fragments.push(`缺少 ${problems.missing.length} 个分片`);
  if (problems.wrongSize.length > 0) fragments.push(`${problems.wrongSize.length} 个分片大小不符`);
  if (problems.etagMismatch.length > 0) fragments.push(`${problems.etagMismatch.length} 个分片与本地记录不一致`);
  return errors.invalid('parts_incomplete', `文件还没有传完整：${fragments.join('，')}。补传后再次完成即可。`, {
    details: {
      missing: problems.missing.slice(0, 1000),
      wrongSize: problems.wrongSize.slice(0, 1000),
      etagMismatch: problems.etagMismatch.slice(0, 1000),
    },
  });
}
