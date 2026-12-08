/**
 * 完整性错误：缺分片、摘要不符、重复路径、没有许可证、超出配额、伪装成模型的压缩包。
 * 每种情况都要在界面上说清原因并拦住发布，服务端也独立拒绝。
 */
import { expect, test, type Page } from '@playwright/test';
import { COMPLETE_CARD } from '../lib/api';
import { addFiles, expectFileState, fileRow, fillDraft, openSession, uploadRow, type Session } from '../lib/app';
import { API_URL, ADMIN, account, unique } from '../lib/env';
import { MIB, disguisedZip, ggufFile, textFile, writeTestFile } from '../lib/files';

const owner = account('ig-owner');
const GIB = 1024 * MIB;

test.describe.configure({ mode: 'serial' });

test.describe('完整性错误', () => {
  let s: Session;
  let admin: Session;

  test.beforeAll(async ({ browser }) => {
    s = await openSession(browser, owner, { viewport: { width: 1280, height: 900 } });
    admin = await openSession(browser, ADMIN, { viewport: { width: 1280, height: 900 } });
  });

  test.afterAll(async () => {
    await s?.context.close();
    await admin?.context.close();
  });

  async function openDraft(name: string): Promise<{ page: Page; releaseId: string; slug: string }> {
    const repo = await s.api.createRepo({ name: unique(name), summary: '完整性用例' });
    const release = await s.api.createDraft(repo.id);
    const page = await s.context.newPage();
    await page.goto(`/${owner.handle}/${repo.slug}/draft`);
    return { page, releaseId: release.id, slug: repo.slug };
  }

  const publishButton = (page: Page) => page.getByRole('button', { name: '发布这个版本' });
  const check = (page: Page, label: string) => page.getByTestId('publish-checks').locator('li', { hasText: label });

  test('缺分片：多分片模型不齐不能发布，补齐后可以', async () => {
    const { page, releaseId } = await openDraft('shards');
    const first = ggufFile('big-00001-of-00002.gguf', { split: { no: 0, count: 2 } });
    const second = ggufFile('big-00002-of-00002.gguf', { split: { no: 1, count: 2 }, label: 'e2e-shard2' });
    await addFiles(page, [first]);
    await expectFileState(page, first.name, 'ready');
    await fillDraft(page, { version: 'v1' });
    await page.getByTestId('save-draft').click();
    await expect(page.getByTestId('save-status')).toHaveText(/已保存/);

    await expect(check(page, '分片文件齐全')).toContainText('待完成');
    await expect(check(page, '分片文件齐全')).toContainText('共 2 片，缺第 2 片');
    await expect(publishButton(page)).toBeDisabled();

    // 绕过界面直接调用发布接口，服务端同样拒绝，并指出缺哪一片。
    const failure = await s.api.failure('POST', `/releases/${releaseId}/publish`, { body: {} });
    expect(failure.status).toBe(422);
    expect(failure.code).toBe('missing_shards');
    expect(failure.message).toMatch(/分片不完整.*缺第 2 片/);

    await addFiles(page, [second]);
    await expectFileState(page, second.name, 'ready');
    await expect(check(page, '分片文件齐全')).toContainText('已完成');
    await expect(publishButton(page)).toBeEnabled();
    await page.close();
  });

  test('摘要不符：传输中被改动的文件通不过服务端校验', async () => {
    const { page, releaseId } = await openDraft('digest');
    // 6 MiB：两片（5 + 1）。第 2 片全是张量数据，改动它不影响文件结构，只会让摘要对不上。
    const file = ggufFile('tampered.gguf', { megabytes: 6 });
    await page.route(/[?&]partNumber=2\b/, async (route) => {
      if (route.request().method() !== 'PUT') return route.continue();
      await route.continue({ postData: Buffer.alloc(file.sizeBytes - 5 * MIB, 0xab) });
    });
    await addFiles(page, [file]);

    // 上传行直接给出服务端的结论。
    const attempt = uploadRow(page, file.name);
    await expect(attempt).toHaveAttribute('data-phase', 'failed', { timeout: 120_000 });
    await expect(attempt.getByRole('alert')).toContainText('SHA-256 与上传时声明的不一致');
    await fillDraft(page, { version: 'v1' });
    await expect(check(page, '全部文件通过校验')).toContainText('有 1 个文件没有成功');
    await expect(publishButton(page)).toBeDisabled();
    await page.getByTestId('save-draft').click();
    await expect(page.getByTestId('save-status')).toHaveText(/已保存/);

    const release = await s.api.getRelease(releaseId);
    expect(release.files[0]?.state).toBe('failed');
    expect(release.files[0]?.failure?.code).toBe('sha256_mismatch');
    const failure = await s.api.failure('POST', `/releases/${releaseId}/publish`, { body: {} });
    expect(failure.status).toBe(422);
    expect(JSON.stringify(failure.body)).toContain('files_not_ready');

    // 刷新之后，服务端记下的结论还在。
    await page.reload();
    await expectFileState(page, file.name, 'failed');
    await expect(fileRow(page, file.name)).toContainText('没有通过校验');
    await expect(fileRow(page, file.name).getByRole('alert')).toContainText('SHA-256 与上传时声明的不一致');
    await expect(check(page, '全部文件通过校验')).toContainText('待完成');
    await expect(publishButton(page)).toBeDisabled();

    // 移除坏文件、重新上传原文件之后恢复正常。
    await page.unroute(/[?&]partNumber=2\b/);
    await page.getByRole('button', { name: `移除 ${file.name}` }).click();
    await expect(fileRow(page, file.name)).toHaveCount(0);
    await addFiles(page, [file]);
    await expectFileState(page, file.name, 'ready');
    await expect(fileRow(page, file.name).locator('.digest')).toHaveAttribute('title', file.sha256);
    await page.close();
  });

  test('重复路径：同名文件（含仅大小写不同）不能加入两次', async () => {
    const { page, releaseId } = await openDraft('dup');
    const file = ggufFile('model.gguf');
    await addFiles(page, [file]);
    await expectFileState(page, file.name, 'ready');

    await addFiles(page, [ggufFile('model.gguf', { label: 'another-1' })]);
    await expect(page.getByRole('alert').filter({ hasText: '没有加入' })).toContainText('草稿里已经有 model.gguf。要替换它，请先移除原来的文件。');
    await page.getByRole('button', { name: '知道了' }).click();
    await addFiles(page, [ggufFile('MODEL.GGUF', { label: 'another-2' })]);
    await expect(page.getByRole('alert').filter({ hasText: '没有加入' })).toContainText('草稿里已经有 model.gguf');
    await expect(page.getByTestId('file-row')).toHaveCount(1);

    // 服务端同样拒绝：路径不区分大小写。
    for (const path of ['model.gguf', 'Model.GGUF']) {
      const failure = await s.api.failure('POST', `/releases/${releaseId}/uploads`, { body: { path, sizeBytes: 1024, sha256: 'a'.repeat(64) } });
      expect(failure.status, path).toBe(409);
      expect(failure.code, path).toBe('path_exists');
    }
    await page.close();
  });

  test('没有许可证：不能发布', async () => {
    const { page, releaseId } = await openDraft('nolicense');
    const file = ggufFile('model.gguf');
    await addFiles(page, [file]);
    await expectFileState(page, file.name, 'ready');
    await fillDraft(page, { version: 'v1' });
    await page.selectOption('#draft-license', '');
    await expect(check(page, '许可证')).toContainText('待完成');
    await expect(check(page, '许可证')).toContainText('没有许可证的内容不能发布');
    await expect(publishButton(page)).toBeDisabled();
    await page.getByTestId('save-draft').click();
    await expect(page.getByTestId('save-status')).toHaveText(/已保存/);

    const failure = await s.api.failure('POST', `/releases/${releaseId}/publish`, { body: {} });
    expect(failure.status).toBe(422);
    expect(failure.code).toBe('license_required');

    // 「其他许可证」必须写明名称。
    await page.selectOption('#draft-license', 'other');
    await expect(check(page, '许可证')).toContainText('待完成');
    await page.fill('#draft-license-name', 'Example Community License 1.0');
    await expect(check(page, '许可证')).toContainText('已完成');
    await expect(publishButton(page)).toBeEnabled();
    await page.close();
  });

  test('没有来源声明：不能发布', async () => {
    const repo = await s.api.createRepo({ name: unique('noprov'), summary: '完整性用例' });
    const release = await s.api.createDraft(repo.id);
    const file = ggufFile('model.gguf');
    await s.api.uploadFile(release.id, { path: file.name, bytes: file.bytes });
    await s.api.updateDraft(release.id, {
      version: 'v1',
      license: 'mit',
      card: { ...COMPLETE_CARD, provenance: { ...COMPLETE_CARD.provenance, redistributionConfirmed: false } },
    });
    const failure = await s.api.failure('POST', `/releases/${release.id}/publish`, { body: {} });
    expect(failure.status).toBe(422);
    expect(failure.code).toBe('provenance_unconfirmed');
  });

  test('超出配额：管理员调低配额后，上传被拒绝并说明还剩多少', async () => {
    const { page, releaseId } = await openDraft('quota');
    const me = await s.api.call<{ id: string; quota: { usedBytes: number; reservedBytes: number } }>('GET', '/me');
    // 把总空间调到「已用 + 2 MiB」。
    const limitGib = ((me.quota.usedBytes + me.quota.reservedBytes + 2 * MIB) / GIB).toFixed(6);

    const a = admin.page;
    await a.goto(`/admin?tab=users&q=${owner.handle}`);
    const row = a.getByTestId('admin-user').filter({ hasText: owner.handle });
    await row.getByRole('button', { name: '调整配额' }).click();
    const dialog = a.getByRole('dialog');
    await dialog.getByLabel('账号总空间（GiB）').fill(limitGib);
    await dialog.getByLabel('调整的理由').fill('端到端测试：验证超出配额时的提示');
    await dialog.getByRole('button', { name: '保存配额' }).click();
    await expect(a.getByText(`${owner.handle} 的配额已更新。`)).toBeVisible();

    await page.reload();
    await expect(page.getByTestId('quota')).toContainText('剩余 2 MiB');
    const big = ggufFile('too-big.gguf', { megabytes: 4 });
    await addFiles(page, [big]);
    await expect(page.getByRole('alert').filter({ hasText: '没有加入' })).toContainText('超过了账号剩余的空间 2 MiB');
    const attempt = uploadRow(page, big.name);
    await expect(attempt).toHaveAttribute('data-phase', 'failed', { timeout: 60_000 });
    await expect(attempt).toContainText('账号剩余空间不足：还剩 2 MiB');

    const failure = await s.api.failure('POST', `/releases/${releaseId}/uploads`, { body: { path: 'other.gguf', sizeBytes: 3 * MIB, sha256: 'b'.repeat(64) } });
    expect(failure.status).toBe(413);
    expect(failure.code).toBe('quota_exceeded');

    // 放得下的文件仍然可以传。
    const small = ggufFile('fits.gguf', { megabytes: 1 });
    await addFiles(page, [small]);
    await expectFileState(page, small.name, 'ready');

    // 调回去，并确认调整进了审计记录。
    await a.reload();
    await a.getByTestId('admin-user').filter({ hasText: owner.handle }).getByRole('button', { name: '调整配额' }).click();
    await a.getByRole('dialog').getByLabel('账号总空间（GiB）').fill('50');
    await a.getByRole('dialog').getByLabel('调整的理由').fill('端到端测试：恢复默认配额');
    await a.getByRole('dialog').getByRole('button', { name: '保存配额' }).click();
    await expect(a.getByText(`${owner.handle} 的配额已更新。`)).toBeVisible();
    await a.getByTestId('admin-user').filter({ hasText: owner.handle }).getByRole('link', { name: '审计' }).click();
    await expect(a).toHaveURL(new RegExp(`objectId=${me.id}`));
    await expect(a.getByTestId('admin-audit').filter({ hasText: '恢复默认配额' })).toBeVisible();
    await expect(a.getByTestId('admin-audit').filter({ hasText: '验证超出配额时的提示' })).toBeVisible();
    await page.close();
  });

  test('伪装文件：扩展名是模型、内容是压缩包的文件被隔离；不支持的类型选不进来', async () => {
    const { page, releaseId } = await openDraft('disguise');
    const zip = disguisedZip('model.safetensors');
    await addFiles(page, [zip]);
    const attempt = uploadRow(page, zip.name);
    await expect(attempt).toHaveAttribute('data-phase', 'failed', { timeout: 120_000 });
    await expect(attempt.getByRole('alert')).toContainText('ZIP');
    const release = await s.api.getRelease(releaseId);
    expect(release.files[0]?.state).toBe('quarantined');
    expect(release.files[0]?.failure?.code).toBe('suspicious_content');

    // 没通过校验的内容没有下载授权：发布者自己也拿不到地址，别人连这个草稿都看不到。
    const blockedPath = `/releases/${releaseId}/files/${release.files[0]!.id}`;
    const blocked = await s.api.failure('GET', `${blockedPath}/download`);
    expect(blocked.status).toBe(409);
    expect(blocked.code).toBe('not_published');
    expect((await s.api.raw('GET', `${blockedPath}/content`)).status()).toBe(409);
    const stranger = await page.context().browser()!.newContext();
    expect((await stranger.request.get(`${API_URL}${blockedPath}/download`, { failOnStatusCode: false })).status()).toBe(404);
    await stranger.close();

    // 刷新后由服务端的记录接替显示：已隔离，不能发布。
    await page.reload();
    await expectFileState(page, zip.name, 'quarantined');
    await expect(fileRow(page, zip.name)).toContainText('已隔离');
    await expect(fileRow(page, zip.name).getByRole('alert')).toContainText('ZIP');
    await fillDraft(page, { version: 'v1' });
    await expect(check(page, '全部文件通过校验')).toContainText('待完成');
    await expect(publishButton(page)).toBeDisabled();

    // 压缩包、可执行文件、pickle 这类扩展名在选择时就被拦下，不会上传。
    await addFiles(page, [writeTestFile('weights.zip', zip.bytes), writeTestFile('model.pkl', zip.bytes), textFile('run.sh', '#!/bin/sh\n')]);
    const rejected = page.getByRole('alert').filter({ hasText: '没有加入' });
    await expect(rejected).toContainText('有 3 个文件没有加入');
    await expect(rejected).toContainText('不支持这种文件');
    await expect(page.getByTestId('file-row')).toHaveCount(1);
    const failure = await s.api.failure('POST', `/releases/${releaseId}/uploads`, { body: { path: 'weights.zip', sizeBytes: 1024, sha256: 'c'.repeat(64) } });
    expect(failure.status).toBe(422);
    await page.close();
  });
});
