'use client';

/** 第一次登录：选定用户名、确认条款，完成注册。 */
import { TERMS_VERSION, normalizeHandle, validateHandle } from '@damox/contracts';
import Link from 'next/link';
import { useState } from 'react';
import { issuesByPath, toApiError, type ApiError } from '@/lib/api-error';
import { api, unwrap } from '@/lib/client/api';
import type { Me } from '@/lib/types';
import { Field, Notice } from './ui';

export function SignupForm({
  suggestedHandle,
  suggestedName,
  provider,
  returnTo,
}: {
  suggestedHandle: string;
  suggestedName: string;
  provider: string;
  returnTo: string;
}) {
  const [handle, setHandle] = useState(suggestedHandle);
  const [displayName, setDisplayName] = useState(suggestedName.slice(0, 80));
  const [accepted, setAccepted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [touched, setTouched] = useState(false);
  const [failure, setFailure] = useState<ApiError | null>(null);

  const normalized = normalizeHandle(handle);
  const check = normalized ? validateHandle(normalized) : null;
  const fieldErrors = issuesByPath(failure);
  const handleError =
    fieldErrors.handle ??
    (failure?.code === 'handle_taken' ? failure.message : null) ??
    (check && !check.ok ? check.message : touched && !normalized ? '请填写用户名。' : null);
  const termsError = touched && !accepted ? '需要同意服务条款和隐私说明才能注册。' : null;

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setTouched(true);
    if (busy || !normalized || (check && !check.ok) || !accepted) return;
    setBusy(true);
    setFailure(null);
    try {
      await unwrap<Me>(
        api.POST('/auth/signup', {
          body: { handle: normalized, displayName: displayName.trim() || undefined, acceptTerms: true },
        }),
      );
      // 整页跳转：让顶栏和所有页面都按新的登录状态重新渲染。
      window.location.assign(returnTo === '/' ? '/explore' : returnTo);
    } catch (error) {
      setFailure(toApiError(error));
      setBusy(false);
    }
  }

  async function cancel() {
    try {
      await unwrap(api.POST('/auth/logout'));
    } finally {
      window.location.assign('/explore');
    }
  }

  return (
    <form className="stack" onSubmit={submit} noValidate data-testid="signup-form">
      {failure && !handleError ? (
        <Notice kind="danger" role="alert">
          {failure.message}
        </Notice>
      ) : null}
      <p className="meta">你已通过 {provider} 完成登录。再选定一个用户名，就可以开始使用。</p>
      <Field
        label="用户名"
        htmlFor="signup-handle"
        error={handleError}
        hint={
          <>
            个人主页会是 <span className="mono">/u/{normalized || '用户名'}</span>，仓库地址是{' '}
            <span className="mono">/{normalized || '用户名'}/仓库名</span>。小写字母、数字和连字符，1–39 位；注册后不能修改。
          </>
        }
      >
        <input
          id="signup-handle"
          name="handle"
          className="input mono"
          value={handle}
          onChange={(event) => setHandle(event.target.value.toLowerCase())}
          maxLength={39}
          autoCapitalize="none"
          autoComplete="username"
          spellCheck={false}
          required
          aria-invalid={handleError ? true : undefined}
          aria-describedby={`${handleError ? 'signup-handle-error ' : ''}signup-handle-hint`}
        />
      </Field>
      <Field label="显示名称" htmlFor="signup-name" optional hint="显示在个人主页上，之后可以修改。">
        <input
          id="signup-name"
          name="displayName"
          className="input"
          value={displayName}
          onChange={(event) => setDisplayName(event.target.value)}
          maxLength={80}
          autoComplete="nickname"
          aria-describedby="signup-name-hint"
        />
      </Field>
      <div className="field">
        <label className="check">
          <input
            type="checkbox"
            checked={accepted}
            onChange={(event) => setAccepted(event.target.checked)}
            aria-invalid={termsError ? true : undefined}
            aria-describedby={termsError ? 'signup-terms-error' : undefined}
            data-testid="accept-terms"
          />
          <span>
            我已阅读并同意{' '}
            <Link href="/terms" target="_blank">
              服务条款
            </Link>{' '}
            和{' '}
            <Link href="/privacy" target="_blank">
              隐私说明
            </Link>
            （版本 {TERMS_VERSION}）。
          </span>
        </label>
        {termsError ? (
          <p className="field-error" id="signup-terms-error" role="alert">
            {termsError}
          </p>
        ) : null}
      </div>
      <div className="action-bar">
        <button type="submit" className="btn btn-primary" disabled={busy}>
          {busy ? '正在注册…' : '完成注册'}
        </button>
        <button type="button" className="btn" onClick={cancel} disabled={busy}>
          取消并退出
        </button>
      </div>
    </form>
  );
}
