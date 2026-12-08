/**
 * 举报与权利人联系渠道。
 *
 * 任何人都可以举报公开的仓库或版本；未登录时需要留下联系邮箱，用于回复处理结果。
 * 提交后得到一个查询凭证，凭它可以随时查看处理进度和处置理由。
 */
import type { ReportAction, ReportCategory, ReportReceipt, ReportStatus } from '@damox/contracts';
import { inTransaction } from '../db/connection';
import { audit } from '../domain/audit';
import { emit } from '../domain/outbox';
import { assertReleaseReadable, findRelease } from '../domain/releases';
import { assertRepoReadable, findRepoById, iso, viewerOf } from '../domain/repos';
import { beginIdempotent, finishIdempotent, idempotencyFor, ipHash, rateLimit } from '../http/guards';
import { Reply, type Handlers } from '../http/router';
import { randomToken, safeEqual, sha256Hex } from '../lib/crypto';
import { errors } from '../lib/errors';
import { newId } from '../lib/ids';

export const reportHandlers = {
  createReport: async ({ ctx, c, auth, body, idempotencyKey, requestId }) => {
    const viewer = viewerOf(auth);
    if (!viewer.userId && !body.contactEmail) {
      const message = '未登录时请留下联系邮箱，我们用它回复处理结果。';
      throw errors.invalid('contact_required', message, {
        issues: [{ path: 'contactEmail', code: 'contact_required', message }],
      });
    }

    // 举报对象必须是举报人看得到的公开内容。
    let repoId: string;
    let releaseId: string | null = null;
    if (body.targetType === 'release') {
      const release = await findRelease(ctx.db, body.targetId);
      const repo = release ? await findRepoById(ctx.db, release.repo_id) : undefined;
      const readable = assertReleaseReadable(release, repo, viewer);
      if (readable.release.state === 'draft') throw errors.notFound();
      repoId = readable.repo.id;
      releaseId = readable.release.id;
    } else {
      repoId = assertRepoReadable(await findRepoById(ctx.db, body.targetId), viewer).id;
    }

    const scope = viewer.userId ?? `ip:${ipHash(ctx, c)}`;
    await rateLimit(ctx, `report:${scope}`, ctx.config.rateLimits.reportsPerHour, 3600, '举报提交过于频繁，请稍后再试。');
    const idem = idempotencyFor(idempotencyKey, scope, 'createReport', body);

    const reply = await inTransaction(ctx.db, async (tx) => {
      const now = ctx.now();
      const replay = await beginIdempotent(tx, idem, now);
      if (replay) return replay as Reply<ReportReceipt>;
      const id = newId(now.getTime());
      const trackingCode = randomToken(18);
      await tx
        .insertInto('reports')
        .values({
          id,
          target_type: body.targetType,
          repo_id: repoId,
          release_id: releaseId,
          reporter_id: viewer.userId,
          contact_email: body.contactEmail?.trim() ?? null,
          rights_holder: body.rightsHolder ?? false,
          category: body.category,
          details: body.details.trim(),
          tracking_hash: sha256Hex(trackingCode),
          created_at: now,
        })
        .execute();
      await emit(tx, now, 'report.created', { reportId: id, category: body.category, rightsHolder: body.rightsHolder ?? false });
      await audit(tx, now, {
        actorId: viewer.userId,
        actorKind: 'user',
        action: 'report.create',
        objectType: 'report',
        objectId: id,
        metadata: { targetType: body.targetType, repoId, releaseId, category: body.category },
        requestId,
      });
      const receipt: ReportReceipt = { id, status: 'open', trackingCode, createdAt: iso(now) };
      await finishIdempotent(tx, idem, 201, receipt);
      return new Reply(201, receipt);
    });
    ctx.hooks.onWorkEnqueued?.();
    return reply;
  },

  getReportStatus: async ({ ctx, params, query }) => {
    const report = await ctx.db.selectFrom('reports').selectAll().where('id', '=', params.id).executeTakeFirst();
    // 凭证不对与举报不存在给出同样的回答。
    if (!report || !safeEqual(report.tracking_hash, sha256Hex(query.code))) {
      throw errors.notFound('没有找到这条举报，或者查询凭证不正确。');
    }
    return {
      id: report.id,
      status: report.status,
      category: report.category as ReportCategory,
      createdAt: iso(report.created_at),
      decidedAt: report.decided_at ? iso(report.decided_at) : null,
      action: report.decision_action as ReportAction | null,
      reason: report.decision_reason,
    } satisfies ReportStatus;
  },
} satisfies Pick<Handlers, 'createReport' | 'getReportStatus'>;
