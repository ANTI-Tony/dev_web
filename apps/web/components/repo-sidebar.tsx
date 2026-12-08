import Link from 'next/link';
import { LICENSES } from '@damox/contracts';
import { formatBytes, formatCount, formatDate, licenseLabel } from '@/lib/format';
import { safeLink } from '@/lib/markdown-policy';
import type { ReleaseDetail, RepoDetail } from '@/lib/types';
import { releasePath, repoPath } from '@/lib/urls';
import { DeviceList } from './card-view';
import { Icon } from './icons';
import { FormatChips } from './ui';

export function LicenseLine({
  license,
  licenseName,
  licenseUrl,
}: {
  license: string | null;
  licenseName?: string | null;
  licenseUrl?: string | null;
}) {
  if (!license) return <span className="muted">未选择</span>;
  // 只查表里自己的条目；链接再过一遍协议检查（只放行 http、https），不依赖写入时的校验。
  const info = Object.hasOwn(LICENSES, license)
    ? (LICENSES as Record<string, { url: string | null; name: string } | undefined>)[license]
    : undefined;
  const url = safeLink((license === 'other' ? licenseUrl : info?.url) ?? undefined);
  const label = licenseLabel(license, licenseName);
  return (
    <>
      {url ? (
        <a href={url} target="_blank" rel="noopener noreferrer nofollow">
          {label}
        </a>
      ) : (
        label
      )}
      {license !== 'other' && info ? <div className="meta">{info.name}</div> : null}
      {license === 'other' && !url ? <div className="meta">全文见版本里的 LICENSE 文件</div> : null}
    </>
  );
}

/** 仓库页侧栏：许可证、版本、格式、大小、实测设备。 */
export function RepoSidebar({ repo, release }: { repo: RepoDetail; release: ReleaseDetail }) {
  const owner = repo.owner.handle;
  const base = repoPath(owner, repo.slug);
  return (
    <aside aria-label="仓库信息">
      <section className="side-section">
        <h2>许可证</h2>
        <div className="row row-nowrap">
          <Icon name="scale" />
          <div>
            <LicenseLine license={release.license} licenseName={release.licenseName} licenseUrl={release.licenseUrl} />
          </div>
        </div>
      </section>
      <section className="side-section">
        <h2>版本</h2>
        <dl className="kv">
          <dt>最新版本</dt>
          <dd>
            {release.version ? (
              <Link className="mono" href={releasePath(owner, repo.slug, release.version)}>
                {release.version}
              </Link>
            ) : (
              '—'
            )}
          </dd>
          <dt>发布时间</dt>
          <dd>{release.publishedAt ? <time dateTime={release.publishedAt}>{formatDate(release.publishedAt)}</time> : '—'}</dd>
          <dt>格式</dt>
          <dd className="row">
            <FormatChips formats={repo.formats} />
          </dd>
          <dt>大小</dt>
          <dd>
            {formatBytes(release.totalSizeBytes)}（{release.fileCount} 个文件）
          </dd>
        </dl>
        <p className="meta">
          <Link href={`${base}/releases`}>查看全部版本</Link>
        </p>
      </section>
      <section className="side-section">
        <h2>实测设备</h2>
        <DeviceList devices={release.card.devices} />
      </section>
      <section className="side-section">
        <h2>统计</h2>
        <dl className="kv">
          <dt>星标</dt>
          <dd>{formatCount(repo.starCount)}</dd>
          <dt>下载</dt>
          <dd data-testid="download-count">{formatCount(repo.downloadCount)}</dd>
        </dl>
        <p className="meta" data-testid="download-caliber">
          下载次数按成功签发的独立下载会话计：同一访客一小时内重复下载同一个文件算一次，下载是否完成不影响计数。
        </p>
      </section>
      <section className="side-section">
        <Link className="meta row row-nowrap" href={`/report?repo=${encodeURIComponent(`${owner}/${repo.slug}`)}`}>
          <Icon name="flag" size={14} />
          举报这个仓库
        </Link>
      </section>
    </aside>
  );
}
