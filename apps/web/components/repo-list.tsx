import Link from 'next/link';
import { formatBytes, formatCount, licenseLabel, taskLabel } from '@/lib/format';
import type { RepoSummary } from '@/lib/types';
import { repoPath } from '@/lib/urls';
import { Icon } from './icons';
import { FormatChips, TimeAgo } from './ui';

export function RepoStateBadge({ repo }: { repo: Pick<RepoSummary, 'state' | 'published'> }) {
  if (repo.state === 'taken_down') return <span className="badge badge-danger">已下架</span>;
  if (!repo.published) return <span className="badge badge-warn">草稿 · 仅自己可见</span>;
  return <span className="badge">公开</span>;
}

/** 仓库列表：每行是 owner/name、一句话用途、格式、更新时间和星标数。 */
export function RepoList({ repos, showState = false }: { repos: readonly RepoSummary[]; showState?: boolean }) {
  return (
    <ul className="box" aria-label="仓库列表">
      {repos.map((repo) => (
        <li className="repo-row" key={repo.id}>
          <div className="grow">
            <h3 className="repo-title row">
              <Link href={repoPath(repo.owner.handle, repo.slug)}>
                <span className="owner">{repo.owner.handle} / </span>
                {repo.name}
              </Link>
              {showState || repo.state !== 'active' ? <RepoStateBadge repo={repo} /> : null}
            </h3>
            {repo.summary ? <p className="repo-summary">{repo.summary}</p> : null}
            <div className="repo-meta">
              <span>{taskLabel(repo.task)}</span>
              {repo.formats.length > 0 ? (
                <span>
                  <FormatChips formats={repo.formats} />
                </span>
              ) : null}
              {repo.license ? (
                <span>
                  <Icon name="scale" size={14} />
                  {licenseLabel(repo.license)}
                </span>
              ) : null}
              {repo.latestVersion ? <span className="mono">{repo.latestVersion}</span> : null}
              {repo.totalSizeBytes > 0 ? <span>{formatBytes(repo.totalSizeBytes)}</span> : null}
              <span>
                <TimeAgo iso={repo.updatedAt} prefix={repo.published ? '更新于 ' : '创建于 '} />
              </span>
            </div>
          </div>
          <div className="repo-meta nowrap">
            <span title="星标数">
              <Icon name="star" size={14} label="星标" />
              {formatCount(repo.starCount)}
            </span>
            <span title="下载次数（按成功签发的独立下载会话计）">
              <Icon name="download" size={14} label="下载次数（按独立下载会话计）" />
              {formatCount(repo.downloadCount)}
            </span>
          </div>
        </li>
      ))}
    </ul>
  );
}
