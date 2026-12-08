/**
 * 大权重验收。默认不跑：需要 E2E_LARGE=1、约 2.5 GiB 空闲磁盘，第一次还要能访问 Hugging Face。
 *
 * 1. 一个真实的多分片模型（三个 GGUF 分片）：浏览器直传、服务端校验并认出是同一组分片、
 *    发布、下载后 SHA-256 与原文件一致；少一个分片时不让发布。
 * 2. 一个 1 GiB 以上的文件：上传途中断网、签名失效、关掉浏览器重开，
 *    每一片都只成功上传一次，最终 SHA-256 与原文件一致；下载支持 Range。
 */
import { createHash } from 'node:crypto';
import { mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { addFiles, expectFileState, fileRow, fillDraft, openSession, publishDraft, uploadRow } from '../lib/app';
import { Api } from '../lib/api';
import { API_URL, LARGE_UPLOAD, account, unique } from '../lib/env';
import { LOCAL_DIR, MIB, largeGgufFile, readRange, realSplitModel, type DiskFile } from '../lib/files';
import { StorageTap } from '../lib/storage';

const GIB = 1024 * MIB;
const owner = account('lg-owner');

async function digestOf(page: Page, path: string): Promise<string | null> {
  return fileRow(page, path).locator('.digest').getAttribute('title');
}

/** 边下载边算 SHA-256，不落盘。 */
async function sha256OfUrl(url: string): Promise<{ sha256: string; bytes: number }> {
  const response = await fetch(url, { redirect: 'follow' });
  if (!response.ok || !response.body) throw new Error(`下载失败：HTTP ${response.status}`);
  const hash = createHash('sha256');
  let bytes = 0;
  for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
    hash.update(chunk);
    bytes += chunk.length;
  }
  return { sha256: hash.digest('hex'), bytes };
}

function range(from: number, to: number): number[] {
  return Array.from({ length: to - from + 1 }, (_, index) => from + index);
}

// 不录制回放：回放会把每个分片的请求体再存一份，1 GiB 的文件既占磁盘又拖慢上传。
test.use({ trace: 'off', video: 'off' });

test.describe('大权重', () => {
  test.skip(!LARGE_UPLOAD, '设 E2E_LARGE=1 才跑（耗时、占磁盘）');
  test.describe.configure({ mode: 'serial' });

  test('真实的多分片模型：三个分片直传、校验、发布，下载后摘要一致；缺片不让发布', async ({ browser }) => {
    test.setTimeout(15 * 60_000);
    const shards = await realSplitModel();
    expect(shards.length).toBe(3);
    const s = await openSession(browser, owner, { viewport: { width: 1280, height: 900 } });
    try {
      const repo = await s.api.createRepo({ name: unique('Stories15M'), summary: '真实多分片模型（验收用）' });
      await s.api.createDraft(repo.id);
      const page = s.page;
      const repoPath = `/${owner.handle}/${repo.slug}`;
      await page.goto(`${repoPath}/draft`);
      await addFiles(page, shards);
      for (const shard of shards) {
        await expectFileState(page, shard.name, 'ready', 5 * 60_000);
        expect(await digestOf(page, shard.name), shard.name).toBe(shard.sha256);
      }
      await fillDraft(page, { version: 'v1.0.0', license: 'mit', description: '# stories15M\n\nllama.cpp 测试用的公开小模型，拆成三个分片。' });
      await expect(page.getByTestId('publish-checks').locator('li', { hasText: '分片文件齐全' })).toHaveAttribute('data-ok', 'true');
      await publishDraft(page);
      await expect(page.getByTestId('release-version')).toHaveText('v1.0.0');

      const detail = await s.api.getRepo(owner.handle, repo.slug);
      const release = await s.api.getRelease(detail.latestReleaseId!);
      const files = release.manifest!.files;
      expect(files.map((file) => file.path).sort()).toEqual(shards.map((shard) => shard.name).sort());
      test.info().annotations.push({ type: '真实模型', description: files.map((file) => `${file.path} ${file.sizeBytes}B ${file.sha256}`).join(' | ') });
      for (const shard of shards) {
        const entry = files.find((file) => file.path === shard.name)!;
        expect(entry.format).toBe('gguf');
        expect(entry.sha256).toBe(shard.sha256);
        expect(entry.sizeBytes).toBe(shard.sizeBytes);
        const downloaded = await sha256OfUrl(`${API_URL}/releases/${release.id}/files/${entry.id}/content`);
        expect(downloaded, shard.name).toEqual({ sha256: shard.sha256, bytes: shard.sizeBytes });
      }

      // 新版本里拿掉中间的分片：服务端从真实文件头里读出「共 3 片」，不让发布。
      const draft = await s.api.createDraft(repo.id, { copyFromLatest: true });
      const middle = draft.files.find((file) => file.path === shards[1]!.name)!;
      await s.api.call('DELETE', `/releases/${draft.id}/files/${middle.id}`);
      const updated = await s.api.updateDraft(draft.id, { version: 'v1.0.1' });
      const failure = await s.api.failure('POST', `/releases/${updated.id}/publish`, { body: {} });
      expect(failure.status).toBe(422);
      // 从上一版复制来的草稿还要重新确认分发权，所以问题不止一条；其中一条指出缺的是哪一片。
      const problems = ((failure.body?.error.details as { problems?: Array<{ code: string; message: string }> } | undefined)?.problems ?? []);
      expect(problems.find((problem) => problem.code === 'missing_shards')?.message, JSON.stringify(problems)).toMatch(/共 3 片.*缺第 2 片/);
      await page.goto(`${repoPath}/draft`);
      await expect(page.getByTestId('publish-checks').locator('li', { hasText: '分片文件齐全' })).toContainText('共 3 片，缺第 2 片');
      await expect(page.getByRole('button', { name: '发布这个版本' })).toBeDisabled();
    } finally {
      await s.context.close();
    }
  });

  test('1 GiB 文件：断网、签名失效、重开浏览器之后只补传缺的分片，SHA-256 与原文件一致', async ({ browser }) => {
    test.setTimeout(40 * 60_000);
    const dir = join(LOCAL_DIR, 'e2e-large');
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(dir, { recursive: true });
    // 比 1 GiB 多出一截：最后一片比其他分片小。
    const file: DiskFile = await largeGgufFile('large-model.gguf', GIB + 3 * MIB, dir);
    expect(file.sizeBytes).toBeGreaterThan(GIB);

    let s = await openSession(browser, owner, { viewport: { width: 1280, height: 900 } });
    try {
      const repo = await s.api.createRepo({ name: unique('Large'), summary: '1 GiB 上传用例' });
      await s.api.createDraft(repo.id);
      const draftUrl = `/${owner.handle}/${repo.slug}/draft`;
      let page = s.page;
      let tap = await StorageTap.attach(page);
      let partCount = 0;
      let partSize = 0;
      page.on('response', (response) => {
        if (response.request().method() !== 'POST' || !/\/releases\/[^/]+\/uploads$/.test(response.url())) return;
        void response.json().then(
          (body: { upload?: { partCount: number; partSizeBytes: number } }) => {
            if (body.upload) ({ partCount, partSizeBytes: partSize } = body.upload);
          },
          () => undefined,
        );
      });
      await page.goto(draftUrl);

      // ① 先让前 4 片传完。
      tap.hold = (part) => part > 4;
      await addFiles(page, [file]);
      await expect.poll(() => tap.succeeded().sort((a, b) => a - b), { timeout: 10 * 60_000 }).toEqual([1, 2, 3, 4]);
      expect(partCount, '文件被分成很多片').toBeGreaterThanOrEqual(16);
      expect(Math.ceil(file.sizeBytes / partSize)).toBe(partCount);
      await expect(uploadRow(page, file.name).locator('progress')).toHaveAttribute('aria-valuetext', /已传 .+，共 1(\.\d+)? GiB/);

      // ② 断网：传到一半的分片失败；联网后自动继续，已传的不重传。
      await s.context.setOffline(true);
      tap.release();
      await expect(uploadRow(page, file.name)).toHaveAttribute('data-phase', 'offline', { timeout: 60_000 });
      tap.hold = (part) => part > 8;
      await s.context.setOffline(false);
      await expect.poll(() => tap.succeeded().sort((a, b) => a - b), { timeout: 10 * 60_000 }).toEqual(range(1, 8));

      // ③ 签名失效：第 9 片被存储真实地拒绝（403），重新签名后成功。
      tap.breakSignatureOnce.add(9);
      tap.hold = (part) => part > 12;
      tap.release();
      await expect.poll(() => tap.succeeded().sort((a, b) => a - b), { timeout: 10 * 60_000 }).toEqual(range(1, 12));
      expect(tap.statusesOf(9)).toEqual([403, 200]);
      const firstSession = [...tap.succeeded()];

      // ④ 关掉浏览器（正在传的分片随之中断），带着同一份本地数据重新打开。
      // 先切断到存储的连接：否则关闭时还扣着的请求会被放行，等于浏览器「死后」又传完了几片。
      tap.blocked = true;
      tap.drop();
      const state = await s.context.storageState();
      await s.context.close();
      const context = await browser.newContext({ storageState: state, viewport: { width: 1280, height: 900 } });
      page = await context.newPage();
      s = { context, page, api: new Api(context.request) };
      tap = await StorageTap.attach(page);
      await page.goto(draftUrl);
      const row = fileRow(page, file.name);
      await expect(row).toHaveAttribute('data-state', 'uploading');
      await expect(row).toContainText('没有传完');
      await expect(row.getByTestId('last-picked')).toContainText(file.name);
      await row.locator('input[type="file"]').setInputFiles(file.path);
      await expectFileState(page, file.name, 'ready', 20 * 60_000);

      const secondSession = tap.succeeded().sort((a, b) => a - b);
      expect(secondSession, '重开之后只补传缺的分片').toEqual(range(13, partCount));
      expect([...firstSession, ...secondSession].sort((a, b) => a - b), '每一片只成功上传一次').toEqual(range(1, partCount));
      expect(tap.attempts.filter((attempt) => attempt.part <= 12), '已经在存储里的分片没有再发请求').toEqual([]);

      // ⑤ 服务端算出的摘要与原文件一致。
      expect(await digestOf(page, file.name)).toBe(file.sha256);
      await fillDraft(page, { version: 'v1.0.0' });
      await publishDraft(page);
      await expect(page.locator('main')).toContainText(/共 1(\.\d+)? GiB/);

      // ⑥ 下载回来再算一遍；Range 请求返回 206 和对应的那一段。
      const detail = await s.api.getRepo(owner.handle, repo.slug);
      const release = await s.api.getRelease(detail.latestReleaseId!);
      const entry = release.manifest!.files.find((item) => item.path === file.name)!;
      expect(entry.sha256).toBe(file.sha256);
      expect(entry.sizeBytes).toBe(file.sizeBytes);
      const contentUrl = `${API_URL}/releases/${release.id}/files/${entry.id}/content`;
      expect(await sha256OfUrl(contentUrl)).toEqual({ sha256: file.sha256, bytes: file.sizeBytes });

      const start = file.sizeBytes - MIB - 17;
      const ranged = await fetch(contentUrl, { headers: { Range: `bytes=${start}-${start + MIB - 1}` }, redirect: 'follow' });
      expect(ranged.status).toBe(206);
      expect(ranged.headers.get('content-range')).toBe(`bytes ${start}-${start + MIB - 1}/${file.sizeBytes}`);
      expect(Buffer.from(await ranged.arrayBuffer()).equals(readRange(file.path, start, MIB))).toBe(true);

      test.info().annotations.push({
        type: '大文件',
        description: `${file.sizeBytes} 字节，${partCount} 片（每片 ${partSize / MIB} MiB），SHA-256 ${file.sha256}`,
      });
    } finally {
      await s.context.close().catch(() => undefined);
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
