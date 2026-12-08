/**
 * 不需要浏览器端脚本的通用展示组件：状态页、空状态、提示条、时间、分页等。
 */
import Link from 'next/link';
import type { ReactNode } from 'react';
import type { ApiFailure } from '@/lib/api-error';
import { goneTitle, isTakedown } from '@/lib/api-error';
import { formatDateTime, formatLabel, relativeTime } from '@/lib/format';
import { loginPath } from '@/lib/urls';
import { Icon, type IconName } from './icons';

export function EmptyState({
  icon = 'box',
  title,
  children,
  actions,
}: {
  icon?: IconName;
  title: string;
  children?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className="empty">
      <Icon name={icon} size={32} />
      <h2>{title}</h2>
      {children ? <div>{children}</div> : null}
      {actions ? <div className="row">{actions}</div> : null}
    </div>
  );
}

export function Notice({
  kind = 'info',
  children,
  role,
}: {
  kind?: 'info' | 'ok' | 'warn' | 'danger' | 'plain';
  children: ReactNode;
  role?: 'alert' | 'status';
}) {
  const icon: IconName = kind === 'ok' ? 'check' : kind === 'warn' || kind === 'danger' ? 'alert' : 'info';
  return (
    <div className={`notice ${kind === 'plain' ? '' : `notice-${kind}`}`} role={role}>
      <Icon name={icon} />
      <div className="grow">{children}</div>
    </div>
  );
}

export function TimeAgo({ iso, prefix }: { iso: string; prefix?: string }) {
  return (
    <time dateTime={iso} title={formatDateTime(iso)}>
      {prefix}
      {relativeTime(iso)}
    </time>
  );
}

export function FormatChips({ formats }: { formats: readonly string[] }) {
  if (formats.length === 0) return null;
  return (
    <>
      {formats.map((format) => (
        <span className="chip" key={format}>
          {formatLabel(format)}
        </span>
      ))}
    </>
  );
}

/** 整页的状态说明：出错、无权限、已下架、尚未接入等。 */
export function StatePage({
  icon = 'alert',
  title,
  children,
  code,
  actions,
}: {
  icon?: IconName;
  title: string;
  children?: ReactNode;
  code?: string | null;
  actions?: ReactNode;
}) {
  return (
    <div className="container">
      {/* 这类页面（找不到、无权限、已下架、暂时出错）不是内容本身，不让搜索引擎收录。React 会把它提升到 <head>。 */}
      <meta name="robots" content="noindex" />
      <div className="state-page stack" data-testid="state-page">
        <div>
          <Icon name={icon} size={40} />
        </div>
        <h1>{title}</h1>
        {children ? <div className="muted">{children}</div> : null}
        {actions ? <div className="row">{actions}</div> : null}
        {code ? <p className="code">{code}</p> : null}
      </div>
    </div>
  );
}

const HOME_LINK = (
  <Link className="btn" href="/explore">
    去探索页
  </Link>
);

/**
 * 把接口错误渲染成对应的整页状态。
 * 404 由调用方交给 notFound() 处理，这里处理其余情况。
 */
export function FailureView({
  failure,
  subject = '内容',
  returnTo,
}: {
  failure: ApiFailure;
  subject?: string;
  returnTo?: string;
}) {
  const requestLine = failure.requestId ? `请求编号 ${failure.requestId}` : null;
  if (failure.status === 401) {
    return (
      <StatePage
        icon="user"
        title="需要先登录"
        actions={
          <Link className="btn btn-primary" href={loginPath(returnTo)}>
            登录
          </Link>
        }
      >
        登录后才能查看这个页面。
      </StatePage>
    );
  }
  if (failure.status === 403) {
    return (
      <StatePage icon="shield" title="没有权限" actions={HOME_LINK} code={requestLine}>
        {failure.message || `你没有权限查看这个${subject}。`}
      </StatePage>
    );
  }
  if (failure.status === 410) {
    return (
      <StatePage icon={isTakedown(failure) ? 'flag' : 'info'} title={goneTitle(failure, subject)} actions={HOME_LINK}>
        {failure.message || `这个${subject}不再提供浏览和下载。`}
      </StatePage>
    );
  }
  if (failure.code === 'database_not_configured' || failure.code === 'storage_not_configured') {
    return (
      <StatePage icon="info" title="服务尚未接入" code={failure.code}>
        {failure.message}
      </StatePage>
    );
  }
  if (failure.status === 429) {
    return (
      <StatePage icon="clock" title="访问太频繁" code={requestLine}>
        {failure.message}
        {failure.retryAfterSeconds ? ` 请在 ${failure.retryAfterSeconds} 秒后重试。` : ''}
      </StatePage>
    );
  }
  return (
    <StatePage title={`暂时无法显示这个${subject}`} code={requestLine ?? failure.code} actions={HOME_LINK}>
      {failure.message}
    </StatePage>
  );
}

export function Pager({ firstHref, nextHref }: { firstHref: string | null; nextHref: string | null }) {
  if (!firstHref && !nextHref) return null;
  return (
    <nav className="pager" aria-label="分页">
      {firstHref ? (
        <Link className="btn" href={firstHref}>
          回到第一页
        </Link>
      ) : null}
      {nextHref ? (
        <Link className="btn" href={nextHref} rel="next">
          下一页
          <Icon name="chevronRight" />
        </Link>
      ) : null}
    </nav>
  );
}

export function Field({
  label,
  htmlFor,
  hint,
  error,
  optional,
  children,
}: {
  label: string;
  htmlFor: string;
  hint?: ReactNode;
  error?: string | null;
  optional?: boolean;
  children: ReactNode;
}) {
  return (
    <div className="field">
      <label className="field-label" htmlFor={htmlFor}>
        {label}
        {optional ? <span className="optional">（选填）</span> : null}
      </label>
      {children}
      {error ? (
        <p className="field-error" id={`${htmlFor}-error`} role="alert">
          {error}
        </p>
      ) : null}
      {hint ? (
        <p className="field-hint" id={`${htmlFor}-hint`}>
          {hint}
        </p>
      ) : null}
    </div>
  );
}

/** 输入框上与说明、错误文字的关联属性。 */
export function describedBy(id: string, hasHint: boolean, hasError: boolean): string | undefined {
  const ids = [hasError ? `${id}-error` : null, hasHint ? `${id}-hint` : null].filter(Boolean);
  return ids.length > 0 ? ids.join(' ') : undefined;
}
