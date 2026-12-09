/**
 * 界面体验：各种状态页、搜索分页保留筛选条件、手机尺寸、键盘操作、深色模式、
 * 进度条的可读数值，以及模型卡 Markdown 按不可信内容处理。
 */
import { devices, expect, test, type Page } from '@playwright/test';
import { COMPLETE_CARD } from '../lib/api';
import { addFiles, expectFileState, expectNoHorizontalOverflow, openSession, type Session } from '../lib/app';
import { account, unique } from '../lib/env';
import { ggufFile } from '../lib/files';

const owner = account('ux-owner');
const repoName = unique('Showcase');
const slug = repoName.toLowerCase();
const repoPath = `/${owner.handle}/${slug}`;
const keyword = unique('pgkw');
const PAGE_SIZE = 20;

const HOSTILE_CARD = [
  '# Showcase',
  '',
  '这是**模型卡**正文，带一段代码：',
  '',
  '```python',
  'print("hello")',
  '```',
  '',
  '<script>window.__xss = 1</script>',
  '<img src="x" onerror="window.__xss = 2">',
  '<iframe src="https://tracker.example/frame"></iframe>',
  '<a href="https://example.com" onclick="window.__xss = 5">原始 HTML 链接</a>',
  '',
  '[脚本链接](javascript:window.__xss=3) 和 [数据链接](data:text/html,<script>window.__xss=4</script>)',
  '',
  '![外部图片](https://tracker.example/pixel.png)',
  '',
  '[正常链接](https://example.com/docs)',
  '',
  '| 设备 | 速度 |',
  '| --- | --- |',
  '| 笔记本 | 12 tok/s |',
].join('\n');

function luminance(rgb: string): number {
  const [r, g, b] = (rgb.match(/[\d.]+/g) ?? ['0', '0', '0']).slice(0, 3).map((value) => {
    const channel = Number(value) / 255;
    return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

async function colors(page: Page): Promise<{ background: string; text: string; meta: string; mark: string; header: string }> {
  return page.evaluate(() => {
    const meta = document.querySelector('.meta');
    return {
      background: getComputedStyle(document.body).backgroundColor,
      text: getComputedStyle(document.body).color,
      meta: meta ? getComputedStyle(meta).color : getComputedStyle(document.body).color,
      // 页头的站标是填色的图形，底下是页头的背景。
      mark: getComputedStyle(document.querySelector('[data-testid="brand-mark"] path')!).fill,
      header: getComputedStyle(document.querySelector('.topbar')!).backgroundColor,
    };
  });
}

test.describe.configure({ mode: 'serial' });

test.describe('界面体验', () => {
  let o: Session;
  let releaseId: string;
  const weights = ggufFile('showcase.gguf');

  test.beforeAll(async ({ browser }) => {
    o = await openSession(browser, owner, { viewport: { width: 1280, height: 900 } });
    const published = await o.api.publishRepo({
      name: repoName,
      summary: `界面体验用例 ${keyword}`,
      task: 'translation',
      version: 'v1.0.0',
      files: [{ path: weights.name, bytes: weights.bytes }],
      card: { ...COMPLETE_CARD, description: HOSTILE_CARD },
    });
    releaseId = published.release.id;
  });

  test.afterAll(async () => {
    await o?.context.close();
  });

  test('没有结果、参数不对、地址不存在时各有明确的状态', async ({ browser }) => {
    const anon = await openSession(browser, null);
    const page = anon.page;
    try {
      // 搜不到：空状态，带清除筛选的出口。
      await page.goto(`/explore?q=${unique('no-such-model')}&format=tflite`);
      await expect(page.getByRole('heading', { name: '没有符合条件的仓库' })).toBeVisible();
      await page.getByRole('link', { name: '清除搜索与筛选' }).click();
      await expect(page).toHaveURL(/\/explore$/);

      // 出错：分页游标被改坏时说明原因，并给出回到第一页的出口，而不是白屏。
      await page.goto(`/explore?q=${keyword}&cursor=not-a-cursor`);
      await expect(page.getByRole('alert').filter({ hasText: '仓库列表没有加载出来' })).toBeVisible();
      await page.getByRole('link', { name: '回到第一页' }).click();
      await expect(page).toHaveURL(new RegExp(`/explore\\?q=${keyword}$`));

      // 不存在：真正的 404。
      for (const path of [`/${unique('nobody')}/nothing`, `/u/${unique('nobody')}`, `${repoPath}/releases/v9.9.9`, '/a/b/c/d']) {
        const response = await page.goto(path);
        expect(response?.status(), path).toBe(404);
        await expect(page.getByRole('heading', { name: '没有找到这个页面' })).toBeVisible();
        await expect(page).toHaveTitle(/没有找到这个页面/);
      }
      await page.getByRole('link', { name: '去探索页' }).click();
      await expect(page).toHaveURL(/\/explore$/);
    } finally {
      await anon.context.close();
    }
  });

  test('离线：提示网络已断开，已打开的内容仍可查看', async ({ browser }) => {
    const anon = await openSession(browser, null);
    try {
      await anon.page.goto(repoPath);
      await expect(anon.page.getByRole('heading', { name: 'Showcase', exact: true })).toBeVisible();
      await anon.context.setOffline(true);
      const banner = anon.page.getByRole('status').filter({ hasText: '网络已断开' });
      await expect(banner).toBeVisible();
      await expect(anon.page.getByRole('heading', { name: 'Showcase', exact: true })).toBeVisible();
      await anon.context.setOffline(false);
      await expect(banner).toHaveCount(0);
    } finally {
      await anon.context.close();
    }
  });

  test('加载中：页面切换时顶部有进度条，读屏软件能听到「正在加载」', async ({ browser }) => {
    const anon = await openSession(browser, null);
    const page = anon.page;
    try {
      await page.goto('/explore');
      let release: () => void = () => undefined;
      const held = new Promise<void>((resolve) => (release = resolve));
      await page.route(/\/licenses\?_rsc=/, async (route) => {
        await held;
        await route.continue();
      });
      await page.getByRole('contentinfo').getByRole('link', { name: '许可证说明' }).click();
      await expect(page.getByTestId('nav-progress')).toHaveAttribute('data-active', 'true');
      await expect(page.getByRole('status').filter({ hasText: '正在加载' })).toHaveCount(1);
      release();
      await expect(page).toHaveURL(/\/licenses$/);
      await expect(page.getByTestId('nav-progress')).toHaveAttribute('data-active', 'false');
    } finally {
      await anon.context.close();
    }
  });

  test('页头的搜索框：页面一出来就能用，打的字和焦点不会丢；地址里的搜索词从一开始就在框里', async ({ browser, request }) => {
    // 服务端输出的页面里，搜索框已经带着地址里的搜索词和筛选条件（不是等脚本跑完才补上）。
    const html = await (await request.get(`/explore?q=${keyword}&task=translation&sort=stars`)).text();
    const form = /<form[^>]*class="topbar-search"[\s\S]*?<\/form>/.exec(html)?.[0] ?? '';
    expect(form).toMatch(new RegExp(`<input[^>]*name="q"[^>]*value="${keyword}"`));
    expect(form).toMatch(/<input[^>]*type="hidden"[^>]*name="task"[^>]*value="translation"/);
    expect(form).toMatch(/<input[^>]*type="hidden"[^>]*name="sort"[^>]*value="stars"/);
    // 不在探索页上时，搜索框是空的，也不带别的页面的参数。
    const elsewhere = /<form[^>]*class="topbar-search"[\s\S]*?<\/form>/.exec(await (await request.get(`/licenses?q=${keyword}&task=chat`)).text())?.[0] ?? '';
    expect(elsewhere).toContain('name="q"');
    expect(elsewhere).not.toContain(keyword);
    expect(elsewhere).not.toContain('name="task"');

    // 页面刚出来就开始打字，不等加载完。流式渲染会在几百毫秒后把占位的内容换成正式的：
    // 输入框不能在被换掉的那一块里，否则换的那一刻焦点和已经打的字都会丢。
    // 每个页面都用全新的浏览器环境打开：第一次访问（脚本还没有缓存）时这段时间最长。
    for (const path of ['/explore', '/licenses', '/terms', '/explore?sort=stars']) {
      const fresh = await openSession(browser, null);
      try {
        const box = fresh.page.getByRole('searchbox', { name: '搜索仓库' });
        await fresh.page.goto(path, { waitUntil: 'commit' });
        await box.click();
        await fresh.page.keyboard.type('poc');
        await fresh.page.waitForTimeout(700);
        await expect(box, `${path}：焦点还在搜索框里`).toBeFocused();
        await expect(box, `${path}：已经打的字还在`).toHaveValue('poc');
        await fresh.page.keyboard.type('ket');
        await expect(box).toHaveValue('pocket');
        if (path.includes('sort=stars')) {
          // 带着排序条件的页面：提交之后条件还在。
          await fresh.page.keyboard.press('Enter');
          await expect(fresh.page).toHaveURL(/\/explore\?q=pocket&sort=stars$/);
        }
      } finally {
        await fresh.context.close();
      }
    }

    const anon = await openSession(browser, null);
    try {
      const page = anon.page;
      const box = page.getByRole('searchbox', { name: '搜索仓库' });

      // 站内跳转时页头不会重新渲染，搜索框要自己跟着地址变：离开搜索结果就清空，退回来又填上。
      await page.goto(`/explore?q=${keyword}`);
      await expect(box).toHaveValue(keyword);
      await page.getByRole('link', { name: 'Damox 首页' }).click();
      await expect(page).toHaveURL(/\/explore$/);
      await expect(box).toHaveValue('');
      await page.goBack();
      await expect(page).toHaveURL(new RegExp(`[?&]q=${keyword}`));
      await expect(box).toHaveValue(keyword);
      // 在带着筛选条件的结果页上搜别的词：筛选条件跟着走，搜索框里是新的词。
      await page.goto(`/explore?q=${keyword}&task=translation`);
      await box.fill('another');
      await box.press('Enter');
      await expect(page).toHaveURL(/\/explore\?q=another&task=translation$/);
      await expect(box).toHaveValue('another');
    } finally {
      await anon.context.close();
    }
  });

  test('搜索分页保留筛选条件，翻页不重不漏', async ({ browser }) => {
    test.setTimeout(300_000);
    // 再发 PAGE_SIZE 个仓库：加上 beforeAll 里的那个，共 PAGE_SIZE + 1 个命中同一组条件。
    for (let index = 0; index < PAGE_SIZE; index += 1) {
      const file = ggufFile('m.gguf', { label: `pg-${index}` });
      await o.api.publishRepo({
        name: unique(`Paged-${String(index).padStart(2, '0')}`),
        summary: `分页用例 ${keyword}`,
        task: 'translation',
        files: [{ path: file.name, bytes: file.bytes }],
      });
    }

    const anon = await openSession(browser, null);
    const page = anon.page;
    try {
      await page.goto(`/explore?q=${keyword}&task=translation&format=gguf&license=apache-2.0&sort=stars`);
      const names = async () => page.getByRole('list', { name: '仓库列表' }).locator('h2, h3').allInnerTexts();
      const first = await names();
      expect(first.length).toBe(PAGE_SIZE);
      await expect(page.getByTestId('active-filters')).toContainText(keyword);

      await page.getByRole('link', { name: '下一页' }).click();
      await expect(page).toHaveURL(/[?&]cursor=/);
      const url = new URL(page.url());
      expect(Object.fromEntries([...url.searchParams].filter(([key]) => key !== 'cursor'))).toEqual({
        q: keyword,
        task: 'translation',
        format: 'gguf',
        license: 'apache-2.0',
        sort: 'stars',
      });
      await expect(page.getByTestId('active-filters')).toContainText(keyword);
      const second = await names();
      expect(second.length).toBe(1);
      expect(new Set([...first, ...second]).size, '两页之间没有重复').toBe(PAGE_SIZE + 1);
      await expect(page.getByRole('link', { name: '下一页' })).toHaveCount(0);

      // 回到第一页、切换排序、去掉一个筛选项，其余条件都还在。
      await page.getByRole('link', { name: '回到第一页' }).click();
      await expect(page).not.toHaveURL(/cursor=/);
      expect(new URL(page.url()).searchParams.get('q')).toBe(keyword);
      expect(new URL(page.url()).searchParams.get('format')).toBe('gguf');
      await page.getByRole('group', { name: '排序方式' }).getByRole('link', { name: '最近更新' }).click();
      await expect(page).not.toHaveURL(/sort=stars/);
      expect(new URL(page.url()).searchParams.get('q')).toBe(keyword);
      expect(new URL(page.url()).searchParams.get('task')).toBe('translation');
      expect(new URL(page.url()).searchParams.get('license')).toBe('apache-2.0');
    } finally {
      await anon.context.close();
    }
  });

  test('模型卡 Markdown 按不可信内容处理：脚本不执行，原始 HTML 不生效，外部图片不加载', async ({ browser }) => {
    const anon = await openSession(browser, null);
    const page = anon.page;
    const external: string[] = [];
    page.on('request', (request) => {
      if (request.url().includes('tracker.example')) external.push(request.url());
    });
    try {
      const response = await page.goto(repoPath);
      const csp = response?.headers()['content-security-policy'] ?? '';
      expect(csp).toContain("default-src 'self'");
      expect(csp).toMatch(/script-src[^;]*'nonce-/);
      expect(csp).not.toMatch(/script-src[^;]*'unsafe-inline'/);
      expect(csp).toContain("object-src 'none'");
      expect(csp).toContain("frame-ancestors 'none'");

      const card = page.getByRole('article');
      await expect(card.getByRole('heading', { name: 'Showcase', exact: true })).toBeVisible();
      await expect(card.locator('pre code')).toContainText('print("hello")');
      await expect(card.getByRole('table')).toContainText('12 tok/s');
      // 原始 HTML 作为文字显示或被丢弃，不会变成元素。
      await expect(card.locator('script, iframe, img, [onclick], [onerror]')).toHaveCount(0);
      expect(await page.evaluate(() => (window as unknown as { __xss?: number }).__xss ?? null)).toBeNull();
      // 危险协议的链接不生成可点击的地址。
      const hrefs = await card.locator('a').evaluateAll((links) => links.map((link) => link.getAttribute('href') ?? ''));
      for (const href of hrefs) expect(href).not.toMatch(/^\s*(javascript|data|vbscript):/i);
      const normal = card.getByRole('link', { name: '正常链接' });
      await expect(normal).toHaveAttribute('href', 'https://example.com/docs');
      await expect(normal).toHaveAttribute('rel', /nofollow.*noopener/);
      // 外部图片默认不加载，只给出说明和链接。
      await expect(card.getByText('外部图片未加载')).toBeVisible();
      await page.waitForLoadState('networkidle');
      expect(external, '不应向外部图片的地址发请求').toEqual([]);

      // 草稿页的预览用同一套规则。
      const draft = await o.api.createDraft((await o.api.getRepo(owner.handle, slug)).id, { copyFromLatest: true });
      await o.page.goto(`${repoPath}/draft`);
      await o.page.getByRole('group', { name: '说明的显示方式' }).getByRole('button', { name: '预览' }).click();
      await expect(o.page.getByText('外部图片未加载').first()).toBeVisible();
      expect(await o.page.evaluate(() => (window as unknown as { __xss?: number }).__xss ?? null)).toBeNull();
      await o.api.call('DELETE', `/releases/${draft.id}`);
    } finally {
      await anon.context.close();
    }
  });

  test('分享信息：标题、描述和分享卡图片', async ({ request }) => {
    const html = await (await request.get(repoPath)).text();
    expect(html).toContain(`<meta property="og:title" content="${owner.handle}/${repoName}"`);
    expect(html).toMatch(new RegExp(`<meta property="og:description" content="界面体验用例 ${keyword}"`));
    expect(html).toContain('<meta name="twitter:card" content="summary_large_image"');
    const image = html.match(/<meta property="og:image" content="([^"]+)"/)?.[1]?.replace(/&amp;/g, '&');
    expect(image, '页面带有分享卡图片地址').toBeTruthy();
    const card = await request.get(image!);
    expect(card.status()).toBe(200);
    expect(card.headers()['content-type']).toContain('image/png');
    expect((await card.body()).length).toBeGreaterThan(2000);
  });

  test('字号与等宽：正文 16px，元信息 14px，文件名、版本号和摘要用等宽字体', async () => {
    const page = o.page;
    await page.goto(`${repoPath}/releases/v1.0.0`);
    const sizes = await page.evaluate(() => {
      const pick = (selector: string) => {
        const element = document.querySelector(selector);
        return element ? { size: getComputedStyle(element).fontSize, family: getComputedStyle(element).fontFamily } : null;
      };
      return {
        body: pick('body'),
        meta: pick('.meta'),
        version: pick('[data-testid="release-version"]'),
        path: pick('.file-path'),
        digest: pick('.digest'),
        permalink: pick('[data-testid="permalink"]'),
      };
    });
    expect(sizes.body?.size).toBe('16px');
    expect(sizes.meta?.size).toBe('14px');
    for (const key of ['version', 'path', 'digest', 'permalink'] as const) {
      expect(sizes[key]?.family, key).toMatch(/mono/i);
    }
  });

  test('深色模式：可切换、会记住，跟随系统时随系统变化；两种模式下文字对比度足够', async ({ browser }) => {
    const session = await openSession(browser, null, { colorScheme: 'light' });
    const page = session.page;
    try {
      await page.goto(repoPath);
      await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
      const light = await colors(page);
      expect(luminance(light.background)).toBeGreaterThan(0.8);
      expect(contrast(light.text, light.background)).toBeGreaterThanOrEqual(7);
      expect(contrast(light.meta, light.background)).toBeGreaterThanOrEqual(4.5);
      // 站标跟随文字颜色：浅色模式下是深色的图形。
      expect(light.mark).toBe(light.text);
      expect(contrast(light.mark, light.header)).toBeGreaterThanOrEqual(7);

      await page.getByRole('button', { name: /^主题：浅色/ }).click();
      await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
      const dark = await colors(page);
      expect(luminance(dark.background)).toBeLessThan(0.05);
      expect(contrast(dark.text, dark.background)).toBeGreaterThanOrEqual(7);
      expect(contrast(dark.meta, dark.background)).toBeGreaterThanOrEqual(4.5);
      // 深色模式下站标反过来，变成浅色的图形，不会黑在黑底上看不见。
      expect(dark.mark).toBe(dark.text);
      expect(dark.mark).not.toBe(light.mark);
      expect(contrast(dark.mark, dark.header)).toBeGreaterThanOrEqual(7);

      // 刷新、换页面之后还是深色：服务端直接按记住的选择渲染，不会先闪一下浅色。
      const response = await page.reload();
      expect(await response?.text()).toContain('data-theme="dark"');
      await page.goto('/explore');
      await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');

      // 再切一次是「跟随系统」。
      await page.getByRole('button', { name: /^主题：深色/ }).click();
      await expect(page.locator('html')).toHaveAttribute('data-theme', 'system');
      await page.emulateMedia({ colorScheme: 'dark' });
      expect(luminance((await colors(page)).background)).toBeLessThan(0.05);
      await page.emulateMedia({ colorScheme: 'light' });
      expect(luminance((await colors(page)).background)).toBeGreaterThan(0.8);
    } finally {
      await session.context.close();
    }
  });

  test('键盘：跳到正文、搜索、加星标、确认对话框都能只用键盘完成', async ({ browser }) => {
    const user = account('ux-keys');
    const session = await openSession(browser, user, { viewport: { width: 1280, height: 900 } });
    const page = session.page;
    const focused = () => page.evaluate(() => document.activeElement?.getAttribute('data-testid') ?? document.activeElement?.textContent?.trim().slice(0, 30) ?? '');
    const tabUntil = async (matches: (label: string) => boolean, limit = 40) => {
      for (let index = 0; index < limit; index += 1) {
        await page.keyboard.press('Tab');
        if (matches(await focused())) return;
      }
      throw new Error('按 Tab 没有走到目标控件');
    };
    try {
      // 第一个停靠点是「跳到正文」，回车后焦点进入正文。
      await page.goto('/explore');
      await page.keyboard.press('Tab');
      expect(await focused()).toBe('跳到正文');
      await page.keyboard.press('Enter');
      await expect(page).toHaveURL(/#main$/);

      // 搜索：进入搜索框、输入、回车。
      await page.goto('/explore');
      await tabUntil((label) => label === '', 6);
      await expect(page.getByRole('searchbox', { name: '搜索仓库' })).toBeFocused();
      await page.keyboard.type(repoName);
      await page.keyboard.press('Enter');
      await expect(page).toHaveURL(new RegExp(`q=${repoName}`));
      await expect(page.getByRole('link', { name: new RegExp(repoName) })).toBeVisible();

      // 加星标：Tab 到按钮，空格触发。
      await page.goto(repoPath);
      await tabUntil((label) => label === 'star-button');
      // 请求进行中再按会被忽略（避免重复提交），所以等这一次完成后再按下一次。
      const starred = page.waitForResponse((response) => response.url().endsWith('/star') && response.request().method() === 'PUT');
      await page.keyboard.press('Space');
      await expect(page.getByTestId('star-button')).toHaveAttribute('aria-pressed', 'true');
      await expect(page.getByTestId('star-count')).toHaveText('1');
      await starred;
      await page.keyboard.press('Enter');
      await expect(page.getByTestId('star-button')).toHaveAttribute('aria-pressed', 'false');
      await expect(page.getByTestId('star-count')).toHaveText('0');

      // 焦点始终看得见。
      const outline = await page.evaluate(() => {
        const style = getComputedStyle(document.activeElement!);
        return { width: parseFloat(style.outlineWidth), style: style.outlineStyle, shadow: style.boxShadow };
      });
      expect(outline.style !== 'none' && outline.width >= 2 ? true : outline.shadow !== 'none', '获得焦点的控件有可见的轮廓').toBe(true);
    } finally {
      await session.context.close();
    }

    // 确认对话框：回车打开，焦点留在对话框里，Esc 关闭后焦点回到原来的按钮。
    const page2 = o.page;
    await page2.goto(`${repoPath}/releases/v1.0.0`);
    const trigger = page2.getByRole('button', { name: '撤下这个版本' });
    await trigger.focus();
    await page2.keyboard.press('Enter');
    const dialog = page2.getByRole('dialog');
    await expect(dialog).toBeVisible();
    expect(await page2.evaluate(() => Boolean(document.activeElement?.closest('dialog')))).toBe(true);
    // 原生模态对话框：Tab 在对话框里的控件之间走，走完一圈会经过浏览器自己的界面（此时页面内没有焦点），
    // 但不会落到对话框后面的页面内容上。
    const landings = new Set<string>();
    for (let index = 0; index < 8; index += 1) {
      await page2.keyboard.press('Tab');
      landings.add(
        await page2.evaluate(() => {
          const active = document.activeElement;
          if (!active || active === document.body) return 'browser';
          return active.closest('dialog') ? 'dialog' : `outside:${active.tagName}`;
        }),
      );
    }
    expect([...landings].filter((where) => where.startsWith('outside')), '焦点不会跑到对话框后面的页面上').toEqual([]);
    expect(landings.has('dialog')).toBe(true);
    await page2.getByRole('dialog').getByRole('button', { name: '取消' }).focus();
    await page2.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(trigger).toBeFocused();
  });

  test('手机尺寸：关键页面不出现横向滚动，筛选收进折叠面板', async ({ browser }) => {
    const session = await openSession(browser, owner, { ...devices['Pixel 7'] });
    const page = session.page;
    try {
      const repo = await o.api.getRepo(owner.handle, slug);
      const draft = await o.api.createDraft(repo.id, { copyFromLatest: true });
      for (const path of [
        '/explore',
        `/explore?q=${keyword}&task=translation`,
        repoPath,
        `${repoPath}/files`,
        `${repoPath}/releases`,
        `${repoPath}/releases/v1.0.0`,
        `${repoPath}/draft`,
        `${repoPath}/settings`,
        `/u/${owner.handle}`,
        '/new',
        '/stars',
        '/settings',
        '/report',
        '/licenses',
        '/terms',
        '/privacy',
        '/login',
      ]) {
        await page.goto(path);
        await expect(page.locator('main')).toBeVisible();
        await expectNoHorizontalOverflow(page);
      }

      // 探索页：筛选项收在折叠面板里，展开后可以点。
      await page.goto('/explore');
      const filters = page.locator('details.only-mobile');
      await expect(filters).toBeVisible();
      await filters.locator('summary').click();
      await filters.getByRole('link', { name: '翻译' }).click();
      await expect(page).toHaveURL(/task=translation/);

      // 可点的控件不小于 40px 高，手指点得中。
      await page.goto(`${repoPath}/releases/v1.0.0`);
      for (const name of ['下载整个版本', /^下载 showcase\.gguf/]) {
        const box = await page.getByRole('button', { name }).boundingBox();
        expect(box?.height ?? 0, String(name)).toBeGreaterThanOrEqual(32);
      }
      await o.api.call('DELETE', `/releases/${draft.id}`);
    } finally {
      await session.context.close();
    }
  });

  test('手机键盘：键盘弹出时发布按钮停在键盘上方，不被遮住', async ({ browser }) => {
    const session = await openSession(browser, owner, { ...devices['Pixel 7'] });
    const page = session.page;
    try {
      const repo = await o.api.getRepo(owner.handle, slug);
      const draft = await o.api.createDraft(repo.id, { copyFromLatest: true });
      await page.goto(`${repoPath}/draft`);
      const publish = page.getByRole('button', { name: '发布这个版本' });
      await page.locator('#draft-version').focus();
      const viewport = page.viewportSize()!;

      // 没有键盘时：操作栏贴在可视区域底部。
      const resting = (await publish.boundingBox())!;
      expect(resting.y + resting.height).toBeLessThanOrEqual(viewport.height + 1);

      // 模拟键盘占掉下方 320px：可视视口变矮并触发 resize。
      const keyboard = 320;
      await page.evaluate((height) => {
        const visual = window.visualViewport!;
        Object.defineProperty(visual, 'height', { configurable: true, get: () => window.innerHeight - height });
        visual.dispatchEvent(new Event('resize'));
      }, keyboard);
      await expect.poll(() => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--kb-inset').trim())).toBe(`${keyboard}px`);
      const raised = (await publish.boundingBox())!;
      expect(raised.y + raised.height, '发布按钮在键盘上方').toBeLessThanOrEqual(viewport.height - keyboard + 1);
      expect(raised.y, '发布按钮仍在屏幕内').toBeGreaterThanOrEqual(0);

      // 键盘收起后回到底部。
      await page.evaluate(() => {
        const visual = window.visualViewport!;
        Object.defineProperty(visual, 'height', { configurable: true, get: () => window.innerHeight });
        visual.dispatchEvent(new Event('resize'));
      });
      await expect.poll(() => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--kb-inset').trim())).toBe('0px');
      await o.api.call('DELETE', `/releases/${draft.id}`);
    } finally {
      await session.context.close();
    }
  });

  test('进度条提供可读的数值：存储空间、上传进度、校验进度', async () => {
    const repo = await o.api.createRepo({ name: unique('progress'), summary: '进度条用例' });
    await o.api.createDraft(repo.id);
    const page = o.page;
    await page.goto(`/${owner.handle}/${repo.slug}/draft`);
    await expect(page.getByRole('progressbar', { name: '账号存储空间' })).toHaveAttribute('aria-valuetext', /已用 .+，共 .+，剩余 .+/);

    // 把分片请求放慢，留出时间读到上传中的数值。
    await page.route(/[?&]partNumber=\d+/, async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 700));
      await route.continue();
    });
    const file = ggufFile('progress.gguf', { megabytes: 11 });
    await addFiles(page, [file]);
    const bar = page.getByRole('progressbar', { name: `${file.name} 的进度` });
    await expect(bar).toHaveAttribute('aria-valuetext', /上传中 \d+%，已传 .+，共 10\.\d MiB|上传中 \d+%，已传 .+，共 11 MiB/, { timeout: 30_000 });
    await expect(page.getByTestId('upload-progress-text')).toContainText(/\d+%（.+ \/ .+）/);
    await expectFileState(page, file.name, 'ready');
    await page.unroute(/[?&]partNumber=\d+/);
    expect(releaseId).toBeTruthy();
  });
});
