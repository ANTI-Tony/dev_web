'use client';

import { TASK_IDS } from '@damox/contracts';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { issuesByPath, toApiError, type ApiError } from '@/lib/api-error';
import { api, unwrap } from '@/lib/client/api';
import { taskLabel } from '@/lib/format';
import type { RepoDetail } from '@/lib/types';
import { userPath } from '@/lib/urls';
import { ConfirmAction } from './confirm';
import { useToast } from './providers';
import { Field, Notice } from './ui';

const SUMMARY_MAX = 200;

/** 仓库设置：修改一句话用途与任务，删除仓库。仓库名创建后不能修改（它是地址的一部分）。 */
export function RepoSettings({ repo }: { repo: RepoDetail }) {
  const router = useRouter();
  const toast = useToast();
  const [summary, setSummary] = useState(repo.summary);
  const [task, setTask] = useState<string>(repo.task);
  const [revision, setRevision] = useState(repo.revision);
  const [saved, setSaved] = useState({ summary: repo.summary, task: repo.task as string });
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<ApiError | null>(null);
  const fieldErrors = issuesByPath(failure);
  const dirty = summary !== saved.summary || task !== saved.task;
  const fullName = `${repo.owner.handle}/${repo.name}`;

  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (!dirty || saving) return;
    setSaving(true);
    setFailure(null);
    try {
      const updated = await unwrap<RepoDetail>(
        api.PATCH('/repos/{id}', {
          params: { path: { id: repo.id }, header: { 'If-Match': String(revision) } },
          body: { summary: summary.trim(), task: task as RepoDetail['task'] },
        }),
      );
      setRevision(updated.revision);
      setSummary(updated.summary);
      setTask(updated.task);
      setSaved({ summary: updated.summary, task: updated.task });
      toast('已保存。', 'ok');
      router.refresh();
    } catch (error) {
      setFailure(toApiError(error));
    } finally {
      setSaving(false);
    }
  }

  async function remove() {
    await unwrap(api.DELETE('/repos/{id}', { params: { path: { id: repo.id } } }));
    toast(`仓库 ${fullName} 已删除。`, 'ok');
    router.push(userPath(repo.owner.handle));
    router.refresh();
  }

  return (
    <div className="stack stack-lg container-narrow">
      <form className="stack" onSubmit={save} noValidate>
        <h2 className="section-title">基本信息</h2>
        {failure && Object.keys(fieldErrors).length === 0 ? (
          <Notice kind="danger" role="alert">
            {failure.message}
            {failure.code === 'revision_conflict' ? ' 刷新页面后可以看到最新内容。' : ''}
          </Notice>
        ) : null}
        <Field label="仓库名" htmlFor="settings-name" hint="仓库名是地址的一部分，创建后不能修改。">
          <input id="settings-name" className="input mono" value={repo.name} readOnly aria-describedby="settings-name-hint" />
        </Field>
        <Field
          label="一句话用途"
          htmlFor="settings-summary"
          error={fieldErrors.summary}
          hint={`显示在列表和分享卡上。${summary.length}/${SUMMARY_MAX}`}
        >
          <input
            id="settings-summary"
            className="input"
            value={summary}
            maxLength={SUMMARY_MAX}
            onChange={(event) => setSummary(event.target.value)}
            aria-invalid={fieldErrors.summary ? true : undefined}
            aria-describedby="settings-summary-hint"
            required
          />
        </Field>
        <Field label="任务" htmlFor="settings-task" error={fieldErrors.task}>
          <select id="settings-task" className="select" value={task} onChange={(event) => setTask(event.target.value)}>
            {TASK_IDS.map((id) => (
              <option key={id} value={id}>
                {taskLabel(id)}
              </option>
            ))}
          </select>
        </Field>
        <div className="action-bar">
          <button type="submit" className="btn btn-primary" disabled={!dirty || saving || !summary.trim()}>
            {saving ? '正在保存…' : '保存'}
          </button>
          <span className="meta" role="status">
            {dirty ? '有未保存的修改' : ''}
          </span>
        </div>
      </form>

      <section className="box" aria-labelledby="danger-title">
        <div className="box-header">
          <h2 id="danger-title" className="danger-text">
            删除仓库
          </h2>
        </div>
        <div className="box-body stack">
          <p>
            删除后仓库立即下线：全部版本被撤下，文件进入回收，收藏清空，其他人无法再浏览和下载。此操作不能撤销。
            {repo.published ? '因为这个仓库发布过版本，仓库名会保持占用，旧链接显示为已删除，不会指向别的内容。' : ''}
          </p>
          <div>
            <ConfirmAction
              label="删除这个仓库"
              icon="trash"
              className="btn btn-danger"
              title={`删除 ${fullName}？`}
              confirmLabel="删除仓库"
              danger
              expectedText={fullName}
              onConfirm={remove}
            >
              <p>仓库的全部版本和文件都会被删除，不能恢复。</p>
            </ConfirmAction>
          </div>
        </div>
      </section>
    </div>
  );
}
