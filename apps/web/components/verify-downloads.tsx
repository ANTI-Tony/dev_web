'use client';

/**
 * 核对下载结果：在浏览器里计算本地文件的 SHA-256，与这个版本清单里的值比较。
 * 文件不会被上传，计算在本机完成。
 */
import { useEffect, useRef, useState } from 'react';
import { formatBytes, formatPercent, shortDigest } from '@/lib/format';
import { matchManifestFile } from '@/lib/verify';
import { createWorkerHasher } from '@/lib/upload/hash';
import { Icon } from './icons';

interface ManifestEntry {
  path: string;
  sizeBytes: number;
  sha256: string;
}

type Outcome =
  | { state: 'hashing'; hashedBytes: number }
  | { state: 'match'; path: string; sha256: string }
  | { state: 'mismatch'; path: string; expected: string; actual: string }
  | { state: 'size_mismatch'; path: string; expectedBytes: number }
  | { state: 'unknown' }
  | { state: 'error'; message: string };

interface Row {
  key: number;
  name: string;
  sizeBytes: number;
  outcome: Outcome;
}

export function VerifyDownloads({ files }: { files: readonly ManifestEntry[] }) {
  const [rows, setRows] = useState<Row[]>([]);
  const picker = useRef<HTMLInputElement>(null);
  const counter = useRef(0);
  const controller = useRef<AbortController | null>(null);

  useEffect(() => () => controller.current?.abort(), []);

  async function check(list: readonly File[]) {
    controller.current?.abort();
    const abort = new AbortController();
    controller.current = abort;
    const hasher = createWorkerHasher();
    const initial: Row[] = list.map((file) => ({
      key: (counter.current += 1),
      name: file.name,
      sizeBytes: file.size,
      outcome: { state: 'hashing', hashedBytes: 0 },
    }));
    setRows(initial);
    const update = (key: number, outcome: Outcome) =>
      setRows((current) => current.map((row) => (row.key === key ? { ...row, outcome } : row)));

    for (const [index, file] of list.entries()) {
      const row = initial[index]!;
      if (abort.signal.aborted) return;
      const match = matchManifestFile(files, file.name, file.size);
      if (match.kind === 'unknown') {
        update(row.key, { state: 'unknown' });
        continue;
      }
      if (match.kind === 'size_mismatch') {
        update(row.key, { state: 'size_mismatch', path: match.file.path, expectedBytes: match.file.sizeBytes });
        continue;
      }
      try {
        const actual = await hasher(file, {
          signal: abort.signal,
          onProgress: (hashedBytes) => update(row.key, { state: 'hashing', hashedBytes }),
        });
        // 同名同大小的候选可能不止一个（不同目录下的同名文件）：任意一个摘要相符即为一致。
        const hit = match.candidates.find((candidate) => candidate.sha256 === actual);
        update(
          row.key,
          hit
            ? { state: 'match', path: hit.path, sha256: actual }
            : { state: 'mismatch', path: match.file.path, expected: match.file.sha256, actual },
        );
      } catch (error) {
        if (abort.signal.aborted) return;
        update(row.key, {
          state: 'error',
          message: error instanceof Error && error.name === 'NotReadableError' ? '读不到这个文件，它可能已被移动或删除。' : '没有算出校验值，请重新选择文件再试。',
        });
      }
    }
  }

  return (
    <details className="box" data-testid="verify-downloads">
      <summary className="box-header">
        <h3 className="row row-nowrap">
          <Icon name="shield" size={14} />
          核对已下载的文件
        </h3>
      </summary>
      <div className="box-body stack">
        <p className="meta">
          选择你已经下载到本机的文件，浏览器会在本机计算 SHA-256 并与上面的清单比较。文件不会被上传。也可以用命令行自行核对：
          <code className="mono">shasum -a 256 文件名</code>（macOS、Linux）或 <code className="mono">certutil -hashfile 文件名 SHA256</code>
          （Windows）。
        </p>
        <div>
          <input
            ref={picker}
            type="file"
            multiple
            className="visually-hidden"
            tabIndex={-1}
            aria-hidden="true"
            data-testid="verify-input"
            onChange={(event) => {
              const list = Array.from(event.target.files ?? []);
              event.target.value = '';
              if (list.length > 0) void check(list);
            }}
          />
          <button type="button" className="btn" onClick={() => picker.current?.click()}>
            <Icon name="file" size={14} />
            选择已下载的文件
          </button>
        </div>
        {rows.length > 0 ? (
          <ul className="box" aria-live="polite" aria-label="核对结果">
            {rows.map((row) => (
              <li className="box-row stack stack-sm" key={row.key} data-testid="verify-row" data-state={row.outcome.state}>
                <div className="row row-between">
                  <span className="file-path">{row.name}</span>
                  <span className="row">
                    <span className="meta nowrap">{formatBytes(row.sizeBytes)}</span>
                    {row.outcome.state === 'match' ? (
                      <span className="badge badge-ok">
                        <Icon name="check" size={12} />
                        一致
                      </span>
                    ) : null}
                    {row.outcome.state === 'mismatch' || row.outcome.state === 'size_mismatch' ? (
                      <span className="badge badge-danger">
                        <Icon name="alert" size={12} />
                        不一致
                      </span>
                    ) : null}
                    {row.outcome.state === 'unknown' ? <span className="badge badge-warn">不在清单里</span> : null}
                    {row.outcome.state === 'error' ? <span className="badge badge-danger">没有完成</span> : null}
                    {row.outcome.state === 'hashing' ? <span className="badge badge-accent">计算中</span> : null}
                  </span>
                </div>
                {row.outcome.state === 'hashing' ? (
                  <>
                    <progress
                      max={Math.max(1, row.sizeBytes)}
                      value={Math.min(row.outcome.hashedBytes, row.sizeBytes)}
                      aria-label={`${row.name} 的校验进度`}
                      aria-valuetext={`已计算 ${formatPercent(row.outcome.hashedBytes, row.sizeBytes)}`}
                    />
                    <p className="progress-line">
                      <span>
                        {formatPercent(row.outcome.hashedBytes, row.sizeBytes)}（{formatBytes(row.outcome.hashedBytes)} / {formatBytes(row.sizeBytes)}）
                      </span>
                    </p>
                  </>
                ) : null}
                {row.outcome.state === 'match' ? (
                  <p className="meta">
                    与清单里的 <span className="file-path">{row.outcome.path}</span> 一致：
                    <span className="digest" title={row.outcome.sha256}>
                      SHA-256 {shortDigest(row.outcome.sha256)}
                    </span>
                  </p>
                ) : null}
                {row.outcome.state === 'mismatch' ? (
                  <p className="field-error" role="alert">
                    与清单里的 <span className="file-path">{row.outcome.path}</span> 不一致。清单：
                    <span className="digest">{row.outcome.expected}</span>；本机文件：<span className="digest">{row.outcome.actual}</span>
                    。文件可能在下载中损坏，请重新下载；仍然不一致请不要使用，并向我们举报。
                  </p>
                ) : null}
                {row.outcome.state === 'size_mismatch' ? (
                  <p className="field-error" role="alert">
                    大小与清单里的 <span className="file-path">{row.outcome.path}</span>（{formatBytes(row.outcome.expectedBytes)}
                    ）不同，下载可能没有完成。请重新下载。
                  </p>
                ) : null}
                {row.outcome.state === 'unknown' ? <p className="meta">这个版本的清单里没有同名的文件。</p> : null}
                {row.outcome.state === 'error' ? (
                  <p className="field-error" role="alert">
                    {row.outcome.message}
                  </p>
                ) : null}
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    </details>
  );
}
