/**
 * 中断与恢复：暂停后继续、断网、签名失效、刷新页面后重新选择文件。
 * 每种情况都核对「已经传到存储的分片不再重传」，以及最终文件的 SHA-256。
 */
import { expect, test, type Page } from '@playwright/test';
import { addFiles, expectFileState, fileRow, openSession, uploadRow, type Session } from '../lib/app';
import type { OpsStats } from '@damox/contracts';
import { ADMIN, account, unique } from '../lib/env';
import { ggufFile, type TestFile } from '../lib/files';
import { StorageTap } from '../lib/storage';

const owner = account('rs-owner');

test.describe.configure({ mode: 'serial' });

test.describe('中断恢复', () => {
  let s: Session;

  test.beforeAll(async ({ browser }) => {
    s = await openSession(browser, owner, { viewport: { width: 1280, height: 900 } });
  });

  test.afterAll(async () => {
    await s?.context.close();
  });

  /** 建一个空草稿并打开它，返回页面和存储观察器。 */
  async function openDraft(name: string): Promise<{ page: Page; tap: StorageTap; slug: string }> {
    const repo = await s.api.createRepo({ name: unique(name), summary: '中断恢复用例' });
    await s.api.createDraft(repo.id);
    const page = await s.context.newPage();
    const tap = await StorageTap.attach(page);
    await page.goto(`/${owner.handle}/${repo.slug}/draft`);
    return { page, tap, slug: repo.slug };
  }

  /** 16 MiB：按 5 MiB 一片分成 4 片（5、5、5、1）。 */
  function weights(name: string, label = 'e2e-model'): TestFile {
    return ggufFile(name, { megabytes: 16, label });
  }

  async function digestOf(page: Page, path: string): Promise<string | null> {
    return fileRow(page, path).locator('.digest').getAttribute('title');
  }

  test('暂停后继续：已传的分片不重传', async () => {
    const { page, tap } = await openDraft('pause');
    const file = weights('paused.gguf');
    tap.hold = (part) => part >= 3;
    await addFiles(page, [file]);
    await expect.poll(() => tap.succeeded().sort(), { timeout: 60_000 }).toEqual([1, 2]);

    // 进度条给出可读的数值。
    const progress = uploadRow(page, file.name).locator('progress');
    await expect(progress).toHaveAttribute('aria-valuetext', /已传 .+，共 .+/);

    await page.getByRole('button', { name: `暂停上传 ${file.name}` }).click();
    await expect(uploadRow(page, file.name)).toHaveAttribute('data-phase', 'paused');
    tap.drop();
    await page.getByRole('button', { name: `继续上传 ${file.name}` }).click();

    await expectFileState(page, file.name, 'ready');
    expect(tap.succeeded().sort(), '每一片只成功上传一次').toEqual([1, 2, 3, 4]);
    expect(await digestOf(page, file.name)).toBe(file.sha256);
    await page.close();
  });

  test('断网后自动继续：联网后只补传没传完的分片', async () => {
    const { page, tap } = await openDraft('offline');
    const file = weights('offline.gguf');
    tap.hold = (part) => part >= 3;
    await addFiles(page, [file]);
    await expect.poll(() => tap.succeeded().sort(), { timeout: 60_000 }).toEqual([1, 2]);

    await s.context.setOffline(true);
    tap.release();
    await expect(uploadRow(page, file.name)).toHaveAttribute('data-phase', 'offline', { timeout: 30_000 });
    await expect(page.getByText('网络已断开。已打开的内容仍可查看')).toBeVisible();
    await expect(page.getByText('网络已断开：上传会在联网后自动继续。')).toBeVisible();
    // 断网期间页面内容仍然可用。
    await expect(page.locator('#draft-version')).toBeEditable();

    await s.context.setOffline(false);
    await expectFileState(page, file.name, 'ready');
    await expect(page.getByText('网络已断开。已打开的内容仍可查看')).toHaveCount(0);
    expect(tap.succeeded().sort(), '每一片只成功上传一次').toEqual([1, 2, 3, 4]);
    expect(await digestOf(page, file.name)).toBe(file.sha256);
    await page.close();
  });

  test('签名失效：存储拒绝后重新签名，只重传那一片', async ({ browser }) => {
    const admin = await openSession(browser, ADMIN);
    const partStats = async () => (await admin.api.call<OpsStats>('GET', '/admin/stats')).uploads;
    const before = await partStats();
    const { page, tap } = await openDraft('expired');
    const file = weights('expired.gguf');
    const signRequests: number[][] = [];
    page.on('request', (request) => {
      if (request.method() === 'POST' && request.url().endsWith('/parts/sign')) {
        signRequests.push((request.postDataJSON() as { partNumbers: number[] }).partNumbers);
      }
    });
    tap.breakSignatureOnce.add(2);
    await addFiles(page, [file]);

    await expectFileState(page, file.name, 'ready');
    expect(tap.statusesOf(2), '第 2 片先被存储拒绝，重新签名后成功').toEqual([403, 200]);
    expect(tap.succeeded().sort()).toEqual([1, 2, 3, 4]);
    expect(signRequests.length, '为被拒绝的分片重新申请了签名').toBeGreaterThanOrEqual(2);
    expect(signRequests.slice(1).flat()).toContain(2);
    expect(await digestOf(page, file.name)).toBe(file.sha256);
    // 浏览器在合并时上报了这次上传的分片次数：4 片成功，加上被拒绝的那一次。
    const after = await partStats();
    expect(after.partAttemptsLast24h - before.partAttemptsLast24h).toBeGreaterThanOrEqual(5);
    expect(after.partFailuresLast24h - before.partFailuresLast24h).toBeGreaterThanOrEqual(1);
    expect(after.partFailureRate).not.toBeNull();
    await admin.context.close();
    await page.close();
  });

  test('刷新页面后续传：选错文件被拦下，换回原文件只补传缺的分片', async () => {
    const { page, tap } = await openDraft('reload');
    const file = weights('reloaded.gguf');
    tap.hold = (part) => part >= 3;
    await addFiles(page, [file]);
    await expect.poll(() => tap.succeeded().sort(), { timeout: 60_000 }).toEqual([1, 2]);

    // 有没传完的文件时离开页面会有提醒；确认离开。
    page.on('dialog', (dialog) => void dialog.accept().catch(() => undefined));
    await page.reload();
    tap.drop();

    const row = fileRow(page, file.name);
    await expect(row).toHaveAttribute('data-state', 'uploading');
    await expect(row).toContainText('没有传完');
    await expect(row.getByTestId('last-picked')).toContainText(file.name);
    await expect(page.getByRole('button', { name: '发布这个版本' })).toBeDisabled();

    // 选了大小不同的文件：直接提示，不开始上传。
    const startedBefore = tap.started;
    await row.locator('input[type="file"]').setInputFiles(ggufFile('reloaded.gguf', { megabytes: 6 }).path);
    await expect(page.getByText('请选择原来的那个文件')).toBeVisible();

    // 选了大小相同、内容不同的文件：算完校验值就拦下，一个分片都不传。
    const impostor = weights('reloaded.gguf', 'x2e-model');
    expect(impostor.sizeBytes).toBe(file.sizeBytes);
    expect(impostor.sha256).not.toBe(file.sha256);
    await row.locator('input[type="file"]').setInputFiles(impostor.path);
    const attempt = uploadRow(page, file.name);
    await expect(attempt).toHaveAttribute('data-phase', 'failed', { timeout: 60_000 });
    await expect(attempt).toContainText('大小相同，但内容不同');
    expect(tap.started, '选错文件时不应上传任何分片').toBe(startedBefore);

    // 「换一个文件」只撤掉这次尝试，传到一半的进度还在。
    await page.getByRole('button', { name: `重新为 ${file.name} 选择文件` }).click();
    await expect(uploadRow(page, file.name)).toHaveCount(0);
    await expect(fileRow(page, file.name)).toHaveAttribute('data-state', 'uploading');
    await expect(fileRow(page, file.name).getByTestId('last-picked')).toContainText(file.name);

    // 换回原来的文件：接着传。
    await fileRow(page, file.name).locator('input[type="file"]').setInputFiles(file.path);
    await expectFileState(page, file.name, 'ready');
    expect(tap.succeeded().sort(), '刷新前传完的第 1、2 片没有重传').toEqual([1, 2, 3, 4]);
    expect(await digestOf(page, file.name)).toBe(file.sha256);
    await page.close();
  });
});
