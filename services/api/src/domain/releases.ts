/**
 * 版本与文件的读取、可见性判断、输出结构，以及 latest 指针的维护。
 */
import {
  LICENSES,
  MANIFEST_SCHEMA_VERSION,
  WEIGHT_FORMATS,
  type Card,
  type FileFormat,
  type LicenseId,
  type Manifest,
  type ReleaseDetail,
  type ReleaseFile,
  type ReleaseSummary,
  type TaskId,
} from '@damox/contracts';
import type { AppContext } from '../context';
import type { DbOrTx } from '../db/connection';
import type { ReleaseRow } from '../db/schema';
import { errors } from '../lib/errors';
import { assertRepoReadable, isPrivileged, iso, type RepoRecord, type Viewer } from './repos';

export async function findRelease(db: DbOrTx, id: string): Promise<ReleaseRow | undefined> {
  return db.selectFrom('releases').selectAll().where('id', '=', id).executeTakeFirst();
}

export function selectFiles(db: DbOrTx) {
  return db
    .selectFrom('release_files as f')
    .leftJoin('blobs as b', 'b.id', 'f.blob_id')
    .leftJoin('uploads as up', 'up.release_file_id', 'f.id')
    .select([
      'f.id',
      'f.release_id',
      'f.path',
      'f.path_key',
      'f.blob_id',
      'f.size_bytes',
      'f.sha256',
      'f.format',
      'f.state',
      'f.failure_code',
      'f.failure_message',
      'f.created_at',
      'b.inspection as blob_inspection',
      'up.id as upload_id',
      'up.state as upload_state',
      'up.expires_at as upload_expires_at',
    ]);
}

export type FileRecord = Awaited<ReturnType<ReturnType<typeof selectFiles>['executeTakeFirstOrThrow']>>;

export async function loadFiles(db: DbOrTx, releaseId: string): Promise<FileRecord[]> {
  return selectFiles(db).where('f.release_id', '=', releaseId).orderBy('f.path_key').execute();
}

const ACTIVE_UPLOAD_STATES = new Set(['uploading', 'completing', 'verifying']);

export function presentFile(row: FileRecord, canEdit: boolean): ReleaseFile {
  const moderation = row.state === 'ready' ? 'approved' : row.state === 'quarantined' ? 'quarantined' : 'pending';
  const showUpload = canEdit && row.upload_id && row.upload_state && ACTIVE_UPLOAD_STATES.has(row.upload_state);
  return {
    id: row.id,
    path: row.path,
    sizeBytes: row.size_bytes,
    sha256: row.sha256,
    format: row.format as FileFormat,
    state: row.state,
    moderation,
    failure:
      row.failure_code !== null ? { code: row.failure_code, message: row.failure_message ?? '' } : null,
    upload: showUpload
      ? { id: row.upload_id!, status: row.upload_state!, expiresAt: iso(row.upload_expires_at!) }
      : null,
    details: row.blob_inspection?.details ?? null,
    createdAt: iso(row.created_at),
  };
}

export function presentReleaseSummary(
  row: ReleaseRow,
  latestReleaseId: string | null,
  computed?: { totalSizeBytes: number; fileCount: number },
): ReleaseSummary {
  return {
    id: row.id,
    repoId: row.repo_id,
    version: row.version,
    state: row.state,
    license: row.license as LicenseId | null,
    totalSizeBytes: computed?.totalSizeBytes ?? row.total_size_bytes,
    fileCount: computed?.fileCount ?? row.file_count,
    isLatest: latestReleaseId !== null && latestReleaseId === row.id,
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
    publishedAt: row.published_at ? iso(row.published_at) : null,
  };
}

export function permalinkFor(ctx: AppContext, repo: { owner_handle: string; slug: string }, version: string): string {
  return `${ctx.config.publicBaseUrl}/${repo.owner_handle}/${repo.slug}/releases/${encodeURIComponent(version)}`;
}

/**
 * 版本的可见性：
 * - 草稿只有本人和管理员能看；
 * - 已撤下或已下架的版本，其他人收到 410。
 */
export function assertReleaseReadable(
  release: ReleaseRow | undefined,
  repo: RepoRecord | undefined,
  viewer: Viewer,
): { release: ReleaseRow; repo: RepoRecord } {
  if (!release || !repo) throw errors.notFound();
  const privileged = isPrivileged(repo, viewer);
  if (release.state === 'draft') {
    if (!privileged || repo.state === 'deleted') throw errors.notFound();
    return { release, repo };
  }
  assertRepoReadable(repo, viewer);
  if (release.state === 'removed' && !privileged) {
    throw errors.gone('release_removed', '这个版本已被发布者撤下。', {
      version: release.version,
      removedAt: release.removed_at ? iso(release.removed_at) : null,
    });
  }
  if (release.state === 'taken_down' && !privileged) {
    throw errors.gone('release_taken_down', '这个版本已被下架，暂时无法访问。', {
      version: release.version,
      removedAt: release.removed_at ? iso(release.removed_at) : null,
    });
  }
  return { release, repo };
}

export async function presentReleaseDetail(
  ctx: AppContext,
  db: DbOrTx,
  release: ReleaseRow,
  repo: RepoRecord,
  viewer: Viewer,
): Promise<ReleaseDetail> {
  const isOwner = viewer.userId === repo.owner_id;
  const privileged = isPrivileged(repo, viewer);
  const canEdit = isOwner && release.state === 'draft' && repo.state === 'active';
  const files = await loadFiles(db, release.id);
  const license = release.license as LicenseId | null;
  const known = license && license !== 'other' ? LICENSES[license] : null;
  const computed =
    release.state === 'draft'
      ? {
          totalSizeBytes: files
            .filter((file) => file.state !== 'failed' && file.state !== 'quarantined')
            .reduce((sum, file) => sum + file.size_bytes, 0),
          fileCount: files.length,
        }
      : undefined;
  return {
    ...presentReleaseSummary(release, repo.latest_release_id, computed),
    revision: release.revision,
    repo: {
      id: repo.id,
      owner: { id: repo.owner_id, handle: repo.owner_handle, displayName: repo.owner_display_name },
      name: repo.name,
      slug: repo.slug,
      summary: repo.summary,
      task: repo.task as TaskId,
      state: repo.state,
    },
    licenseName: known ? known.name : release.license_name,
    licenseUrl: known ? known.url : release.license_url,
    card: release.card,
    files: files.map((file) => presentFile(file, canEdit)),
    manifest: release.manifest,
    permalink: release.state !== 'draft' && release.version ? permalinkFor(ctx, repo, release.version) : null,
    removal:
      privileged && (release.state === 'removed' || release.state === 'taken_down') && release.removed_at
        ? { by: release.removed_by ?? 'owner', at: iso(release.removed_at), reason: release.removal_reason }
        : null,
    viewer: { canEdit },
  };
}

/** 发布时固定下来的清单：之后不再变化。 */
export function buildManifest(input: {
  releaseId: string;
  owner: string;
  repoSlug: string;
  summary: string;
  task: string;
  version: string;
  license: LicenseId;
  licenseName: string | null;
  licenseUrl: string | null;
  card: Card;
  files: Array<{ id: string; path: string; size_bytes: number; sha256: string | null; format: string }>;
  publishedAt: Date;
}): Manifest {
  const files = input.files
    .map((file) => ({
      id: file.id,
      path: file.path,
      sizeBytes: file.size_bytes,
      sha256: file.sha256!,
      format: file.format as FileFormat,
    }))
    .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  return {
    schemaVersion: MANIFEST_SCHEMA_VERSION,
    releaseId: input.releaseId,
    owner: input.owner,
    repo: input.repoSlug,
    version: input.version,
    license: input.license,
    licenseName: input.licenseName,
    licenseUrl: input.licenseUrl,
    card: {
      summary: input.summary,
      task: input.task as TaskId,
      description: input.card.description,
      examples: input.card.examples,
      provenance: input.card.provenance,
      intendedUse: input.card.intendedUse,
      limitations: input.card.limitations,
      devices: input.card.devices,
    },
    files,
    totalSizeBytes: files.reduce((sum, file) => sum + file.sizeBytes, 0),
    publishedAt: iso(input.publishedAt),
  };
}

/**
 * 重新计算仓库的 latest 指针和随之冗余的几列（许可证、格式、大小、最近更新时间）。
 * 在发布、撤下、下架、恢复之后调用；调用前必须已经锁住仓库行。
 */
export async function refreshLatest(tx: DbOrTx, now: Date, repoId: string): Promise<string | null> {
  const latest = await tx
    .selectFrom('releases')
    .select(['id', 'license', 'total_size_bytes', 'published_at'])
    .where('repo_id', '=', repoId)
    .where('state', '=', 'published')
    .orderBy('published_at', 'desc')
    .orderBy('id', 'desc')
    .limit(1)
    .executeTakeFirst();

  if (!latest) {
    await tx
      .updateTable('repositories')
      .set({ latest_release_id: null, license: null, formats: [], total_size_bytes: 0, updated_at: now })
      .where('id', '=', repoId)
      .execute();
    return null;
  }

  const formats = await tx
    .selectFrom('release_files')
    .select('format')
    .distinct()
    .where('release_id', '=', latest.id)
    .where('format', 'in', [...WEIGHT_FORMATS])
    .orderBy('format')
    .execute();

  await tx
    .updateTable('repositories')
    .set({
      latest_release_id: latest.id,
      license: latest.license,
      formats: formats.map((row) => row.format),
      total_size_bytes: latest.total_size_bytes,
      content_updated_at: latest.published_at,
      updated_at: now,
    })
    .where('id', '=', repoId)
    .execute();
  return latest.id;
}
