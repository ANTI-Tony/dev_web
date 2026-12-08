/**
 * 权限与下架：访客和普通用户碰不到别人的内容和管理接口；
 * 举报 → 管理员下架 → 发布者与举报人都能看到理由 → 恢复；版本级下架、发布者自行撤下、冻结账号；
 * 每一次处置都进审计记录。
 */
import type { OpsStats } from '@damox/contracts';
import { expect, test } from '@playwright/test';
import { Api, COMPLETE_CARD } from '../lib/api';
import { openSession, type Session } from '../lib/app';
import { ADMIN, BASE_URL, account, unique } from '../lib/env';
import { ggufFile } from '../lib/files';

const owner = account('md-owner');
const visitor = account('md-visitor');
const repoName = unique('Guarded');
const slug = repoName.toLowerCase();
const repoPath = `/${owner.handle}/${slug}`;

test.describe.configure({ mode: 'serial' });

test.describe('权限、举报与下架', () => {
  let o: Session;
  let v: Session;
  let admin: Session;
  let anon: Session;
  let repoId: string;
  let v1: { id: string; fileId: string };
  let v2: { id: string; fileId: string };
  const weights = ggufFile('guarded.gguf');
  const reportDetails = `这个仓库的权重未经授权（${unique('report')}）`;
  const takedownReason = `核实属实：${unique('takedown')}`;
  let receipt: { id: string; code: string };

  test.beforeAll(async ({ browser }) => {
    o = await openSession(browser, owner);
    v = await openSession(browser, visitor);
    admin = await openSession(browser, ADMIN, { viewport: { width: 1440, height: 900 } });
    anon = await openSession(browser, null);

    const published = await o.api.publishRepo({ name: repoName, summary: '权限与下架用例', version: 'v1', files: [{ path: weights.name, bytes: weights.bytes }] });
    repoId = published.repo.id;
    v1 = { id: published.release.id, fileId: published.release.manifest!.files[0]!.id };
    // 再发一个版本，用来验证「最新版本」的回退。
    const draft = await o.api.createDraft(repoId, { copyFromLatest: true });
    await o.api.updateDraft(draft.id, { version: 'v2', card: COMPLETE_CARD });
    const second = await o.api.publish(draft.id);
    v2 = { id: second.id, fileId: second.manifest!.files[0]!.id };
  });

  test.afterAll(async () => {
    for (const session of [o, v, admin, anon]) await session?.context.close();
  });

  test('未登录的访客可以浏览和下载，但不能创建、收藏或进入管理页', async () => {
    const page = anon.page;
    await page.goto(repoPath);
    await expect(page.getByRole('heading', { name: new RegExp(repoName) })).toBeVisible();
    const grant = await anon.api.call<{ url: string }>('GET', `/releases/${v2.id}/files/${v2.fileId}/download`);
    expect((await fetch(grant.url)).status).toBe(200);

    await page.goto('/new');
    await expect(page.getByRole('heading', { name: '需要先登录' })).toBeVisible();
    await page.goto('/stars');
    await expect(page.getByRole('heading', { name: '登录后查看收藏' })).toBeVisible();
    await page.goto('/admin');
    await expect(page.getByRole('heading', { name: '需要先登录' })).toBeVisible();

    // 点星标会被带去登录，登录后回到原来的页面。
    await page.goto(repoPath);
    await page.getByTestId('star-button').click();
    await expect(page).toHaveURL(new RegExp(`/login\\?returnTo=${encodeURIComponent(repoPath)}`));

    for (const [method, path, body] of [
      ['POST', '/repos', { name: 'x', summary: 'y', task: 'other' }],
      ['PUT', `/repos/${repoId}/star`, undefined],
      ['GET', '/me', undefined],
      ['GET', '/admin/reports', undefined],
      ['POST', `/admin/repos/${repoId}/takedown`, { reason: '没有权限的人' }],
    ] as const) {
      expect((await anon.api.failure(method, path, { body })).status, `${method} ${path}`).toBe(401);
    }
  });

  test('普通用户不能修改别人的仓库，也不能调用管理接口', async () => {
    await v.page.goto('/admin');
    await expect(v.page.getByRole('heading', { name: '没有权限' })).toBeVisible();
    await v.page.goto(`${repoPath}/settings`);
    await expect(v.page.getByRole('heading', { name: '没有权限' })).toBeVisible();
    await v.page.goto(`${repoPath}/draft`);
    await expect(v.page.getByRole('heading', { name: '没有权限' })).toBeVisible();
    // 管理入口和处置按钮不出现在普通用户的页面上。
    await v.page.goto(repoPath);
    await expect(v.page.getByRole('button', { name: '下架仓库' })).toHaveCount(0);
    await expect(v.page.getByRole('link', { name: '设置' })).toHaveCount(0);

    const repo = await v.api.getRepo(owner.handle, slug);
    const attempts: Array<[string, string, unknown, Record<string, string>?]> = [
      ['PATCH', `/repos/${repoId}`, { summary: '被别人改了' }, { 'If-Match': String(repo.revision) }],
      ['DELETE', `/repos/${repoId}`, undefined],
      ['POST', `/repos/${repoId}/releases`, {}],
      ['DELETE', `/releases/${v1.id}`, undefined],
      ['POST', `/releases/${v1.id}/uploads`, { path: 'evil.gguf', sizeBytes: 10, sha256: 'd'.repeat(64) }],
      ['GET', '/admin/users', undefined],
      ['GET', '/admin/audit', undefined],
      ['POST', `/admin/repos/${repoId}/takedown`, { reason: '普通用户想下架' }],
      ['PUT', `/admin/users/${repo.owner.id}/quota`, { storageLimitBytes: 0, reason: '普通用户想改配额' }],
    ];
    for (const [method, path, body, headers] of attempts) {
      const failure = await v.api.failure(method, path, { body, ...(headers ? { headers } : {}) });
      expect([403, 404], `${method} ${path} → ${failure.status}`).toContain(failure.status);
    }
    expect((await v.api.getRepo(owner.handle, slug)).summary).toBe('权限与下架用例');
  });

  test('写操作必须来自本站：没有来源或来源是别的站点的请求被拒绝', async () => {
    for (const origin of [null, 'https://evil.example']) {
      const response = await v.api.raw('PUT', `/repos/${repoId}/star`, { origin });
      expect(response.status(), String(origin)).toBe(403);
    }
    expect((await v.api.getRepo(owner.handle, slug)).viewer.starred).toBe(false);
    const ok = await v.api.raw('PUT', `/repos/${repoId}/star`, { origin: BASE_URL });
    expect(ok.status()).toBe(200);
    await v.api.call('DELETE', `/repos/${repoId}/star`);
  });

  test('访客举报仓库，拿到查询凭证', async () => {
    const page = anon.page;
    await page.goto(repoPath);
    await page.getByRole('link', { name: /举报/ }).first().click();
    await expect(page).toHaveURL(/\/report\?/);
    await expect(page.getByTestId('report-form')).toContainText(`${owner.handle}/`);

    // 不选类别、不写说明交不上去。
    await page.getByRole('button', { name: '提交举报' }).click();
    await expect(page.getByTestId('report-form').getByRole('alert').first()).toBeVisible();

    await page.getByRole('radio', { name: /侵犯版权或其他权利/ }).check();
    await page.fill('#report-details', reportDetails);
    await page.fill('#report-email', 'reporter@example.test');
    await page.getByRole('button', { name: '提交举报' }).click();

    await expect(page.getByTestId('report-receipt')).toBeVisible();
    receipt = {
      id: (await page.getByTestId('report-id').innerText()).trim(),
      code: (await page.getByTestId('report-code').innerText()).trim(),
    };
    expect(receipt.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(receipt.code.length).toBeGreaterThanOrEqual(20);

    // 凭编号和凭证查进度；凭证不对查不到。
    const status = await anon.api.call<{ status: string }>('GET', `/reports/${receipt.id}?code=${encodeURIComponent(receipt.code)}`);
    expect(status.status).toBe('open');
    expect((await anon.api.failure('GET', `/reports/${receipt.id}?code=wrong-code-wrong-code-wrong`)).status).toBe(404);
  });

  test('管理员在举报队列里下架仓库：访客看不到、搜不到、下不了', async () => {
    const page = admin.page;
    await page.goto('/admin');
    const item = page.getByTestId('admin-report').filter({ hasText: reportDetails });
    await expect(item).toHaveAttribute('data-status', 'open');
    // 举报人留下的联系邮箱只有管理员能看到。
    await expect(item).toContainText('reporter@example.test');

    await item.getByRole('button', { name: '下架整个仓库' }).click();
    const dialog = page.getByRole('dialog');
    // 不写理由不能确认。
    await expect(dialog.getByRole('button', { name: '下架整个仓库' })).toBeDisabled();
    await dialog.getByLabel('处理的理由（举报人和发布者都能看到）').fill(takedownReason);
    await dialog.getByRole('button', { name: '下架整个仓库' }).click();
    await expect(page.getByText('举报已处理。')).toBeVisible();

    // 访客：页面说明已下架，接口返回 410，下载也拿不到新的地址。
    await anon.page.goto(repoPath);
    await expect(anon.page.getByRole('heading', { name: '这个仓库已下架' })).toBeVisible();
    expect(await anon.page.locator('meta[name="robots"][content*="noindex"]').count(), '下架页不让搜索引擎收录').toBeGreaterThanOrEqual(1);
    await anon.page.goto(`${repoPath}/releases/v1`);
    await expect(anon.page.getByRole('heading', { name: '这个仓库已下架' })).toBeVisible();
    expect((await anon.api.failure('GET', `/repos/${owner.handle}/${slug}`)).status).toBe(410);
    expect((await anon.api.failure('GET', `/releases/${v1.id}/files/${v1.fileId}/download`)).status).toBe(410);
    expect((await anon.api.raw('GET', `/releases/${v2.id}/files/${v2.fileId}/content`)).status()).toBe(410);
    expect((await anon.api.failure('GET', `/releases/${v2.id}/manifest`)).status).toBe(410);
    await anon.page.goto(`/explore?q=${encodeURIComponent(repoName)}`);
    await expect(anon.page.getByRole('link', { name: new RegExp(repoName) })).toHaveCount(0);
    await anon.page.goto(`/u/${owner.handle}`);
    await expect(anon.page.getByRole('link', { name: new RegExp(repoName) })).toHaveCount(0);
  });

  test('发布者和举报人都能看到处置结果与理由', async () => {
    await o.page.goto(repoPath);
    await expect(o.page.getByText(takedownReason)).toBeVisible();
    await expect(o.page.getByText('已下架').first()).toBeVisible();
    // 下架期间发布者不能再发新版本。
    expect((await o.api.failure('POST', `/repos/${repoId}/releases`, { body: {} })).code).toBe('repo_taken_down');

    const page = anon.page;
    await page.goto('/report#status');
    await page.fill('#status-id', receipt.id);
    await page.fill('#status-code', receipt.code);
    await page.getByTestId('report-status-form').getByRole('button', { name: '查询' }).click();
    const status = page.getByTestId('report-status');
    await expect(status).toHaveAttribute('data-status', 'actioned');
    await expect(status).toContainText('下架整个仓库');
    await expect(status).toContainText(takedownReason);
  });

  test('处置进了审计记录；管理员恢复仓库后重新可见、可下载', async () => {
    const page = admin.page;
    await page.goto(`/admin?tab=audit&objectType=repo&objectId=${repoId}`);
    await expect(page.getByTestId('admin-audit').filter({ hasText: takedownReason }).first()).toBeVisible();

    await page.goto(`/admin?tab=repos&q=${encodeURIComponent(slug)}`);
    const row = page.getByTestId('admin-repo').filter({ hasText: slug });
    await expect(row).toHaveAttribute('data-state', 'taken_down');
    await row.getByRole('button', { name: '恢复仓库' }).click();
    await page.getByRole('dialog').getByLabel('恢复的理由').fill('申诉成立，恢复公开');
    await page.getByRole('dialog').getByRole('button', { name: '恢复', exact: true }).click();
    await expect(page.getByText(`${owner.handle}/${repoName} 已恢复。`)).toBeVisible();

    await anon.page.goto(repoPath);
    await expect(anon.page.getByRole('heading', { name: new RegExp(repoName) })).toBeVisible();
    const grant = await anon.api.call<{ url: string; sha256: string }>('GET', `/releases/${v2.id}/files/${v2.fileId}/download`);
    expect(grant.sha256).toBe(weights.sha256);
    await anon.page.goto(`/explore?q=${encodeURIComponent(repoName)}`);
    await expect(anon.page.getByRole('link', { name: new RegExp(repoName) })).toBeVisible();

    await page.goto(`/admin?tab=audit&objectType=repo&objectId=${repoId}`);
    await expect(page.getByTestId('admin-audit').filter({ hasText: '申诉成立，恢复公开' })).toBeVisible();
  });

  test('只下架一个版本：其余版本不受影响，「最新」退回上一个公开版本', async () => {
    const page = admin.page;
    await page.goto(`${repoPath}/releases/v2`);
    await page.getByRole('button', { name: '下架版本' }).click();
    await page.getByRole('dialog').getByLabel('下架的理由（会展示给发布者）').fill('v2 的权重有问题');
    await page.getByRole('dialog').getByRole('button', { name: '下架', exact: true }).click();
    await expect(page.getByText(/的版本 v2 已下架。/)).toBeVisible();

    const repo = await anon.api.getRepo(owner.handle, slug);
    expect(repo.latestVersion).toBe('v1');
    expect((await anon.api.failure('GET', `/repos/${owner.handle}/${slug}/releases/v2`)).status).toBe(410);
    expect((await anon.api.failure('GET', `/releases/${v2.id}/files/${v2.fileId}/download`)).status).toBe(410);
    const grant = await anon.api.call<{ sha256: string }>('GET', `/releases/${v1.id}/files/${v1.fileId}/download`);
    expect(grant.sha256).toBe(weights.sha256);
    await anon.page.goto(`${repoPath}/releases/v2`);
    await expect(anon.page.getByRole('heading', { name: '这个版本已下架' })).toBeVisible();
    // 发布者能看到理由。
    await o.page.goto(`${repoPath}/releases/v2`);
    await expect(o.page.getByText('v2 的权重有问题')).toBeVisible();

    await page.reload();
    await page.getByRole('button', { name: '恢复版本' }).click();
    await page.getByRole('dialog').getByLabel('恢复的理由').fill('复核后没有问题');
    await page.getByRole('dialog').getByRole('button', { name: '恢复', exact: true }).click();
    await expect(page.getByText(/的版本 v2 已恢复。/)).toBeVisible();
    expect((await anon.api.getRepo(owner.handle, slug)).latestVersion).toBe('v2');
  });

  test('发布者撤下自己的版本：别人看不到，版本号不能再用', async () => {
    const page = o.page;
    await page.goto(`${repoPath}/releases/v2`);
    await page.getByRole('button', { name: '撤下这个版本' }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByRole('button', { name: '撤下', exact: true })).toBeDisabled();
    await dialog.getByLabel('输入版本号 v2 以确认').fill('v2');
    await dialog.getByRole('button', { name: '撤下', exact: true }).click();
    await expect(page.getByText('版本 v2 已撤下。')).toBeVisible();

    expect((await anon.api.getRepo(owner.handle, slug)).latestVersion).toBe('v1');
    expect([404, 410]).toContain((await anon.api.failure('GET', `/repos/${owner.handle}/${slug}/releases/v2`)).status);
    expect([404, 410]).toContain((await anon.api.failure('GET', `/releases/${v2.id}/files/${v2.fileId}/download`)).status);

    const draft = await o.api.createDraft(repoId, { copyFromLatest: true });
    const failure = await o.api.failure('PATCH', `/releases/${draft.id}`, { body: { version: 'v2' }, headers: { 'If-Match': String(draft.revision) } });
    expect(failure.status).toBe(409);
    expect(failure.code).toBe('version_taken');
    await o.api.call('DELETE', `/releases/${draft.id}`);
  });

  test('冻结账号：不能再创建和上传，浏览和下载不受影响；解冻后恢复', async () => {
    const page = admin.page;
    await page.goto(`/admin?tab=users&q=${owner.handle}`);
    const row = page.getByTestId('admin-user').filter({ hasText: owner.handle });
    await row.getByRole('button', { name: '冻结' }).click();
    await page.getByRole('dialog').getByLabel('冻结的理由（会展示给对方）').fill('多次上传侵权内容');
    await page.getByRole('dialog').getByRole('button', { name: '冻结', exact: true }).click();
    await expect(page.getByText(`${owner.handle} 已冻结。`)).toBeVisible();
    await expect(page.getByTestId('admin-user').filter({ hasText: owner.handle })).toHaveAttribute('data-state', 'frozen');

    await o.page.goto('/new');
    await expect(o.page.getByRole('alert').filter({ hasText: '账号已冻结' })).toContainText('多次上传侵权内容');
    expect((await o.api.failure('POST', '/repos', { body: { name: unique('frozen'), summary: 'x', task: 'other' } })).code).toBe('account_frozen');
    expect((await o.api.failure('POST', `/repos/${repoId}/releases`, { body: {} })).code).toBe('account_frozen');
    // 仍然可以登录、浏览、下载。
    await o.page.goto(repoPath);
    await expect(o.page.getByRole('heading', { name: new RegExp(repoName) })).toBeVisible();
    await o.api.call('GET', `/releases/${v1.id}/files/${v1.fileId}/download`);

    await page.getByTestId('admin-user').filter({ hasText: owner.handle }).getByRole('button', { name: '解冻' }).click();
    await page.getByRole('dialog').getByLabel('解冻的理由').fill('已完成整改');
    await page.getByRole('dialog').getByRole('button', { name: '解冻', exact: true }).click();
    await expect(page.getByText(`${owner.handle} 已解冻。`)).toBeVisible();
    const created = await o.api.createRepo({ name: unique('thawed'), summary: '解冻后可以创建' });
    await o.api.call('DELETE', `/repos/${created.id}`);

    await page.getByTestId('admin-user').filter({ hasText: owner.handle }).getByRole('link', { name: '审计' }).click();
    await expect(page.getByTestId('admin-audit').filter({ hasText: '多次上传侵权内容' })).toBeVisible();
    await expect(page.getByTestId('admin-audit').filter({ hasText: '已完成整改' })).toBeVisible();
  });

  test('运行状态页给出存储、任务队列和举报的概况', async () => {
    const page = admin.page;
    await page.goto('/admin?tab=stats');
    const stats = page.getByRole('region', { name: '运行状态' });
    await expect(stats).toBeVisible();
    await expect(stats.getByRole('heading').first()).toBeVisible();
    const data = await admin.api.call<OpsStats>('GET', '/admin/stats');
    expect(Object.keys(data).length).toBeGreaterThan(3);
    // 接口错误率和分片失败率：页面上有，数字来自真实的请求计数。
    await expect(stats.getByTestId('stat-api-error-rate')).toContainText('次请求');
    await expect(stats.getByTestId('stat-part-failure-rate')).toBeVisible();
    // 对象备份的进度：端到端环境没有配置备份桶，如实显示没有运行过。
    await expect(stats.getByTestId('stat-backup')).toHaveText(data.storage.backup.lastRunAt === null ? '没有运行过' : /最近一轮/);
    expect(data.api.recent.requests).toBeGreaterThan(0);
    expect(data.api.last24h.requests).toBeGreaterThanOrEqual(data.api.recent.requests);
    expect(data.api.recent.serverErrors).toBeLessThanOrEqual(data.api.recent.requests);
  });

  test('没有登录状态的管理接口调用一律拒绝，即使带着伪造的 Cookie', async ({ browser }) => {
    const context = await browser.newContext();
    await context.addCookies([{ name: 'damox_session', value: 'forged-session-value', url: BASE_URL }]);
    const api = new Api(context.request);
    expect((await api.failure('GET', '/admin/users')).status).toBe(401);
    expect((await api.failure('GET', '/me')).status).toBe(401);
    await context.close();
  });
});
