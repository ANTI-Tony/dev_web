/**
 * 管理：举报队列、下架与恢复、冻结发布者、调整配额、审计与运行指标。
 * 每个处置动作都必须写明理由，并与动作本身在同一事务里记入审计。
 */
import { sql } from 'kysely';
import type {
  AdminReport,
  AdminReportPage,
  AdminUser,
  AdminUserPage,
  AuditPage,
  RepoPage,
  ReportAction,
  ReportCategory,
} from '@damox/contracts';
import { inTransaction, type DbOrTx } from '../db/connection';
import { audit } from '../domain/audit';
import { decodeCursor, decodeTimeCursor, encodeCursor } from '../domain/cursor';
import {
  restoreReleaseTx,
  restoreRepoTx,
  setAccountFrozenTx,
  takedownReleaseTx,
  takedownRepoTx,
} from '../domain/lifecycle';
import { applyQuota, countActiveUploads, lockQuota, presentQuota } from '../domain/quota';
import { presentReleaseSummary } from '../domain/releases';
import { findRepoById, iso, presentRepo, presentRepoDetail, searchPatterns, selectRepos, viewerOf } from '../domain/repos';
import { collectOpsStats } from '../domain/stats';
import type { Handlers } from '../http/router';
import { errors } from '../lib/errors';

function selectReports(db: DbOrTx) {
  return db
    .selectFrom('reports as p')
    .innerJoin('repositories as r', 'r.id', 'p.repo_id')
    .innerJoin('users as o', 'o.id', 'r.owner_id')
    .leftJoin('releases as rl', 'rl.id', 'p.release_id')
    .leftJoin('users as ru', 'ru.id', 'p.reporter_id')
    .leftJoin('users as du', 'du.id', 'p.decided_by')
    .select([
      'p.id',
      'p.status',
      'p.category',
      'p.details',
      'p.target_type',
      'p.repo_id',
      'p.release_id',
      'p.reporter_id',
      'p.contact_email',
      'p.rights_holder',
      'p.created_at',
      'p.decision_action',
      'p.decision_reason',
      'p.decided_at',
      'r.name as repo_name',
      'r.slug as repo_slug',
      'r.state as repo_state',
      'r.owner_id',
      'o.handle as owner_handle',
      'rl.version as release_version',
      'rl.state as release_state',
      'ru.handle as reporter_handle',
      'du.handle as decider_handle',
    ]);
}

type ReportRecord = Awaited<ReturnType<ReturnType<typeof selectReports>['executeTakeFirstOrThrow']>>;

function presentReport(row: ReportRecord): AdminReport {
  return {
    id: row.id,
    status: row.status,
    category: row.category as ReportCategory,
    details: row.details,
    targetType: row.target_type,
    target: {
      repoId: row.repo_id,
      releaseId: row.release_id,
      owner: row.owner_handle,
      ownerId: row.owner_id,
      name: row.repo_name,
      slug: row.repo_slug,
      version: row.release_version,
      repoState: row.repo_state,
      releaseState: row.release_state === 'draft' ? null : row.release_state,
    },
    reporter: {
      userId: row.reporter_id,
      handle: row.reporter_handle,
      contactEmail: row.contact_email,
      rightsHolder: row.rights_holder,
    },
    createdAt: iso(row.created_at),
    decision:
      row.decision_action && row.decided_at
        ? {
            action: row.decision_action as ReportAction,
            reason: row.decision_reason ?? '',
            decidedBy: row.decider_handle,
            decidedAt: iso(row.decided_at),
          }
        : null,
  };
}

async function loadAdminUser(db: DbOrTx, userId: string): Promise<AdminUser> {
  const user = await db.selectFrom('users').selectAll().where('id', '=', userId).executeTakeFirst();
  if (!user) throw errors.notFound();
  const [quota, repos, activeUploads] = await Promise.all([
    db.selectFrom('quotas').selectAll().where('user_id', '=', userId).executeTakeFirst(),
    db
      .selectFrom('repositories')
      .select((eb) => eb.fn.countAll<number>().as('n'))
      .where('owner_id', '=', userId)
      .where('state', '<>', 'deleted')
      .executeTakeFirstOrThrow(),
    countActiveUploads(db, userId),
  ]);
  return {
    id: user.id,
    handle: user.handle,
    displayName: user.display_name,
    role: user.role,
    accountState: user.account_state,
    frozenReason: user.frozen_reason,
    createdAt: iso(user.created_at),
    repoCount: Number(repos.n),
    quota: quota ? presentQuota(quota, activeUploads) : null,
  };
}

export const adminHandlers = {
  adminListReports: async ({ ctx, query }) => {
    const cursor = decodeTimeCursor(query.cursor);
    // 待处理的按先来后到排；已处理的按最近的在前。
    const oldestFirst = query.status === 'open';
    let builder = selectReports(ctx.db);
    if (query.status) builder = builder.where('p.status', '=', query.status);
    if (cursor) {
      builder = oldestFirst
        ? builder.where(sql<boolean>`(p.created_at, p.id) > (${cursor.at}::timestamptz, ${cursor.id}::uuid)`)
        : builder.where(sql<boolean>`(p.created_at, p.id) < (${cursor.at}::timestamptz, ${cursor.id}::uuid)`);
    }
    const direction = oldestFirst ? 'asc' : 'desc';
    const rows = await builder
      .orderBy('p.created_at', direction)
      .orderBy('p.id', direction)
      .limit(query.limit + 1)
      .execute();
    const items = rows.slice(0, query.limit);
    const last = items[items.length - 1];
    return {
      items: items.map(presentReport),
      nextCursor: rows.length > query.limit && last ? encodeCursor([iso(last.created_at), last.id]) : null,
    } satisfies AdminReportPage;
  },

  adminDecideReport: async ({ ctx, user, params, body, requestId }) => {
    const actor = { id: user.id, kind: 'admin' as const, requestId };
    await inTransaction(ctx.db, async (tx) => {
      const now = ctx.now();
      const report = await tx.selectFrom('reports').selectAll().where('id', '=', params.id).forUpdate().executeTakeFirst();
      if (!report) throw errors.notFound();
      if (report.status !== 'open') {
        throw errors.conflict('already_decided', '这条举报已经处理过了。', { status: report.status });
      }
      const repo = await tx
        .selectFrom('repositories')
        .select(['id', 'owner_id', 'state'])
        .where('id', '=', report.repo_id)
        .executeTakeFirstOrThrow();

      const reason = `${body.reason}（举报 ${report.id}）`;
      if (body.action === 'takedown_repo') {
        if (repo.state === 'deleted') throw errors.conflict('repo_deleted', '这个仓库已经被发布者删除。');
        // 已经下架的不重复执行；加急清除仍然要执行。
        if (repo.state === 'active' || body.purge) {
          await takedownRepoTx(ctx, tx, repo.id, actor, reason, body.purge ?? false);
        }
      } else if (body.action === 'takedown_release') {
        if (!report.release_id) {
          throw errors.invalid('release_target_required', '这条举报针对的是整个仓库，不能按版本下架。请选择下架仓库。');
        }
        const release = await tx.selectFrom('releases').select(['state', 'purged_at']).where('id', '=', report.release_id).executeTakeFirstOrThrow();
        if (release.state === 'published' || (body.purge && release.state === 'taken_down' && !release.purged_at)) {
          await takedownReleaseTx(ctx, tx, report.release_id, actor, reason, body.purge ?? false);
        } else if (release.state !== 'taken_down') {
          throw errors.conflict('release_removed', '这个版本已被发布者撤下。');
        }
      } else if (body.action === 'freeze_owner') {
        const owner = await tx.selectFrom('users').select('account_state').where('id', '=', repo.owner_id).executeTakeFirstOrThrow();
        if (owner.account_state === 'active') await setAccountFrozenTx(ctx, tx, repo.owner_id, actor, true, reason);
        else if (owner.account_state === 'deleted') throw errors.conflict('owner_deleted', '发布者的账号已经删除。');
      }

      await tx
        .updateTable('reports')
        .set({
          status: body.action === 'dismiss' ? 'dismissed' : 'actioned',
          decision_action: body.action,
          decision_reason: body.reason,
          decided_by: user.id,
          decided_at: now,
        })
        .where('id', '=', report.id)
        .execute();
      await audit(tx, now, {
        actorId: user.id,
        actorKind: 'admin',
        action: 'admin.report.decide',
        objectType: 'report',
        objectId: report.id,
        reason: body.reason,
        metadata: { action: body.action, purge: body.purge ?? false, repoId: report.repo_id, releaseId: report.release_id },
        requestId,
      });
    });
    ctx.hooks.onWorkEnqueued?.();
    return presentReport(await selectReports(ctx.db).where('p.id', '=', params.id).executeTakeFirstOrThrow());
  },

  adminListRepos: async ({ ctx, query }) => {
    const cursor = decodeTimeCursor(query.cursor);
    let builder = selectRepos(ctx.db);
    if (query.state) builder = builder.where('r.state', '=', query.state);
    for (const pattern of searchPatterns(query.q)) {
      builder = builder.where(sql<boolean>`r.search_text LIKE ${pattern}`);
    }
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

  adminTakedownRepo: async ({ ctx, user, auth, params, body, requestId }) => {
    await inTransaction(ctx.db, (tx) =>
      takedownRepoTx(ctx, tx, params.id, { id: user.id, kind: 'admin', requestId }, body.reason, body.purge ?? false),
    );
    ctx.hooks.onWorkEnqueued?.();
    return presentRepoDetail(ctx.db, (await findRepoById(ctx.db, params.id))!, viewerOf(auth));
  },

  adminRestoreRepo: async ({ ctx, user, auth, params, body, requestId }) => {
    await inTransaction(ctx.db, (tx) =>
      restoreRepoTx(ctx, tx, params.id, { id: user.id, kind: 'admin', requestId }, body.reason),
    );
    return presentRepoDetail(ctx.db, (await findRepoById(ctx.db, params.id))!, viewerOf(auth));
  },

  adminTakedownRelease: async ({ ctx, user, params, body, requestId }) => {
    const release = await inTransaction(ctx.db, (tx) =>
      takedownReleaseTx(ctx, tx, params.id, { id: user.id, kind: 'admin', requestId }, body.reason, body.purge ?? false),
    );
    ctx.hooks.onWorkEnqueued?.();
    const repo = await findRepoById(ctx.db, release.repo_id);
    return presentReleaseSummary(release, repo?.latest_release_id ?? null);
  },

  adminRestoreRelease: async ({ ctx, user, params, body, requestId }) => {
    const release = await inTransaction(ctx.db, (tx) =>
      restoreReleaseTx(ctx, tx, params.id, { id: user.id, kind: 'admin', requestId }, body.reason),
    );
    const repo = await findRepoById(ctx.db, release.repo_id);
    return presentReleaseSummary(release, repo?.latest_release_id ?? null);
  },

  adminListUsers: async ({ ctx, query }) => {
    const cursor = decodeTimeCursor(query.cursor);
    let builder = ctx.db.selectFrom('users').select(['id', 'created_at']);
    const term = query.q?.trim().toLowerCase();
    if (term) {
      const pattern = `%${term.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;
      builder = builder.where((eb) =>
        eb.or([eb('handle', 'like', pattern), eb(eb.fn('lower', ['display_name']), 'like', pattern)]),
      );
    }
    if (cursor) {
      builder = builder.where(sql<boolean>`(created_at, id) < (${cursor.at}::timestamptz, ${cursor.id}::uuid)`);
    }
    const rows = await builder
      .orderBy('created_at', 'desc')
      .orderBy('id', 'desc')
      .limit(query.limit + 1)
      .execute();
    const page = rows.slice(0, query.limit);
    const last = page[page.length - 1];
    return {
      items: await Promise.all(page.map((row) => loadAdminUser(ctx.db, row.id))),
      nextCursor: rows.length > query.limit && last ? encodeCursor([iso(last.created_at), last.id]) : null,
    } satisfies AdminUserPage;
  },

  adminFreezeUser: async ({ ctx, user, params, body, requestId }) => {
    await inTransaction(ctx.db, (tx) =>
      setAccountFrozenTx(ctx, tx, params.id, { id: user.id, kind: 'admin', requestId }, true, body.reason),
    );
    return loadAdminUser(ctx.db, params.id);
  },

  adminUnfreezeUser: async ({ ctx, user, params, body, requestId }) => {
    await inTransaction(ctx.db, (tx) =>
      setAccountFrozenTx(ctx, tx, params.id, { id: user.id, kind: 'admin', requestId }, false, body.reason),
    );
    return loadAdminUser(ctx.db, params.id);
  },

  adminUpdateQuota: async ({ ctx, user, params, body, requestId }) => {
    await inTransaction(ctx.db, async (tx) => {
      const now = ctx.now();
      const before = await lockQuota(tx, params.id);
      const after = {
        storage_limit_bytes: body.storageLimitBytes ?? before.storage_limit_bytes,
        max_file_bytes: body.maxFileBytes ?? before.max_file_bytes,
        max_release_bytes: body.maxReleaseBytes ?? before.max_release_bytes,
        max_concurrent_uploads: body.maxConcurrentUploads ?? before.max_concurrent_uploads,
      };
      await tx.updateTable('quotas').set({ ...after, updated_at: now }).where('user_id', '=', params.id).execute();
      await applyQuota(tx, now, params.id, {
        kind: 'adjust',
        refType: 'admin',
        refId: user.id,
        note: `限额调整：${body.reason}`,
      });
      await audit(tx, now, {
        actorId: user.id,
        actorKind: 'admin',
        action: 'admin.quota.update',
        objectType: 'quota',
        objectId: params.id,
        reason: body.reason,
        metadata: {
          before: {
            storageLimitBytes: before.storage_limit_bytes,
            maxFileBytes: before.max_file_bytes,
            maxReleaseBytes: before.max_release_bytes,
            maxConcurrentUploads: before.max_concurrent_uploads,
          },
          after: {
            storageLimitBytes: after.storage_limit_bytes,
            maxFileBytes: after.max_file_bytes,
            maxReleaseBytes: after.max_release_bytes,
            maxConcurrentUploads: after.max_concurrent_uploads,
          },
        },
        requestId,
      });
    });
    return loadAdminUser(ctx.db, params.id);
  },

  adminListAudit: async ({ ctx, query }) => {
    const cursor = decodeCursor(query.cursor, ['number']) as [number] | null;
    let builder = ctx.db
      .selectFrom('audit_events as a')
      .leftJoin('users as u', 'u.id', 'a.actor_id')
      .select([
        'a.id',
        'a.actor_id',
        'a.actor_kind',
        'a.action',
        'a.object_type',
        'a.object_id',
        'a.reason',
        'a.metadata',
        'a.request_id',
        'a.created_at',
        'u.handle as actor_handle',
      ]);
    if (query.objectType) builder = builder.where('a.object_type', '=', query.objectType);
    if (query.objectId) builder = builder.where('a.object_id', '=', query.objectId);
    if (query.action) builder = builder.where('a.action', '=', query.action);
    if (cursor) builder = builder.where('a.id', '<', cursor[0]);
    const rows = await builder.orderBy('a.id', 'desc').limit(query.limit + 1).execute();
    const items = rows.slice(0, query.limit);
    const last = items[items.length - 1];
    return {
      items: items.map((row) => ({
        id: String(row.id),
        actor: { id: row.actor_id, handle: row.actor_handle, kind: row.actor_kind },
        action: row.action,
        objectType: row.object_type,
        objectId: row.object_id,
        reason: row.reason,
        metadata: row.metadata,
        requestId: row.request_id,
        createdAt: iso(row.created_at),
      })),
      nextCursor: rows.length > query.limit && last ? encodeCursor([last.id]) : null,
    } satisfies AuditPage;
  },

  adminGetStats: async ({ ctx }) => collectOpsStats(ctx),
} satisfies Pick<
  Handlers,
  | 'adminListReports'
  | 'adminDecideReport'
  | 'adminListRepos'
  | 'adminTakedownRepo'
  | 'adminRestoreRepo'
  | 'adminTakedownRelease'
  | 'adminRestoreRelease'
  | 'adminListUsers'
  | 'adminFreezeUser'
  | 'adminUnfreezeUser'
  | 'adminUpdateQuota'
  | 'adminListAudit'
  | 'adminGetStats'
>;
