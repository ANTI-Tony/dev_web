/**
 * 分片直传协议的服务端部分。
 *
 * 1. 创建：校验写权限、规范路径与大小，在同一事务里预留配额，返回会话。
 * 2. 签名：按批签发短时有效的分片地址，只能写这个对象、这次会话的指定片号，且长度固定。
 * 3. 浏览器直接把字节 PUT 到对象存储，文件流不经过本服务。
 * 4. 完成：以对象存储上实际存在的分片为准复核后合并，转入异步校验（202）。
 * 5. 中止：清除已传分片并释放预留。
 */
import { sql } from 'kysely';
import {
  SUPPORTED_FORMATS_HINT,
  detectFileFormat,
  formatBytes,
  isWeightFormat,
  normalizeFilePath,
  partCountFor,
  partSizeFor,
  type CreateUploadResponse,
  type SignPartsResponse,
} from '@damox/contracts';
import { requireStore, type AppContext } from '../context';
import { inTransaction, isUniqueViolation } from '../db/connection';
import type { UploadRow } from '../db/schema';
import { uploadsPaused } from '../domain/flags';
import { lockRelease } from '../domain/lifecycle';
import { emit } from '../domain/outbox';
import { applyQuota, lockQuota } from '../domain/quota';
import { findRelease, presentFile, selectFiles } from '../domain/releases';
import { assertCanPublish, assertRepoOwner, findRepoById, iso } from '../domain/repos';
import { cleanupUpload, finishCompleting, partsInvalidError, presentUpload } from '../domain/uploads';
import { beginIdempotent, findReplay, finishIdempotent, idempotencyFor, rateLimit } from '../http/guards';
import { Reply, type Handlers } from '../http/router';
import type { AuthUser } from '../http/session';
import { randomToken } from '../lib/crypto';
import { AppError, errors } from '../lib/errors';
import { newId } from '../lib/ids';
import { isNoSuchUpload } from '../storage/s3';

/** 取到会话并确认是本人的；别人的会话按不存在处理。 */
async function loadOwnUpload(ctx: AppContext, uploadId: string, user: AuthUser): Promise<UploadRow> {
  const upload = await ctx.db.selectFrom('uploads').selectAll().where('id', '=', uploadId).executeTakeFirst();
  if (!upload || (upload.owner_id !== user.id && user.role !== 'admin')) throw errors.notFound();
  return upload;
}

function assertUploadOwner(upload: UploadRow, user: AuthUser): void {
  if (upload.owner_id !== user.id) throw errors.forbidden('只有上传者本人可以操作这个上传会话。');
}

export const uploadHandlers = {
  createUpload: async ({ ctx, user, params, body, idempotencyKey }) => {
    assertCanPublish(user);
    const store = requireStore(ctx);
    const { limits } = ctx.config;

    const normalized = normalizeFilePath(body.path);
    if (!normalized.ok) {
      throw errors.invalid(normalized.code, normalized.message, {
        issues: [{ path: 'path', code: normalized.code, message: normalized.message }],
      });
    }
    const format = detectFileFormat(normalized.path);
    if (!format) {
      const message = `不支持这种文件：${normalized.baseName}。${SUPPORTED_FORMATS_HINT}`;
      throw errors.invalid('unsupported_format', message, {
        issues: [{ path: 'path', code: 'unsupported_format', message }],
      });
    }
    if (!isWeightFormat(format) && format !== 'onnx-data' && body.sizeBytes > limits.maxAuxFileBytes) {
      throw errors.tooLarge(
        'file_too_large',
        `配套的 JSON 与文本文件单个不能超过 ${formatBytes(limits.maxAuxFileBytes)}。`,
        { limitBytes: limits.maxAuxFileBytes, sizeBytes: body.sizeBytes },
      );
    }

    const idem = idempotencyFor(idempotencyKey, user.id, `createUpload:${params.id}`, body);
    const early = await findReplay(ctx.db, idem);
    if (early) return early as Reply<never>;

    const release = await findRelease(ctx.db, params.id);
    if (!release) throw errors.notFound();
    const repo = assertRepoOwner(await findRepoById(ctx.db, release.repo_id), user);
    if (release.state !== 'draft') {
      throw errors.conflict('not_draft', '这个版本已经发布，不能再添加文件。要更新内容请新建一个版本。');
    }
    if (repo.state !== 'active') throw errors.conflict('repo_taken_down', '仓库处于下架状态，暂时不能上传。');

    await rateLimit(ctx, `upload-create:${user.id}`, ctx.config.rateLimits.uploadCreatePerHour, 3600);
    const paused = await uploadsPaused(ctx, { fresh: true });
    if (paused) {
      throw errors.unavailable('uploads_paused', `新的上传已暂停：${paused.reason} 已发布内容的下载不受影响。`, 3600);
    }

    // 已知摘要、且仓库里已有相同的已校验内容：直接引用，不必重传。
    const reusable = body.sha256
      ? await ctx.db
          .selectFrom('blobs')
          .select('id')
          .where('repo_id', '=', repo.id)
          .where('sha256', '=', body.sha256)
          .where('size_bytes', '=', body.sizeBytes)
          .where('format', '=', format)
          .where('verification_state', '=', 'verified')
          .where('orphaned_at', 'is', null)
          .where('deleted_at', 'is', null)
          .executeTakeFirst()
      : undefined;

    const partSizeBytes = limits.partSizeBytes;
    const partCount = partCountFor(body.sizeBytes, partSizeBytes);
    const objectKey = store.objectKey(`repos/${repo.id}/${randomToken(24)}`);
    // 分片上传要在事务之外创建（外部调用不能随事务回滚）；事务失败或命中重放时再把它中止掉。
    const providerUploadId = reusable ? null : await store.createMultipartUpload(objectKey);
    const discard = async () => {
      if (providerUploadId) await store.abortMultipartUpload(objectKey, providerUploadId).catch(() => undefined);
    };

    let outcome: { reply: Reply<CreateUploadResponse>; usedMultipart: boolean };
    try {
      outcome = await inTransaction(ctx.db, async (tx) => {
        const now = ctx.now();
        const replay = await beginIdempotent(tx, idem, now);
        if (replay) return { reply: replay as Reply<CreateUploadResponse>, usedMultipart: false };

        const current = await lockRelease(tx, release.id);
        if (!current) throw errors.notFound();
        if (current.state !== 'draft') {
          throw errors.conflict('not_draft', '这个版本已经发布，不能再添加文件。');
        }
        const quota = await lockQuota(tx, user.id);

        const existing = await tx
          .selectFrom('release_files')
          .select(['id', 'path', 'path_key', 'size_bytes', 'state'])
          .where('release_id', '=', release.id)
          .execute();
        const duplicate = existing.find((file) => file.path_key === normalized.key);
        if (duplicate) {
          throw errors.conflict(
            'path_exists',
            duplicate.path === normalized.path
              ? `草稿里已经有 ${duplicate.path}。要替换它，请先移除原来的文件。`
              : `草稿里已经有 ${duplicate.path}，与 ${normalized.path} 只有大小写不同。路径不区分大小写，请先移除原来的文件或改名。`,
            { fileId: duplicate.id, path: duplicate.path },
          );
        }
        if (existing.length >= limits.maxFilesPerRelease) {
          throw errors.tooLarge('too_many_files', `一个版本最多包含 ${limits.maxFilesPerRelease} 个文件。`, {
            limit: limits.maxFilesPerRelease,
          });
        }
        if (body.sizeBytes > quota.max_file_bytes) {
          throw errors.tooLarge(
            'file_too_large',
            `单个文件不能超过 ${formatBytes(quota.max_file_bytes)}，这个文件是 ${formatBytes(body.sizeBytes)}。`,
            { limitBytes: quota.max_file_bytes, sizeBytes: body.sizeBytes },
          );
        }
        const releaseBytes = existing
          .filter((file) => file.state !== 'failed' && file.state !== 'quarantined')
          .reduce((sum, file) => sum + file.size_bytes, 0);
        if (releaseBytes + body.sizeBytes > quota.max_release_bytes) {
          throw errors.tooLarge(
            'release_too_large',
            `加上这个文件，版本总大小会超过单版本上限 ${formatBytes(quota.max_release_bytes)}。`,
            { limitBytes: quota.max_release_bytes, currentBytes: releaseBytes, sizeBytes: body.sizeBytes },
          );
        }

        const fileId = newId(now.getTime());

        if (reusable) {
          const blob = await tx
            .selectFrom('blobs')
            .select(['id', 'sha256'])
            .where('id', '=', reusable.id)
            .where('orphaned_at', 'is', null)
            .where('deleted_at', 'is', null)
            .forUpdate()
            .executeTakeFirst();
          if (blob) {
            await tx
              .insertInto('release_files')
              .values({
                id: fileId,
                release_id: release.id,
                path: normalized.path,
                path_key: normalized.key,
                blob_id: blob.id,
                size_bytes: body.sizeBytes,
                sha256: blob.sha256,
                format,
                state: 'ready',
                created_at: now,
                updated_at: now,
              })
              .execute();
            const file = await selectFiles(tx).where('f.id', '=', fileId).executeTakeFirstOrThrow();
            const response: CreateUploadResponse = { reused: true, upload: null, file: presentFile(file, true) };
            await finishIdempotent(tx, idem, 200, response);
            return { reply: new Reply(200, response), usedMultipart: false };
          }
          // 那份内容刚好在这期间被回收了：让客户端按普通上传重来。
          throw errors.conflict('reuse_unavailable', '可复用的内容刚刚被回收，请重新发起这个文件的上传。');
        }

        // 并发、账号额度、临时存储预算三道限制各自独立。
        const active = await tx
          .selectFrom('uploads')
          .select(['id', 'release_id', 'path'])
          .where('owner_id', '=', user.id)
          .where('state', 'in', ['uploading', 'completing'])
          .execute();
        if (active.length >= quota.max_concurrent_uploads) {
          throw new AppError(
            429,
            'too_many_uploads',
            `同时进行的上传不能超过 ${quota.max_concurrent_uploads} 个。等其中一个传完，或者先取消一个。`,
            {
              retryAfterSeconds: 15,
              details: {
                limit: quota.max_concurrent_uploads,
                active: active.map((item) => ({ uploadId: item.id, releaseId: item.release_id, path: item.path })),
              },
            },
          );
        }
        const remaining = quota.storage_limit_bytes - quota.used_bytes - quota.reserved_bytes;
        if (body.sizeBytes > remaining) {
          throw errors.tooLarge(
            'quota_exceeded',
            `账号剩余空间不足：还剩 ${formatBytes(Math.max(0, remaining))}，这个文件需要 ${formatBytes(body.sizeBytes)}。`,
            { remainingBytes: Math.max(0, remaining), requiredBytes: body.sizeBytes },
          );
        }
        const reserved = await tx
          .selectFrom('reservations')
          .select((eb) => eb.fn.coalesce(eb.fn.sum<number>('bytes'), sql<number>`0`).as('total'))
          .where('state', '=', 'active')
          .executeTakeFirstOrThrow();
        if (Number(reserved.total) + body.sizeBytes > limits.tempStorageBudgetBytes) {
          throw new AppError(429, 'temp_storage_busy', '当前全站进行中的上传较多，请稍后再试。', {
            retryAfterSeconds: 120,
          });
        }

        const uploadId = newId(now.getTime());
        const expiresAt = new Date(now.getTime() + limits.uploadSessionTtlSeconds * 1000);
        const hardExpiresAt = new Date(
          now.getTime() + Math.max(limits.uploadMaxLifetimeSeconds, limits.uploadSessionTtlSeconds) * 1000,
        );
        await tx
          .insertInto('release_files')
          .values({
            id: fileId,
            release_id: release.id,
            path: normalized.path,
            path_key: normalized.key,
            size_bytes: body.sizeBytes,
            format,
            state: 'uploading',
            created_at: now,
            updated_at: now,
          })
          .execute();
        const upload = await tx
          .insertInto('uploads')
          .values({
            id: uploadId,
            repo_id: repo.id,
            release_id: release.id,
            release_file_id: fileId,
            owner_id: user.id,
            provider_upload_id: providerUploadId!,
            object_key: objectKey,
            path: normalized.path,
            format,
            declared_size_bytes: body.sizeBytes,
            declared_sha256: body.sha256 ?? null,
            part_size_bytes: partSizeBytes,
            part_count: partCount,
            reserved_bytes: body.sizeBytes,
            state: 'uploading',
            expires_at: expiresAt,
            hard_expires_at: hardExpiresAt,
            created_at: now,
            updated_at: now,
          })
          .returningAll()
          .executeTakeFirstOrThrow();
        await tx
          .insertInto('reservations')
          .values({ id: newId(now.getTime()), user_id: user.id, upload_id: uploadId, bytes: body.sizeBytes, created_at: now })
          .execute();
        await applyQuota(tx, now, user.id, {
          kind: 'reserve',
          reservedDelta: body.sizeBytes,
          refType: 'upload',
          refId: uploadId,
        });
        await tx.updateTable('releases').set({ updated_at: now }).where('id', '=', release.id).execute();

        const file = await selectFiles(tx).where('f.id', '=', fileId).executeTakeFirstOrThrow();
        const response: CreateUploadResponse = {
          reused: false,
          upload: presentUpload(upload),
          file: presentFile(file, true),
        };
        await finishIdempotent(tx, idem, 201, response);
        return { reply: new Reply(201, response), usedMultipart: true };
      });
    } catch (error) {
      await discard();
      if (isUniqueViolation(error, 'release_files_path_key')) {
        throw errors.conflict('path_exists', `草稿里已经有 ${normalized.path}。要替换它，请先移除原来的文件。`);
      }
      throw error;
    }
    if (!outcome.usedMultipart) await discard();
    return outcome.reply;
  },

  getUpload: async ({ ctx, user, params, query }) => {
    const upload = await loadOwnUpload(ctx, params.id, user);
    if (upload.state !== 'uploading') return presentUpload(upload);

    const store = requireStore(ctx);
    let after: number | undefined;
    if (query.partsCursor !== undefined) {
      after = Number(query.partsCursor);
      if (!Number.isInteger(after) || after < 1) {
        throw errors.invalid('invalid_cursor', '分片游标无效，请从头读取。');
      }
    }
    try {
      const page = await store.listParts(upload.object_key, upload.provider_upload_id, {
        after,
        limit: query.partsLimit,
      });
      return presentUpload(upload, {
        uploadedParts: page.parts.filter((part) => part.partNumber >= 1 && part.partNumber <= upload.part_count),
        nextPartsCursor: page.nextAfter === null ? null : String(page.nextAfter),
      });
    } catch (error) {
      if (!isNoSuchUpload(error)) throw error;
      // 存储侧已经没有这次分片上传（例如被桶的生命周期规则清理）：会话无法继续。
      const failed = await inTransaction(ctx.db, async (tx) => {
        const now = ctx.now();
        const locked = await tx.selectFrom('uploads').selectAll().where('id', '=', upload.id).forUpdate().executeTakeFirst();
        if (!locked || locked.state !== 'uploading') return locked ?? upload;
        const failure = {
          code: 'upload_lost',
          message: '对象存储上已经没有这次上传的分片，无法继续。请移除这个文件后重新上传。',
        };
        if (locked.release_file_id) {
          await tx
            .updateTable('release_files')
            .set({ state: 'failed', failure_code: failure.code, failure_message: failure.message, updated_at: now })
            .where('id', '=', locked.release_file_id)
            .where('state', '=', 'uploading')
            .execute();
        }
        await emit(tx, now, 'upload.cleanup', { uploadId: locked.id });
        return tx
          .updateTable('uploads')
          .set({ state: 'failed', failure_code: failure.code, failure_message: failure.message, updated_at: now })
          .where('id', '=', locked.id)
          .returningAll()
          .executeTakeFirstOrThrow();
      });
      ctx.hooks.onWorkEnqueued?.();
      return presentUpload(failed);
    }
  },

  signUploadParts: async ({ ctx, user, params, body }) => {
    assertCanPublish(user);
    const store = requireStore(ctx);
    const upload = await loadOwnUpload(ctx, params.id, user);
    assertUploadOwner(upload, user);
    const { limits } = ctx.config;

    const partNumbers = [...new Set(body.partNumbers)].sort((a, b) => a - b);
    const outOfRange = partNumbers.filter((partNumber) => partNumber > upload.part_count);
    if (outOfRange.length > 0) {
      throw errors.invalid('invalid_part_number', `这个文件共 ${upload.part_count} 片，片号 ${outOfRange.join('、')} 超出范围。`, {
        details: { partCount: upload.part_count, outOfRange },
      });
    }
    await rateLimit(
      ctx,
      `sign:${user.id}`,
      ctx.config.rateLimits.signPerMinute,
      60,
      '分片签名请求过于频繁，请稍后重试。',
    );

    const now = ctx.now();
    await inTransaction(ctx.db, async (tx) => {
      const locked = await tx.selectFrom('uploads').selectAll().where('id', '=', upload.id).forUpdate().executeTakeFirst();
      if (!locked) throw errors.notFound();
      if (locked.state !== 'uploading') {
        throw errors.conflict('upload_not_active', '这个上传会话已经结束，不能再签发分片。', { status: locked.state });
      }
      if (locked.expires_at <= now) {
        throw errors.conflict('upload_expired', '这个上传会话已经过期。请移除这个文件后重新上传。');
      }
      const counts = await tx
        .insertInto('upload_parts')
        .values(
          partNumbers.map((partNumber) => ({
            upload_id: upload.id,
            part_number: partNumber,
            sign_count: 1,
            last_signed_at: now,
          })),
        )
        .onConflict((oc) =>
          oc.columns(['upload_id', 'part_number']).doUpdateSet({
            sign_count: sql<number>`upload_parts.sign_count + 1`,
            last_signed_at: now,
          }),
        )
        .returning(['part_number', 'sign_count'])
        .execute();
      const overused = counts.filter((row) => row.sign_count > limits.maxSignsPerPart);
      if (overused.length > 0) {
        // 抛出后事务回滚，计数停在上限，不会继续增长。
        throw new AppError(
          429,
          'part_sign_limit',
          `第 ${overused.map((row) => row.part_number).join('、')} 片的签名次数已达上限（${limits.maxSignsPerPart} 次）。如果一直传不上去，请取消后重新上传这个文件。`,
          { retryAfterSeconds: 3600, details: { partNumbers: overused.map((row) => row.part_number) } },
        );
      }
      // 有活动就顺延会话期限，但不超过最长存活时间。
      const extended = new Date(
        Math.min(now.getTime() + limits.uploadSessionTtlSeconds * 1000, locked.hard_expires_at.getTime()),
      );
      await tx
        .updateTable('uploads')
        .set({ expires_at: extended > locked.expires_at ? extended : locked.expires_at, updated_at: now })
        .where('id', '=', upload.id)
        .execute();
    });

    const expiresAt = iso(new Date(now.getTime() + limits.partUrlTtlSeconds * 1000));
    return {
      parts: partNumbers.map((partNumber) => {
        const sizeBytes = partSizeFor(upload.declared_size_bytes, upload.part_size_bytes, partNumber);
        return {
          partNumber,
          url: store.presignUploadPart({
            key: upload.object_key,
            uploadId: upload.provider_upload_id,
            partNumber,
            contentLength: sizeBytes,
            expiresInSeconds: limits.partUrlTtlSeconds,
            now,
          }),
          method: 'PUT' as const,
          sizeBytes,
          expiresAt,
        };
      }),
    } satisfies SignPartsResponse;
  },

  completeUpload: async ({ ctx, user, params, body }) => {
    assertCanPublish(user);
    requireStore(ctx);
    const upload = await loadOwnUpload(ctx, params.id, user);
    assertUploadOwner(upload, user);

    // 第一步：uploading → completing，并记下客户端声明的摘要。重复请求直接进入下一步或返回现状。
    let transitioned = false;
    const claimed = await inTransaction(ctx.db, async (tx) => {
      // 事务遇到并发冲突会整个重做，标记也要跟着重来。
      transitioned = false;
      const now = ctx.now();
      const locked = await tx.selectFrom('uploads').selectAll().where('id', '=', upload.id).forUpdate().executeTakeFirst();
      if (!locked) throw errors.notFound();
      if (locked.declared_sha256 !== null && locked.declared_sha256 !== body.sha256 && locked.state !== 'failed') {
        throw errors.invalid(
          'sha256_changed',
          '这次提交的 SHA-256 与此前为这个文件声明的不一致。如果换了文件，请取消后重新上传。',
        );
      }
      if (locked.state !== 'uploading') return locked;
      if (locked.expires_at <= now) {
        throw errors.conflict('upload_expired', '这个上传会话已经过期。请移除这个文件后重新上传。');
      }
      transitioned = true;
      return tx
        .updateTable('uploads')
        .set({ state: 'completing', declared_sha256: body.sha256, updated_at: now })
        .where('id', '=', upload.id)
        .returningAll()
        .executeTakeFirstOrThrow();
    });
    // 客户端上报的分片统计只在会话真正进入合并的那一次记入，重复提交不会重复计数。
    // 数字来自客户端，按分片数封顶，免得一次异常的上报把失败率带偏。
    if (transitioned && body.partStats) {
      const cap = claimed.part_count * 20;
      const attempts = Math.min(body.partStats.attempts, cap);
      const at = ctx.now();
      ctx.metrics.add('parts.attempts', at, attempts);
      ctx.metrics.add('parts.failures', at, Math.min(body.partStats.failures, attempts));
    }
    if (claimed.state !== 'completing') return new Reply(202, presentUpload(claimed));

    // 第二步：复核分片并合并对象。可以重复执行。
    const result = await finishCompleting(ctx, upload.id, body.parts);
    if (result.kind === 'parts_invalid') throw partsInvalidError(result.problems);
    return new Reply(202, presentUpload(result.upload));
  },

  abortUpload: async ({ ctx, user, params, log }) => {
    const upload = await loadOwnUpload(ctx, params.id, user);
    assertUploadOwner(upload, user);
    const changed = await inTransaction(ctx.db, async (tx) => {
      const now = ctx.now();
      const locked = await tx.selectFrom('uploads').selectAll().where('id', '=', upload.id).forUpdate().executeTakeFirst();
      if (!locked) throw errors.notFound();
      if (locked.state === 'verified') {
        throw errors.conflict('upload_verified', '这个文件已经通过校验。要去掉它，请在草稿里移除这个文件。');
      }
      if (locked.state === 'aborted' || locked.state === 'expired' || locked.state === 'failed') return false;
      await tx.updateTable('uploads').set({ state: 'aborted', updated_at: now }).where('id', '=', locked.id).execute();
      if (locked.release_file_id) {
        // 取消的上传不留条目；只删还没通过校验的那一条。
        await tx
          .deleteFrom('release_files')
          .where('id', '=', locked.release_file_id)
          .where('state', 'in', ['uploading', 'verifying'])
          .execute();
      }
      await emit(tx, now, 'upload.cleanup', { uploadId: locked.id });
      return true;
    });
    if (changed) {
      // 顺手清掉：成功的话配额立刻回来；失败也没关系，清理任务会重试。
      try {
        await cleanupUpload(ctx, upload.id);
      } catch (error) {
        log.warn('中止后立即清理失败，交给后台任务重试', { uploadId: upload.id, error });
      }
      ctx.hooks.onWorkEnqueued?.();
    }
  },
} satisfies Pick<Handlers, 'createUpload' | 'getUpload' | 'signUploadParts' | 'completeUpload' | 'abortUpload'>;
