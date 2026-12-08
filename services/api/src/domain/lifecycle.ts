/**
 * 删除、撤下、下架与恢复。
 *
 * 共同的顺序：先让内容不可再被授权下载（切换状态、移走 latest 指针、退出搜索），
 * 再移除文件引用；引用归零的内容进入回收期，由 GC 再次核对后删除对象。
 * 已经签出的短期下载地址会持续到它自己的有效期结束。
 *
 * 锁的顺序固定：仓库 → 版本 → 上传会话 → 配额 → 内容。
 */
import type { AppContext } from '../context';
import type { DbOrTx } from '../db/connection';
import type { ReleaseRow } from '../db/schema';
import { errors } from '../lib/errors';
import { audit, type AuditInput } from './audit';
import { expediteOrphans, orphanUnreferencedBlobs } from './blobs';
import { emit } from './outbox';
import { refreshLatest } from './releases';
import { abortUploadsTx } from './uploads';

export interface Actor {
  id: string | null;
  kind: AuditInput['actorKind'];
  requestId?: string | null;
}

export async function lockRepo(tx: DbOrTx, repoId: string) {
  return tx.selectFrom('repositories').selectAll().where('id', '=', repoId).forUpdate().executeTakeFirst();
}

export async function lockRelease(tx: DbOrTx, releaseId: string): Promise<ReleaseRow | undefined> {
  return tx.selectFrom('releases').selectAll().where('id', '=', releaseId).forUpdate().executeTakeFirst();
}

/** 移除一个版本的全部文件引用；不再被引用的内容随之进入回收期。 */
export async function dropReleaseFiles(
  ctx: AppContext,
  tx: DbOrTx,
  releaseIds: string[],
  options: { purgeNow?: boolean } = {},
): Promise<void> {
  if (releaseIds.length === 0) return;
  const removed = await tx.deleteFrom('release_files').where('release_id', 'in', releaseIds).returning('blob_id').execute();
  await orphanUnreferencedBlobs(
    ctx,
    tx,
    removed.map((row) => row.blob_id),
    options,
  );
}

/** 删除草稿：中止进行中的上传，移除文件引用，删除草稿记录。 */
export async function deleteDraftTx(ctx: AppContext, tx: DbOrTx, release: ReleaseRow, actor: Actor): Promise<void> {
  const now = ctx.now();
  await abortUploadsTx(tx, now, { releaseId: release.id });
  await dropReleaseFiles(ctx, tx, [release.id]);
  await tx.deleteFrom('releases').where('id', '=', release.id).where('state', '=', 'draft').execute();
  await audit(tx, now, {
    actorId: actor.id,
    actorKind: actor.kind,
    action: 'release.delete_draft',
    objectType: 'release',
    objectId: release.id,
    metadata: { repoId: release.repo_id, version: release.version },
    requestId: actor.requestId,
  });
}

/** 发布者撤下自己的已发布版本。版本号保持占用，原版本页显示为已撤下。 */
export async function removeReleaseTx(ctx: AppContext, tx: DbOrTx, release: ReleaseRow, actor: Actor): Promise<void> {
  const now = ctx.now();
  await tx
    .updateTable('releases')
    .set({
      state: 'removed',
      removed_at: now,
      removed_by: 'owner',
      removal_reason: release.state === 'taken_down' ? release.removal_reason : null,
      updated_at: now,
    })
    .where('id', '=', release.id)
    .execute();
  await dropReleaseFiles(ctx, tx, [release.id]);
  await refreshLatest(tx, now, release.repo_id);
  await emit(tx, now, 'release.removed', { releaseId: release.id, repoId: release.repo_id });
  await audit(tx, now, {
    actorId: actor.id,
    actorKind: actor.kind,
    action: 'release.remove',
    objectType: 'release',
    objectId: release.id,
    metadata: { repoId: release.repo_id, version: release.version },
    requestId: actor.requestId,
  });
}

/**
 * 软删除仓库：立即下线，名下版本全部撤下，文件进入回收期。
 * 发布过的仓库名保持占用，旧链接显示为已删除，不会指向别的内容。
 */
export async function softDeleteRepoTx(
  ctx: AppContext,
  tx: DbOrTx,
  repoId: string,
  actor: Actor,
  options: { reason?: string; action?: string } = {},
): Promise<boolean> {
  const now = ctx.now();
  const repo = await lockRepo(tx, repoId);
  if (!repo || repo.state === 'deleted') return false;

  const releases = await tx.selectFrom('releases').select(['id', 'state']).where('repo_id', '=', repoId).forUpdate().execute();
  await abortUploadsTx(tx, now, { repoId });
  await dropReleaseFiles(
    ctx,
    tx,
    releases.map((release) => release.id),
  );
  await tx.deleteFrom('releases').where('repo_id', '=', repoId).where('state', '=', 'draft').execute();
  await tx
    .updateTable('releases')
    .set({ state: 'removed', removed_at: now, removed_by: 'owner', updated_at: now })
    .where('repo_id', '=', repoId)
    .where('state', '=', 'published')
    .execute();
  await tx.deleteFrom('stars').where('repo_id', '=', repoId).execute();
  await tx
    .updateTable('repositories')
    .set((eb) => ({
      state: 'deleted',
      deleted_at: now,
      latest_release_id: null,
      license: null,
      formats: [],
      total_size_bytes: 0,
      star_count: 0,
      revision: eb('revision', '+', 1),
      updated_at: now,
    }))
    .where('id', '=', repoId)
    .execute();
  await emit(tx, now, 'repo.deleted', { repoId });
  await audit(tx, now, {
    actorId: actor.id,
    actorKind: actor.kind,
    action: options.action ?? 'repo.delete',
    objectType: 'repo',
    objectId: repoId,
    reason: options.reason ?? null,
    metadata: { ownerId: repo.owner_id, slug: repo.slug, releases: releases.length },
    requestId: actor.requestId,
  });
  return true;
}

/**
 * 下架仓库：立即退出搜索并停止新的下载授权。
 * @param purge 加急处置：同时清除全部文件。清除后版本不能恢复。
 */
export async function takedownRepoTx(
  ctx: AppContext,
  tx: DbOrTx,
  repoId: string,
  actor: Actor,
  reason: string,
  purge: boolean,
): Promise<void> {
  const now = ctx.now();
  const repo = await lockRepo(tx, repoId);
  if (!repo || repo.state === 'deleted') throw errors.notFound();
  if (repo.state === 'taken_down' && !purge) {
    throw errors.conflict('already_taken_down', '这个仓库已经处于下架状态。');
  }

  await abortUploadsTx(tx, now, { repoId });
  if (repo.state === 'active') {
    await tx
      .updateTable('repositories')
      .set((eb) => ({
        state: 'taken_down',
        takedown_reason: reason,
        taken_down_at: now,
        revision: eb('revision', '+', 1),
        updated_at: now,
      }))
      .where('id', '=', repoId)
      .execute();
  }

  if (purge) {
    const releases = await tx.selectFrom('releases').select(['id', 'state']).where('repo_id', '=', repoId).forUpdate().execute();
    await dropReleaseFiles(
      ctx,
      tx,
      releases.map((release) => release.id),
      { purgeNow: true },
    );
    await tx.deleteFrom('releases').where('repo_id', '=', repoId).where('state', '=', 'draft').execute();
    await tx
      .updateTable('releases')
      .set({ state: 'taken_down', removed_at: now, removed_by: 'admin', removal_reason: reason, purged_at: now, updated_at: now })
      .where('repo_id', '=', repoId)
      .where('state', '=', 'published')
      .execute();
    await tx
      .updateTable('releases')
      .set({ purged_at: now, updated_at: now })
      .where('repo_id', '=', repoId)
      .where('state', '=', 'taken_down')
      .where('purged_at', 'is', null)
      .execute();
    await expediteOrphans(ctx, tx, repoId);
    await refreshLatest(tx, now, repoId);
  }

  await emit(tx, now, 'repo.taken_down', { repoId, purge });
  await audit(tx, now, {
    actorId: actor.id,
    actorKind: actor.kind,
    action: purge ? 'admin.repo.takedown_purge' : 'admin.repo.takedown',
    objectType: 'repo',
    objectId: repoId,
    reason,
    metadata: { ownerId: repo.owner_id, slug: repo.slug, purge },
    requestId: actor.requestId,
  });
}

export async function restoreRepoTx(ctx: AppContext, tx: DbOrTx, repoId: string, actor: Actor, reason: string): Promise<void> {
  const now = ctx.now();
  const repo = await lockRepo(tx, repoId);
  if (!repo || repo.state === 'deleted') throw errors.notFound();
  if (repo.state !== 'taken_down') throw errors.conflict('not_taken_down', '这个仓库没有被下架，不需要恢复。');
  await tx
    .updateTable('repositories')
    .set((eb) => ({
      state: 'active',
      takedown_reason: null,
      taken_down_at: null,
      revision: eb('revision', '+', 1),
      updated_at: now,
    }))
    .where('id', '=', repoId)
    .execute();
  await emit(tx, now, 'repo.restored', { repoId });
  await audit(tx, now, {
    actorId: actor.id,
    actorKind: actor.kind,
    action: 'admin.repo.restore',
    objectType: 'repo',
    objectId: repoId,
    reason,
    metadata: { ownerId: repo.owner_id, slug: repo.slug },
    requestId: actor.requestId,
  });
}

/** 下架某个版本。它是最新版本时，latest 指针退回到上一个仍然公开的版本。 */
export async function takedownReleaseTx(
  ctx: AppContext,
  tx: DbOrTx,
  releaseId: string,
  actor: Actor,
  reason: string,
  purge: boolean,
): Promise<ReleaseRow> {
  const now = ctx.now();
  const peek = await tx.selectFrom('releases').select('repo_id').where('id', '=', releaseId).executeTakeFirst();
  if (!peek) throw errors.notFound();
  const repo = await lockRepo(tx, peek.repo_id);
  const release = await lockRelease(tx, releaseId);
  if (!repo || !release || release.state === 'draft' || repo.state === 'deleted') throw errors.notFound();
  if (release.state === 'removed') throw errors.conflict('release_removed', '这个版本已被发布者撤下。');
  if (release.state === 'taken_down' && !(purge && release.purged_at === null)) {
    throw errors.conflict('already_taken_down', '这个版本已经处于下架状态。');
  }

  if (purge) await dropReleaseFiles(ctx, tx, [releaseId], { purgeNow: true });
  const updated = await tx
    .updateTable('releases')
    .set({
      state: 'taken_down',
      removed_at: release.removed_at ?? now,
      removed_by: 'admin',
      removal_reason: reason,
      purged_at: purge ? now : release.purged_at,
      updated_at: now,
    })
    .where('id', '=', releaseId)
    .returningAll()
    .executeTakeFirstOrThrow();
  await refreshLatest(tx, now, release.repo_id);
  await emit(tx, now, 'release.taken_down', { releaseId, repoId: release.repo_id, purge });
  await audit(tx, now, {
    actorId: actor.id,
    actorKind: actor.kind,
    action: purge ? 'admin.release.takedown_purge' : 'admin.release.takedown',
    objectType: 'release',
    objectId: releaseId,
    reason,
    metadata: { repoId: release.repo_id, version: release.version, purge },
    requestId: actor.requestId,
  });
  return updated;
}

export async function restoreReleaseTx(
  ctx: AppContext,
  tx: DbOrTx,
  releaseId: string,
  actor: Actor,
  reason: string,
): Promise<ReleaseRow> {
  const now = ctx.now();
  const peek = await tx.selectFrom('releases').select('repo_id').where('id', '=', releaseId).executeTakeFirst();
  if (!peek) throw errors.notFound();
  const repo = await lockRepo(tx, peek.repo_id);
  const release = await lockRelease(tx, releaseId);
  if (!repo || !release || release.state === 'draft' || repo.state === 'deleted') throw errors.notFound();
  if (release.state !== 'taken_down') throw errors.conflict('not_taken_down', '这个版本没有被下架，不需要恢复。');
  if (release.purged_at !== null) {
    throw errors.conflict('release_purged', '这个版本的文件已在加急处置中清除，不能恢复。发布者可以重新发布一个新版本。');
  }
  const updated = await tx
    .updateTable('releases')
    .set({ state: 'published', removed_at: null, removed_by: null, removal_reason: null, updated_at: now })
    .where('id', '=', releaseId)
    .returningAll()
    .executeTakeFirstOrThrow();
  await refreshLatest(tx, now, release.repo_id);
  await emit(tx, now, 'release.restored', { releaseId, repoId: release.repo_id });
  await audit(tx, now, {
    actorId: actor.id,
    actorKind: actor.kind,
    action: 'admin.release.restore',
    objectType: 'release',
    objectId: releaseId,
    reason,
    metadata: { repoId: release.repo_id, version: release.version },
    requestId: actor.requestId,
  });
  return updated;
}

export async function setAccountFrozenTx(
  ctx: AppContext,
  tx: DbOrTx,
  userId: string,
  actor: Actor,
  frozen: boolean,
  reason: string,
): Promise<void> {
  const now = ctx.now();
  const user = await tx.selectFrom('users').selectAll().where('id', '=', userId).forUpdate().executeTakeFirst();
  if (!user || user.account_state === 'deleted') throw errors.notFound();
  if (frozen) {
    if (user.role === 'admin') throw errors.conflict('cannot_freeze_admin', '不能冻结管理员账号。请先撤销其管理员角色。');
    if (user.account_state === 'frozen') throw errors.conflict('already_frozen', '这个账号已经处于冻结状态。');
  } else if (user.account_state !== 'frozen') {
    throw errors.conflict('not_frozen', '这个账号没有被冻结。');
  }
  await tx
    .updateTable('users')
    .set({ account_state: frozen ? 'frozen' : 'active', frozen_reason: frozen ? reason : null, updated_at: now })
    .where('id', '=', userId)
    .execute();
  await audit(tx, now, {
    actorId: actor.id,
    actorKind: actor.kind,
    action: frozen ? 'admin.user.freeze' : 'admin.user.unfreeze',
    objectType: 'user',
    objectId: userId,
    reason,
    metadata: { handle: user.handle },
    requestId: actor.requestId,
  });
}
