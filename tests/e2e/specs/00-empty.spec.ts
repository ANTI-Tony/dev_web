/**
 * 全新环境：还没有任何真实模型时，各个页面如实显示空状态，不放示例数据。
 * 只在数据库刚清空的整轮运行里执行（npm run test:e2e），并且排在其他用例之前。
 */
import { expect, test } from '@playwright/test';
import { Api } from '../lib/api';
import { FRESH_DATABASE } from '../lib/env';

test.describe('全新环境的空状态', () => {
  test.skip(!FRESH_DATABASE, '需要刚清空的数据库：用 npm run test:e2e 整轮运行');

  test('探索页说明还没有公开的模型，并给出发布入口', async ({ page }) => {
    const response = await page.goto('/explore');
    expect(response?.status()).toBe(200);
    await expect(page.getByRole('heading', { name: '还没有公开的模型' })).toBeVisible();
    await expect(page.getByText('这里只展示真实发布的仓库')).toBeVisible();
    await expect(page.getByRole('list', { name: '仓库列表' })).toHaveCount(0);
    await expect(page.getByRole('link', { name: '发布第一个模型' })).toHaveAttribute('href', '/new');
  });

  test('接口返回空列表，站点地图里只有固定页面', async ({ page, request }) => {
    const api = new Api(request);
    const repos = await api.call<{ items: unknown[]; nextCursor: string | null }>('GET', '/repos');
    expect(repos).toEqual({ items: [], nextCursor: null });
    const sitemap = await (await request.get('/sitemap.xml')).text();
    expect(sitemap).toContain('<urlset');
    expect(sitemap).not.toMatch(/<loc>[^<]*\/[^/<]+\/[^/<]+\/releases/);
    await page.goto('/');
    await expect(page).toHaveURL(/\/explore$/);
  });
});
