'use client';

/**
 * 下载：先向接口申请短期有效的下载地址，再让浏览器直接从对象存储取文件。
 * 地址只在几分钟内有效；下载中断后重新点击会沿用同一个下载会话，不重复计数。
 */
import { useRef, useState } from 'react';
import { api, errorMessage, unwrap } from '@/lib/client/api';
import { formatBytes } from '@/lib/format';
import type { DownloadGrant } from '@/lib/types';
import { Icon } from './icons';
import { useToast } from './providers';

const sessions = new Map<string, string>();

async function requestGrant(releaseId: string, fileId: string): Promise<DownloadGrant> {
  const previous = sessions.get(fileId);
  const grant = await unwrap<DownloadGrant>(
    api.GET('/releases/{id}/files/{fileId}/download', {
      params: { path: { id: releaseId, fileId }, query: previous ? { session: previous } : {} },
    }),
  );
  sessions.set(fileId, grant.sessionId);
  return grant;
}

/** 让浏览器开始下载。对象存储返回的响应带有「作为附件保存」的头，页面不会跳走。 */
function startDownload(url: string): void {
  const link = document.createElement('a');
  link.href = url;
  link.rel = 'noopener';
  link.className = 'visually-hidden';
  document.body.appendChild(link);
  link.click();
  link.remove();
}

export interface DownloadableFile {
  id: string;
  path: string;
  sizeBytes: number;
}

export function DownloadButton({
  releaseId,
  file,
  compact = true,
}: {
  releaseId: string;
  file: DownloadableFile;
  compact?: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const toast = useToast();

  async function download() {
    setBusy(true);
    try {
      const grant = await requestGrant(releaseId, file.id);
      startDownload(grant.url);
    } catch (error) {
      toast(`「${file.path}」没有开始下载：${errorMessage(error)}`, 'danger');
    } finally {
      setBusy(false);
    }
  }

  return (
    <button
      type="button"
      className={compact ? 'btn btn-sm' : 'btn'}
      onClick={download}
      disabled={busy}
      aria-label={`下载 ${file.path}（${formatBytes(file.sizeBytes)}）`}
    >
      <Icon name="download" size={14} />
      {busy ? '准备中…' : '下载'}
    </button>
  );
}

type ItemState = 'waiting' | 'requesting' | 'started' | 'failed';

/**
 * 一键下载整个版本：按清单逐个文件申请下载地址并开始下载。
 * 浏览器可能会询问是否允许本站下载多个文件；被拦下的文件可以在下面逐个点击重试。
 */
export function DownloadAll({
  releaseId,
  files,
  totalSizeBytes,
}: {
  releaseId: string;
  files: readonly DownloadableFile[];
  totalSizeBytes: number;
}) {
  const [states, setStates] = useState<Record<string, ItemState>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [running, setRunning] = useState(false);
  const cancelled = useRef(false);

  const mark = (id: string, state: ItemState) => setStates((current) => ({ ...current, [id]: state }));

  async function one(file: DownloadableFile): Promise<boolean> {
    mark(file.id, 'requesting');
    try {
      const grant = await requestGrant(releaseId, file.id);
      startDownload(grant.url);
      mark(file.id, 'started');
      setErrors((current) => {
        const { [file.id]: _removed, ...rest } = current;
        return rest;
      });
      return true;
    } catch (error) {
      mark(file.id, 'failed');
      setErrors((current) => ({ ...current, [file.id]: errorMessage(error) }));
      return false;
    }
  }

  async function all() {
    cancelled.current = false;
    setRunning(true);
    setStates(Object.fromEntries(files.map((file) => [file.id, 'waiting' as const])));
    for (const file of files) {
      if (cancelled.current) break;
      await one(file);
      // 稍作间隔：浏览器对连续触发的下载更宽容，也避免一次申请太多地址。
      await new Promise((resolve) => window.setTimeout(resolve, 900));
    }
    setRunning(false);
  }

  const started = files.filter((file) => states[file.id] === 'started').length;
  const touched = Object.keys(states).length > 0;

  return (
    <div className="stack stack-sm" id="download">
      <div className="row">
        <button type="button" className="btn btn-primary" onClick={all} disabled={running || files.length === 0}>
          <Icon name="download" />
          {running ? `正在开始下载（${started}/${files.length}）` : '下载整个版本'}
        </button>
        {running ? (
          <button type="button" className="btn" onClick={() => (cancelled.current = true)}>
            停止
          </button>
        ) : null}
        <span className="meta" data-testid="download-total">
          共 {files.length} 个文件，{formatBytes(totalSizeBytes)}
        </span>
      </div>
      {touched ? (
        <ul className="box" aria-live="polite">
          {files.map((file) => {
            const state = states[file.id] ?? 'waiting';
            return (
              <li className="box-row row row-between" key={file.id}>
                <span className="file-path grow">{file.path}</span>
                <span className="meta nowrap">
                  {state === 'waiting' ? '等待中' : state === 'requesting' ? '准备中…' : state === 'started' ? '已开始下载' : '没有开始'}
                </span>
                {state === 'started' || state === 'failed' ? (
                  <button type="button" className="btn btn-sm" onClick={() => one(file)}>
                    {state === 'failed' ? '重试' : '再次下载'}
                  </button>
                ) : null}
                {errors[file.id] ? (
                  <span className="field-error" role="alert">
                    {errors[file.id]}
                  </span>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : null}
      {touched ? (
        <p className="meta">如果浏览器拦下了后面的文件，请允许本站下载多个文件，或者在上面逐个点击「再次下载」。</p>
      ) : null}
    </div>
  );
}
