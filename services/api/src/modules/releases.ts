/**
 * 版本：草稿、发布、撤下与清单。
 *
 * 草稿可以修改；发布时权重、说明和许可证形成快照（manifest），之后不再变化。
 * 修改内容要发新版本，旧版本的链接保持稳定。
 */
import { sql } from 'kysely';
import {
  LICENSES,
  emptyCard,
  findMissingShards,
  isWeightFormat,
  parseShardName,
  resolveSiblingPath,
  validateVersion,
  versionKey,
  type LicenseId,
  type ReleasePage,
} from '@damox/contracts';
import type { AppContext } from '../context';
import { inTransaction, isUniqueViolation, type DbOrTx } from '../db/connection';
import type { ReleaseRow } from '../db/schema';
import { audit } from '../domain/audit';
import { orphanUnreferencedBlobs } from '../domain/blobs';
import { decodeTimeCursor, encodeCursor } from '../domain/cursor';
import { deleteDraftTx, lockRelease, lockRepo, removeReleaseTx } from '../domain/lifecycle';
import { emit } from '../domain/outbox';
import { lockQuota } from '../domain/quota';
import {
  assertReleaseReadable,
  buildManifest,
  findRelease,
  presentReleaseDetail,
  presentReleaseSummary,
  refreshLatest,
} from '../domain/releases';
import {
  assertCanPublish,
  assertRepoOwner,
  assertRepoReadable,
  findRepoById,
  findRepoBySlug,
  isPrivileged,
  iso,
  viewerOf,
  type RepoRecord,
} from '../domain/repos';
import { abortUploadsTx } from '../domain/uploads';
import { beginIdempotent, finishIdempotent, idempotencyFor } from '../http/guards';
import { Reply, type Handlers } from '../http/router';
import type { AuthUser } from '../http/session';
import { errors } from '../lib/errors';
import { newId } from '../lib/ids';

function checkedVersion(input: string): { version: string; key: string } {
  const version = input.trim();
  const check = validateVersion(version);
  if (!check.ok) {
    throw errors.invalid(check.code, check.message, {
      issues: [{ path: 'version', code: check.code, message: check.message }],
    });
  }
  return { version, key: versionKey(version) };
}

async function assertVersionFree(db: DbOrTx, repoId: string, key: string, version: string): Promise<void> {
  const taken = await db
    .selectFrom('releases')
    .select('state')
    .where('repo_id', '=', repoId)
    .where('version_key', '=', key)
    .where('state', '<>', 'draft')
    .executeTakeFirst();
  if (taken) {
    throw errors.conflict(
      'version_taken',
      taken.state === 'published'
        ? `版本号「${version}」已经发布过。已发布的版本不能覆盖，请换一个版本号。`
        : `版本号「${version}」曾经使用过（对应的版本已撤下或下架），不能再次使用，请换一个版本号。`,
    );
  }
}

/** 取到草稿并确认当前用户可以修改它。 */
async function loadOwnRelease(
  ctx: AppContext,
  releaseId: string,
  user: AuthUser,
): Promise<{ release: ReleaseRow; repo: RepoRecord }> {
  const release = await findRelease(ctx.db, releaseId);
  if (!release) throw errors.notFound();
  const repo = assertRepoOwner(await findRepoById(ctx.db, release.repo_id), user);
  return { release, repo };
}

function assertDraft(release: ReleaseRow): void {
  if (release.state !== 'draft') {
    throw errors.conflict('not_draft', '这个版本已经发布，内容不能再修改。要更新内容请新建一个版本。');
  }
}

interface PublishIssue {
  code: string;
  message: string;
  details?: Record<string, unknown>;
}

export const releaseHandlers = {
  listReleases: async ({ ctx, auth, params, query }) => {
    const viewer = viewerOf(auth);
    const repo = assertRepoReadable(await findRepoBySlug(ctx.db, params.owner, params.slug), viewer);
    const cursor = decodeTimeCursor(query.cursor);
    let builder = ctx.db.selectFrom('releases').selectAll().where('repo_id', '=', repo.id);
    // 其他人只看到已发布的版本；本人和管理员还能看到已撤下、已下架的。
    builder = isPrivileged(repo, viewer)
      ? builder.where('state', '<>', 'draft')
      : builder.where('state', '=', 'published');
    if (cursor) {
      builder = builder.where(sql<boolean>`(published_at, id) < (${cursor.at}::timestamptz, ${cursor.id}::uuid)`);
    }
    const rows = await builder
      .orderBy('published_at', 'desc')
      .orderBy('id', 'desc')
      .limit(query.limit + 1)
      .execute();
    const items = rows.slice(0, query.limit);
    const last = items[items.length - 1];
    return {
      items: items.map((row) => presentReleaseSummary(row, repo.latest_release_id)),
      nextCursor:
        rows.length > query.limit && last?.published_at ? encodeCursor([iso(last.published_at), last.id]) : null,
    } satisfies ReleasePage;
  },

  getReleaseByVersion: async ({ ctx, auth, params }) => {
    const viewer = viewerOf(auth);
    const repo = assertRepoReadable(await findRepoBySlug(ctx.db, params.owner, params.slug), viewer);
    const release = await ctx.db
      .selectFrom('releases')
      .selectAll()
      .where('repo_id', '=', repo.id)
      .where('version_key', '=', versionKey(params.version))
      .where('state', '<>', 'draft')
      .executeTakeFirst();
    const readable = assertReleaseReadable(release, repo, viewer);
    return presentReleaseDetail(ctx, ctx.db, readable.release, repo, viewer);
  },

  createRelease: async ({ ctx, user, auth, params, body, idempotencyKey, requestId }) => {
    assertCanPublish(user);
    const viewer = viewerOf(auth);
    const repo = assertRepoOwner(await findRepoById(ctx.db, params.id), user);
    if (repo.state !== 'active') throw errors.conflict('repo_taken_down', '仓库处于下架状态，暂时不能新建版本。');
    const wanted = body.version !== undefined ? checkedVersion(body.version) : null;
    const idem = idempotencyFor(idempotencyKey, user.id, `createRelease:${repo.id}`, body);

    try {
      return await inTransaction(ctx.db, async (tx) => {
        const now = ctx.now();
        const replay = await beginIdempotent(tx, idem, now);
        if (replay) return replay as Reply<never>;

        const locked = await lockRepo(tx, repo.id);
        if (!locked || locked.state !== 'active') throw errors.conflict('repo_taken_down', '仓库当前不能新建版本。');
        const draft = await tx
          .selectFrom('releases')
          .select('id')
          .where('repo_id', '=', repo.id)
          .where('state', '=', 'draft')
          .executeTakeFirst();
        if (draft) {
          throw errors.conflict('draft_exists', '这个仓库已经有一份草稿。先发布或删除它，再新建版本。', {
            releaseId: draft.id,
          });
        }
        if (wanted) await assertVersionFree(tx, repo.id, wanted.key, wanted.version);

        const latest =
          body.copyFromLatest && locked.latest_release_id
            ? await tx.selectFrom('releases').selectAll().where('id', '=', locked.latest_release_id).executeTakeFirst()
            : undefined;

        const id = newId(now.getTime());
        await tx
          .insertInto('releases')
          .values({
            id,
            repo_id: repo.id,
            version: wanted?.version ?? null,
            version_key: wanted?.key ?? null,
            state: 'draft',
            license: body.license ?? latest?.license ?? null,
            license_name: body.license ? null : (latest?.license_name ?? null),
            license_url: body.license ? null : (latest?.license_url ?? null),
            card: JSON.stringify(
              latest
                ? {
                    ...latest.card,
                    // 新版本需要发布者重新确认再分发声明。
                    provenance: { ...latest.card.provenance, redistributionConfirmed: false },
                  }
                : emptyCard(),
            ),
            created_by: user.id,
            created_at: now,
            updated_at: now,
          })
          .execute();

        if (latest) {
          // 沿用上一版的文件：引用同一份已校验内容，不重新上传，也不重复占用配额。
          const files = await tx
            .selectFrom('release_files as f')
            .innerJoin('blobs as b', 'b.id', 'f.blob_id')
            .select(['f.path', 'f.path_key', 'f.blob_id', 'f.size_bytes', 'f.sha256', 'f.format'])
            .where('f.release_id', '=', latest.id)
            .where('f.state', '=', 'ready')
            .where('b.orphaned_at', 'is', null)
            .where('b.verification_state', '=', 'verified')
            .execute();
          if (files.length > 0) {
            await tx
              .insertInto('release_files')
              .values(
                files.map((file) => ({
                  id: newId(now.getTime()),
                  release_id: id,
                  path: file.path,
                  path_key: file.path_key,
                  blob_id: file.blob_id,
                  size_bytes: file.size_bytes,
                  sha256: file.sha256,
                  format: file.format,
                  state: 'ready' as const,
                  created_at: now,
                  updated_at: now,
                })),
              )
              .execute();
          }
        }

        await audit(tx, now, {
          actorId: user.id,
          actorKind: 'user',
          action: 'release.create_draft',
          objectType: 'release',
          objectId: id,
          metadata: { repoId: repo.id, copyFromLatest: Boolean(latest) },
          requestId,
        });
        const detail = await presentReleaseDetail(ctx, tx, (await findRelease(tx, id))!, repo, viewer);
        await finishIdempotent(tx, idem, 201, detail);
        return new Reply(201, detail);
      });
    } catch (error) {
      if (isUniqueViolation(error, 'releases_one_draft_key')) {
        throw errors.conflict('draft_exists', '这个仓库已经有一份草稿。先发布或删除它，再新建版本。');
      }
      throw error;
    }
  },

  getRelease: async ({ ctx, auth, params }) => {
    const viewer = viewerOf(auth);
    const release = await findRelease(ctx.db, params.id);
    const repo = release ? await findRepoById(ctx.db, release.repo_id) : undefined;
    const readable = assertReleaseReadable(release, repo, viewer);
    return presentReleaseDetail(ctx, ctx.db, readable.release, readable.repo, viewer);
  },

  updateRelease: async ({ ctx, user, auth, params, body, ifMatch, requestId }) => {
    assertCanPublish(user);
    const viewer = viewerOf(auth);
    const { release, repo } = await loadOwnRelease(ctx, params.id, user);
    assertDraft(release);
    if (repo.state !== 'active') throw errors.conflict('repo_taken_down', '仓库处于下架状态，暂时不能修改草稿。');

    const changes: {
      version?: string | null;
      version_key?: string | null;
      license?: string | null;
      license_name?: string | null;
      license_url?: string | null;
      card?: string;
    } = {};
    if (body.version !== undefined) {
      if (body.version === null) {
        changes.version = null;
        changes.version_key = null;
      } else {
        const wanted = checkedVersion(body.version);
        await assertVersionFree(ctx.db, repo.id, wanted.key, wanted.version);
        changes.version = wanted.version;
        changes.version_key = wanted.key;
      }
    }
    if (body.license !== undefined) {
      changes.license = body.license;
      // 标准许可证的名称和链接取自内置清单；只有「其他」才保留发布者填写的内容。
      if (body.license !== 'other') {
        changes.license_name = null;
        changes.license_url = null;
      }
    }
    const effectiveLicense = body.license !== undefined ? body.license : release.license;
    if (effectiveLicense === 'other') {
      if (body.licenseName !== undefined) changes.license_name = body.licenseName?.trim() || null;
      if (body.licenseUrl !== undefined) changes.license_url = body.licenseUrl?.trim() || null;
    }
    if (body.card !== undefined) changes.card = JSON.stringify(body.card);

    return inTransaction(ctx.db, async (tx) => {
      const now = ctx.now();
      const updated = await tx
        .updateTable('releases')
        .set((eb) => ({ ...changes, revision: eb('revision', '+', 1), updated_at: now }))
        .where('id', '=', release.id)
        .where('revision', '=', ifMatch)
        .where('state', '=', 'draft')
        .returningAll()
        .executeTakeFirst();
      if (!updated) {
        const current = await findRelease(tx, release.id);
        if (!current) throw errors.notFound();
        assertDraft(current);
        throw errors.conflict('revision_conflict', '草稿已经在别处被修改（例如另一个标签页）。请刷新后再改。', {
          currentRevision: current.revision,
        });
      }
      await audit(tx, now, {
        actorId: user.id,
        actorKind: 'user',
        action: 'release.update_draft',
        objectType: 'release',
        objectId: release.id,
        metadata: { fields: Object.keys(body) },
        requestId,
      });
      return presentReleaseDetail(ctx, tx, updated, repo, viewer);
    });
  },

  deleteRelease: async ({ ctx, user, params, requestId }) => {
    const { release, repo } = await loadOwnRelease(ctx, params.id, user);
    const actor = { id: user.id, kind: 'user' as const, requestId };
    await inTransaction(ctx.db, async (tx) => {
      await lockRepo(tx, repo.id);
      const current = await lockRelease(tx, release.id);
      if (!current || current.state === 'removed') return;
      if (current.state === 'draft') await deleteDraftTx(ctx, tx, current, actor);
      else await removeReleaseTx(ctx, tx, current, actor);
    });
    ctx.hooks.onWorkEnqueued?.();
  },

  getManifest: async ({ ctx, auth, params }) => {
    const viewer = viewerOf(auth);
    const release = await findRelease(ctx.db, params.id);
    const repo = release ? await findRepoById(ctx.db, release.repo_id) : undefined;
    const readable = assertReleaseReadable(release, repo, viewer);
    if (!readable.release.manifest) throw errors.notFound('草稿还没有清单；发布之后才会生成。');
    return readable.release.manifest;
  },

  publishRelease: async ({ ctx, user, auth, params, body, requestId }) => {
    assertCanPublish(user);
    const viewer = viewerOf(auth);
    const { release: seen, repo } = await loadOwnRelease(ctx, params.id, user);

    try {
      const published = await inTransaction(ctx.db, async (tx) => {
        const now = ctx.now();
        // 锁住仓库：同一仓库的发布、撤下、下架互相排队，latest 指针不会被旧任务覆盖。
        const lockedRepo = await lockRepo(tx, repo.id);
        const release = await lockRelease(tx, seen.id);
        if (!lockedRepo || !release) throw errors.notFound();
        // 重试：已经发布过就返回同一个版本。
        if (release.state === 'published') return release;
        if (release.state !== 'draft') {
          throw errors.conflict('not_draft', '这个版本已被撤下或下架，不能再发布。');
        }
        if (lockedRepo.state !== 'active') {
          throw errors.conflict('repo_taken_down', '仓库处于下架状态，暂时不能发布。');
        }
        if (body.expectedLatestReleaseId !== undefined && body.expectedLatestReleaseId !== lockedRepo.latest_release_id) {
          throw errors.conflict('latest_changed', '在你准备发布期间，仓库已经有了更新的版本。请刷新后确认再发布。', {
            latestReleaseId: lockedRepo.latest_release_id,
          });
        }

        const files = await tx
          .selectFrom('release_files as f')
          .leftJoin('blobs as b', 'b.id', 'f.blob_id')
          .select([
            'f.id',
            'f.path',
            'f.path_key',
            'f.size_bytes',
            'f.sha256',
            'f.format',
            'f.state',
            'b.inspection',
            'b.verification_state',
            'b.orphaned_at',
          ])
          .where('f.release_id', '=', release.id)
          .orderBy('f.path_key')
          .execute();

        const problems: PublishIssue[] = [];
        if (!release.version || !release.version_key) {
          problems.push({ code: 'version_required', message: '请填写版本号。' });
        } else {
          const check = validateVersion(release.version);
          if (!check.ok) problems.push({ code: check.code, message: check.message });
        }
        if (!release.license) {
          problems.push({ code: 'license_required', message: '请选择许可证。没有许可证的内容不能发布。' });
        } else if (release.license === 'other' && !release.license_name?.trim()) {
          problems.push({ code: 'license_name_required', message: '选择「其他许可证」时需要填写许可证名称。' });
        }
        if (!lockedRepo.summary.trim()) {
          problems.push({ code: 'summary_required', message: '请先为仓库填写一句话用途。' });
        }
        const provenance = release.card.provenance;
        if (!provenance.weightsSource.trim() || !provenance.baseModel.trim() || !provenance.redistribution.trim()) {
          problems.push({
            code: 'provenance_required',
            message: '请填写来源声明：权重来源、基础模型和再分发许可三项都要写（从头训练的在基础模型处写「无」）。',
          });
        } else if (!provenance.redistributionConfirmed) {
          problems.push({ code: 'provenance_unconfirmed', message: '请勾选确认：你有权在这里公开分发这些权重。' });
        }

        if (!files.some((file) => isWeightFormat(file.format))) {
          problems.push({
            code: 'no_weight_file',
            message: '至少需要一个权重文件（GGUF、SafeTensors、ONNX 或 TFLite）。',
          });
        }
        const notReady = files.filter(
          (file) => file.state !== 'ready' || file.verification_state !== 'verified' || file.orphaned_at !== null,
        );
        if (notReady.length > 0) {
          problems.push({
            code: 'files_not_ready',
            message: `还有 ${notReady.length} 个文件没有通过校验。等待校验完成，或者移除失败的文件后再发布。`,
            details: { files: notReady.slice(0, 50).map((file) => ({ id: file.id, path: file.path, state: file.state })) },
          });
        }

        // 多分片模型：文件名声明的分片要齐全，文件自述的分片信息要与文件名一致。
        const missingShards = findMissingShards(files.map((file) => file.path));
        if (missingShards.length > 0) {
          problems.push({
            code: 'missing_shards',
            message: `分片不完整：${missingShards
              .map((group) => `${group.example} 所在的一组共 ${group.count} 片，缺第 ${group.missing.join('、')} 片`)
              .join('；')}。`,
            details: { groups: missingShards },
          });
        }
        const byKey = new Map(files.map((file) => [file.path_key, file]));
        const missingReferences: Array<{ from: string; reference: string }> = [];
        const shardMismatch: string[] = [];
        const referencedKeys = new Set<string>();
        for (const file of files) {
          const shard = file.inspection?.shard;
          if (shard && shard.count > 1) {
            const named = parseShardName(file.path);
            if (!named || named.index !== shard.index || named.count !== shard.count) shardMismatch.push(file.path);
          }
          for (const reference of file.inspection?.references ?? []) {
            const target = resolveSiblingPath(file.path, reference.path);
            const found = target ? byKey.get(target.toLowerCase()) : undefined;
            if (found) referencedKeys.add(found.path_key);
            if (!found || (reference.minSizeBytes !== undefined && found.size_bytes < reference.minSizeBytes)) {
              missingReferences.push({ from: file.path, reference: reference.path });
            }
          }
        }
        // ONNX 外部数据是一段原始字节，没有结构可查：只接受被同一版本里的 ONNX 模型引用的，
        // 不让这个后缀成为随意夹带其他内容的口子。
        const unreferenced = files
          .filter((file) => file.format === 'onnx-data' && !referencedKeys.has(file.path_key))
          .map((file) => file.path);
        if (shardMismatch.length > 0) {
          problems.push({
            code: 'shard_name_mismatch',
            message: `这些文件自述是多分片模型的一部分，但文件名不符合 名称-00001-of-00003 这样的约定，加载时会找不到其余分片：${shardMismatch.join('、')}。`,
            details: { files: shardMismatch },
          });
        }
        if (unreferenced.length > 0) {
          problems.push({
            code: 'unreferenced_external_data',
            message: `这些外部数据文件没有被同一版本里的任何 ONNX 模型引用：${unreferenced.join('、')}。外部数据文件只能和引用它的 .onnx 文件一起发布；用不到的请移除。`,
            details: { files: unreferenced },
          });
        }
        if (missingReferences.length > 0) {
          problems.push({
            code: 'missing_references',
            message: `缺少被引用的文件：${missingReferences
              .map((item) => `${item.from} 引用的 ${item.reference}`)
              .join('；')}。`,
            details: { references: missingReferences },
          });
        }

        if (problems.length > 0) {
          const first = problems[0]!;
          throw errors.invalid(problems.length === 1 ? first.code : 'not_publishable', first.message, {
            issues: problems.map((problem) => ({ path: 'release', code: problem.code, message: problem.message })),
            details: { problems },
          });
        }

        const quota = await lockQuota(tx, lockedRepo.owner_id);
        const totalSizeBytes = files.reduce((sum, file) => sum + file.size_bytes, 0);
        if (totalSizeBytes > quota.max_release_bytes) {
          throw errors.tooLarge('release_too_large', '这个版本的文件总大小超过了单版本上限。', {
            totalSizeBytes,
            limitBytes: quota.max_release_bytes,
          });
        }
        await assertVersionFree(tx, repo.id, release.version_key!, release.version!);

        const license = release.license as LicenseId;
        const known = license === 'other' ? null : LICENSES[license];
        const manifest = buildManifest({
          releaseId: release.id,
          owner: repo.owner_handle,
          repoSlug: lockedRepo.slug,
          summary: lockedRepo.summary,
          task: lockedRepo.task,
          version: release.version!,
          license,
          licenseName: known ? known.name : release.license_name,
          licenseUrl: known ? known.url : release.license_url,
          card: release.card,
          files,
          publishedAt: now,
        });
        const updated = await tx
          .updateTable('releases')
          .set((eb) => ({
            state: 'published',
            manifest: JSON.stringify(manifest),
            total_size_bytes: totalSizeBytes,
            file_count: files.length,
            published_at: now,
            revision: eb('revision', '+', 1),
            updated_at: now,
          }))
          .where('id', '=', release.id)
          .returningAll()
          .executeTakeFirstOrThrow();
        if (lockedRepo.first_published_at === null) {
          await tx.updateTable('repositories').set({ first_published_at: now }).where('id', '=', repo.id).execute();
        }
        await refreshLatest(tx, now, repo.id);
        await emit(tx, now, 'release.published', { releaseId: release.id, repoId: repo.id, version: release.version });
        await audit(tx, now, {
          actorId: user.id,
          actorKind: 'user',
          action: 'release.publish',
          objectType: 'release',
          objectId: release.id,
          metadata: { repoId: repo.id, version: release.version, files: files.length, totalSizeBytes },
          requestId,
        });
        return updated;
      });
      ctx.hooks.onWorkEnqueued?.();
      // 仓库的 latest 指针刚刚变过，重新读一次再输出。
      const fresh = (await findRepoById(ctx.db, repo.id)) ?? repo;
      return await presentReleaseDetail(ctx, ctx.db, published, fresh, viewer);
    } catch (error) {
      if (isUniqueViolation(error, 'releases_repo_version_key')) {
        throw errors.conflict('version_taken', '这个版本号已经被使用，请换一个版本号。');
      }
      throw error;
    }
  },

  deleteReleaseFile: async ({ ctx, user, params, requestId }) => {
    const { release } = await loadOwnRelease(ctx, params.id, user);
    assertDraft(release);
    await inTransaction(ctx.db, async (tx) => {
      const now = ctx.now();
      const current = await lockRelease(tx, release.id);
      if (!current) throw errors.notFound();
      assertDraft(current);
      // 先结束这个文件的上传会话，再动文件条目：与校验归集的加锁顺序一致（会话 → 文件）。
      await abortUploadsTx(tx, now, { fileId: params.fileId, releaseId: release.id });
      const file = await tx
        .selectFrom('release_files')
        .select(['id', 'blob_id', 'path'])
        .where('id', '=', params.fileId)
        .where('release_id', '=', release.id)
        .forUpdate()
        .executeTakeFirst();
      if (!file) throw errors.notFound('这个文件不在草稿里，可能已经被移除。');
      await tx.deleteFrom('release_files').where('id', '=', file.id).execute();
      await orphanUnreferencedBlobs(ctx, tx, [file.blob_id]);
      await tx.updateTable('releases').set({ updated_at: now }).where('id', '=', release.id).execute();
      await audit(tx, now, {
        actorId: user.id,
        actorKind: 'user',
        action: 'release.remove_file',
        objectType: 'file',
        objectId: file.id,
        metadata: { releaseId: release.id, path: file.path },
        requestId,
      });
    });
    ctx.hooks.onWorkEnqueued?.();
  },
} satisfies Pick<
  Handlers,
  | 'listReleases'
  | 'getReleaseByVersion'
  | 'createRelease'
  | 'getRelease'
  | 'updateRelease'
  | 'deleteRelease'
  | 'getManifest'
  | 'publishRelease'
  | 'deleteReleaseFile'
>;
