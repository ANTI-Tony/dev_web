'use client';

import { useId, useRef, useState, type ReactNode } from 'react';
import { errorMessage } from '@/lib/client/api';
import { Icon, type IconName } from './icons';

/**
 * 需要再确认一次的操作：点按钮打开对话框，可要求填写理由或输入名称确认。
 * 使用浏览器原生的模态对话框：焦点被限制在对话框内，Esc 关闭。
 */
export function ConfirmAction({
  label,
  icon,
  className = 'btn',
  title,
  children,
  confirmLabel = '确认',
  danger = false,
  disabled = false,
  expectedText,
  expectedTextLabel,
  reasonLabel,
  reasonMinLength = 3,
  extra,
  onOpen,
  onConfirm,
}: {
  label: string;
  icon?: IconName;
  className?: string;
  title: string;
  children?: ReactNode;
  confirmLabel?: string;
  danger?: boolean;
  disabled?: boolean;
  /** 要求原样输入这段文字才能确认，例如仓库名。 */
  expectedText?: string;
  expectedTextLabel?: string;
  /** 提供时要求填写理由。 */
  reasonLabel?: string;
  reasonMinLength?: number;
  /** 对话框里额外的表单内容（例如勾选项）。 */
  extra?: ReactNode;
  /** 每次打开对话框时调用：用来把额外选项恢复成默认值，避免上一次勾选的内容被带进来。 */
  onOpen?: () => void;
  onConfirm: (input: { reason: string }) => Promise<void>;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [typed, setTyped] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const id = useId();

  const textOk = expectedText === undefined || typed.trim() === expectedText;
  const reasonOk = reasonLabel === undefined || reason.trim().length >= reasonMinLength;

  function open() {
    setTyped('');
    setReason('');
    setError(null);
    onOpen?.();
    dialog.current?.showModal();
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!textOk || !reasonOk || busy) return;
    setBusy(true);
    setError(null);
    try {
      await onConfirm({ reason: reason.trim() });
      dialog.current?.close();
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button type="button" className={className} onClick={open} disabled={disabled}>
        {icon ? <Icon name={icon} size={14} /> : null}
        {label}
      </button>
      <dialog ref={dialog} className="dialog" aria-labelledby={`${id}-title`}>
        <form onSubmit={submit}>
          <div className="dialog-body stack">
            <h2 id={`${id}-title`}>{title}</h2>
            {children ? <div className="stack stack-sm">{children}</div> : null}
            {reasonLabel !== undefined ? (
              <div className="field">
                <label className="field-label" htmlFor={`${id}-reason`}>
                  {reasonLabel}
                </label>
                <textarea
                  id={`${id}-reason`}
                  className="textarea"
                  value={reason}
                  onChange={(event) => setReason(event.target.value)}
                  maxLength={2000}
                  required
                />
                <p className="field-hint">理由会写入审计记录，并可能展示给对方。至少 {reasonMinLength} 个字。</p>
              </div>
            ) : null}
            {expectedText !== undefined ? (
              <div className="field">
                <label className="field-label" htmlFor={`${id}-text`}>
                  {expectedTextLabel ?? `输入 ${expectedText} 以确认`}
                </label>
                <input
                  id={`${id}-text`}
                  className="input mono"
                  value={typed}
                  onChange={(event) => setTyped(event.target.value)}
                  autoComplete="off"
                  autoCapitalize="none"
                  spellCheck={false}
                />
              </div>
            ) : null}
            {extra}
            {error ? (
              <p className="field-error" role="alert">
                {error}
              </p>
            ) : null}
          </div>
          <div className="dialog-footer">
            <button type="button" className="btn" onClick={() => dialog.current?.close()} disabled={busy}>
              取消
            </button>
            <button
              type="submit"
              className={danger ? 'btn btn-danger' : 'btn btn-primary'}
              disabled={busy || !textOk || !reasonOk}
            >
              {busy ? '处理中…' : confirmLabel}
            </button>
          </div>
        </form>
      </dialog>
    </>
  );
}
