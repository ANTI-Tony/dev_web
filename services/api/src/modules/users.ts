/**
 * 本人资料、本人的仓库与收藏、公开的个人主页，以及账号删除。
 */
import { sql } from 'kysely';
import type { RepoPage, UserProfile } from '@damox/contracts';
import { inTransaction } from '../db/connection';
import { audit } from '../domain/audit';
import { decodeTimeCursor, encodeCursor } from '../domain/cursor';
import { softDeleteRepoTx } from '../domain/lifecycle';
import { iso, presentRepo, selectRepos, wherePublic } from '../domain/repos';
import { abortUploadsTx } from '../domain/uploads';
import type { Handlers } from '../http/router';
import { clearSessionCookie } from '../http/session';
import { errors } from '../lib/errors';
import { loadMe } from './auth';

export const userHandlers = {
  getMe: async ({ ctx, user }) => loadMe(ctx.db, user.id),

  updateMe: async ({ ctx, user, body, requestId }) => {
    const now = ctx.now();
    const changes: { display_name?: string; bio?: string } = {};
    if (body.displayName !== undefined) changes.display_name = body.displayName.trim();
    if (body.bio !== undefined) changes.bio = body.bio.trim();
    if (Object.keys(changes).length > 0) {
      await inTransaction(ctx.db, async (tx) => {
        await tx.updateTable('users').set({ ...changes, updated_at: now }).where('id', '=', user.id).execute();
        await audit(tx, now, {
          actorId: user.id,
          actorKind: 'user',
          action: 'user.update_profile',
          objectType: 'user',
          objectId: user.id,
          metadata: { fields: Object.keys(changes) },
          requestId,
        });
      });
    }
    return loadMe(ctx.db, user.id);
  },

  deleteMe: async ({ ctx, c, user, body, requestId }) => {
    if (body.confirmHandle.trim().toLowerCase() !== user.handle) {
      throw errors.invalid('confirmation_mismatch', '填写的用户名与当前账号不一致，账号没有被删除。', {
        issues: [{ path: 'confirmHandle', code: 'confirmation_mismatch', message: '请填写你自己的用户名。' }],
      });
    }
    await inTransaction(ctx.db, async (tx) => {
      const now = ctx.now();
      const actor = { id: user.id, kind: 'user' as const, requestId };
      const repos = await tx
        .selectFrom('repositories')
        .select('id')
        .where('owner_id', '=', user.id)
        .where('state', '<>', 'deleted')
        .orderBy('id')
        .execute();
      for (const repo of repos) {
        await softDeleteRepoTx(ctx, tx, repo.id, actor, { action: 'repo.delete', reason: '账号删除' });
      }
      await abortUploadsTx(tx, now, { ownerId: user.id });

      // 收藏随账号清除；先把计数还回去，再删记录。
      await tx
        .updateTable('repositories')
        .set((eb) => ({ star_count: sql<number>`greatest(${eb.ref('star_count')} - 1, 0)` }))
        .where('id', 'in', (qb) => qb.selectFrom('stars').select('repo_id').where('user_id', '=', user.id))
        .execute();
      await tx.deleteFrom('stars').where('user_id', '=', user.id).execute();

      await tx.deleteFrom('identities').where('user_id', '=', user.id).execute();
      await tx
        .updateTable('sessions')
        .set({ revoked_at: now })
        .where('user_id', '=', user.id)
        .where('revoked_at', 'is', null)
        .execute();
      // 用户名保留为墓碑，不会被别人注册后冒充；其余个人资料清空。
      await tx
        .updateTable('users')
        .set({ account_state: 'deleted', display_name: '', bio: '', frozen_reason: null, deleted_at: now, updated_at: now })
        .where('id', '=', user.id)
        .execute();
      await audit(tx, now, {
        actorId: user.id,
        actorKind: 'user',
        action: 'user.delete_account',
        objectType: 'user',
        objectId: user.id,
        metadata: { repos: repos.length },
        requestId,
      });
    });
    clearSessionCookie(ctx, c);
    ctx.hooks.onWorkEnqueued?.();
  },

  listMyRepos: async ({ ctx, user, query }) => {
    const cursor = decodeTimeCursor(query.cursor);
    let builder = selectRepos(ctx.db).where('r.owner_id', '=', user.id).where('r.state', '<>', 'deleted');
    if (cursor) {
      builder = builder.where(sql<boolean>`(r.created_at, r.id) < (${cursor.at}::timestamptz, ${cursor.id}::uuid)`);
    }
    const rows = await builder
      .orderBy('r.created_at', 'desc')
      .orderBy('r.id', 'desc')
      .limit(query.limit + 1)
      .execute();
    const items = rows.slice(0, query.limit);
    const last = items[items.length - 1];
    return {
      items: items.map(presentRepo),
      nextCursor: rows.length > query.limit && last ? encodeCursor([iso(last.created_at), last.id]) : null,
    } satisfies RepoPage;
  },

  listMyStars: async ({ ctx, user, query }) => {
    const cursor = decodeTimeCursor(query.cursor);
    let builder = wherePublic(selectRepos(ctx.db))
      .innerJoin('stars as s', 's.repo_id', 'r.id')
      .select('s.created_at as starred_at')
      .where('s.user_id', '=', user.id);
    if (cursor) {
      builder = builder.where(sql<boolean>`(s.created_at, s.repo_id) < (${cursor.at}::timestamptz, ${cursor.id}::uuid)`);
    }
    const rows = await builder
      .orderBy('s.created_at', 'desc')
      .orderBy('s.repo_id', 'desc')
      .limit(query.limit + 1)
      .execute();
    const items = rows.slice(0, query.limit);
    const last = items[items.length - 1];
    return {
      items: items.map(presentRepo),
      nextCursor: rows.length > query.limit && last ? encodeCursor([iso(last.starred_at), last.id]) : null,
    } satisfies RepoPage;
  },

  getUser: async ({ ctx, params }) => {
    const user = await ctx.db
      .selectFrom('users')
      .select(['id', 'handle', 'display_name', 'bio', 'created_at'])
      .where('handle', '=', params.handle.toLowerCase())
      .where('account_state', '<>', 'deleted')
      .executeTakeFirst();
    if (!user) throw errors.notFound('没有这个用户。');
    const repos = await ctx.db
      .selectFrom('repositories')
      .select((eb) => eb.fn.countAll<number>().as('n'))
      .where('owner_id', '=', user.id)
      .where('state', '=', 'active')
      .where('latest_release_id', 'is not', null)
      .executeTakeFirstOrThrow();
    return {
      id: user.id,
      handle: user.handle,
      displayName: user.display_name,
      bio: user.bio,
      createdAt: iso(user.created_at),
      publicRepoCount: Number(repos.n),
    } satisfies UserProfile;
  },
} satisfies Pick<Handlers, 'getMe' | 'updateMe' | 'deleteMe' | 'listMyRepos' | 'listMyStars' | 'getUser'>;
