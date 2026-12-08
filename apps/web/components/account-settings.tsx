'use client';

/** 账号设置：个人资料、配额、退出登录与删除账号。 */
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { issuesByPath, toApiError, type ApiError } from '@/lib/api-error';
import { api, unwrap } from '@/lib/client/api';
import { formatDate } from '@/lib/format';
import type { Me } from '@/lib/types';
import { userPath } from '@/lib/urls';
import { ConfirmAction } from './confirm';
import { QuotaSummary } from './draft/files-panel';
import { Icon } from './icons';
import { useToast } from './providers';
import { Field, Notice } from './ui';

const NAME_MAX = 80;
const BIO_MAX = 500;

export function AccountSettings({ me }: { me: Me }) {
  const router = useRouter();
  const toast = useToast();
  const [displayName, setDisplayName] = useState(me.displayName);
  const [bio, setBio] = useState(me.bio);
  const [saved, setSaved] = useState({ displayName: me.displayName, bio: me.bio });
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<ApiError | null>(null);
  const [loggingOut, setLoggingOut] = useState(false);
  const fieldErrors = issuesByPath(failure);
  const dirty = displayName !== saved.displayName || bio !== saved.bio;

  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (!dirty || saving) return;
    setSaving(true);
    setFailure(null);
    try {
      const updated = await unwrap<Me>(api.PATCH('/me', { body: { displayName: displayName.trim(), bio: bio.trim() } }));
      setDisplayName(updated.displayName);
      setBio(updated.bio);
      setSaved({ displayName: updated.displayName, bio: updated.bio });
      toast('个人资料已保存。', 'ok');
      router.refresh();
    } catch (error) {
      setFailure(toApiError(error));
    } finally {
      setSaving(false);
    }
  }

  async function logout() {
    setLoggingOut(true);
    try {
      await unwrap(api.POST('/auth/logout'));
      // 整页跳转：清掉内存里与这个账号有关的状态。
      window.location.assign('/explore');
    } catch (error) {
      toast(`没有退出成功：${toApiError(error).message}`, 'danger');
      setLoggingOut(false);
    }
  }

  async function deleteAccount() {
    await unwrap(api.POST('/me/deletion', { body: { confirmHandle: me.handle } }));
    window.location.assign('/explore');
  }

  return (
    <div className="stack stack-lg">
      <form className="stack" onSubmit={save} noValidate>
        <h2 className="section-title">个人资料</h2>
        {failure && Object.keys(fieldErrors).length === 0 ? (
          <Notice kind="danger" role="alert">
            {failure.message}
          </Notice>
        ) : null}
        <Field label="用户名" htmlFor="account-handle" hint="用户名是个人主页和仓库地址的一部分，注册后不能修改。">
          <input id="account-handle" className="input mono" value={me.handle} readOnly aria-describedby="account-handle-hint" />
        </Field>
        <Field label="显示名称" htmlFor="account-name" optional error={fieldErrors.displayName} hint={`${displayName.length}/${NAME_MAX}`}>
          <input
            id="account-name"
            className="input"
            value={displayName}
            maxLength={NAME_MAX}
            onChange={(event) => setDisplayName(event.target.value)}
            autoComplete="nickname"
            aria-describedby="account-name-hint"
          />
        </Field>
        <Field
          label="个人简介"
          htmlFor="account-bio"
          optional
          error={fieldErrors.bio}
          hint={`显示在个人主页上，纯文本。${bio.length}/${BIO_MAX}`}
        >
          <textarea
            id="account-bio"
            className="textarea"
            value={bio}
            maxLength={BIO_MAX}
            rows={4}
            onChange={(event) => setBio(event.target.value)}
            aria-describedby="account-bio-hint"
          />
        </Field>
        <div className="action-bar">
          <button type="submit" className="btn btn-primary" disabled={!dirty || saving}>
            {saving ? '正在保存…' : '保存'}
          </button>
          <a className="btn" href={userPath(me.handle)}>
            查看个人主页
          </a>
          <span className="meta" role="status">
            {dirty ? '有未保存的修改' : ''}
          </span>
        </div>
      </form>

      <section className="stack" aria-labelledby="quota-title">
        <h2 id="quota-title" className="section-title">
          存储配额
        </h2>
        <QuotaSummary quota={me.quota} />
        <p className="meta">
          同时进行的上传任务上限 {me.quota.maxConcurrentUploads} 个，当前 {me.quota.activeUploads} 个。撤下版本或删除仓库后，不再被引用的文件占用的空间会释放。
        </p>
      </section>

      <section className="stack" aria-labelledby="session-title">
        <h2 id="session-title" className="section-title">
          登录
        </h2>
        <p className="meta">
          账号创建于 {formatDate(me.createdAt)}。登录通过第三方登录方完成，本站不保存密码。
        </p>
        <div>
          <button type="button" className="btn" onClick={logout} disabled={loggingOut}>
            <Icon name="logout" size={14} />
            {loggingOut ? '正在退出…' : '退出登录'}
          </button>
        </div>
      </section>

      <section className="box" aria-labelledby="delete-title">
        <div className="box-header">
          <h2 id="delete-title" className="danger-text">
            删除账号
          </h2>
        </div>
        <div className="box-body stack">
          <p>删除账号会同时：</p>
          <ul className="bullets">
            <li>删除你名下的全部仓库、版本和草稿，其他人无法再浏览和下载；</li>
            <li>清除你的收藏、显示名称、个人简介和登录方式的绑定；</li>
            <li>退出所有设备上的登录。</li>
          </ul>
          <p>
            用户名 <strong className="mono">{me.handle}</strong> 会被保留，不会被别人注册。别人已经下载到本机的文件无法撤回。举报处置与审计记录按隐私说明里的期限保留。此操作不能撤销。
          </p>
          <div>
            <ConfirmAction
              label="删除我的账号"
              icon="trash"
              className="btn btn-danger"
              title="删除账号？"
              confirmLabel="永久删除账号"
              danger
              expectedText={me.handle}
              expectedTextLabel={`输入你的用户名 ${me.handle} 以确认`}
              onConfirm={deleteAccount}
            >
              <p>你名下的全部仓库和文件都会被删除，不能恢复。</p>
            </ConfirmAction>
          </div>
        </div>
      </section>
    </div>
  );
}
