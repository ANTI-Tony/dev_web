'use client';

/** 举报表单与处理进度查询。 */
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { issuesByPath, toApiError, type ApiError } from '@/lib/api-error';
import { api, newIdempotencyKey, unwrap } from '@/lib/client/api';
import { formatDateTime } from '@/lib/format';
import {
  REPORT_ACTION_LABEL,
  REPORT_CATEGORIES,
  REPORT_STATUS_LABEL,
  parseReportStatusHash,
  reportCategoryLabel,
  reportStatusHash,
} from '@/lib/reports';
import type { ReportCategory, ReportReceipt, ReportStatus } from '@/lib/types';
import { CopyButton } from './copy-button';
import { useSession } from './providers';
import { Field, Notice } from './ui';

const DETAILS_MIN = 10;
const DETAILS_MAX = 5000;

export interface ReportTarget {
  type: 'repo' | 'release';
  id: string;
  /** 展示用：owner/name 或 owner/name 的某个版本。 */
  label: string;
  href: string;
}

export function ReportForm({ target, contactRetentionDays }: { target: ReportTarget; contactRetentionDays: number }) {
  const { user } = useSession();
  const [category, setCategory] = useState<ReportCategory | ''>('');
  const [details, setDetails] = useState('');
  const [email, setEmail] = useState('');
  const [rightsHolder, setRightsHolder] = useState(false);
  const [busy, setBusy] = useState(false);
  const [touched, setTouched] = useState(false);
  const [failure, setFailure] = useState<ApiError | null>(null);
  const [receipt, setReceipt] = useState<ReportReceipt | null>(null);
  const idempotencyKey = useRef(newIdempotencyKey());

  const fieldErrors = issuesByPath(failure);
  const trimmed = details.trim();
  const emailNeeded = !user;
  const emailLooksValid = /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email.trim());
  const categoryError = fieldErrors.category ?? (touched && !category ? '请选择举报的类别。' : null);
  const detailsError =
    fieldErrors.details ?? (touched && trimmed.length < DETAILS_MIN ? `请至少用 ${DETAILS_MIN} 个字说明问题。` : null);
  const emailError =
    fieldErrors.contactEmail ??
    (touched && emailNeeded && !email.trim()
      ? '未登录时请留下联系邮箱，我们用它回复处理结果。'
      : touched && email.trim() && !emailLooksValid
        ? '邮箱地址的格式不对。'
        : null);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setTouched(true);
    if (busy || !category || trimmed.length < DETAILS_MIN) return;
    if (emailNeeded && !email.trim()) return;
    if (email.trim() && !emailLooksValid) return;
    setBusy(true);
    setFailure(null);
    try {
      const created = await unwrap<ReportReceipt>(
        api.POST('/reports', {
          params: { header: { 'Idempotency-Key': idempotencyKey.current } },
          body: {
            targetType: target.type,
            targetId: target.id,
            category,
            details: trimmed,
            contactEmail: email.trim() || undefined,
            rightsHolder: rightsHolder || undefined,
          },
        }),
      );
      setReceipt(created);
    } catch (error) {
      const problem = toApiError(error);
      setFailure(problem);
      if (!problem.transient) idempotencyKey.current = newIdempotencyKey();
    } finally {
      setBusy(false);
    }
  }

  if (receipt) {
    const hash = reportStatusHash(receipt.id, receipt.trackingCode);
    return (
      <div className="stack" data-testid="report-receipt">
        <Notice kind="ok" role="status">
          <strong>举报已收到。</strong>我们会核实后处理{email.trim() ? '，并通过你留下的邮箱回复结果' : ''}。
        </Notice>
        <div className="box">
          <div className="box-header">
            <h2>查询凭证</h2>
            <span className="meta">只显示这一次，请保存好</span>
          </div>
          <dl className="kv box-body">
            <dt>举报编号</dt>
            <dd className="mono" data-testid="report-id">
              {receipt.id}
            </dd>
            <dt>查询凭证</dt>
            <dd className="row">
              <code className="mono" data-testid="report-code">
                {receipt.trackingCode}
              </code>
              <CopyButton text={receipt.trackingCode} label="复制查询凭证">
                复制
              </CopyButton>
            </dd>
            <dt>提交时间</dt>
            <dd>{formatDateTime(receipt.createdAt)}</dd>
          </dl>
        </div>
        <p>
          凭这两项可以随时在 <Link href={`/report${hash}`}>举报页的「查询处理进度」</Link> 查看处理结果和理由。
        </p>
        <p>
          <Link href={target.href}>回到 {target.label}</Link>
        </p>
      </div>
    );
  }

  return (
    <form className="stack" onSubmit={submit} noValidate data-testid="report-form">
      {failure && Object.keys(fieldErrors).length === 0 ? (
        <Notice kind="danger" role="alert">
          {failure.message}
          {failure.retryAfterSeconds ? ` 请在 ${failure.retryAfterSeconds} 秒后重试。` : ''}
        </Notice>
      ) : null}
      <p>
        举报对象：
        <Link href={target.href} className="mono">
          {target.label}
        </Link>
      </p>
      <fieldset className="stack stack-sm" aria-describedby={categoryError ? 'report-category-error' : undefined}>
        <legend>问题类别</legend>
        {REPORT_CATEGORIES.map((item) => (
          <label className="check" key={item.id}>
            <input
              type="radio"
              name="category"
              value={item.id}
              checked={category === item.id}
              onChange={() => setCategory(item.id)}
            />
            <span>
              {item.label}
              <span className="meta"> — {item.hint}</span>
            </span>
          </label>
        ))}
        {categoryError ? (
          <p className="field-error" id="report-category-error" role="alert">
            {categoryError}
          </p>
        ) : null}
      </fieldset>
      <Field
        label="具体说明"
        htmlFor="report-details"
        error={detailsError}
        hint={`问题在哪个文件或哪段内容里，为什么有问题；版权类请写明原作品与权利归属。${details.length}/${DETAILS_MAX}`}
      >
        <textarea
          id="report-details"
          name="details"
          className="textarea"
          rows={6}
          value={details}
          maxLength={DETAILS_MAX}
          onChange={(event) => setDetails(event.target.value)}
          required
          aria-invalid={detailsError ? true : undefined}
          aria-describedby={`${detailsError ? 'report-details-error ' : ''}report-details-hint`}
        />
      </Field>
      <Field
        label="联系邮箱"
        htmlFor="report-email"
        optional={!emailNeeded}
        error={emailError}
        hint={`只用于回复这条举报的处理结果，不会公开，也不会告诉被举报的人。处理完成 ${contactRetentionDays} 天后删除。`}
      >
        <input
          id="report-email"
          name="contactEmail"
          className="input"
          type="email"
          inputMode="email"
          autoComplete="email"
          value={email}
          maxLength={254}
          onChange={(event) => setEmail(event.target.value)}
          required={emailNeeded}
          aria-invalid={emailError ? true : undefined}
          aria-describedby={`${emailError ? 'report-email-error ' : ''}report-email-hint`}
        />
      </Field>
      <label className="check">
        <input type="checkbox" checked={rightsHolder} onChange={(event) => setRightsHolder(event.target.checked)} />
        <span>我是相关权利的权利人，或受权利人委托提出这条举报。</span>
      </label>
      <div className="action-bar">
        <button type="submit" className="btn btn-primary" disabled={busy}>
          {busy ? '正在提交…' : '提交举报'}
        </button>
        <span className="meta grow">恶意或虚假的举报可能导致账号被限制。</span>
      </div>
    </form>
  );
}

export function ReportStatusLookup() {
  const [id, setId] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<ReportStatus | null>(null);

  async function lookup(reportId: string, trackingCode: string) {
    setBusy(true);
    setError(null);
    setStatus(null);
    try {
      setStatus(
        await unwrap<ReportStatus>(
          api.GET('/reports/{id}', { params: { path: { id: reportId }, query: { code: trackingCode } } }),
        ),
      );
    } catch (failure) {
      const problem = toApiError(failure);
      setError(problem.status === 404 || problem.status === 400 ? '没有找到这条举报，或者查询凭证不正确。' : problem.message);
    } finally {
      setBusy(false);
    }
  }

  // 从提交成功页带过来的链接：编号和凭证在网址的 # 之后。
  useEffect(() => {
    const fromHash = parseReportStatusHash(window.location.hash);
    if (!fromHash) return;
    setId(fromHash.id);
    setCode(fromHash.code);
    void lookup(fromHash.id, fromHash.code);
  }, []);

  return (
    <div className="stack" id="status">
      <form
        className="stack"
        onSubmit={(event) => {
          event.preventDefault();
          if (id.trim() && code.trim()) void lookup(id.trim(), code.trim());
        }}
        data-testid="report-status-form"
      >
        <div className="field-row">
          <Field label="举报编号" htmlFor="status-id">
            <input
              id="status-id"
              className="input mono"
              value={id}
              onChange={(event) => setId(event.target.value)}
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              required
            />
          </Field>
          <Field label="查询凭证" htmlFor="status-code">
            <input
              id="status-code"
              className="input mono"
              value={code}
              onChange={(event) => setCode(event.target.value)}
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              required
            />
          </Field>
        </div>
        <div>
          <button type="submit" className="btn" disabled={busy || !id.trim() || !code.trim()}>
            {busy ? '正在查询…' : '查询'}
          </button>
        </div>
      </form>
      {error ? (
        <Notice kind="danger" role="alert">
          {error}
        </Notice>
      ) : null}
      {status ? (
        <div className="box" data-testid="report-status" data-status={status.status} aria-live="polite">
          <div className="box-header">
            <h3>处理进度</h3>
            <span className={`badge ${status.status === 'open' ? 'badge-warn' : status.status === 'actioned' ? 'badge-ok' : ''}`}>
              {REPORT_STATUS_LABEL[status.status]}
            </span>
          </div>
          <dl className="kv box-body">
            <dt>类别</dt>
            <dd>{reportCategoryLabel(status.category)}</dd>
            <dt>提交时间</dt>
            <dd>{formatDateTime(status.createdAt)}</dd>
            {status.decidedAt ? (
              <>
                <dt>处理时间</dt>
                <dd>{formatDateTime(status.decidedAt)}</dd>
              </>
            ) : null}
            {status.action ? (
              <>
                <dt>处置方式</dt>
                <dd>{REPORT_ACTION_LABEL[status.action]}</dd>
              </>
            ) : null}
            {status.reason ? (
              <>
                <dt>理由</dt>
                <dd>{status.reason}</dd>
              </>
            ) : null}
          </dl>
          {status.status === 'open' ? <p className="box-body meta">举报还在核实中，处理后这里会显示结果和理由。</p> : null}
        </div>
      ) : null}
    </div>
  );
}
