/**
 * 仓库的读取、可见性判断与输出结构。
 */
import { TASK_LABELS, type LicenseId, type RepoDetail, type RepoSummary, type TaskId, type WeightFormat } from '@damox/contracts';
import type { DbOrTx } from '../db/connection';
import { errors } from '../lib/errors';
import type { Auth, AuthUser } from '../http/session';

export interface Viewer {
  userId: string | null;
  isAdmin: boolean;
}

export function viewerOf(auth: Auth): Viewer {
  if (auth.kind !== 'user') return { userId: null, isAdmin: false };
  return { userId: auth.user.id, isAdmin: auth.user.role === 'admin' };
}

export const iso = (date: Date): string => date.toISOString();

export function selectRepos(db: DbOrTx) {
  return db
    .selectFrom('repositories as r')
    .innerJoin('users as u', 'u.id', 'r.owner_id')
    .leftJoin('releases as lr', 'lr.id', 'r.latest_release_id')
    .select([
      'r.id',
      'r.owner_id',
      'r.name',
      'r.slug',
      'r.summary',
      'r.task',
      'r.visibility',
      'r.state',
      'r.latest_release_id',
      'r.license',
      'r.formats',
      'r.total_size_bytes',
      'r.star_count',
      'r.download_count',
      'r.revision',
      'r.first_published_at',
      'r.content_updated_at',
      'r.takedown_reason',
      'r.taken_down_at',
      'r.created_at',
      'u.handle as owner_handle',
      'u.display_name as owner_display_name',
      'u.account_state as owner_account_state',
      'lr.version as latest_version',
    ]);
}

export type RepoRecord = Awaited<ReturnType<ReturnType<typeof selectRepos>['executeTakeFirstOrThrow']>>;

/** 公开仓库的条件：状态正常且有公开版本。 */
export function wherePublic<T extends ReturnType<typeof selectRepos>>(query: T): T {
  return query.where('r.state', '=', 'active').where('r.latest_release_id', 'is not', null) as T;
}

export async function findRepoBySlug(db: DbOrTx, owner: string, slug: string): Promise<RepoRecord | undefined> {
  return selectRepos(db)
    .where('u.handle', '=', owner.toLowerCase())
    .where('r.slug', '=', slug.toLowerCase())
    // 同名的记录里可能有删除后让出名字的旧仓库，优先取仍然存在的那个。
    .orderBy((eb) => eb.case().when('r.state', '=', 'deleted').then(1).else(0).end())
    .orderBy('r.created_at', 'desc')
    .limit(1)
    .executeTakeFirst();
}

export async function findRepoById(db: DbOrTx, id: string): Promise<RepoRecord | undefined> {
  return selectRepos(db).where('r.id', '=', id).executeTakeFirst();
}

export function isPrivileged(repo: { owner_id: string }, viewer: Viewer): boolean {
  return viewer.isAdmin || viewer.userId === repo.owner_id;
}

/**
 * 按可见性规则放行或拒绝：
 * - 从未公开过的内容，对其他人一律是 404；
 * - 公开过、后来被下架或删除的，返回 410，网页据此显示「已下架」而不是「不存在」。
 */
export function assertRepoReadable(repo: RepoRecord | undefined, viewer: Viewer): RepoRecord {
  if (!repo) throw errors.notFound();
  const privileged = isPrivileged(repo, viewer);
  if (repo.state === 'deleted') {
    if (repo.first_published_at) throw errors.gone('repo_removed', '这个仓库已被发布者删除。');
    throw errors.notFound();
  }
  if (repo.state === 'taken_down') {
    if (privileged) return repo;
    throw errors.gone('repo_taken_down', '这个仓库已被下架，暂时无法访问。', {
      takenDownAt: repo.taken_down_at ? iso(repo.taken_down_at) : null,
    });
  }
  if (repo.latest_release_id === null && !privileged) {
    if (repo.first_published_at) throw errors.gone('repo_no_public_release', '这个仓库目前没有公开的版本。');
    throw errors.notFound();
  }
  return repo;
}

/** 修改仓库内容只允许仓库的主人；管理员通过处置接口操作，不直接改内容。 */
export function assertRepoOwner(repo: RepoRecord | undefined, user: AuthUser): RepoRecord {
  if (!repo || repo.state === 'deleted') throw errors.notFound();
  if (repo.owner_id !== user.id) {
    // 看不到的内容按不存在处理，不泄露它是否存在。
    if (repo.state !== 'active' || repo.latest_release_id === null) throw errors.notFound();
    throw errors.forbidden('只有仓库的主人可以修改它。');
  }
  return repo;
}

export function assertCanPublish(user: AuthUser): void {
  if (user.accountState !== 'active') throw errors.accountFrozen();
}

export function presentRepo(row: RepoRecord): RepoSummary {
  return {
    id: row.id,
    owner: { id: row.owner_id, handle: row.owner_handle, displayName: row.owner_display_name },
    name: row.name,
    slug: row.slug,
    summary: row.summary,
    task: row.task as TaskId,
    visibility: row.visibility,
    state: row.state,
    published: row.latest_release_id !== null,
    license: row.license as LicenseId | null,
    formats: row.formats as WeightFormat[],
    totalSizeBytes: row.total_size_bytes,
    starCount: row.star_count,
    downloadCount: row.download_count,
    latestVersion: row.latest_version,
    latestReleaseId: row.latest_release_id,
    createdAt: iso(row.created_at),
    updatedAt: iso(row.content_updated_at ?? row.created_at),
  };
}

export async function presentRepoDetail(db: DbOrTx, row: RepoRecord, viewer: Viewer): Promise<RepoDetail> {
  const privileged = isPrivileged(row, viewer);
  const isOwner = viewer.userId === row.owner_id;
  const [draft, star] = await Promise.all([
    privileged
      ? db.selectFrom('releases').select('id').where('repo_id', '=', row.id).where('state', '=', 'draft').executeTakeFirst()
      : undefined,
    viewer.userId
      ? db
          .selectFrom('stars')
          .select('repo_id')
          .where('user_id', '=', viewer.userId)
          .where('repo_id', '=', row.id)
          .executeTakeFirst()
      : undefined,
  ]);
  return {
    ...presentRepo(row),
    revision: row.revision,
    draftReleaseId: draft?.id ?? null,
    moderation:
      privileged && row.state === 'taken_down' && row.taken_down_at
        ? { takenDownAt: iso(row.taken_down_at), reason: row.takedown_reason ?? '' }
        : null,
    viewer: { starred: Boolean(star), isOwner, canEdit: isOwner && row.state === 'active' },
  };
}

/** 搜索用的文本：用户名、仓库名、用途和任务标签，统一小写。 */
export function buildSearchText(input: { ownerHandle: string; name: string; summary: string; task: string }): string {
  const label = TASK_LABELS[input.task as TaskId];
  return [
    `${input.ownerHandle}/${input.name}`,
    input.summary,
    input.task,
    label?.zh ?? '',
    label?.en ?? '',
  ]
    .join(' ')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/** 把搜索词拆成若干个必须同时命中的片段，并转成 LIKE 模式。 */
export function searchPatterns(q: string | undefined): string[] {
  if (!q) return [];
  return q
    .normalize('NFKC')
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 6)
    .map((term) => `%${term.slice(0, 60).replace(/[\\%_]/g, (char) => `\\${char}`)}%`);
}
