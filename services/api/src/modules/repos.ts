/**
 * 仓库：搜索与浏览、创建、维护、软删除、星标。
 */
import { sql } from 'kysely';
import { repoSlug, validateRepoName, type RepoPage, type StarState } from '@damox/contracts';
import { inTransaction, isUniqueViolation } from '../db/connection';
import { audit } from '../domain/audit';
import { decodeCursor, encodeCursor, isUuidText } from '../domain/cursor';
import { softDeleteRepoTx } from '../domain/lifecycle';
import { lockQuota } from '../domain/quota';
import {
  assertCanPublish,
  assertRepoOwner,
  assertRepoReadable,
  buildSearchText,
  findRepoById,
  findRepoBySlug,
  iso,
  presentRepo,
  presentRepoDetail,
  searchPatterns,
  selectRepos,
  viewerOf,
  wherePublic,
} from '../domain/repos';
import { beginIdempotent, finishIdempotent, idempotencyFor, rateLimit } from '../http/guards';
import { Reply, type Handlers } from '../http/router';
import { AppError, errors } from '../lib/errors';
import { newId } from '../lib/ids';

const invalidCursor = () => errors.invalid('invalid_cursor', '分页游标无效，请从第一页重新开始。');

/** 一句话用途是列表里每一行都要显示的内容，不能留空。 */
function requiredSummary(input: string): string {
  const summary = input.trim();
  if (!summary) {
    const message = '请用一句话写明这个模型的用途。';
    throw errors.invalid('summary_required', message, {
      issues: [{ path: 'summary', code: 'summary_required', message }],
    });
  }
  return summary;
}

export const repoHandlers = {
  listRepos: async ({ ctx, query }) => {
    let builder = wherePublic(selectRepos(ctx.db));
    for (const pattern of searchPatterns(query.q)) {
      builder = builder.where(sql<boolean>`r.search_text LIKE ${pattern}`);
    }
    if (query.task) builder = builder.where('r.task', '=', query.task);
    if (query.license) builder = builder.where('r.license', '=', query.license);
    if (query.format) builder = builder.where(sql<boolean>`${query.format} = ANY(r.formats)`);
    if (query.owner) builder = builder.where('u.handle', '=', query.owner.toLowerCase());

    if (query.sort === 'stars') {
      const cursor = decodeCursor(query.cursor, ['number', 'string']) as [number, string] | null;
      if (cursor) {
        if (!Number.isInteger(cursor[0]) || !isUuidText(cursor[1])) throw invalidCursor();
        builder = builder.where(sql<boolean>`(r.star_count, r.id) < (${cursor[0]}::integer, ${cursor[1]}::uuid)`);
      }
      builder = builder.orderBy('r.star_count', 'desc').orderBy('r.id', 'desc');
    } else {
      const cursor = decodeCursor(query.cursor, ['string', 'string']) as [string, string] | null;
      if (cursor) {
        if (Number.isNaN(Date.parse(cursor[0])) || !isUuidText(cursor[1])) throw invalidCursor();
        builder = builder.where(
          sql<boolean>`(r.content_updated_at, r.id) < (${cursor[0]}::timestamptz, ${cursor[1]}::uuid)`,
        );
      }
      builder = builder.orderBy('r.content_updated_at', 'desc').orderBy('r.id', 'desc');
    }

    const rows = await builder.limit(query.limit + 1).execute();
    const items = rows.slice(0, query.limit);
    const last = items[items.length - 1];
    let nextCursor: string | null = null;
    if (rows.length > query.limit && last) {
      nextCursor =
        query.sort === 'stars'
          ? encodeCursor([last.star_count, last.id])
          : encodeCursor([iso(last.content_updated_at ?? last.created_at), last.id]);
    }
    return { items: items.map(presentRepo), nextCursor } satisfies RepoPage;
  },

  createRepo: async ({ ctx, user, auth, body, idempotencyKey, requestId }) => {
    assertCanPublish(user);
    const name = body.name.trim();
    const check = validateRepoName(name);
    if (!check.ok) {
      throw errors.invalid(check.code, check.message, {
        issues: [{ path: 'name', code: check.code, message: check.message }],
      });
    }
    const summary = requiredSummary(body.summary);
    await rateLimit(ctx, `repo-create:${user.id}`, ctx.config.rateLimits.repoCreatePerHour, 3600);
    const idem = idempotencyFor(idempotencyKey, user.id, 'createRepo', body);
    const viewer = viewerOf(auth);

    try {
      return await inTransaction(ctx.db, async (tx) => {
        const now = ctx.now();
        const replay = await beginIdempotent(tx, idem, now);
        if (replay) return replay as Reply<never>;

        // 用配额行作为这个账号的互斥点，避免并发创建突破仓库数上限。
        await lockQuota(tx, user.id);
        const existing = await tx
          .selectFrom('repositories')
          .select((eb) => eb.fn.countAll<number>().as('n'))
          .where('owner_id', '=', user.id)
          .where('state', '<>', 'deleted')
          .executeTakeFirstOrThrow();
        if (Number(existing.n) >= ctx.config.limits.maxReposPerUser) {
          throw errors.tooLarge('too_many_repos', `每个账号最多创建 ${ctx.config.limits.maxReposPerUser} 个仓库。`);
        }

        const id = newId(now.getTime());
        await tx
          .insertInto('repositories')
          .values({
            id,
            owner_id: user.id,
            name,
            slug: repoSlug(name),
            summary,
            task: body.task,
            search_text: buildSearchText({ ownerHandle: user.handle, name, summary, task: body.task }),
            created_at: now,
            updated_at: now,
          })
          .execute();
        await audit(tx, now, {
          actorId: user.id,
          actorKind: 'user',
          action: 'repo.create',
          objectType: 'repo',
          objectId: id,
          metadata: { name, task: body.task },
          requestId,
        });
        const row = await findRepoById(tx, id);
        const detail = await presentRepoDetail(tx, row!, viewer);
        await finishIdempotent(tx, idem, 201, detail);
        return new Reply(201, detail);
      });
    } catch (error) {
      if (isUniqueViolation(error, 'repositories_owner_slug_key')) {
        throw errors.conflict('repo_name_taken', `你名下已经有一个叫「${name}」的仓库（仓库名不区分大小写）。`);
      }
      throw error;
    }
  },

  getRepo: async ({ ctx, auth, params }) => {
    const viewer = viewerOf(auth);
    const repo = assertRepoReadable(await findRepoBySlug(ctx.db, params.owner, params.slug), viewer);
    return presentRepoDetail(ctx.db, repo, viewer);
  },

  updateRepo: async ({ ctx, user, auth, params, body, ifMatch, requestId }) => {
    assertCanPublish(user);
    const viewer = viewerOf(auth);
    const repo = assertRepoOwner(await findRepoById(ctx.db, params.id), user);
    if (repo.state !== 'active') {
      throw errors.conflict('repo_taken_down', '仓库处于下架状态，暂时不能修改。');
    }
    const summary = body.summary !== undefined ? requiredSummary(body.summary) : repo.summary;
    const task = body.task ?? repo.task;
    return inTransaction(ctx.db, async (tx) => {
      const now = ctx.now();
      const updated = await tx
        .updateTable('repositories')
        .set((eb) => ({
          summary,
          task,
          search_text: buildSearchText({ ownerHandle: repo.owner_handle, name: repo.name, summary, task }),
          revision: eb('revision', '+', 1),
          updated_at: now,
        }))
        .where('id', '=', repo.id)
        .where('revision', '=', ifMatch)
        .where('state', '=', 'active')
        .executeTakeFirst();
      if (updated.numUpdatedRows === 0n) {
        throw errors.conflict('revision_conflict', '仓库已经在别处被修改。请刷新后再改。', {
          currentRevision: (await findRepoById(tx, repo.id))?.revision ?? null,
        });
      }
      await audit(tx, now, {
        actorId: user.id,
        actorKind: 'user',
        action: 'repo.update',
        objectType: 'repo',
        objectId: repo.id,
        metadata: { fields: Object.keys(body) },
        requestId,
      });
      return presentRepoDetail(tx, (await findRepoById(tx, repo.id))!, viewer);
    });
  },

  deleteRepo: async ({ ctx, user, params, requestId }) => {
    const repo = assertRepoOwner(await findRepoById(ctx.db, params.id), user);
    await inTransaction(ctx.db, (tx) =>
      softDeleteRepoTx(ctx, tx, repo.id, { id: user.id, kind: 'user', requestId }),
    );
    ctx.hooks.onWorkEnqueued?.();
  },

  starRepo: async ({ ctx, user, auth, params }) => {
    const repo = assertRepoReadable(await findRepoById(ctx.db, params.id), viewerOf(auth));
    if (repo.state !== 'active') throw new AppError(409, 'repo_taken_down', '仓库处于下架状态，暂时不能收藏。');
    return inTransaction(ctx.db, async (tx) => {
      const inserted = await tx
        .insertInto('stars')
        .values({ user_id: user.id, repo_id: repo.id, created_at: ctx.now() })
        .onConflict((oc) => oc.columns(['user_id', 'repo_id']).doNothing())
        .executeTakeFirst();
      // 只有真的新增了一行才加计数：重复请求不会多算。
      if ((inserted.numInsertedOrUpdatedRows ?? 0n) > 0n) {
        await tx
          .updateTable('repositories')
          .set((eb) => ({ star_count: eb('star_count', '+', 1) }))
          .where('id', '=', repo.id)
          .execute();
      }
      const current = await tx.selectFrom('repositories').select('star_count').where('id', '=', repo.id).executeTakeFirstOrThrow();
      return { starred: true, starCount: current.star_count } satisfies StarState;
    });
  },

  unstarRepo: async ({ ctx, user, auth, params }) => {
    const repo = await findRepoById(ctx.db, params.id);
    if (!repo || repo.state === 'deleted') throw errors.notFound();
    return inTransaction(ctx.db, async (tx) => {
      const removed = await tx
        .deleteFrom('stars')
        .where('user_id', '=', user.id)
        .where('repo_id', '=', repo.id)
        .executeTakeFirst();
      if (removed.numDeletedRows > 0n) {
        await tx
          .updateTable('repositories')
          .set({ star_count: sql<number>`greatest(star_count - 1, 0)` })
          .where('id', '=', repo.id)
          .execute();
      } else {
        // 没有收藏过：只有看得到这个仓库的人才能得到它的计数。
        assertRepoReadable(repo, viewerOf(auth));
      }
      const current = await tx.selectFrom('repositories').select('star_count').where('id', '=', repo.id).executeTakeFirstOrThrow();
      return { starred: false, starCount: current.star_count } satisfies StarState;
    });
  },
} satisfies Pick<
  Handlers,
  'listRepos' | 'createRepo' | 'getRepo' | 'updateRepo' | 'deleteRepo' | 'starRepo' | 'unstarRepo'
>;
