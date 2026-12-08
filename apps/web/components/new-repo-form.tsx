'use client';

/**
 * 创建仓库：仓库名、一句话用途、任务、许可证，可以顺手选好要上传的文件。
 * 提交后创建仓库和第一份草稿，文件在草稿页继续上传（换页不会中断）。
 */
import { DEFAULT_LIMITS, LICENSES, LICENSE_IDS, SUPPORTED_FORMATS_HINT, TASK_IDS, validateRepoName } from '@damox/contracts';
import { useRouter } from 'next/navigation';
import { useMemo, useRef, useState } from 'react';
import { issuesByPath, toApiError, type ApiError } from '@/lib/api-error';
import { api, newIdempotencyKey, unwrap } from '@/lib/client/api';
import { getUploadManager } from '@/lib/client/uploads';
import { formatBytes, taskLabel } from '@/lib/format';
import type { Quota, ReleaseDetail, RepoDetail } from '@/lib/types';
import { batchProblems, precheckFile } from '@/lib/upload/precheck';
import { repoPath } from '@/lib/urls';
import { QuotaSummary } from './draft/files-panel';
import { Icon } from './icons';
import { useSession, useToast } from './providers';
import { Field, Notice } from './ui';

const SUMMARY_MAX = 200;

interface Picked {
  key: string;
  path: string;
  file: File;
}

export function NewRepoForm({ handle, quota }: { handle: string; quota: Quota }) {
  const router = useRouter();
  const toast = useToast();
  const { meta } = useSession();
  const [name, setName] = useState('');
  const [summary, setSummary] = useState('');
  const [task, setTask] = useState('');
  const [license, setLicense] = useState('');
  const [picked, setPicked] = useState<Picked[]>([]);
  const [rejected, setRejected] = useState<Array<{ name: string; reason: string }>>([]);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<ApiError | null>(null);
  const [touched, setTouched] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const keys = useRef({ repo: newIdempotencyKey(), release: newIdempotencyKey() });

  const uploadsAvailable = Boolean(meta?.features.storageConfigured) && !meta?.features.uploadsPaused;
  const fieldErrors = issuesByPath(failure);
  const trimmedName = name.trim();
  const nameCheck = trimmedName ? validateRepoName(trimmedName) : null;
  const nameError =
    fieldErrors.name ??
    (failure?.code === 'repo_name_taken' ? failure.message : null) ??
    (nameCheck && !nameCheck.ok ? nameCheck.message : touched && !trimmedName ? '请填写仓库名。' : null);
  const summaryError = fieldErrors.summary ?? (touched && !summary.trim() ? '请用一句话写明这个模型的用途。' : null);
  const taskError = fieldErrors.task ?? (touched && !task ? '请选择任务。' : null);

  const totalBytes = picked.reduce((sum, item) => sum + item.file.size, 0);
  const overall = useMemo(
    () =>
      batchProblems(
        picked.map((item) => item.file.size),
        {
          remainingBytes: quota.remainingBytes,
          maxReleaseBytes: quota.maxReleaseBytes,
          maxFiles: meta?.limits.maxFilesPerRelease ?? DEFAULT_LIMITS.maxFilesPerRelease,
        },
      ),
    [picked, quota, meta],
  );

  function addFiles(list: readonly File[]) {
    const problems: Array<{ name: string; reason: string }> = [];
    const next = [...picked];
    const seen = new Set(next.map((item) => item.key));
    for (const file of list) {
      const relative = (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name;
      const checked = precheckFile({ name: relative, sizeBytes: file.size }, { maxFileBytes: quota.maxFileBytes });
      if (!checked.ok) {
        problems.push({ name: checked.name, reason: checked.reason });
        continue;
      }
      if (seen.has(checked.key)) {
        problems.push({ name: checked.path, reason: '已经选过同名的文件。' });
        continue;
      }
      seen.add(checked.key);
      next.push({ key: checked.key, path: checked.path, file });
    }
    setPicked(next);
    setRejected(problems);
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setTouched(true);
    if (busy || !trimmedName || (nameCheck && !nameCheck.ok) || !summary.trim() || !task || overall.length > 0) return;
    setBusy(true);
    setFailure(null);
    let repo: RepoDetail;
    try {
      repo = await unwrap<RepoDetail>(
        api.POST('/repos', {
          params: { header: { 'Idempotency-Key': keys.current.repo } },
          body: { name: trimmedName, summary: summary.trim(), task: task as RepoDetail['task'] },
        }),
      );
    } catch (error) {
      const problem = toApiError(error);
      setFailure(problem);
      // 请求内容要改的时候换一个幂等键；网络类错误保留原键，重试不会重复创建。
      if (!problem.transient) keys.current.repo = newIdempotencyKey();
      setBusy(false);
      return;
    }

    const draftPath = `${repoPath(repo.owner.handle, repo.slug)}/draft`;
    try {
      const release = await unwrap<ReleaseDetail>(
        api.POST('/repos/{id}/releases', {
          params: { path: { id: repo.id }, header: { 'Idempotency-Key': keys.current.release } },
          body: license ? { license: license as NonNullable<ReleaseDetail['license']> } : {},
        }),
      );
      if (picked.length > 0 && uploadsAvailable) {
        const manager = getUploadManager();
        manager.setMaxConcurrentFiles(quota.maxConcurrentUploads);
        for (const item of picked) manager.add({ releaseId: release.id, path: item.path, file: item.file });
      }
    } catch (error) {
      // 仓库已经建好；草稿可以在下一页重新创建。
      toast(`仓库已创建，但草稿没有建好：${toApiError(error).message} 请在下一页重新创建草稿。`, 'danger');
    }
    router.push(draftPath);
    router.refresh();
  }

  return (
    <form className="stack stack-lg" onSubmit={submit} noValidate data-testid="new-repo-form">
      {failure && !nameError && Object.keys(fieldErrors).length === 0 ? (
        <Notice kind="danger" role="alert">
          {failure.message}
          {failure.requestId && failure.status >= 500 ? <span className="meta"> 请求编号 {failure.requestId}</span> : null}
        </Notice>
      ) : null}

      <section className="stack" aria-labelledby="new-basics">
        <h2 id="new-basics" className="section-title">
          仓库
        </h2>
        <Field
          label="仓库名"
          htmlFor="repo-name"
          error={nameError}
          hint={
            <>
              地址会是 <span className="mono">/{handle}/{trimmedName ? trimmedName.toLowerCase() : '仓库名'}</span>
              。字母、数字、点、下划线和连字符；创建后不能修改。
            </>
          }
        >
          <input
            id="repo-name"
            name="name"
            className="input mono"
            value={name}
            onChange={(event) => setName(event.target.value)}
            maxLength={100}
            autoCapitalize="none"
            autoComplete="off"
            spellCheck={false}
            required
            aria-invalid={nameError ? true : undefined}
            aria-describedby={`${nameError ? 'repo-name-error ' : ''}repo-name-hint`}
          />
        </Field>
        <Field
          label="一句话用途"
          htmlFor="repo-summary"
          error={summaryError}
          hint={`这个模型用来做什么。显示在列表和分享卡上。${summary.length}/${SUMMARY_MAX}`}
        >
          <input
            id="repo-summary"
            name="summary"
            className="input"
            value={summary}
            onChange={(event) => setSummary(event.target.value)}
            maxLength={SUMMARY_MAX}
            required
            aria-invalid={summaryError ? true : undefined}
            aria-describedby={`${summaryError ? 'repo-summary-error ' : ''}repo-summary-hint`}
          />
        </Field>
        <div className="field-row">
          <Field label="任务" htmlFor="repo-task" error={taskError}>
            <select
              id="repo-task"
              name="task"
              className="select"
              value={task}
              onChange={(event) => setTask(event.target.value)}
              required
              aria-invalid={taskError ? true : undefined}
              aria-describedby={taskError ? 'repo-task-error' : undefined}
            >
              <option value="">请选择…</option>
              {TASK_IDS.map((id) => (
                <option key={id} value={id}>
                  {taskLabel(id)}
                </option>
              ))}
            </select>
          </Field>
          <Field
            label="许可证"
            htmlFor="repo-license"
            optional
            hint={
              license
                ? LICENSES[license as keyof typeof LICENSES].note
                : '可以稍后在草稿里选择；没有许可证的版本不能发布。'
            }
          >
            <select
              id="repo-license"
              name="license"
              className="select"
              value={license}
              onChange={(event) => setLicense(event.target.value)}
              aria-describedby="repo-license-hint"
            >
              <option value="">稍后再选</option>
              {LICENSE_IDS.map((id) => (
                <option key={id} value={id}>
                  {LICENSES[id].spdx ? `${LICENSES[id].spdx} — ${LICENSES[id].name}` : LICENSES[id].name}
                </option>
              ))}
            </select>
          </Field>
        </div>
      </section>

      <section className="stack" aria-labelledby="new-files">
        <h2 id="new-files" className="section-title">
          文件
        </h2>
        <QuotaSummary quota={quota} />
        {!uploadsAvailable ? (
          <Notice kind="warn" role="status">
            {meta?.features.uploadsPaused
              ? '新上传已暂停（存储预算达到上限）。可以先创建仓库、填写模型卡，恢复后再上传文件。'
              : '服务尚未接入对象存储，暂时不能上传文件。可以先创建仓库并填写模型卡。'}
          </Notice>
        ) : (
          <>
            <div className="dropzone">
              <Icon name="upload" size={24} />
              <p>可以现在就选好要上传的文件，也可以创建之后再添加。</p>
              <input
                ref={picker}
                type="file"
                multiple
                className="visually-hidden"
                tabIndex={-1}
                aria-hidden="true"
                data-testid="new-file-input"
                onChange={(event) => {
                  addFiles(Array.from(event.target.files ?? []));
                  event.target.value = '';
                }}
              />
              <button type="button" className="btn" onClick={() => picker.current?.click()}>
                选择文件
              </button>
              <p className="meta">{SUPPORTED_FORMATS_HINT}</p>
            </div>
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
              </Notice>
            ) : null}
            {picked.length > 0 ? (
              <div className="box">
                <div className="box-header">
                  <h3>已选择 {picked.length} 个文件</h3>
                  <span className="meta" data-testid="picked-total">
                    共 {formatBytes(totalBytes)}，上传后账号还剩 {formatBytes(Math.max(0, quota.remainingBytes - totalBytes))}
                  </span>
                </div>
                <ul>
                  {picked.map((item) => (
                    <li className="box-row row row-between" key={item.key}>
                      <span className="file-path">{item.path}</span>
                      <span className="row row-nowrap">
                        <span className="meta nowrap">{formatBytes(item.file.size)}</span>
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() => setPicked(picked.filter((other) => other.key !== item.key))}
                          aria-label={`不上传 ${item.path}`}
                        >
                          <Icon name="x" size={14} />
                          移除
                        </button>
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
            {overall.map((problem) => (
              <Notice kind="danger" role="alert" key={problem}>
                {problem}
              </Notice>
            ))}
          </>
        )}
      </section>

      <div className="action-bar">
        <button type="submit" className="btn btn-primary" disabled={busy || overall.length > 0}>
          {busy ? '正在创建…' : picked.length > 0 && uploadsAvailable ? '创建仓库并开始上传' : '创建仓库'}
        </button>
        <span className="meta grow">创建后先保存为草稿，只有你自己能看到；确认无误后再发布。</span>
      </div>
    </form>
  );
}
