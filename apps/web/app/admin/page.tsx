import { OPS_ALERT_THRESHOLDS } from '@damox/contracts';
import type { Metadata } from 'next';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { RepoModeration, ReportDecision, UserModeration } from '@/components/admin-actions';
import { Icon, type IconName } from '@/components/icons';
import { RepoStateBadge } from '@/components/repo-list';
import { EmptyState, Notice, Pager, StatePage } from '@/components/ui';
import type { ApiFailure } from '@/lib/api-error';
import { formatBytes, formatCount, formatDateTime, formatDuration, formatRate } from '@/lib/format';
import { REPORT_ACTION_LABEL, REPORT_STATUS_LABEL, reportCategoryLabel } from '@/lib/reports';
import {
  adminGetStats,
  adminListAudit,
  adminListRepos,
  adminListReports,
  adminListUsers,
  getSessionView,
} from '@/lib/server/api';
import type { AdminReport, AdminUser, AuditEvent, OpsStats, RepoSummary } from '@/lib/types';
import { loginPath, releasePath, repoPath, userPath } from '@/lib/urls';

export const metadata: Metadata = { title: '管理', robots: { index: false, follow: false } };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;
type Query = Record<string, string>;

const TABS: ReadonlyArray<{ id: string; label: string; icon: IconName }> = [
  { id: 'reports', label: '举报队列', icon: 'flag' },
  { id: 'repos', label: '仓库', icon: 'box' },
  { id: 'users', label: '用户', icon: 'user' },
  { id: 'audit', label: '审计记录', icon: 'list' },
  { id: 'stats', label: '运行状态', icon: 'cpu' },
];

/** 管理页的地址：只保留有值的查询参数。 */
function adminHref(query: Query, patch: Record<string, string | null> = {}): string {
  const next: Query = { ...query };
  for (const [key, value] of Object.entries(patch)) {
    if (value === null || value === '') delete next[key];
    else next[key] = value;
  }
  const search = new URLSearchParams(next).toString();
  return search ? `/admin?${search}` : '/admin';
}

function Failure({ failure }: { failure: ApiFailure }) {
  return (
    <Notice kind="danger" role="alert">
      没有加载出来：{failure.message}
      {failure.requestId ? <span className="meta"> 请求编号 {failure.requestId}</span> : null}
    </Notice>
  );
}

function Segmented({
  label,
  query,
  name,
  options,
  current,
}: {
  label: string;
  query: Query;
  name: string;
  options: ReadonlyArray<{ value: string; label: string }>;
  current: string;
}) {
  return (
    <div className="segmented" role="group" aria-label={label}>
      {options.map((option) => (
        <Link
          key={option.value}
          href={adminHref(query, { [name]: option.value || null, cursor: null })}
          aria-current={option.value === current ? 'true' : undefined}
        >
          {option.label}
        </Link>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------
// 举报队列
// ---------------------------------------------------------------------------

function ReportCard({ report }: { report: AdminReport }) {
  const target = report.target;
  const fullName = `${target.owner}/${target.name}`;
  return (
    <li className="box" data-testid="admin-report" data-status={report.status}>
      <div className="box-header">
        <h3 className="row">
          <span className="badge badge-accent">{reportCategoryLabel(report.category)}</span>
          <span className={`badge ${report.status === 'open' ? 'badge-warn' : report.status === 'actioned' ? 'badge-ok' : ''}`}>
            {REPORT_STATUS_LABEL[report.status]}
          </span>
          {report.reporter.rightsHolder ? <span className="badge badge-danger">权利人主张</span> : null}
        </h3>
        <span className="meta">
          {formatDateTime(report.createdAt)} · <span className="mono">{report.id}</span>
        </span>
      </div>
      <div className="box-body stack stack-sm">
        <p>
          对象：
          <Link className="mono" href={repoPath(target.owner, target.slug)}>
            {fullName}
          </Link>
          {target.version ? (
            <>
              {' 的版本 '}
              <Link className="mono" href={releasePath(target.owner, target.slug, target.version)}>
                {target.version}
              </Link>
            </>
          ) : (
            '（整个仓库）'
          )}{' '}
          {target.repoState === 'taken_down' ? <span className="badge badge-danger">仓库已下架</span> : null}
          {target.repoState === 'deleted' ? <span className="badge">仓库已删除</span> : null}
          {target.releaseState === 'taken_down' ? <span className="badge badge-danger">版本已下架</span> : null}
          {target.releaseState === 'removed' ? <span className="badge">版本已撤下</span> : null}
        </p>
        <p className="pre-wrap">{report.details}</p>
        <p className="meta">
          举报人：
          {report.reporter.handle ? <Link href={userPath(report.reporter.handle)}>{report.reporter.handle}</Link> : '未登录访客'}
          {report.reporter.contactEmail ? (
            <>
              {' · '}
              <a href={`mailto:${report.reporter.contactEmail}`}>{report.reporter.contactEmail}</a>
            </>
          ) : null}
          {' · 发布者：'}
          <Link href={adminHref({ tab: 'users', q: target.owner })}>{target.owner}</Link>
          {' · '}
          <Link href={adminHref({ tab: 'audit', objectType: 'report', objectId: report.id })}>审计记录</Link>
        </p>
        {report.decision ? (
          <Notice kind={report.decision.action === 'dismiss' ? 'plain' : 'warn'}>
            <strong>{REPORT_ACTION_LABEL[report.decision.action]}</strong> · {formatDateTime(report.decision.decidedAt)}
            {report.decision.decidedBy ? ` · 处理人 ${report.decision.decidedBy}` : ''}
            <br />
            理由：{report.decision.reason}
          </Notice>
        ) : (
          <ReportDecision report={report} />
        )}
      </div>
    </li>
  );
}

async function ReportsTab({ query }: { query: Query }) {
  const status = ['open', 'actioned', 'dismissed', 'all'].includes(query.status ?? '') ? query.status! : 'open';
  const result = await adminListReports({ status: status === 'all' ? undefined : status, cursor: query.cursor });
  return (
    <section className="stack" aria-label="举报队列">
      <div className="row row-between">
        <p className="meta">待处理的按提交时间从早到晚排列，先来的先处理。</p>
        <Segmented
          label="按状态筛选"
          query={query}
          name="status"
          current={status}
          options={[
            { value: 'open', label: '待处理' },
            { value: 'actioned', label: '已处置' },
            { value: 'dismissed', label: '不予处置' },
            { value: 'all', label: '全部' },
          ]}
        />
      </div>
      {!result.ok ? (
        <Failure failure={result.error} />
      ) : result.data.items.length === 0 ? (
        <div className="box">
          <EmptyState icon="check" title={status === 'open' ? '没有待处理的举报' : '没有符合条件的举报'} />
        </div>
      ) : (
        <>
          <ul className="stack">
            {result.data.items.map((report) => (
              <ReportCard key={report.id} report={report} />
            ))}
          </ul>
          <Pager
            firstHref={query.cursor ? adminHref(query, { cursor: null }) : null}
            nextHref={result.data.nextCursor ? adminHref(query, { cursor: result.data.nextCursor }) : null}
          />
        </>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------
// 仓库
// ---------------------------------------------------------------------------

function SearchForm({ tab, query, placeholder, children }: { tab: string; query: Query; placeholder: string; children?: ReactNode }) {
  return (
    <form method="get" action="/admin" className="row" role="search">
      <input type="hidden" name="tab" value={tab} />
      {children}
      <label className="visually-hidden" htmlFor={`admin-q-${tab}`}>
        搜索
      </label>
      <input
        id={`admin-q-${tab}`}
        className="input grow"
        type="search"
        name="q"
        defaultValue={query.q ?? ''}
        placeholder={placeholder}
        autoCapitalize="none"
        spellCheck={false}
      />
      <button type="submit" className="btn">
        <Icon name="search" size={14} />
        搜索
      </button>
    </form>
  );
}

function RepoRow({ repo }: { repo: RepoSummary }) {
  const fullName = `${repo.owner.handle}/${repo.name}`;
  return (
    <tr data-testid="admin-repo" data-state={repo.state}>
      <th scope="row">
        <Link className="mono" href={repoPath(repo.owner.handle, repo.slug)}>
          {fullName}
        </Link>
        <div className="meta truncate">{repo.summary}</div>
      </th>
      <td>
        {repo.state === 'deleted' ? <span className="badge">已删除</span> : <RepoStateBadge repo={repo} />}
      </td>
      <td className="num nowrap">{formatBytes(repo.totalSizeBytes)}</td>
      <td className="num nowrap">
        {formatCount(repo.starCount)} / {formatCount(repo.downloadCount)}
      </td>
      <td className="nowrap">{formatDateTime(repo.updatedAt)}</td>
      <td className="actions">
        <span className="row">
          <Link className="btn btn-sm" href={adminHref({ tab: 'audit', objectType: 'repo', objectId: repo.id })}>
            审计
          </Link>
          <RepoModeration repoId={repo.id} fullName={fullName} state={repo.state} compact />
        </span>
      </td>
    </tr>
  );
}

async function ReposTab({ query }: { query: Query }) {
  const state = ['active', 'taken_down', 'deleted'].includes(query.state ?? '') ? query.state! : '';
  const result = await adminListRepos({ state: state || undefined, q: query.q, cursor: query.cursor });
  return (
    <section className="stack" aria-label="仓库">
      <div className="row row-between">
        <SearchForm tab="repos" query={query} placeholder="按用户名、仓库名或用途搜索">
          {state ? <input type="hidden" name="state" value={state} /> : null}
        </SearchForm>
        <Segmented
          label="按状态筛选"
          query={query}
          name="state"
          current={state}
          options={[
            { value: '', label: '全部' },
            { value: 'active', label: '正常' },
            { value: 'taken_down', label: '已下架' },
            { value: 'deleted', label: '已删除' },
          ]}
        />
      </div>
      {!result.ok ? (
        <Failure failure={result.error} />
      ) : result.data.items.length === 0 ? (
        <div className="box">
          <EmptyState icon="search" title="没有符合条件的仓库" />
        </div>
      ) : (
        <>
          <div className="table-wrap box">
            <table className="table">
              <caption className="visually-hidden">仓库列表，包含草稿、已下架和已删除的仓库</caption>
              <thead>
                <tr>
                  <th scope="col">仓库</th>
                  <th scope="col">状态</th>
                  <th scope="col" className="num">
                    大小
                  </th>
                  <th scope="col" className="num">
                    星标 / 下载
                  </th>
                  <th scope="col">更新时间</th>
                  <th scope="col">
                    <span className="visually-hidden">操作</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {result.data.items.map((repo) => (
                  <RepoRow key={repo.id} repo={repo} />
                ))}
              </tbody>
            </table>
          </div>
          <Pager
            firstHref={query.cursor ? adminHref(query, { cursor: null }) : null}
            nextHref={result.data.nextCursor ? adminHref(query, { cursor: result.data.nextCursor }) : null}
          />
        </>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------
// 用户
// ---------------------------------------------------------------------------

function UserRow({ user }: { user: AdminUser }) {
  const quota = user.quota;
  return (
    <tr data-testid="admin-user" data-state={user.accountState}>
      <th scope="row">
        {user.accountState === 'deleted' ? (
          <span className="mono">{user.handle}</span>
        ) : (
          <Link className="mono" href={userPath(user.handle)}>
            {user.handle}
          </Link>
        )}
        {user.displayName ? <div className="meta">{user.displayName}</div> : null}
      </th>
      <td>
        <span className="row">
          {user.role === 'admin' ? <span className="badge badge-accent">管理员</span> : null}
          {user.accountState === 'active' ? <span className="badge badge-ok">正常</span> : null}
          {user.accountState === 'frozen' ? <span className="badge badge-danger">已冻结</span> : null}
          {user.accountState === 'deleted' ? <span className="badge">已删除</span> : null}
        </span>
        {user.frozenReason ? <div className="meta">理由：{user.frozenReason}</div> : null}
      </td>
      <td className="num">{user.repoCount}</td>
      <td className="nowrap">
        {quota ? (
          <>
            {formatBytes(quota.usedBytes)} / {formatBytes(quota.storageLimitBytes)}
            <div className="meta">
              单文件 {formatBytes(quota.maxFileBytes)} · 单版本 {formatBytes(quota.maxReleaseBytes)} · 并发 {quota.maxConcurrentUploads}
            </div>
          </>
        ) : (
          '—'
        )}
      </td>
      <td className="nowrap">{formatDateTime(user.createdAt)}</td>
      <td className="actions">
        <span className="row">
          {/* 只按对象编号筛：账号本身的记录和它的配额调整（对象类型不同）都列出来。 */}
          <Link className="btn btn-sm" href={adminHref({ tab: 'audit', objectId: user.id })}>
            审计
          </Link>
          <UserModeration user={user} />
        </span>
      </td>
    </tr>
  );
}

async function UsersTab({ query }: { query: Query }) {
  const result = await adminListUsers({ q: query.q, cursor: query.cursor });
  return (
    <section className="stack" aria-label="用户">
      <SearchForm tab="users" query={query} placeholder="按用户名或显示名称搜索" />
      {!result.ok ? (
        <Failure failure={result.error} />
      ) : result.data.items.length === 0 ? (
        <div className="box">
          <EmptyState icon="search" title="没有符合条件的用户" />
        </div>
      ) : (
        <>
          <div className="table-wrap box">
            <table className="table">
              <caption className="visually-hidden">用户列表</caption>
              <thead>
                <tr>
                  <th scope="col">用户</th>
                  <th scope="col">状态</th>
                  <th scope="col" className="num">
                    仓库
                  </th>
                  <th scope="col">配额</th>
                  <th scope="col">注册时间</th>
                  <th scope="col">
                    <span className="visually-hidden">操作</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {result.data.items.map((user) => (
                  <UserRow key={user.id} user={user} />
                ))}
              </tbody>
            </table>
          </div>
          <Pager
            firstHref={query.cursor ? adminHref(query, { cursor: null }) : null}
            nextHref={result.data.nextCursor ? adminHref(query, { cursor: result.data.nextCursor }) : null}
          />
        </>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------
// 审计记录
// ---------------------------------------------------------------------------

function AuditRow({ event }: { event: AuditEvent }) {
  const metadata = Object.keys(event.metadata).length > 0 ? JSON.stringify(event.metadata, null, 2) : null;
  return (
    <tr data-testid="admin-audit">
      <td className="nowrap">{formatDateTime(event.createdAt)}</td>
      <td>
        {event.actor.handle ?? (event.actor.kind === 'system' ? '系统' : '（账号已删除）')}
        {event.actor.kind === 'admin' ? <span className="badge badge-accent">管理员</span> : null}
      </td>
      <td className="mono">
        <Link href={adminHref({ tab: 'audit', action: event.action })}>{event.action}</Link>
      </td>
      <td className="mono">
        <Link href={adminHref({ tab: 'audit', objectType: event.objectType, objectId: event.objectId })}>
          {event.objectType}:{event.objectId.length > 13 ? `${event.objectId.slice(0, 13)}…` : event.objectId}
        </Link>
      </td>
      <td>
        {event.reason ?? ''}
        {metadata ? (
          <details>
            <summary className="meta">详情</summary>
            <pre className="mono pre-wrap">{metadata}</pre>
            {event.requestId ? <p className="meta">请求编号 {event.requestId}</p> : null}
          </details>
        ) : null}
      </td>
    </tr>
  );
}

async function AuditTab({ query }: { query: Query }) {
  const result = await adminListAudit({
    objectType: query.objectType,
    objectId: query.objectId,
    action: query.action,
    cursor: query.cursor,
  });
  const filtered = Boolean(query.objectType || query.objectId || query.action);
  return (
    <section className="stack" aria-label="审计记录">
      <form method="get" action="/admin" className="field-row" role="search">
        <input type="hidden" name="tab" value="audit" />
        <div className="field">
          <label className="field-label" htmlFor="audit-type">
            对象类型
          </label>
          <select id="audit-type" name="objectType" className="select" defaultValue={query.objectType ?? ''}>
            <option value="">全部</option>
            <option value="repo">repo（仓库）</option>
            <option value="release">release（版本）</option>
            <option value="user">user（用户）</option>
            <option value="report">report（举报）</option>
            <option value="file">file（版本里的文件）</option>
            <option value="blob">blob（存储对象）</option>
            <option value="quota">quota（配额）</option>
            <option value="system">system（系统）</option>
          </select>
        </div>
        <div className="field">
          <label className="field-label" htmlFor="audit-id">
            对象 ID
          </label>
          <input id="audit-id" name="objectId" className="input mono" defaultValue={query.objectId ?? ''} autoCapitalize="none" spellCheck={false} />
        </div>
        <div className="field">
          <label className="field-label" htmlFor="audit-action">
            操作
          </label>
          <input
            id="audit-action"
            name="action"
            className="input mono"
            defaultValue={query.action ?? ''}
            placeholder="例如 admin.repo.takedown"
            autoCapitalize="none"
            spellCheck={false}
          />
        </div>
        <div className="field">
          <span className="field-label" aria-hidden="true">
            &nbsp;
          </span>
          <span className="row">
            <button type="submit" className="btn">
              筛选
            </button>
            {filtered ? (
              <Link className="btn btn-ghost" href={adminHref({ tab: 'audit' })}>
                清除
              </Link>
            ) : null}
          </span>
        </div>
      </form>
      {!result.ok ? (
        <Failure failure={result.error} />
      ) : result.data.items.length === 0 ? (
        <div className="box">
          <EmptyState icon="list" title="没有符合条件的记录" />
        </div>
      ) : (
        <>
          <div className="table-wrap box">
            <table className="table">
              <caption className="visually-hidden">审计记录：操作者、对象、理由与时间</caption>
              <thead>
                <tr>
                  <th scope="col">时间</th>
                  <th scope="col">操作者</th>
                  <th scope="col">操作</th>
                  <th scope="col">对象</th>
                  <th scope="col">理由与详情</th>
                </tr>
              </thead>
              <tbody>
                {result.data.items.map((event) => (
                  <AuditRow key={event.id} event={event} />
                ))}
              </tbody>
            </table>
          </div>
          <Pager
            firstHref={query.cursor ? adminHref(query, { cursor: null }) : null}
            nextHref={result.data.nextCursor ? adminHref(query, { cursor: result.data.nextCursor }) : null}
          />
        </>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------
// 运行状态
// ---------------------------------------------------------------------------

function StatCard({ title, children, alert = false }: { title: string; children: ReactNode; alert?: boolean }) {
  return (
    <section className="box" data-alert={alert || undefined}>
      <div className="box-header">
        <h3>{title}</h3>
        {alert ? <span className="badge badge-warn">需要关注</span> : null}
      </div>
      <dl className="kv box-body">{children}</dl>
    </section>
  );
}

function StatsView({ stats }: { stats: OpsStats }) {
  const { storage, uploads, jobs, cost, api } = stats;
  const apiAlert =
    api.recent.requests >= OPS_ALERT_THRESHOLDS.apiErrorMinRequests && (api.recent.errorRate ?? 0) >= OPS_ALERT_THRESHOLDS.apiErrorRate;
  const partAlert =
    uploads.partAttemptsLast24h >= OPS_ALERT_THRESHOLDS.partFailureMinAttempts &&
    (uploads.partFailureRate ?? 0) >= OPS_ALERT_THRESHOLDS.partFailureRate;
  const backup = storage.backup;
  // 备份启用过之后，有内容超过一天还没有进备份才算落后；没有启用过只如实写出来。
  const backupAlert = backup.lastRunAt !== null && (backup.oldestPendingSeconds ?? 0) > OPS_ALERT_THRESHOLDS.backupLagSeconds;
  const budgetShare = cost.budgetUsd ? cost.estimatedUsd / cost.budgetUsd : null;
  const capShare = storage.hardCapBytes ? (storage.liveBytes + storage.reservedBytes) / storage.hardCapBytes : null;
  return (
    <div className="stack">
      <p className="meta">统计时间 {formatDateTime(stats.generatedAt)}。费用是按对象存储公布价估算的小计，不含数据库、托管和税费。</p>
      {storage.uploadsPaused ? (
        <Notice kind="warn" role="status">
          新上传处于暂停状态（预算或硬上限触发，或被手动暂停）。已发布内容的下载不受影响。
        </Notice>
      ) : null}
      <div className="stat-grid">
        <StatCard title="用户与仓库">
          <dt>用户</dt>
          <dd>
            {formatCount(stats.users.total)}（冻结 {stats.users.frozen}）
          </dd>
          <dt>仓库</dt>
          <dd>
            {formatCount(stats.repos.total)}（已发布 {stats.repos.published}，已下架 {stats.repos.takenDown}）
          </dd>
          <dt>待处理举报</dt>
          <dd>
            {stats.reports.open}
            {stats.reports.open > 0 ? (
              <>
                {' · '}
                <Link href="/admin">去处理</Link>
              </>
            ) : null}
          </dd>
        </StatCard>
        <StatCard title="存储" alert={storage.uploadsPaused || backupAlert || (capShare !== null && capShare >= 0.8)}>
          <dt>已验证的文件</dt>
          <dd>{formatBytes(storage.liveBytes)}</dd>
          <dt>上传中预留</dt>
          <dd>{formatBytes(storage.reservedBytes)}</dd>
          <dt>待回收（孤儿字节）</dt>
          <dd>{formatBytes(storage.pendingGcBytes)}</dd>
          <dt>硬上限</dt>
          <dd>
            {storage.hardCapBytes ? `${formatBytes(storage.hardCapBytes)}（已用 ${Math.round((capShare ?? 0) * 100)}%）` : '未设置'}
          </dd>
          <dt>对象备份</dt>
          <dd data-testid="stat-backup">
            {backup.lastRunAt === null
              ? '没有运行过'
              : `最近一轮 ${formatDateTime(backup.lastRunAt)}；${
                  backup.pendingObjects > 0
                    ? `还有 ${formatCount(backup.pendingObjects)} 个文件（${formatBytes(backup.pendingBytes)}）没有备份`
                    : '全部已备份'
                }`}
          </dd>
        </StatCard>
        <StatCard
          title="上传与校验"
          alert={
            uploads.failedLast24h > 0 ||
            partAlert ||
            (uploads.oldestVerifyingSeconds !== null && uploads.oldestVerifyingSeconds > 1800)
          }
        >
          <dt>进行中的上传</dt>
          <dd>{uploads.active}</dd>
          <dt>等待校验</dt>
          <dd>
            {uploads.verifying}
            {uploads.oldestVerifyingSeconds !== null ? `（最久已等 ${formatDuration(uploads.oldestVerifyingSeconds)}）` : ''}
          </dd>
          <dt>近 24 小时失败</dt>
          <dd>{uploads.failedLast24h}</dd>
          <dt>分片失败率（近 24 小时）</dt>
          <dd data-testid="stat-part-failure-rate">
            {formatRate(uploads.partFailureRate)}
            {uploads.partAttemptsLast24h > 0
              ? `（${formatCount(uploads.partAttemptsLast24h)} 次分片上传，失败 ${formatCount(uploads.partFailuresLast24h)} 次）`
              : '（还没有上报）'}
          </dd>
        </StatCard>
        <StatCard title="接口" alert={apiAlert}>
          <dt>错误率（近 {api.recent.windowMinutes} 分钟）</dt>
          <dd data-testid="stat-api-error-rate">
            {formatRate(api.recent.errorRate)}
            {api.recent.requests > 0
              ? `（${formatCount(api.recent.requests)} 次请求，服务端出错 ${formatCount(api.recent.serverErrors)} 次）`
              : '（没有请求）'}
          </dd>
          <dt>错误率（近 24 小时）</dt>
          <dd>
            {formatRate(api.last24h.errorRate)}
            {api.last24h.requests > 0
              ? `（${formatCount(api.last24h.requests)} 次请求，服务端出错 ${formatCount(api.last24h.serverErrors)} 次）`
              : '（没有请求）'}
          </dd>
        </StatCard>
        <StatCard title="后台任务" alert={jobs.dead > 0 || (jobs.oldestQueuedSeconds !== null && jobs.oldestQueuedSeconds > 900)}>
          <dt>排队</dt>
          <dd>
            {jobs.queued}
            {jobs.oldestQueuedSeconds !== null ? `（最久已等 ${formatDuration(jobs.oldestQueuedSeconds)}）` : ''}
          </dd>
          <dt>运行中</dt>
          <dd>{jobs.running}</dd>
          <dt>死信</dt>
          <dd>{jobs.dead}</dd>
        </StatCard>
        <StatCard title={`对象存储费用估算（${cost.month}）`} alert={budgetShare !== null && budgetShare >= 0.8}>
          <dt>A 类操作（写）</dt>
          <dd>{formatCount(cost.classAOperations)}</dd>
          <dt>B 类操作（读）</dt>
          <dd>{formatCount(cost.classBOperations)}</dd>
          <dt>估算</dt>
          <dd>US$ {cost.estimatedUsd.toFixed(2)}</dd>
          <dt>月预算</dt>
          <dd>
            {cost.budgetUsd !== null
              ? `US$ ${cost.budgetUsd.toFixed(2)}（已用 ${Math.round((budgetShare ?? 0) * 100)}%）`
              : '未设置'}
          </dd>
        </StatCard>
      </div>
      <p className="meta">
        预算用到 80% 时通知负责人，到 100% 或存量达到硬上限时自动暂停新上传并保留已有下载。对象备份由拿着备份凭证的 worker 或运维机器执行，这里只显示进度。接口错误率只统计服务端出错（5xx），功能被主动停用时的答复不算；分片失败率来自浏览器在上传完成时的上报，断网和暂停不算。死信任务用运维命令查看和重试，见上线与恢复手册。
      </p>
    </div>
  );
}

async function StatsTab() {
  const result = await adminGetStats();
  return (
    <section aria-label="运行状态">{result.ok ? <StatsView stats={result.data} /> : <Failure failure={result.error} />}</section>
  );
}

// ---------------------------------------------------------------------------

export default async function AdminPage({ searchParams }: { searchParams: SearchParams }) {
  const raw = await searchParams;
  const query: Query = {};
  for (const [key, value] of Object.entries(raw)) {
    const text = (Array.isArray(value) ? value[0] : value)?.trim();
    if (text) query[key] = text.slice(0, 512);
  }
  const tab = TABS.some((item) => item.id === query.tab) ? query.tab! : 'reports';
  const { session, degraded } = await getSessionView();

  if (degraded) {
    return (
      <StatePage icon="info" title="服务尚未接入" code={degraded}>
        服务暂时读取不到登录状态，无法显示管理页。
      </StatePage>
    );
  }
  if (!session.user) {
    return (
      <StatePage
        icon="user"
        title="需要先登录"
        actions={
          <Link className="btn btn-primary" href={loginPath('/admin')}>
            登录
          </Link>
        }
      >
        管理页只对管理员开放。
      </StatePage>
    );
  }
  if (session.user.role !== 'admin') {
    return (
      <StatePage
        icon="shield"
        title="没有权限"
        actions={
          <Link className="btn" href="/explore">
            去探索页
          </Link>
        }
      >
        管理页只对管理员开放。
      </StatePage>
    );
  }

  return (
    <div className="container stack">
      <header className="page-header">
        <div>
          <h1>管理</h1>
          <p className="meta">每一次处置都要填写理由，并连同操作者、对象和时间写入审计记录。</p>
        </div>
      </header>
      <nav className="tabs" aria-label="管理页导航">
        {TABS.map((item) => (
          <Link
            key={item.id}
            className="tab"
            href={item.id === 'reports' ? '/admin' : `/admin?tab=${item.id}`}
            aria-current={item.id === tab ? 'page' : undefined}
          >
            <Icon name={item.icon} />
            {item.label}
          </Link>
        ))}
      </nav>
      {tab === 'reports' ? <ReportsTab query={query} /> : null}
      {tab === 'repos' ? <ReposTab query={query} /> : null}
      {tab === 'users' ? <UsersTab query={query} /> : null}
      {tab === 'audit' ? <AuditTab query={query} /> : null}
      {tab === 'stats' ? <StatsTab /> : null}
    </div>
  );
}
