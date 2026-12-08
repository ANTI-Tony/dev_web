'use client';

/**
 * 草稿里的文件：选择文件、分片上传、暂停与继续、重试、校验与审核状态，以及配额。
 */
import { DEFAULT_LIMITS, SUPPORTED_FORMATS_HINT } from '@damox/contracts';
import { useEffect, useMemo, useRef, useState } from 'react';
import { api, errorMessage, unwrap } from '@/lib/client/api';
import { getUploadJournal, getUploadManager, useUploads } from '@/lib/client/uploads';
import { formatBytes, formatDateTime, formatDuration, formatLabel, formatPercent, shortDigest } from '@/lib/format';
import type { Quota, ReleaseDetail, ReleaseFile } from '@/lib/types';
import type { UploadPhase } from '@/lib/upload/engine';
import type { FileFingerprint } from '@/lib/upload/journal';
import { batchProblems, precheckFile } from '@/lib/upload/precheck';
import type { ManagedUpload } from '@/lib/upload/manager';
import { Icon } from '../icons';
import { useOnline, useSession, useToast } from '../providers';
import { Notice } from '../ui';

const PHASE_LABEL: Record<UploadPhase, string> = {
  queued: '排队中',
  hashing: '正在计算校验值',
  creating: '正在准备',
  uploading: '上传中',
  paused: '已暂停',
  offline: '等待网络',
  completing: '正在合并',
  verifying: '服务端校验中',
  ready: '已校验',
  failed: '没有成功',
  canceled: '已取消',
};

const PHASE_BADGE: Partial<Record<UploadPhase, string>> = {
  ready: 'badge-ok',
  failed: 'badge-danger',
  paused: 'badge-warn',
  offline: 'badge-warn',
  uploading: 'badge-accent',
  hashing: 'badge-accent',
  completing: 'badge-accent',
  verifying: 'badge-accent',
};

interface Rejected {
  name: string;
  reason: string;
}

function UploadRow({
  upload,
  onCancel,
  onDismiss,
}: {
  upload: ManagedUpload;
  onCancel: (upload: ManagedUpload) => void;
  onDismiss: (upload: ManagedUpload) => void;
}) {
  const manager = getUploadManager();
  const hashing = upload.phase === 'hashing';
  const done = hashing ? upload.hashedBytes : upload.uploadedBytes;
  const percent = formatPercent(done, upload.sizeBytes);
  const indeterminate = upload.phase === 'creating' || upload.phase === 'completing' || upload.phase === 'verifying';
  const progressClass =
    upload.phase === 'failed'
      ? 'progress-danger'
      : upload.phase === 'paused' || upload.phase === 'offline' || upload.phase === 'queued'
        ? 'progress-paused'
        : upload.phase === 'ready'
          ? 'progress-ok'
          : '';
  const canPause = upload.phase === 'hashing' || upload.phase === 'uploading' || upload.phase === 'offline' || upload.phase === 'creating';
  const canResume = upload.phase === 'paused';
  const canRetry = upload.phase === 'failed' && upload.error?.retryable === true;
  // 续传时选错了文件：之前传到一半的进度还在，让用户重新选，而不是只能整个移除。
  const wrongFile = upload.phase === 'failed' && upload.error?.code === 'file_mismatch';
  const valueText = hashing
    ? `正在计算校验值 ${percent}`
    : `${PHASE_LABEL[upload.phase]} ${percent}，已传 ${formatBytes(upload.uploadedBytes)}，共 ${formatBytes(upload.sizeBytes)}`;

  return (
    <li className="upload-item" data-testid="upload-row" data-phase={upload.phase} data-path={upload.path}>
      <div className="upload-head">
        <span className="file-path">{upload.path}</span>
        <span className="row">
          <span className={`badge ${PHASE_BADGE[upload.phase] ?? ''}`}>{PHASE_LABEL[upload.phase]}</span>
          {upload.reused ? <span className="badge">内容已存在，直接复用</span> : null}
          {canPause ? (
            <button type="button" className="btn btn-sm" onClick={() => manager.pause(upload.key)} aria-label={`暂停上传 ${upload.path}`}>
              <Icon name="pause" size={14} />
              暂停
            </button>
          ) : null}
          {canResume ? (
            <button type="button" className="btn btn-sm" onClick={() => manager.resume(upload.key)} aria-label={`继续上传 ${upload.path}`}>
              <Icon name="play" size={14} />
              继续
            </button>
          ) : null}
          {canRetry ? (
            <button type="button" className="btn btn-sm" onClick={() => manager.resume(upload.key)} aria-label={`重试上传 ${upload.path}`}>
              <Icon name="retry" size={14} />
              重试
            </button>
          ) : null}
          {wrongFile ? (
            <button type="button" className="btn btn-sm" onClick={() => onDismiss(upload)} aria-label={`重新为 ${upload.path} 选择文件`}>
              <Icon name="retry" size={14} />
              换一个文件
            </button>
          ) : null}
          {upload.phase !== 'ready' && upload.phase !== 'canceled' ? (
            <button type="button" className="btn btn-sm btn-danger" onClick={() => onCancel(upload)} aria-label={`取消并移除 ${upload.path}`}>
              <Icon name="x" size={14} />
              {upload.phase === 'failed' ? '移除' : '取消'}
            </button>
          ) : null}
        </span>
      </div>
      {indeterminate ? (
        <progress aria-label={`${upload.path}：${PHASE_LABEL[upload.phase]}`} />
      ) : (
        <progress
          className={progressClass}
          max={Math.max(1, upload.sizeBytes)}
          value={Math.min(done, upload.sizeBytes)}
          aria-label={`${upload.path} 的进度`}
          aria-valuetext={valueText}
        />
      )}
      <div className="progress-line">
        <span data-testid="upload-progress-text">
          {hashing
            ? `校验值 ${percent}（${formatBytes(upload.hashedBytes)} / ${formatBytes(upload.sizeBytes)}）`
            : `${percent}（${formatBytes(upload.uploadedBytes)} / ${formatBytes(upload.sizeBytes)}）`}
        </span>
        <span>
          {upload.phase === 'uploading' && upload.bytesPerSecond
            ? `${formatBytes(Math.round(upload.bytesPerSecond))}/秒${upload.etaSeconds !== null ? ` · 约剩 ${formatDuration(upload.etaSeconds)}` : ''}`
            : upload.phase === 'verifying'
              ? '大文件的校验可能需要几分钟，可以先去填写模型卡'
              : ''}
        </span>
      </div>
      {upload.note ? <p className="meta">{upload.note}</p> : null}
      {upload.error ? (
        <p className="field-error" role="alert">
          {upload.error.message}
        </p>
      ) : null}
    </li>
  );
}

function ServerFileRow({
  file,
  busy,
  onRemove,
  onResume,
}: {
  file: ReleaseFile;
  busy: boolean;
  onRemove: (file: ReleaseFile) => void;
  onResume: (file: ReleaseFile, picked: File) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const interrupted = file.state === 'uploading';
  const uploadId = file.upload?.id ?? null;
  // 本地续传记录里记着上次选的是哪个文件。它只存在浏览器里，所以在挂载之后再读。
  const [lastPicked, setLastPicked] = useState<FileFingerprint | null>(null);
  useEffect(() => {
    setLastPicked(interrupted && uploadId ? (getUploadJournal().get(uploadId)?.fingerprint ?? null) : null);
  }, [interrupted, uploadId]);
  return (
    <li className="upload-item" data-testid="file-row" data-state={file.state} data-path={file.path}>
      <div className="upload-head">
        <span className="file-path">{file.path}</span>
        <span className="row">
          <span className="chip">{formatLabel(file.format)}</span>
          <span className="meta nowrap">{formatBytes(file.sizeBytes)}</span>
          {file.state === 'ready' ? <span className="badge badge-ok">已校验</span> : null}
          {file.state === 'verifying' ? <span className="badge badge-accent">服务端校验中</span> : null}
          {interrupted ? <span className="badge badge-warn">没有传完</span> : null}
          {file.state === 'failed' ? <span className="badge badge-danger">没有通过校验</span> : null}
          {file.state === 'quarantined' ? <span className="badge badge-danger">已隔离</span> : null}
          {file.state === 'ready' ? (
            <span className={`badge ${file.moderation === 'approved' ? '' : 'badge-warn'}`}>
              {file.moderation === 'approved' ? '审核通过' : file.moderation === 'pending' ? '待审核' : '审核未通过'}
            </span>
          ) : null}
          {interrupted ? (
            <>
              <input
                ref={input}
                type="file"
                className="visually-hidden"
                tabIndex={-1}
                aria-hidden="true"
                onChange={(event) => {
                  const picked = event.target.files?.[0];
                  event.target.value = '';
                  if (picked) onResume(file, picked);
                }}
              />
              <button type="button" className="btn btn-sm" onClick={() => input.current?.click()} aria-label={`重新选择 ${file.path} 以继续上传`}>
                <Icon name="upload" size={14} />
                选择文件继续
              </button>
            </>
          ) : null}
          <button type="button" className="btn btn-sm btn-danger" onClick={() => onRemove(file)} disabled={busy} aria-label={`移除 ${file.path}`}>
            <Icon name="trash" size={14} />
            移除
          </button>
        </span>
      </div>
      {file.sha256 ? (
        <p className="digest" title={file.sha256}>
          SHA-256 {shortDigest(file.sha256)}
        </p>
      ) : null}
      {interrupted ? (
        <p className="meta">
          这个文件的上传中断了（页面被关闭或刷新过）。重新选择同一个文件即可从断点继续，已经传完的部分不用重传。
          {lastPicked ? (
            <span data-testid="last-picked">
              {' '}
              上次选的是「{lastPicked.name}」
              {lastPicked.lastModified ? `（最后修改于 ${formatDateTime(new Date(lastPicked.lastModified).toISOString())}）` : ''}。
            </span>
          ) : null}
          {file.upload ? ` 这次上传保留到 ${formatDateTime(file.upload.expiresAt)}。` : ''}
        </p>
      ) : null}
      {file.state === 'verifying' ? <p className="meta">文件已经传完，服务端正在独立计算摘要并检查格式。</p> : null}
      {file.failure ? (
        <p className="field-error" role="alert">
          {file.failure.message}
        </p>
      ) : null}
    </li>
  );
}

export function QuotaSummary({ quota, releaseBytes }: { quota: Quota; releaseBytes?: number }) {
  const occupied = quota.usedBytes + quota.reservedBytes;
  return (
    <div className="stack stack-sm" data-testid="quota">
      <progress
        max={Math.max(1, quota.storageLimitBytes)}
        value={Math.min(occupied, quota.storageLimitBytes)}
        aria-label="账号存储空间"
        aria-valuetext={`已用 ${formatBytes(occupied)}，共 ${formatBytes(quota.storageLimitBytes)}，剩余 ${formatBytes(quota.remainingBytes)}`}
      />
      <p className="meta">
        账号空间：已用 {formatBytes(quota.usedBytes)}
        {quota.reservedBytes > 0 ? `，上传中预留 ${formatBytes(quota.reservedBytes)}` : ''}，共 {formatBytes(quota.storageLimitBytes)}，
        <strong>剩余 {formatBytes(quota.remainingBytes)}</strong>
        。单个文件上限 {formatBytes(quota.maxFileBytes)}，单个版本上限 {formatBytes(quota.maxReleaseBytes)}
        {releaseBytes !== undefined ? `（这个版本目前 ${formatBytes(releaseBytes)}）` : ''}。
      </p>
    </div>
  );
}

export function FilesPanel({
  release,
  quota,
  disabledReason,
  onChanged,
}: {
  release: ReleaseDetail;
  quota: Quota | null;
  /** 不能上传的原因（存储未接入、上传暂停、账号冻结）；可以上传时为 null。 */
  disabledReason: string | null;
  onChanged: () => void;
}) {
  const uploads = useUploads(release.id);
  const [prefix, setPrefix] = useState('');
  const [rejected, setRejected] = useState<Rejected[]>([]);
  const [dragging, setDragging] = useState(false);
  const [removing, setRemoving] = useState<string | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const toast = useToast();
  const online = useOnline();
  const { meta } = useSession();
  const manager = getUploadManager();

  useEffect(() => {
    if (quota) manager.setMaxConcurrentFiles(quota.maxConcurrentUploads);
  }, [manager, quota]);

  // 某个文件进入校验或结束时，重新读取草稿，让服务端的状态接替显示。
  useEffect(
    () =>
      manager.onSettled((upload) => {
        if (upload.releaseId !== release.id) return;
        onChanged();
        if (upload.phase === 'ready') manager.clearSettled(release.id, ['ready']);
      }),
    [manager, release.id, onChanged],
  );

  const activeUploads = useMemo(() => uploads.filter((upload) => upload.phase !== 'canceled'), [uploads]);
  const serverFiles = useMemo(() => {
    const takenIds = new Set(activeUploads.map((upload) => upload.fileId).filter(Boolean));
    const takenPaths = new Set(activeUploads.map((upload) => upload.path.toLowerCase()));
    // 本地正在处理的文件由上传行显示，不重复出现。
    return release.files.filter((file) => !takenIds.has(file.id) && !takenPaths.has(file.path.toLowerCase()));
  }, [release.files, activeUploads]);
  const releaseBytes = release.files.reduce((sum, file) => sum + file.sizeBytes, 0);
  const maxFiles = meta?.limits.maxFilesPerRelease ?? DEFAULT_LIMITS.maxFilesPerRelease;

  function addFiles(list: readonly File[]) {
    const problems: Rejected[] = [];
    const existing = new Map(release.files.map((file) => [file.path.toLowerCase(), file]));
    const queued = new Set(activeUploads.map((upload) => upload.path.toLowerCase()));
    const accepted: number[] = [];
    for (const file of list) {
      const relative = (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name;
      const checked = precheckFile({ name: relative, sizeBytes: file.size }, { prefix, maxFileBytes: quota?.maxFileBytes });
      if (!checked.ok) {
        problems.push({ name: checked.name, reason: checked.reason });
        continue;
      }
      if (queued.has(checked.key)) {
        problems.push({ name: checked.path, reason: '这个文件已经在上传列表里。' });
        continue;
      }
      const current = existing.get(checked.key);
      if (current) {
        if (current.state === 'uploading' && current.upload && current.sizeBytes === file.size) {
          // 同名、同大小、上次没有传完：接着传。
          manager.add({ releaseId: release.id, path: current.path, file, existing: { uploadId: current.upload.id, fileId: current.id } });
          queued.add(checked.key);
          continue;
        }
        problems.push({ name: checked.path, reason: `草稿里已经有 ${current.path}。要替换它，请先移除原来的文件。` });
        continue;
      }
      manager.add({ releaseId: release.id, path: checked.path, file });
      queued.add(checked.key);
      accepted.push(file.size);
    }
    // 整批放不放得下由服务端在创建上传时最终判断；这里提前提醒，避免传到一半才发现。
    if (quota && accepted.length > 0) {
      const pendingBytes = activeUploads.reduce((sum, upload) => sum + (upload.fileId ? 0 : upload.sizeBytes), 0);
      for (const reason of batchProblems(
        accepted,
        { remainingBytes: Math.max(0, quota.remainingBytes - pendingBytes), maxReleaseBytes: quota.maxReleaseBytes, maxFiles },
        { bytes: releaseBytes + pendingBytes, files: release.files.length + activeUploads.filter((upload) => !upload.fileId).length },
      )) {
        problems.push({ name: '配额', reason: `${reason} 超出的文件会在开始上传时被拒绝。` });
      }
    }
    setRejected(problems);
  }

  async function removeServerFile(file: ReleaseFile) {
    setRemoving(file.id);
    try {
      await unwrap(api.DELETE('/releases/{id}/files/{fileId}', { params: { path: { id: release.id, fileId: file.id } } }));
      if (file.upload) getUploadJournal().remove(file.upload.id);
      onChanged();
    } catch (error) {
      toast(`没有移除「${file.path}」：${errorMessage(error)}`, 'danger');
    } finally {
      setRemoving(null);
    }
  }

  async function cancelUpload(upload: ManagedUpload) {
    await manager.remove(upload.key);
    const fileId = upload.fileId ?? release.files.find((file) => file.path.toLowerCase() === upload.path.toLowerCase())?.id;
    if (fileId) {
      try {
        await unwrap(api.DELETE('/releases/{id}/files/{fileId}', { params: { path: { id: release.id, fileId } } }));
      } catch (error) {
        // 条目可能已经不在了（例如还没来得及创建）；其他错误要让用户知道。
        const message = errorMessage(error);
        if (!/不在草稿里|没有找到/.test(message)) toast(`没有移除「${upload.path}」：${message}`, 'danger');
      }
    }
    onChanged();
  }

  /** 只撤掉这次本地尝试（例如续传时选错了文件）：服务端传到一半的文件和续传记录都留着。 */
  async function dismissUpload(upload: ManagedUpload) {
    await manager.dismiss(upload.key);
    onChanged();
  }

  function resumeInterrupted(file: ReleaseFile, picked: File) {
    if (picked.size !== file.sizeBytes) {
      toast(`选择的文件大小是 ${formatBytes(picked.size)}，而没传完的「${file.path}」是 ${formatBytes(file.sizeBytes)}。请选择原来的那个文件。`, 'danger');
      return;
    }
    if (!file.upload) return;
    manager.add({ releaseId: release.id, path: file.path, file: picked, existing: { uploadId: file.upload.id, fileId: file.id } });
  }

  const total = serverFiles.length + activeUploads.length;

  return (
    <div className="stack">
      {quota ? <QuotaSummary quota={quota} releaseBytes={releaseBytes} /> : null}
      {disabledReason ? (
        <Notice kind="warn" role="status">
          {disabledReason}
        </Notice>
      ) : (
        <div
          className="dropzone"
          data-active={dragging}
          onDragOver={(event) => {
            event.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(event) => {
            event.preventDefault();
            setDragging(false);
            addFiles(Array.from(event.dataTransfer.files));
          }}
        >
          <Icon name="upload" size={24} />
          <p>把文件拖到这里，或者</p>
          <input
            ref={picker}
            id="file-picker"
            type="file"
            multiple
            className="visually-hidden"
            tabIndex={-1}
            aria-hidden="true"
            data-testid="file-input"
            onChange={(event) => {
              addFiles(Array.from(event.target.files ?? []));
              event.target.value = '';
            }}
          />
          <button type="button" className="btn btn-primary" onClick={() => picker.current?.click()}>
            选择文件
          </button>
          <p className="meta">{SUPPORTED_FORMATS_HINT}</p>
          <p className="meta">文件直接传到对象存储，分片上传；中途可以暂停，断网或关掉页面后也能从断点继续。</p>
          <div className="field">
            <label className="field-label" htmlFor="path-prefix">
              放进子目录 <span className="optional">（选填）</span>
            </label>
            <input
              id="path-prefix"
              className="input mono"
              value={prefix}
              onChange={(event) => setPrefix(event.target.value)}
              placeholder="例如 onnx"
              autoCapitalize="none"
              spellCheck={false}
              maxLength={200}
            />
          </div>
        </div>
      )}
      {!online ? <p className="meta">网络已断开：上传会在联网后自动继续。</p> : null}
      {rejected.length > 0 ? (
        <Notice kind="danger" role="alert">
          <p>
            <strong>有 {rejected.length} 个文件没有加入：</strong>
          </p>
          <ul>
            {rejected.map((item, index) => (
              <li key={`${item.name}-${index}`}>
                <span className="file-path">{item.name}</span>：{item.reason}
              </li>
            ))}
          </ul>
          <button type="button" className="btn btn-sm" onClick={() => setRejected([])}>
            知道了
          </button>
        </Notice>
      ) : null}
      {total === 0 ? (
        <p className="meta">还没有文件。至少需要一个权重文件才能发布。</p>
      ) : (
        <ul className="box" aria-label="文件" aria-live="off">
          {serverFiles.map((file) => (
            <ServerFileRow key={file.id} file={file} busy={removing === file.id} onRemove={removeServerFile} onResume={resumeInterrupted} />
          ))}
          {activeUploads.map((upload) => (
            <UploadRow key={upload.key} upload={upload} onCancel={cancelUpload} onDismiss={dismissUpload} />
          ))}
        </ul>
      )}
    </div>
  );
}
