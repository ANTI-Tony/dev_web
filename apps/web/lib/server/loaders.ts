/** 页面共用的取数步骤：解析路径参数、读取仓库、把「不存在」交给 404 页。 */
import { notFound, redirect } from 'next/navigation';
import { goneTitle, type ApiFailure, type Result } from '../api-error';
import type { RepoDetail } from '../types';
import { repoPath } from '../urls';
import { getRepo } from './api';

export type RepoParams = Promise<{ owner: string; repo: string }>;

export function decodeSegment(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/** 不存在、不可见或地址本身不合法的，一律按 404 处理。 */
export function notFoundIfMissing<T>(result: Result<T>): void {
  if (!result.ok && (result.error.status === 404 || result.error.status === 400)) notFound();
}

export interface LoadedRepo {
  owner: string;
  slug: string;
  repo: RepoDetail | null;
  failure: ApiFailure | null;
}

/**
 * 只读仓库、不触发 404 或跳转：给 generateMetadata 用。
 * 在生成页面元数据时抛出「不存在」，页面会变成没有标题的 404；交给页面本身去处理，标题才是「没有找到这个页面」。
 */
export async function peekRepo(params: RepoParams): Promise<Result<RepoDetail>> {
  const raw = await params;
  return getRepo(decodeSegment(raw.owner), decodeSegment(raw.repo));
}

export const NOT_FOUND_TITLE = '没有找到这个页面';

/**
 * 读取失败时页面的标题。浏览器接管页面后会按 generateMetadata 的结果重写标题，
 * 所以「不存在」「已下架」要在这里给出，不能只靠 not-found 页自己的标题。
 */
export function failureTitle(failure: ApiFailure, subject = '内容'): string | undefined {
  if (failure.status === 404 || failure.status === 400) return NOT_FOUND_TITLE;
  if (failure.status === 410) return goneTitle(failure, subject);
  return undefined;
}

/**
 * 读取路径对应的仓库。
 * `subPath` 是仓库地址之后的部分（例如 /files），用于在大小写不规范时跳到规范地址。
 */
export async function loadRepo(params: RepoParams, subPath: string | null = ''): Promise<LoadedRepo> {
  const raw = await params;
  const owner = decodeSegment(raw.owner);
  const slug = decodeSegment(raw.repo);
  const result = await getRepo(owner, slug);
  notFoundIfMissing(result);
  if (!result.ok) return { owner, slug, repo: null, failure: result.error };
  const repo = result.data;
  if (subPath !== null && (repo.owner.handle !== owner || repo.slug !== slug)) {
    redirect(`${repoPath(repo.owner.handle, repo.slug)}${subPath}`);
  }
  return { owner: repo.owner.handle, slug: repo.slug, repo, failure: null };
}
