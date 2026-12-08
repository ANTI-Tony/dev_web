'use client';

/** 管理员的处置操作：下架与恢复、冻结与解冻、调整配额、处理举报。每一项都要求填写理由并写入审计。 */
import { GIB } from '@damox/contracts';
import { useRouter } from 'next/navigation';
import { useId, useRef, useState } from 'react';
import { api, errorMessage, unwrap } from '@/lib/client/api';
import { formatBytes } from '@/lib/format';
import { REPORT_ACTION_LABEL } from '@/lib/reports';
import type { AdminReport, AdminUser, ReportAction } from '@/lib/types';
import { ConfirmAction } from './confirm';
import { Icon } from './icons';
import { useToast } from './providers';

function PurgeOption({ checked, onChange }: { checked: boolean; onChange: (value: boolean) => void }) {
  return (
    <label className="check">
      <input type="checkbox" checked={checked} onChange={(event) => onChange(event.target.checked)} />
      <span>
        <strong>加急清除</strong>：同时立即从存储中删除文件，跳过回收期。用于恶意文件或明确的侵权。清除后不能恢复。
      </span>
    </label>
  );
}

export function RepoModeration({
  repoId,
  fullName,
  state,
  compact = false,
}: {
  repoId: string;
  fullName: string;
  state: string;
  compact?: boolean;
}) {
  const router = useRouter();
  const toast = useToast();
  const [purge, setPurge] = useState(false);
  const size = compact ? 'btn btn-sm' : 'btn';
  if (state === 'deleted') return null;
  if (state === 'taken_down') {
    return (
      <span className="row">
        <ConfirmAction
          label="恢复仓库"
          icon="retry"
          className={size}
          title={`恢复 ${fullName}？`}
          confirmLabel="恢复"
          reasonLabel="恢复的理由"
          onConfirm={async ({ reason }) => {
            await unwrap(api.POST('/admin/repos/{id}/restore', { params: { path: { id: repoId } }, body: { reason } }));
            toast(`${fullName} 已恢复。`, 'ok');
            router.refresh();
          }}
        >
          <p>恢复后仓库和没有被清除的版本重新公开，可以再次被搜索和下载。已经加急清除的文件无法恢复。</p>
        </ConfirmAction>
        <ConfirmAction
          label="清除文件"
          icon="trash"
          className={`${size} btn-danger`}
          title={`清除 ${fullName} 的全部文件？`}
          confirmLabel="立即清除"
          danger
          reasonLabel="清除的理由"
          expectedText={fullName}
          onConfirm={async ({ reason }) => {
            await unwrap(
              api.POST('/admin/repos/{id}/takedown', { params: { path: { id: repoId } }, body: { reason, purge: true } }),
            );
            toast(`${fullName} 的文件已清除。`, 'ok');
            router.refresh();
          }}
        >
          <p>立即从存储中删除这个仓库全部版本的文件。清除后这些版本不能恢复。</p>
        </ConfirmAction>
      </span>
    );
  }
  return (
    <ConfirmAction
      label="下架仓库"
      icon="flag"
      className={`${size} btn-danger`}
      title={`下架 ${fullName}？`}
      confirmLabel="下架"
      danger
      reasonLabel="下架的理由（会展示给发布者）"
      extra={<PurgeOption checked={purge} onChange={setPurge} />}
      onOpen={() => setPurge(false)}
      onConfirm={async ({ reason }) => {
        await unwrap(api.POST('/admin/repos/{id}/takedown', { params: { path: { id: repoId } }, body: { reason, purge } }));
        toast(`${fullName} 已下架。`, 'ok');
        setPurge(false);
        router.refresh();
      }}
    >
      <p>下架后仓库从搜索中消失，新的下载授权立即停止；已经发出的下载链接在几分钟内失效。发布者仍能看到仓库和下架理由。</p>
    </ConfirmAction>
  );
}

export function ReleaseModeration({
  releaseId,
  label,
  state,
  compact = false,
}: {
  releaseId: string;
  label: string;
  state: string;
  compact?: boolean;
}) {
  const router = useRouter();
  const toast = useToast();
  const [purge, setPurge] = useState(false);
  const size = compact ? 'btn btn-sm' : 'btn';
  if (state === 'taken_down') {
    return (
      <ConfirmAction
        label="恢复版本"
        icon="retry"
        className={size}
        title={`恢复 ${label}？`}
        confirmLabel="恢复"
        reasonLabel="恢复的理由"
        onConfirm={async ({ reason }) => {
          await unwrap(api.POST('/admin/releases/{id}/restore', { params: { path: { id: releaseId } }, body: { reason } }));
          toast(`${label} 已恢复。`, 'ok');
          router.refresh();
        }}
      >
        <p>恢复后这个版本重新公开。已经加急清除文件的版本无法恢复。</p>
      </ConfirmAction>
    );
  }
  if (state !== 'published') return null;
  return (
    <ConfirmAction
      label="下架版本"
      icon="flag"
      className={`${size} btn-danger`}
      title={`下架 ${label}？`}
      confirmLabel="下架"
      danger
      reasonLabel="下架的理由（会展示给发布者）"
      extra={<PurgeOption checked={purge} onChange={setPurge} />}
      onOpen={() => setPurge(false)}
      onConfirm={async ({ reason }) => {
        await unwrap(
          api.POST('/admin/releases/{id}/takedown', { params: { path: { id: releaseId } }, body: { reason, purge } }),
        );
        toast(`${label} 已下架。`, 'ok');
        setPurge(false);
        router.refresh();
      }}
    >
      <p>只下架这一个版本，仓库的其他版本不受影响。如果它是最新版本，仓库的「最新」会退回到上一个公开的版本。</p>
    </ConfirmAction>
  );
}

function QuotaEditor({ user }: { user: AdminUser }) {
  const router = useRouter();
  const toast = useToast();
  const dialog = useRef<HTMLDialogElement>(null);
  const id = useId();
  const quota = user.quota;
  const toGib = (bytes: number) => String(Number((bytes / GIB).toFixed(2)));
  const [storage, setStorage] = useState('');
  const [file, setFile] = useState('');
  const [release, setRelease] = useState('');
  const [concurrent, setConcurrent] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!quota) return null;

  function open() {
    if (!quota) return;
    setStorage(toGib(quota.storageLimitBytes));
    setFile(toGib(quota.maxFileBytes));
    setRelease(toGib(quota.maxReleaseBytes));
    setConcurrent(String(quota.maxConcurrentUploads));
    setReason('');
    setError(null);
    dialog.current?.showModal();
  }

  const parsed = {
    storage: Number(storage),
    file: Number(file),
    release: Number(release),
    concurrent: Number(concurrent),
  };
  const valid =
    Number.isFinite(parsed.storage) &&
    parsed.storage >= 0 &&
    Number.isFinite(parsed.file) &&
    parsed.file > 0 &&
    Number.isFinite(parsed.release) &&
    parsed.release > 0 &&
    Number.isInteger(parsed.concurrent) &&
    parsed.concurrent >= 0 &&
    parsed.concurrent <= 64 &&
    reason.trim().length >= 3;

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!valid || busy) return;
    setBusy(true);
    setError(null);
    try {
      await unwrap(
        api.PUT('/admin/users/{id}/quota', {
          params: { path: { id: user.id } },
          body: {
            storageLimitBytes: Math.round(parsed.storage * GIB),
            maxFileBytes: Math.round(parsed.file * GIB),
            maxReleaseBytes: Math.round(parsed.release * GIB),
            maxConcurrentUploads: parsed.concurrent,
            reason: reason.trim(),
          },
        }),
      );
      toast(`${user.handle} 的配额已更新。`, 'ok');
      dialog.current?.close();
      router.refresh();
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusy(false);
    }
  }

  const numberField = (label: string, key: string, value: string, set: (value: string) => void, step: string, hint?: string) => (
    <div className="field">
      <label className="field-label" htmlFor={`${id}-${key}`}>
        {label}
      </label>
      <input
        id={`${id}-${key}`}
        className="input mono"
        type="number"
        inputMode="decimal"
        min="0"
        step={step}
        value={value}
        onChange={(event) => set(event.target.value)}
        required
      />
      {hint ? <p className="field-hint">{hint}</p> : null}
    </div>
  );

  return (
    <>
      <button type="button" className="btn btn-sm" onClick={open}>
        <Icon name="gear" size={14} />
        调整配额
      </button>
      <dialog ref={dialog} className="dialog" aria-labelledby={`${id}-title`}>
        <form onSubmit={submit}>
          <div className="dialog-body stack">
            <h2 id={`${id}-title`}>调整 {user.handle} 的配额</h2>
            <p className="meta">
              目前已用 {formatBytes(quota.usedBytes)}，上传中预留 {formatBytes(quota.reservedBytes)}。把总空间调到低于已用量不会删除已有内容，只是不能再上传。
            </p>
            <div className="field-row">
              {numberField('账号总空间（GiB）', 'storage', storage, setStorage, 'any')}
              {numberField('单个文件上限（GiB）', 'file', file, setFile, 'any')}
            </div>
            <div className="field-row">
              {numberField('单个版本上限（GiB）', 'release', release, setRelease, 'any')}
              {numberField('同时上传任务数', 'concurrent', concurrent, setConcurrent, '1', '0 表示不允许上传')}
            </div>
            <div className="field">
              <label className="field-label" htmlFor={`${id}-reason`}>
                调整的理由
              </label>
              <textarea
                id={`${id}-reason`}
                className="textarea"
                value={reason}
                onChange={(event) => setReason(event.target.value)}
                maxLength={2000}
                required
              />
              <p className="field-hint">理由会写入审计记录。至少 3 个字。</p>
            </div>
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
            <button type="submit" className="btn btn-primary" disabled={!valid || busy}>
              {busy ? '处理中…' : '保存配额'}
            </button>
          </div>
        </form>
      </dialog>
    </>
  );
}

export function UserModeration({ user }: { user: AdminUser }) {
  const router = useRouter();
  const toast = useToast();
  if (user.accountState === 'deleted') return <span className="meta">账号已删除</span>;
  return (
    <span className="row">
      <QuotaEditor user={user} />
      {user.accountState === 'frozen' ? (
        <ConfirmAction
          label="解冻"
          icon="retry"
          className="btn btn-sm"
          title={`解冻 ${user.handle}？`}
          confirmLabel="解冻"
          reasonLabel="解冻的理由"
          onConfirm={async ({ reason }) => {
            await unwrap(api.POST('/admin/users/{id}/unfreeze', { params: { path: { id: user.id } }, body: { reason } }));
            toast(`${user.handle} 已解冻。`, 'ok');
            router.refresh();
          }}
        >
          <p>解冻后这个账号可以重新上传、发布和修改内容。</p>
        </ConfirmAction>
      ) : user.role === 'admin' ? null : (
        <ConfirmAction
          label="冻结"
          icon="shield"
          className="btn btn-sm btn-danger"
          title={`冻结 ${user.handle}？`}
          confirmLabel="冻结"
          danger
          reasonLabel="冻结的理由（会展示给对方）"
          onConfirm={async ({ reason }) => {
            await unwrap(api.POST('/admin/users/{id}/freeze', { params: { path: { id: user.id } }, body: { reason } }));
            toast(`${user.handle} 已冻结。`, 'ok');
            router.refresh();
          }}
        >
          <p>冻结后这个账号不能上传、发布或修改内容，仍然可以登录、浏览和下载。已发布的内容不会自动下架，需要的话请另行下架。</p>
        </ConfirmAction>
      )}
    </span>
  );
}

const DECISIONS: ReadonlyArray<{ action: ReportAction; danger: boolean; body: string; purge: boolean }> = [
  { action: 'dismiss', danger: false, body: '举报不成立或无需处置。内容保持原状，举报人会看到这个结果和理由。', purge: false },
  { action: 'takedown_release', danger: true, body: '只下架被举报的这个版本，仓库的其他版本不受影响。', purge: true },
  { action: 'takedown_repo', danger: true, body: '下架整个仓库：从搜索中消失，新的下载授权立即停止。', purge: true },
  { action: 'freeze_owner', danger: true, body: '冻结发布者的账号：不能再上传、发布或修改。已发布的内容不会自动下架。', purge: false },
];

export function ReportDecision({ report }: { report: AdminReport }) {
  const router = useRouter();
  const toast = useToast();
  const [purge, setPurge] = useState(false);
  if (report.status !== 'open') return null;
  const available = DECISIONS.filter((decision) => decision.action !== 'takedown_release' || report.target.releaseId !== null);
  return (
    <span className="row">
      {available.map((decision) => (
        <ConfirmAction
          key={decision.action}
          label={REPORT_ACTION_LABEL[decision.action]}
          className={decision.danger ? 'btn btn-sm btn-danger' : 'btn btn-sm'}
          title={`${REPORT_ACTION_LABEL[decision.action]}？`}
          confirmLabel={REPORT_ACTION_LABEL[decision.action]}
          danger={decision.danger}
          reasonLabel="处理的理由（举报人和发布者都能看到）"
          extra={decision.purge ? <PurgeOption checked={purge} onChange={setPurge} /> : undefined}
          onOpen={() => setPurge(false)}
          onConfirm={async ({ reason }) => {
            await unwrap(
              api.POST('/admin/reports/{id}/decision', {
                params: { path: { id: report.id } },
                body: { action: decision.action, reason, ...(decision.purge && purge ? { purge: true } : {}) },
              }),
            );
            toast('举报已处理。', 'ok');
            setPurge(false);
            router.refresh();
          }}
        >
          <p>{decision.body}</p>
        </ConfirmAction>
      ))}
    </span>
  );
}
