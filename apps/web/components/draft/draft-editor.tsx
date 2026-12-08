'use client';

/**
 * 草稿编辑页：版本与许可证、文件、模型卡、发布前的预览与检查。
 * 修改先保存为草稿；发布后这个版本的内容固定下来，不能再改。
 */
import { LICENSES, LICENSE_IDS, isWeightFormat, validateVersion } from '@damox/contracts';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ApiError, issuesByPath, toApiError } from '@/lib/api-error';
import { api, newIdempotencyKey, unwrap } from '@/lib/client/api';
import { getUploadManager, useUploads } from '@/lib/client/uploads';
import { formatBytes, formatLabel, licenseLabel, shortDigest, taskLabel } from '@/lib/format';
import { publishChecks, publishable } from '@/lib/publish-checks';
import type { Me, ModelCard, Quota, ReleaseDetail, RepoDetail } from '@/lib/types';
import { releasePath, repoPath } from '@/lib/urls';
import { CardView, DeviceList } from '../card-view';
import { ConfirmAction } from '../confirm';
import { Icon } from '../icons';
import { useSession, useToast } from '../providers';
import { Field, FormatChips, Notice } from '../ui';
import { CardForm } from './card-form';
import { FilesPanel } from './files-panel';

interface DraftForm {
  version: string;
  license: string;
  licenseName: string;
  licenseUrl: string;
  card: ModelCard;
}

function formFrom(release: ReleaseDetail): DraftForm {
  return {
    version: release.version ?? '',
    license: release.license ?? '',
    licenseName: release.licenseName ?? '',
    licenseUrl: release.licenseUrl ?? '',
    card: release.card,
  };
}

/** 保存时去掉完全没填的样例和设备条目。 */
function cleanCard(card: ModelCard): ModelCard {
  return {
    ...card,
    examples: card.examples.filter((example) => example.input.trim() || example.output.trim()),
    devices: card.devices.filter((device) => device.device.trim()),
  };
}

export function DraftEditor({
  repo,
  initialRelease,
  imageHosts,
}: {
  repo: RepoDetail;
  initialRelease: ReleaseDetail;
  imageHosts: readonly string[];
}) {
  const router = useRouter();
  const toast = useToast();
  const { user, meta } = useSession();
  const [release, setRelease] = useState(initialRelease);
  const [form, setForm] = useState<DraftForm>(() => formFrom(initialRelease));
  const [quota, setQuota] = useState<Quota | null>(user?.quota ?? null);
  const [saving, setSaving] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [failure, setFailure] = useState<ApiError | null>(null);
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const uploads = useUploads(release.id);
  const owner = repo.owner.handle;
  const base = repoPath(owner, repo.slug);

  const baseline = useMemo(() => JSON.stringify(formFrom(release)), [release]);
  const dirty = JSON.stringify(form) !== baseline;
  const fieldErrors = issuesByPath(failure);
  const versionProblem = form.version.trim() ? validateVersion(form.version.trim()) : null;
  const versionError =
    fieldErrors.version ?? (versionProblem && !versionProblem.ok ? versionProblem.message : null);

  const refresh = useCallback(async () => {
    try {
      const [latest, me] = await Promise.all([
        unwrap<ReleaseDetail>(api.GET('/releases/{id}', { params: { path: { id: initialRelease.id } } })),
        unwrap<Me>(api.GET('/me')),
      ]);
      setRelease(latest);
      setQuota(me.quota);
    } catch {
      // 读取失败时保留现有内容，下一次变化时再试。
    }
  }, [initialRelease.id]);

  // 有文件在服务端校验时定期刷新，直到出结果。
  const awaitingServer = release.files.some((file) => file.state === 'verifying');
  useEffect(() => {
    if (!awaitingServer) return;
    const timer = window.setInterval(() => void refresh(), 4000);
    return () => window.clearInterval(timer);
  }, [awaitingServer, refresh]);

  const unfinishedUploads = uploads.filter(
    (upload) => upload.phase !== 'ready' && upload.phase !== 'canceled' && upload.phase !== 'verifying',
  ).length;
  const failedUploads = uploads.filter((upload) => upload.phase === 'failed').length;

  // 有未保存的修改或还在传的文件时，离开页面前提醒（已经失败的上传不算：离开不会丢东西）。
  const guard = useRef({ dirty, uploading: unfinishedUploads - failedUploads });
  guard.current = { dirty, uploading: unfinishedUploads - failedUploads };
  useEffect(() => {
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      if (guard.current.dirty || guard.current.uploading > 0) {
        event.preventDefault();
        event.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, []);

  const save = useCallback(async (): Promise<ReleaseDetail | null> => {
    setSaving(true);
    setFailure(null);
    try {
      const updated = await unwrap<ReleaseDetail>(
        api.PATCH('/releases/{id}', {
          params: { path: { id: release.id }, header: { 'If-Match': String(release.revision) } },
          body: {
            version: form.version.trim() || null,
            license: (form.license || null) as never,
            licenseName: form.license === 'other' ? form.licenseName.trim() || null : null,
            licenseUrl: form.license === 'other' ? form.licenseUrl.trim() || null : null,
            card: cleanCard(form.card),
          },
        }),
      );
      setRelease(updated);
      setForm(formFrom(updated));
      setSavedAt(Date.now());
      return updated;
    } catch (error) {
      setFailure(toApiError(error));
      return null;
    } finally {
      setSaving(false);
    }
  }, [form, release.id, release.revision]);

  // Ctrl/⌘ + S 保存。
  const saveRef = useRef(save);
  saveRef.current = save;
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') {
        event.preventDefault();
        void saveRef.current();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  async function reloadLatest() {
    setFailure(null);
    try {
      const latest = await unwrap<ReleaseDetail>(api.GET('/releases/{id}', { params: { path: { id: release.id } } }));
      setRelease(latest);
      setForm(formFrom(latest));
    } catch (error) {
      setFailure(toApiError(error));
    }
  }

  async function publish() {
    let current = release;
    if (dirty) {
      const saved = await save();
      if (!saved) throw new ApiError({ status: 400, code: 'not_saved', message: '草稿没有保存成功，请先处理上面的问题。', requestId: null });
      current = saved;
    }
    setPublishing(true);
    setFailure(null);
    try {
      const published = await unwrap<ReleaseDetail>(
        api.POST('/releases/{id}/publish', {
          params: { path: { id: current.id } },
          body: { expectedLatestReleaseId: repo.latestReleaseId },
        }),
      );
      getUploadManager().clearSettled(release.id, ['ready', 'canceled', 'failed']);
      toast(`版本 ${published.version} 已发布。`, 'ok');
      router.push(releasePath(owner, repo.slug, published.version ?? ''));
      router.refresh();
    } catch (error) {
      const problem = toApiError(error);
      setFailure(problem);
      throw problem;
    } finally {
      setPublishing(false);
    }
  }

  async function deleteDraft() {
    await unwrap(api.DELETE('/releases/{id}', { params: { path: { id: release.id } } }));
    getUploadManager().clearSettled(release.id, ['ready', 'canceled', 'failed', 'paused', 'queued']);
    toast('草稿已删除。', 'ok');
    router.push(base);
    router.refresh();
  }

  const checks = publishChecks({
    summary: repo.summary,
    version: form.version,
    license: form.license,
    licenseName: form.licenseName,
    card: form.card,
    files: release.files,
    unfinishedUploads,
    failedUploads,
  });
  const ready = publishable(checks);
  const readyFiles = release.files.filter((file) => file.state === 'ready');
  const totalBytes = readyFiles.reduce((sum, file) => sum + file.sizeBytes, 0);
  const formats = [...new Set(readyFiles.map((file) => file.format).filter((format) => isWeightFormat(format)))];
  const licenseInfo = form.license ? LICENSES[form.license as keyof typeof LICENSES] : null;

  const uploadDisabledReason = !meta?.features.storageConfigured
    ? '服务尚未接入对象存储，暂时不能上传文件。可以先填写模型卡并保存草稿。'
    : meta.features.uploadsPaused
      ? '新上传已暂停（存储预算达到上限）。已经上传的文件不受影响，可以先填写模型卡。'
      : user?.accountState === 'frozen'
        ? '账号已冻结，不能上传文件。'
        : null;

  return (
    <div className="stack stack-lg" data-testid="draft-editor">
      <ol className="stepper" aria-label="发布步骤">
        <li>
          <a href="#basics">版本与许可证</a>
        </li>
        <li>
          <a href="#files">文件</a>
        </li>
        <li>
          <a href="#card">模型卡</a>
        </li>
        <li>
          <a href="#publish">预览并发布</a>
        </li>
      </ol>

      {failure ? (
        <Notice kind="danger" role="alert">
          <p>
            <strong>{failure.message}</strong>
          </p>
          {failure.issues && failure.issues.length > 1 ? (
            <ul>
              {failure.issues.map((issue, index) => (
                <li key={index}>{issue.message}</li>
              ))}
            </ul>
          ) : null}
          {failure.code === 'revision_conflict' ? (
            <p>
              <button type="button" className="btn btn-sm" onClick={reloadLatest}>
                载入最新内容（放弃这里没有保存的修改）
              </button>
            </p>
          ) : null}
          {failure.requestId && failure.status >= 500 ? <p className="meta">请求编号 {failure.requestId}</p> : null}
        </Notice>
      ) : null}

      <section id="basics" aria-labelledby="basics-title" className="stack">
        <h2 id="basics-title" className="section-title">
          版本与许可证
        </h2>
        <div className="field-row">
          <Field
            label="版本号"
            htmlFor="draft-version"
            error={versionError}
            hint="字母、数字、点、连字符和下划线，例如 v1.0.0。发布后不能更改，也不能重复使用。"
          >
            <input
              id="draft-version"
              className="input mono"
              value={form.version}
              onChange={(event) => setForm({ ...form, version: event.target.value })}
              maxLength={64}
              autoCapitalize="none"
              autoComplete="off"
              spellCheck={false}
              aria-invalid={versionError ? true : undefined}
              aria-describedby="draft-version-hint"
            />
          </Field>
          <Field
            label="许可证"
            htmlFor="draft-license"
            error={fieldErrors.license}
            hint={licenseInfo ? licenseInfo.note : '没有许可证的内容不能发布。各许可证的区别见页脚的「许可证说明」。'}
          >
            <select
              id="draft-license"
              className="select"
              value={form.license}
              onChange={(event) => setForm({ ...form, license: event.target.value })}
              aria-describedby="draft-license-hint"
            >
              <option value="">请选择…</option>
              {LICENSE_IDS.map((id) => (
                <option key={id} value={id}>
                  {LICENSES[id].spdx ? `${LICENSES[id].spdx} — ${LICENSES[id].name}` : LICENSES[id].name}
                </option>
              ))}
            </select>
          </Field>
        </div>
        {form.license === 'other' ? (
          <div className="field-row">
            <Field label="许可证名称" htmlFor="draft-license-name" error={fieldErrors.licenseName}>
              <input
                id="draft-license-name"
                className="input"
                value={form.licenseName}
                maxLength={200}
                onChange={(event) => setForm({ ...form, licenseName: event.target.value })}
              />
            </Field>
            <Field
              label="许可证全文链接"
              htmlFor="draft-license-url"
              optional
              error={fieldErrors.licenseUrl}
              hint="没有链接时，请在文件里附上 LICENSE。"
            >
              <input
                id="draft-license-url"
                className="input"
                type="url"
                inputMode="url"
                value={form.licenseUrl}
                maxLength={500}
                placeholder="https://"
                onChange={(event) => setForm({ ...form, licenseUrl: event.target.value })}
                aria-describedby="draft-license-url-hint"
              />
            </Field>
          </div>
        ) : null}
      </section>

      <section id="files" aria-labelledby="files-title" className="stack">
        <h2 id="files-title" className="section-title">
          文件
        </h2>
        <FilesPanel release={release} quota={quota} disabledReason={uploadDisabledReason} onChanged={refresh} />
      </section>

      <section id="card" aria-labelledby="card-title" className="stack">
        <h2 id="card-title" className="section-title">
          模型卡
        </h2>
        <CardForm card={form.card} onChange={(card) => setForm({ ...form, card })} imageHosts={imageHosts} />
      </section>

      <section id="publish" aria-labelledby="publish-title" className="stack">
        <h2 id="publish-title" className="section-title">
          预览并发布
        </h2>
        <div className="box">
          <div className="box-header">
            <h3>发布前检查</h3>
            <span className="meta">{ready ? '全部通过，可以发布' : `还有 ${checks.filter((check) => !check.ok).length} 项没有完成`}</span>
          </div>
          <ul data-testid="publish-checks">
            {checks.map((check) => (
              <li className="box-row row row-nowrap" key={check.id} data-ok={check.ok}>
                <span className={check.ok ? 'badge badge-ok' : 'badge badge-warn'}>
                  <Icon name={check.ok ? 'check' : 'alert'} size={12} />
                  {check.ok ? '已完成' : '待完成'}
                </span>
                <span className="grow">
                  {check.label}
                  {check.detail ? <span className="meta"> — {check.detail}</span> : null}
                </span>
              </li>
            ))}
          </ul>
        </div>

        <div className="box" data-testid="preview-card">
          <div className="box-header">
            <h3>列表里会显示成这样</h3>
          </div>
          <div className="repo-row">
            <div className="grow">
              <div className="repo-title">
                <span className="owner">{owner} / </span>
                {repo.name}
              </div>
              <p className="repo-summary">{repo.summary}</p>
              <div className="repo-meta">
                <span>{taskLabel(repo.task)}</span>
                <span>
                  <FormatChips formats={formats} />
                </span>
                <span>{licenseLabel(form.license || null, form.licenseName)}</span>
                {form.version.trim() ? <span className="mono">{form.version.trim()}</span> : null}
                <span>{formatBytes(totalBytes)}</span>
              </div>
            </div>
          </div>
        </div>

        <div className="box" data-testid="preview-manifest">
          <div className="box-header">
            <h3>文件清单（manifest）</h3>
            <span className="meta">
              {readyFiles.length} 个文件，共 {formatBytes(totalBytes)}
            </span>
          </div>
          {readyFiles.length === 0 ? (
            <div className="box-body meta">还没有通过校验的文件。</div>
          ) : (
            <div className="table-wrap">
              <table className="table">
                <caption className="visually-hidden">发布后固定下来的文件清单</caption>
                <thead>
                  <tr>
                    <th scope="col">路径</th>
                    <th scope="col">格式</th>
                    <th scope="col" className="num">
                      大小
                    </th>
                    <th scope="col">SHA-256</th>
                  </tr>
                </thead>
                <tbody>
                  {readyFiles.map((file) => (
                    <tr key={file.id}>
                      <th scope="row">
                        <span className="file-path">{file.path}</span>
                      </th>
                      <td>
                        <span className="chip">{formatLabel(file.format)}</span>
                      </td>
                      <td className="num">{formatBytes(file.sizeBytes)}</td>
                      <td>
                        <span className="digest" title={file.sha256 ?? undefined}>
                          {file.sha256 ? shortDigest(file.sha256) : '—'}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <details className="box">
          <summary className="box-header">
            <h3>模型卡预览</h3>
          </summary>
          <div className="box-body split split-right">
            <CardView card={form.card} task={repo.task} imageHosts={imageHosts} />
            <aside>
              <section className="side-section">
                <h3>实测设备</h3>
                <DeviceList devices={form.card.devices.filter((device) => device.device.trim())} />
              </section>
            </aside>
          </div>
        </details>
      </section>

      <div className="action-bar">
        <ConfirmAction
          label={publishing ? '正在发布…' : '发布这个版本'}
          icon="upload"
          className="btn btn-primary"
          title={`发布版本 ${form.version.trim() || '（未填写版本号）'}？`}
          confirmLabel="确认发布"
          disabled={!ready || saving || publishing}
          onConfirm={publish}
        >
          <p>
            将公开发布 <strong className="mono">{owner}/{repo.name}</strong> 的版本{' '}
            <strong className="mono">{form.version.trim()}</strong>：{readyFiles.length} 个文件，共 {formatBytes(totalBytes)}，许可证{' '}
            {licenseLabel(form.license || null, form.licenseName)}。
          </p>
          <p>发布后任何人都可以浏览和下载。这个版本的文件清单和模型卡会固定下来，不能再修改；要更新内容请发布新版本。</p>
        </ConfirmAction>
        <button type="button" className="btn" onClick={() => void save()} disabled={!dirty || saving || publishing} data-testid="save-draft">
          {saving ? '正在保存…' : '保存草稿'}
        </button>
        <span className="meta grow" role="status" data-testid="save-status">
          {dirty ? '有未保存的修改' : savedAt ? '已保存' : '没有未保存的修改'}
          {!ready ? ' · 完成上面的检查项后才能发布' : ''}
        </span>
        <ConfirmAction
          label="删除草稿"
          icon="trash"
          className="btn btn-danger"
          title="删除这份草稿？"
          confirmLabel="删除草稿"
          danger
          onConfirm={deleteDraft}
        >
          <p>草稿里的文件和模型卡内容都会被删除，占用的配额会释放。已发布的版本不受影响。</p>
        </ConfirmAction>
      </div>
    </div>
  );
}

/** 仓库还没有草稿时：新建一个版本的草稿。 */
export function NewDraftForm({ repo }: { repo: RepoDetail }) {
  const router = useRouter();
  const [copy, setCopy] = useState(Boolean(repo.latestReleaseId));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const idempotencyKey = useRef(newIdempotencyKey());

  async function create(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await unwrap(
        api.POST('/repos/{id}/releases', {
          params: { path: { id: repo.id }, header: { 'Idempotency-Key': idempotencyKey.current } },
          body: { copyFromLatest: copy && Boolean(repo.latestReleaseId) },
        }),
      );
      router.refresh();
    } catch (failure) {
      setError(toApiError(failure).message);
      idempotencyKey.current = newIdempotencyKey();
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="box" onSubmit={create}>
      <div className="box-header">
        <h2>新建版本</h2>
      </div>
      <div className="box-body stack">
        <p>
          {repo.latestVersion
            ? `当前最新版本是 ${repo.latestVersion}。新版本先保存为草稿，只有你自己能看到；发布后成为新的最新版本，旧版本仍然可以通过永久链接访问。`
            : '先创建一份草稿：上传权重文件、填写模型卡，确认无误后再发布。草稿只有你自己能看到。'}
        </p>
        {repo.latestReleaseId ? (
          <label className="check">
            <input type="checkbox" checked={copy} onChange={(event) => setCopy(event.target.checked)} />
            <span>沿用 {repo.latestVersion} 的文件和模型卡（文件不会重复占用配额，之后可以增删）</span>
          </label>
        ) : null}
        {error ? (
          <p className="field-error" role="alert">
            {error}
          </p>
        ) : null}
        <div>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? '正在创建…' : '创建草稿'}
          </button>
        </div>
      </div>
    </form>
  );
}
