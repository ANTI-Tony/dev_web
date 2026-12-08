/**
 * 跨设备验收：A 在电脑上发布模型；B 在手机尺寸的另一台设备上搜到它、加星标、下载并核对 SHA-256；
 * B 换一台设备登录后星标还在；重复加星只计一次；B 看不到 A 的草稿。
 */
import { devices, expect, test } from '@playwright/test';
import { Api } from '../lib/api';
import { createRepoViaUi, expectFileState, expectNoHorizontalOverflow, fillDraft, openSession, publishDraft, uploadRow, type Session } from '../lib/app';
import { BASE_URL, account, unique } from '../lib/env';
import { ggufFile, sha256OfFile, textFile, MIB } from '../lib/files';
import { StorageTap } from '../lib/storage';

const alice = account('xd-alice');
const bob = account('xd-bob');
const repoName = unique('Pocket-LM');
const slug = repoName.toLowerCase();
const summary = `跨设备验收用的小模型 ${unique('kw')}`;

test.describe.configure({ mode: 'serial' });

test.describe('跨设备：发布、搜索、星标、下载', () => {
  let a: Session;
  let b: Session;
  // 11 MiB：按 5 MiB 一片会分成 3 片。
  const weights = ggufFile('pocket-lm.Q4.gguf', { megabytes: 11 });
  const readme = textFile('README.md', '# Pocket LM\n\n随权重一起分发的说明文件。\n');

  test.beforeAll(async ({ browser }) => {
    a = await openSession(browser, alice, { viewport: { width: 1280, height: 900 } });
    b = await openSession(browser, bob, { ...devices['Pixel 7'] });
  });

  test.afterAll(async () => {
    await a?.context.close();
    await b?.context.close();
  });

  test('A 创建仓库并上传：分片直传，进度可读，服务端校验通过', async () => {
    const page = a.page;
    const partPuts: string[] = [];
    page.on('request', (request) => {
      if (request.method() === 'PUT' && request.url().includes('partNumber=')) partPuts.push(request.url());
    });

    // 先扣住权重的最后一片：本机上传太快，不扣住的话进度条一闪而过，来不及核对。
    const tap = await StorageTap.attach(page);
    tap.hold = (part) => part >= 3;

    const repoUrl = await createRepoViaUi(page, { name: repoName, summary, files: [weights, readme] });
    expect(repoUrl).toBe(`/${alice.handle}/${slug}`);

    // 上传过程中进度条给出可读的数值，而不只是一根条。
    const progress = uploadRow(page, weights.name).locator('progress[aria-valuetext]');
    await expect(progress.first()).toHaveAttribute('aria-valuetext', /已传 .+，共 .+/, { timeout: 60_000 });
    tap.hold = null;
    tap.release();

    await expectFileState(page, weights.name, 'ready');
    await expectFileState(page, readme.name, 'ready');

    // 文件直接传到对象存储而不经过网站；权重分成 3 片，每片只传了一次。
    const byUpload = new Map<string, number[]>();
    for (const raw of partPuts) {
      const url = new URL(raw);
      expect(url.origin, '分片应当直接传到对象存储').not.toBe(new URL(BASE_URL).origin);
      const list = byUpload.get(url.searchParams.get('uploadId') ?? '') ?? [];
      list.push(Number(url.searchParams.get('partNumber')));
      byUpload.set(url.searchParams.get('uploadId') ?? '', list);
    }
    const shapes = [...byUpload.values()].map((list) => list.sort((x, y) => x - y).join(','));
    expect(shapes.sort()).toEqual(['1', Array.from({ length: Math.ceil(weights.sizeBytes / (5 * MIB)) }, (_, index) => index + 1).join(',')].sort());

    // 服务端独立算出的摘要与本地文件一致。
    await expect(page.locator(`[data-testid="file-row"][data-path="${weights.name}"] .digest`)).toHaveAttribute('title', weights.sha256);
  });

  test('草稿只有发布者自己能看到', async () => {
    // B 直接访问仓库和草稿地址：和不存在一样。
    for (const path of [`/${alice.handle}/${slug}`, `/${alice.handle}/${slug}/draft`, `/${alice.handle}/${slug}/files`]) {
      const response = await b.page.goto(path);
      expect(response?.status(), path).toBe(404);
      await expect(b.page.getByTestId('state-page')).toBeVisible();
    }
    // 搜不到，接口也不给。
    await b.page.goto(`/explore?q=${encodeURIComponent(repoName)}`);
    await expect(b.page.getByRole('link', { name: new RegExp(repoName) })).toHaveCount(0);
    const failure = await b.api.failure('GET', `/repos/${alice.handle}/${slug}`);
    expect(failure.status).toBe(404);
    const draft = await a.api.getRepo(alice.handle, slug);
    expect(draft.published).toBe(false);
    expect((await b.api.failure('GET', `/releases/${draft.draftReleaseId}`)).status).toBe(404);
    expect((await b.api.failure('GET', `/releases/${draft.draftReleaseId}/manifest`)).status).toBe(404);
    // 未登录的访客同样看不到。
    const anonymous = new Api(await b.context.browser()!.newContext().then((context) => context.request));
    expect((await anonymous.failure('GET', `/repos/${alice.handle}/${slug}`)).status).toBe(404);
  });

  test('A 填写模型卡并发布，得到固定的清单和永久链接', async () => {
    const page = a.page;
    await page.goto(`/${alice.handle}/${slug}/draft`);
    await expectFileState(page, weights.name, 'ready');

    // 没填完之前不能发布。
    await expect(page.getByRole('button', { name: '发布这个版本' })).toBeDisabled();
    await expect(page.getByTestId('publish-checks')).toContainText('许可证');

    await fillDraft(page, { version: 'v1.0.0', description: '# Pocket LM\n\n跨设备验收用的模型。\n\n```sh\nllama-cli -m pocket-lm.Q4.gguf\n```' });
    await expect(page.getByTestId('publish-checks')).not.toContainText('待完成');
    await expect(page.getByRole('button', { name: '发布这个版本' })).toBeEnabled();
    await expect(page.getByTestId('preview-manifest')).toContainText(weights.name);
    await publishDraft(page);

    await expect(page.getByTestId('release-version')).toHaveText('v1.0.0');
    await expect(page.getByTestId('permalink')).toContainText(`/${alice.handle}/${slug}/releases/v1.0.0`);
    await expect(page.getByTestId('download-total')).toContainText('共 2 个文件');
    // 文件清单里是服务端算出的 SHA-256。
    await expect(page.locator(`.digest[title="${weights.sha256}"]`).first()).toBeVisible();
    await expect(page.locator(`.digest[title="${readme.sha256}"]`).first()).toBeVisible();
  });

  test('B 在手机上搜索到它，筛选条件留在地址里', async () => {
    const page = b.page;
    await page.goto('/explore');
    await page.getByRole('searchbox', { name: '搜索仓库' }).fill(repoName);
    await page.getByRole('searchbox', { name: '搜索仓库' }).press('Enter');
    await expect(page).toHaveURL(new RegExp(`[?&]q=${repoName}`));
    const hit = page.getByRole('link', { name: new RegExp(repoName) });
    await expect(hit).toBeVisible();
    await expectNoHorizontalOverflow(page);

    // 按格式筛选后，搜索词还在；筛掉它的条件给出空状态而不是报错。
    await page.goto(`/explore?q=${encodeURIComponent(repoName)}&format=gguf&task=text-generation`);
    await expect(page.getByRole('link', { name: new RegExp(repoName) })).toBeVisible();
    await expect(page.getByTestId('active-filters')).toContainText('GGUF');
    await page.goto(`/explore?q=${encodeURIComponent(repoName)}&format=onnx`);
    await expect(page.getByRole('link', { name: new RegExp(repoName) })).toHaveCount(0);
    await expect(page.getByText('没有符合条件的仓库')).toBeVisible();

    await page.goto(`/explore?q=${encodeURIComponent(repoName)}`);
    await page.getByRole('link', { name: new RegExp(repoName) }).click();
    await expect(page).toHaveURL(new RegExp(`/${alice.handle}/${slug}$`));
    await expect(page.getByRole('heading', { name: 'Pocket LM' })).toBeVisible();
    await expectNoHorizontalOverflow(page);
  });

  test('B 加星标：数量加一，重复加星只计一次', async () => {
    const page = b.page;
    await page.goto(`/${alice.handle}/${slug}`);
    const star = page.getByTestId('star-button');
    await expect(star).toHaveAttribute('aria-pressed', 'false');
    await expect(page.getByTestId('star-count')).toHaveText('0');
    await star.click();
    await expect(star).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('star-count')).toHaveText('1');

    // 同一个人再加几次（比如两个标签页同时点、请求重发）：仍然是 1。
    const repo = await b.api.getRepo(alice.handle, slug);
    const results = await Promise.all([1, 2, 3].map(() => b.api.call<{ starred: boolean; starCount: number }>('PUT', `/repos/${repo.id}/star`)));
    for (const result of results) expect(result).toEqual({ starred: true, starCount: 1 });
    await page.reload();
    await expect(page.getByTestId('star-count')).toHaveText('1');
    await expect(page.getByTestId('star-button')).toHaveAttribute('aria-pressed', 'true');

    // A 那边看到的也是 1。
    await a.page.goto(`/${alice.handle}/${slug}`);
    await expect(a.page.getByTestId('star-count')).toHaveText('1');
  });

  test('B 换一台设备登录，星标还在', async ({ browser }) => {
    const other = await openSession(browser, bob, { viewport: { width: 1024, height: 768 } });
    try {
      await other.page.goto('/stars');
      await expect(other.page.getByRole('link', { name: new RegExp(repoName) })).toBeVisible();
      await other.page.goto(`/${alice.handle}/${slug}`);
      await expect(other.page.getByTestId('star-button')).toHaveAttribute('aria-pressed', 'true');
      // 在这台设备上取消，原来那台设备刷新后同步。
      await other.page.getByTestId('star-button').click();
      await expect(other.page.getByTestId('star-count')).toHaveText('0');
      await b.page.goto(`/${alice.handle}/${slug}`);
      await expect(b.page.getByTestId('star-button')).toHaveAttribute('aria-pressed', 'false');
      await b.page.goto('/stars');
      await expect(b.page.getByRole('link', { name: new RegExp(repoName) })).toHaveCount(0);
      // 再加回来，留给后面的断言。
      await b.page.goto(`/${alice.handle}/${slug}`);
      await b.page.getByTestId('star-button').click();
      await expect(b.page.getByTestId('star-count')).toHaveText('1');
    } finally {
      await other.context.close();
    }
  });

  test('B 下载权重：文件的 SHA-256 与清单一致，下载次数按会话计', async () => {
    const page = b.page;
    await page.goto(`/${alice.handle}/${slug}/releases/v1.0.0`);
    const before = (await b.api.getRepo(alice.handle, slug)).downloadCount;

    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: new RegExp(`^下载 ${weights.name.replace(/\./g, '\\.')}`) }).click(),
    ]);
    expect(download.suggestedFilename()).toBe(weights.name);
    const saved = await download.path();
    expect(await sha256OfFile(saved)).toBe(weights.sha256);

    // 页面上「核对已下载的文件」给出一致的结论；换一个内容不同的文件会被指出来。
    await page.getByText('核对已下载的文件').click();
    await page.getByTestId('verify-input').setInputFiles(weights.path);
    await expect(page.getByTestId('verify-row')).toHaveAttribute('data-state', 'match', { timeout: 60_000 });
    const tampered = ggufFile(weights.name, { megabytes: 11, label: 'x2e-model' });
    expect(tampered.sizeBytes).toBe(weights.sizeBytes);
    await page.getByTestId('verify-input').setInputFiles(tampered.path);
    await expect(page.getByTestId('verify-row')).toHaveAttribute('data-state', 'mismatch', { timeout: 60_000 });

    // 同一访客一小时内重复下载同一个文件只算一次。
    const again = await b.api.call<{ sha256: string; sizeBytes: number }>('GET', `/releases/${(await b.api.getRepo(alice.handle, slug)).latestReleaseId}/files/${await fileId(b.api, weights.name)}/download`);
    expect(again.sha256).toBe(weights.sha256);
    expect(again.sizeBytes).toBe(weights.sizeBytes);
    const after = (await b.api.getRepo(alice.handle, slug)).downloadCount;
    expect(after).toBe(before + 1);
  });

  test('整版下载：一键拿到清单里的全部文件', async () => {
    const page = a.page;
    await page.goto(`/${alice.handle}/${slug}/releases/v1.0.0`);
    const downloads: Array<{ name: string; path: string }> = [];
    page.on('download', async (download) => {
      downloads.push({ name: download.suggestedFilename(), path: await download.path() });
    });
    await page.getByRole('button', { name: '下载整个版本' }).click();
    await expect.poll(() => downloads.length, { timeout: 60_000 }).toBe(2);
    for (const item of downloads) {
      const expected = item.name === weights.name ? weights.sha256 : readme.sha256;
      expect(await sha256OfFile(item.path), item.name).toBe(expected);
    }
  });

  async function fileId(api: Api, path: string): Promise<string> {
    const repo = await api.getRepo(alice.handle, slug);
    const release = await api.getRelease(repo.latestReleaseId!);
    const file = (release.manifest?.files ?? []).find((item) => item.path === path);
    if (!file) throw new Error(`清单里没有 ${path}`);
    return file.id;
  }
});
