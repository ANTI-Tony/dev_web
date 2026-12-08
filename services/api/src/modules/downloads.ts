/**
 * 下载授权。
 *
 * 每次都先核对仓库可见性、发布状态与处置状态，再签发短期有效的下载地址；
 * 字节由客户端直接从对象存储读取。下架、撤下或删除之后不再签发新的地址，
 * 已经签出的地址最多持续到它自己的有效期（DOWNLOAD_URL_TTL_SECONDS）结束。
 *
 * 下载统计的口径：成功签发的独立下载会话数。同一访客一小时内对同一文件的重复授权
 * （续传、签名过期后重取）算同一个会话。
 */
import type { DownloadGrant, routes } from '@damox/contracts';
import { requireStore } from '../context';
import { inTransaction } from '../db/connection';
import { assertReleaseReadable, findRelease } from '../domain/releases';
import { findRepoById, iso, viewerOf } from '../domain/repos';
import { rateLimit, visitorHash } from '../http/guards';
import type { Handlers, RouteRequest } from '../http/router';
import { errors } from '../lib/errors';
import { newId } from '../lib/ids';

const SESSION_WINDOW_MS = 3600_000;

type GrantRequest = Pick<RouteRequest<(typeof routes)['createDownloadGrant']>, 'ctx' | 'c' | 'auth' | 'params' | 'query'>;

/** 核对可见性与状态、记下载会话、签发短期地址。两个下载接口共用。 */
async function issueGrant({ ctx, c, auth, params, query }: GrantRequest): Promise<DownloadGrant> {
    const viewer = viewerOf(auth);
    const release = await findRelease(ctx.db, params.id);
    const repo = release ? await findRepoById(ctx.db, release.repo_id) : undefined;
    const readable = assertReleaseReadable(release, repo, viewer);

    // 只有公开状态的已发布版本才有下载授权：草稿、未通过校验、已撤下、已下架的都没有，对本人也一样。
    if (readable.release.state === 'draft') {
      throw errors.conflict('not_published', '草稿里的文件不能下载。发布之后才提供下载。');
    }
    if (readable.release.state !== 'published') {
      throw errors.gone('release_unavailable', '这个版本已被撤下或下架，不再提供下载。');
    }
    if (readable.repo.state !== 'active') {
      throw errors.gone('repo_taken_down', '这个仓库已被下架，不再提供下载。');
    }

    const file = await ctx.db
      .selectFrom('release_files as f')
      .innerJoin('blobs as b', 'b.id', 'f.blob_id')
      .select([
        'f.id',
        'f.path',
        'f.size_bytes',
        'f.sha256',
        'f.state',
        'b.object_key',
        'b.verification_state',
        'b.orphaned_at',
        'b.deleting_at',
        'b.deleted_at',
      ])
      .where('f.id', '=', params.fileId)
      .where('f.release_id', '=', readable.release.id)
      .executeTakeFirst();
    if (!file) throw errors.notFound('这个版本里没有这个文件。');
    if (
      file.state !== 'ready' ||
      file.sha256 === null ||
      file.verification_state !== 'verified' ||
      file.orphaned_at !== null ||
      file.deleting_at !== null ||
      file.deleted_at !== null
    ) {
      throw errors.gone('file_unavailable', '这个文件当前不可下载。');
    }

    const store = requireStore(ctx);
    const visitor = visitorHash(ctx, c);
    await rateLimit(ctx, `download:${visitor}`, ctx.config.rateLimits.downloadGrantsPerHour, 3600);

    const now = ctx.now();
    const sessionId = await inTransaction(ctx.db, async (tx) => {
      const windowStart = new Date(now.getTime() - SESSION_WINDOW_MS);
      const lookup = tx
        .selectFrom('download_sessions')
        .select('id')
        .where('file_id', '=', file.id)
        .orderBy('created_at', 'desc')
        .limit(1);
      // 带回了之前的会话就按它找：会话 ID 不可猜测，续传时网络地址变了也仍然算同一次下载。
      // 没带的话，找同一访客近期对同一文件的会话。
      const existing = await (query.session
        ? lookup.where('id', '=', query.session)
        : lookup.where('visitor_hash', '=', visitor).where('created_at', '>', windowStart)
      ).executeTakeFirst();
      if (existing) {
        await tx
          .updateTable('download_sessions')
          .set((eb) => ({ grant_count: eb('grant_count', '+', 1), last_grant_at: now }))
          .where('id', '=', existing.id)
          .execute();
        return existing.id;
      }
      const id = newId(now.getTime());
      await tx
        .insertInto('download_sessions')
        .values({
          id,
          repo_id: readable.repo.id,
          release_id: readable.release.id,
          file_id: file.id,
          user_id: viewer.userId,
          visitor_hash: visitor,
          created_at: now,
          last_grant_at: now,
        })
        .execute();
      await tx
        .updateTable('repositories')
        .set((eb) => ({ download_count: eb('download_count', '+', 1) }))
        .where('id', '=', readable.repo.id)
        .execute();
      return id;
    });

    const ttl = ctx.config.limits.downloadUrlTtlSeconds;
    const fileName = file.path.split('/').pop() ?? 'download';
    return {
      url: store.presignGetObject({ key: file.object_key, fileName, expiresInSeconds: ttl, now }),
      expiresAt: iso(new Date(now.getTime() + ttl * 1000)),
      sizeBytes: file.size_bytes,
      sha256: file.sha256,
      path: file.path,
      fileName,
      sessionId,
    } satisfies DownloadGrant;
}

export const downloadHandlers = {
  createDownloadGrant: (request) => issueGrant(request),

  // 给 curl、wget 这类工具用：不返回 JSON，直接跳转到下载地址。
  downloadFile: async (request) => {
    const grant = await issueGrant(request);
    request.c.header('Cache-Control', 'no-store');
    return request.c.redirect(grant.url, 302);
  },

  completeDownload: async ({ ctx, c, params }) => {
    // 只接受发起这次下载的同一访客的上报，用于估算完成率；重复上报不重复计。
    const updated = await ctx.db
      .updateTable('download_sessions')
      .set({ completed_at: ctx.now() })
      .where('id', '=', params.sessionId)
      .where('visitor_hash', '=', visitorHash(ctx, c))
      .where('completed_at', 'is', null)
      .executeTakeFirst();
    if (updated.numUpdatedRows === 0n) {
      const exists = await ctx.db
        .selectFrom('download_sessions')
        .select('id')
        .where('id', '=', params.sessionId)
        .where('visitor_hash', '=', visitorHash(ctx, c))
        .executeTakeFirst();
      if (!exists) throw errors.notFound();
    }
  },
} satisfies Pick<Handlers, 'createDownloadGrant' | 'downloadFile' | 'completeDownload'>;
