/**
 * 平台层面的验收：安全响应头与 Cookie、接口文档（契约文档、文档页和页面上的命令）与错误格式、法律页面、
 * 账号资料／退出／注销，以及命令行下载脚本（用真实的 curl 跑一遍并核对 SHA-256）。
 */
import { execFile } from 'node:child_process';
import { readdirSync, readFileSync, rmSync, truncateSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { expect, test } from '@playwright/test';
import { Api } from '../lib/api';
import { collectPageErrors, expectNoHorizontalOverflow, openSession, signIn, type Session } from '../lib/app';
import { API_URL, BASE_URL, account, unique } from '../lib/env';
import { MIB, ggufFile, scratchDir, sha256OfFile, textFile } from '../lib/files';

const run = promisify(execFile);
const owner = account('pf-owner');
const repoName = unique('Cli-Model');
const slug = repoName.toLowerCase();
const repoPath = `/${owner.handle}/${slug}`;

test.describe.configure({ mode: 'serial' });

test.describe('平台', () => {
  let o: Session;
  const weights = ggufFile('cli-model.gguf', { megabytes: 6 });
  const config = textFile('config.json', '{"architecture":"tiny"}\n');
  const nested = textFile('LICENSE', 'Apache License 2.0（测试用占位文本）\n');

  test.beforeAll(async ({ browser }) => {
    o = await openSession(browser, owner);
    await o.api.publishRepo({
      name: repoName,
      summary: '命令行下载用例',
      version: 'v1.0.0',
      files: [
        { path: weights.name, bytes: weights.bytes },
        { path: 'configs/config.json', bytes: config.bytes },
        { path: nested.name, bytes: nested.bytes },
      ],
    });
  });

  test.afterAll(async () => {
    await o?.context.close();
  });

  test('健康检查、站点信息与接口文档', async ({ request }) => {
    const health = await request.get('/healthz');
    expect(health.status()).toBe(200);
    expect(await health.json()).toMatchObject({ status: 'ok', database: 'ok', storage: 'configured' });

    const meta = await (await request.get(`${API_URL}/meta`)).json();
    expect(meta.features).toMatchObject({ storageConfigured: true });
    expect(meta.limits.maxFilesPerRelease).toBeGreaterThan(0);

    const openapi = await (await request.get(`${API_URL}/openapi.json`)).json();
    expect(openapi.openapi).toMatch(/^3\.1/);
    const operations = Object.values(openapi.paths as Record<string, Record<string, unknown>>).flatMap((item) => Object.keys(item));
    expect(operations.length).toBe(51);
    expect(openapi.paths['/releases/{id}/files/{fileId}/content']).toBeTruthy();

    // 浏览器有时不看页面里声明的图标，直接来取 /favicon.ico（站内跳转的一瞬间、Safari 的收藏夹）：得有这个文件。
    const favicon = await request.get('/favicon.ico');
    expect(favicon.status()).toBe(200);
    expect(favicon.headers()['content-type']).toMatch(/^image\//);
    expect((await favicon.body()).subarray(0, 4)).toEqual(Buffer.from([0, 0, 1, 0]));

    // 站标的另外两种图标也取得到，页面里三种都声明了。
    const icon = await request.get('/icon.svg');
    expect(icon.status()).toBe(200);
    expect(icon.headers()['content-type']).toMatch(/^image\/svg\+xml/);
    expect(await icon.text()).toMatch(/^<svg [^>]*viewBox="0 0 640 640">\s*<rect [^>]*fill="#fff"\/>\s*<path /);
    const apple = await request.get('/apple-icon.png');
    expect(apple.status()).toBe(200);
    expect(apple.headers()['content-type']).toBe('image/png');
    const head = await (await request.get('/explore')).text();
    expect(head).toMatch(/<link rel="icon" href="\/favicon\.ico[^"]*"/);
    expect(head).toMatch(/<link rel="icon" href="\/icon\.svg[^"]*"/);
    expect(head).toMatch(/<link rel="apple-touch-icon" href="\/apple-icon\.png[^"]*"/);
    // 页头的站标就是图标里的那个图形（同一条路径）。
    const drawn = /<path [^>]*d="([^"]+)"/.exec(await icon.text())?.[1];
    expect(drawn?.length).toBeGreaterThan(1000);
    expect(head).toContain(`d="${drawn}"`);
  });

  test('安全响应头：页面与接口都带上，脚本只允许带一次性标记的', async ({ request }) => {
    const pages = [await request.get('/explore'), await request.get(repoPath), await request.get('/login')];
    const nonces = new Set<string>();
    for (const response of pages) {
      const headers = response.headers();
      expect(headers['x-content-type-options']).toBe('nosniff');
      expect(headers['x-frame-options']).toBe('DENY');
      expect(headers['referrer-policy']).toBe('strict-origin-when-cross-origin');
      expect(headers['cross-origin-opener-policy']).toBe('same-origin');
      expect(headers['permissions-policy']).toContain('camera=()');
      const csp = headers['content-security-policy'] ?? '';
      for (const directive of ["default-src 'self'", "object-src 'none'", "frame-ancestors 'none'", "base-uri 'self'", "form-action 'self'"]) {
        expect(csp, directive).toContain(directive);
      }
      expect(csp).not.toContain("'unsafe-inline'");
      expect(csp).not.toContain("'unsafe-eval'");
      const nonce = csp.match(/'nonce-([^']+)'/)?.[1];
      expect(nonce, '每次响应一个新的标记').toBeTruthy();
      nonces.add(nonce!);
      // 页面里的内联脚本都带着这个标记。
      const html = await response.text();
      const inline = [...html.matchAll(/<script(?![^>]*\ssrc=)([^>]*)>/g)].map((match) => match[1] ?? '');
      for (const attributes of inline) expect(attributes, '内联脚本必须带 nonce').toContain(`nonce="${nonce}"`);
      // 带登录状态的页面不进共享缓存。
      expect(headers['cache-control']).toMatch(/private|no-store/);
    }
    expect(nonces.size).toBe(pages.length);

    const api = await request.get(`${API_URL}/repos`);
    expect(api.headers()['x-content-type-options']).toBe('nosniff');
    expect(api.headers()['x-request-id']).toMatch(/^req_/);
  });

  test('会话 Cookie 只有服务端能读，登录回调校验 state', async ({ browser }) => {
    const context = await browser.newContext();
    const page = await context.newPage();
    const user = account('pf-cookie');
    await signIn(page, user);
    const cookies = await context.cookies(BASE_URL);
    const session = cookies.find((cookie) => cookie.name.endsWith('damox_session'));
    expect(session, '登录后有会话 Cookie').toBeTruthy();
    expect(session!.httpOnly).toBe(true);
    expect(session!.sameSite).toBe('Lax');
    expect(session!.path).toBe('/');
    // 页面脚本读不到它。
    expect(await page.evaluate(() => document.cookie)).not.toContain('damox_session');
    // 值是不透明的随机串，不含用户信息。
    expect(session!.value).not.toContain(user.handle);
    expect(session!.value.length).toBeGreaterThanOrEqual(32);

    // 伪造的回调（没有对应的 state）不会建立会话。
    const forged = await context.request.get(`${API_URL}/auth/callback/local?code=forged&state=forged`, { maxRedirects: 0 });
    expect([302, 400, 422]).toContain(forged.status());
    if (forged.status() === 302) expect(forged.headers().location).toMatch(/\/login\?.*error=/);
    await context.close();
  });

  test('接口的错误格式统一：编码、说明、请求编号，校验错误指出字段', async () => {
    const missing = await o.api.failure('GET', '/no-such-endpoint');
    expect(missing.status).toBe(404);
    expect(missing.body?.error.requestId).toMatch(/^req_/);

    const invalid = await o.api.failure('POST', '/repos', { body: { name: 'x'.repeat(101), summary: 'y'.repeat(201), task: 'nonsense' } });
    expect(invalid.status).toBe(422);
    expect(invalid.body?.error.code).toBeTruthy();
    const paths = (invalid.body?.error.issues ?? []).map((issue) => issue.path);
    expect(paths.sort(), JSON.stringify(invalid.body)).toEqual(['name', 'summary', 'task']);
    // 说明是中文的，能直接展示给用户。
    for (const issue of invalid.body?.error.issues ?? []) expect(issue.message).toMatch(/[\u4e00-\u9fff]/);
    // 仓库名的规则（字符集、保留字）由服务端判断并用中文说明。
    const badName = await o.api.failure('POST', '/repos', { body: { name: 'bad name!', summary: '名字不合规', task: 'other' } });
    expect(badName.status).toBe(422);
    expect(badName.message).toMatch(/仓库名|字母|字符/);

    // 保留字和已占用的名字。
    expect((await o.api.failure('POST', '/repos', { body: { name: slug, summary: '重名', task: 'other' } })).status).toBe(409);
    const stale = await o.api.failure('PATCH', `/repos/${(await o.api.getRepo(owner.handle, slug)).id}`, { body: { summary: '没带版本戳' } });
    expect(stale.code).toBe('precondition_required');
  });

  test('搜索引擎：不开放收录的环境整站屏蔽；开放收录时只放出公开内容', async ({ request }) => {
    const robots = await (await request.get('/robots.txt')).text();
    const sitemap = await (await request.get('/sitemap.xml')).text();
    const html = await (await request.get(repoPath)).text();
    expect(html).toContain(`<link rel="canonical" href="${BASE_URL}${repoPath}"`);
    expect(sitemap).not.toContain('/draft');
    expect(sitemap).not.toContain('/admin');

    // 是否开放收录由部署时的 SITE_INDEXABLE 决定；两种情况都要自洽。
    const indexable = !/^Disallow: \/\s*$/m.test(robots);
    if (!indexable) {
      expect(sitemap).not.toContain('<loc>');
      expect(html).toMatch(/<meta name="robots" content="noindex/);
    } else {
      expect(robots).toContain('Sitemap:');
      for (const path of ['/api/', '/admin', '/settings', '/new']) expect(robots).toContain(`Disallow: ${path}`);
      expect(sitemap).toContain(`${repoPath}</loc>`);
      expect(sitemap).toContain('/explore</loc>');
      expect(html).toMatch(/<meta name="robots" content="index, follow/);
      // 登录、草稿、管理这些页面即使开放收录也不让收录。
      for (const path of ['/login', '/new', '/admin']) {
        expect(await (await request.get(path)).text(), path).toMatch(/<meta name="robots" content="noindex/);
      }
    }
  });

  test('法律页面：条款、隐私说明、许可证说明写明运营者、联系方式和保留期限', async ({ page }) => {
    await page.goto('/terms');
    await expect(page.getByRole('heading', { level: 1 })).toContainText('服务条款');
    await expect(page.locator('main')).toContainText('端到端测试');
    await expect(page.locator('main')).toContainText('abuse@example.test');
    await page.goto('/privacy');
    await expect(page.getByRole('heading', { level: 1 })).toContainText('隐私');
    await expect(page.locator('main')).toContainText('端到端测试');
    await expect(page.locator('main')).toContainText(/\d+ 天/);
    await page.goto('/licenses');
    await expect(page.getByRole('heading', { level: 1 })).toContainText('许可证');
    for (const id of ['Apache-2.0', 'MIT', 'CC-BY-NC-4.0']) await expect(page.locator('main')).toContainText(id);
    // 每个页面的页脚都能找到这些入口和举报渠道。
    const footer = page.getByRole('contentinfo');
    for (const name of ['服务条款', '隐私说明', '许可证说明', '举报内容']) await expect(footer.getByRole('link', { name })).toBeVisible();
  });

  test('命令行下载：脚本用 curl 拿到全部文件并核对 SHA-256，重跑时跳过已下载的', async () => {
    const page = o.page;
    await page.goto(`${repoPath}/releases/v1.0.0`);
    await page.getByTestId('cli-download').locator('summary').click();
    const script = await page.getByTestId('cli-script').innerText();
    expect(script).toContain('#!/bin/sh');
    expect(script).toContain(`${API_URL}/releases/`);
    expect(script).toContain(weights.sha256);

    // 保存目录和建议的脚本文件名用的是地址里的名字（全小写），不是带大写的显示名。
    expect(script).toContain(`默认保存到 ./${slug}-v1.0.0`);
    await expect(page.getByTestId('cli-download')).toContainText(`sh download-${slug}-v1.0.0.sh`);

    const dir = scratchDir();
    const file = join(dir, 'download.sh');
    writeFileSync(file, script);
    const first = await run('sh', [file], { cwd: dir, timeout: 120_000 });
    const target = join(dir, `${slug}-v1.0.0`);
    expect(readdirSync(dir).sort(), '只多出一个保存目录，名字与地址里的一致').toEqual([`${slug}-v1.0.0`, 'download.sh'].sort());
    expect(await sha256OfFile(join(target, weights.name))).toBe(weights.sha256);
    expect(await sha256OfFile(join(target, 'configs/config.json'))).toBe(config.sha256);
    expect(await sha256OfFile(join(target, 'LICENSE'))).toBe(nested.sha256);
    expect(first.stdout + first.stderr).toMatch(/OK|成功|通过/);

    // 再跑一次：大小已经对得上的文件不重新下载，校验仍然通过。
    const again = await run('sh', [file], { cwd: dir, timeout: 120_000 });
    expect(again.stdout + again.stderr).toContain('已存在');

    // 本地文件被改动后，脚本以非零状态退出并指出是哪个文件。
    const damaged = readFileSync(join(target, 'configs/config.json'));
    damaged[0] = damaged[0]! ^ 0xff;
    writeFileSync(join(target, 'configs/config.json'), damaged);
    const failed = await run('sh', [file], { cwd: dir, timeout: 120_000 }).then(
      () => null,
      (error: { code?: number; stdout?: string; stderr?: string }) => error,
    );
    expect(failed, '校验不通过时脚本应当失败').not.toBeNull();
    expect(`${failed!.stdout}${failed!.stderr}`).toContain('configs/config.json');

    // 直接下载地址支持断点续传（Range）。
    const release = await o.api.getRelease((await o.api.getRepo(owner.handle, slug)).latestReleaseId!);
    const entry = release.manifest!.files.find((item) => item.path === weights.name)!;
    const ranged = await run('curl', ['-sS', '-L', '-o', '/dev/null', '-w', '%{http_code} %{size_download}', '-r', '100-199', `${API_URL}/releases/${release.id}/files/${entry.id}/content`]);
    expect(ranged.stdout.trim()).toBe('206 100');
  });

  test('接口文档：契约文档能直接读；文档页的目录和链接都通；页面上的命令对着真实服务跑通', async ({ browser, request }) => {
    // 契约文档带着字符集、排好了版：在浏览器里直接打开，中文不是乱码，也不是挤成一行。
    const raw = await request.get(`${API_URL}/openapi.json`);
    expect(raw.headers()['content-type']).toBe('application/json; charset=utf-8');
    const text = await raw.text();
    expect(text).toContain('\n  "openapi": "3.1.0"');
    const openapi = JSON.parse(text) as { paths: Record<string, Record<string, unknown>>; components: { schemas: Record<string, unknown> } };
    const operationCount = Object.values(openapi.paths).flatMap((item) => Object.keys(item)).length;
    const schemaCount = Object.keys(openapi.components.schemas).length;
    // 其他接口的响应同样写明了编码。
    expect((await request.get(`${API_URL}/meta`)).headers()['content-type']).toBe('application/json; charset=utf-8');
    expect((await request.get(`${API_URL}/repos/nobody/nothing`)).headers()['content-type']).toBe('application/json; charset=utf-8');

    const shortcut = await request.get('/docs', { maxRedirects: 0 });
    expect([307, 308]).toContain(shortcut.status());
    expect(shortcut.headers().location).toBe('/docs/api');

    const desktop = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const phone = await browser.newContext({ viewport: { width: 390, height: 844 } });
    try {
      const page = await desktop.newPage();
      const errors = collectPageErrors(page);
      // 从页脚进入。
      await page.goto('/');
      await page.getByRole('contentinfo').getByRole('link', { name: 'API 文档' }).click();
      await expect(page).toHaveURL(`${BASE_URL}/docs/api`);
      await expect(page.getByRole('heading', { level: 1, name: 'API 文档' })).toBeVisible();
      await expect(page.getByTestId('endpoint')).toHaveCount(operationCount);
      await expect(page.getByTestId('schema')).toHaveCount(schemaCount);
      await expect(page.getByTestId('openapi-link')).toHaveAttribute('href', '/api/v1/openapi.json');
      // 写出来的基础地址就是这个站点自己的。
      await expect(page.getByLabel('基础地址', { exact: true })).toHaveText(API_URL);

      // 页面内的链接（目录、类型、错误码）都指向存在的位置，锚点没有重名。
      const anchors = await page.evaluate(() => {
        const ids = [...document.querySelectorAll('[id]')].map((element) => element.id);
        const targets = [...document.querySelectorAll('a[href^="#"]')].map((link) => decodeURIComponent(link.getAttribute('href')!.slice(1)));
        return { duplicated: ids.filter((id, index) => ids.indexOf(id) !== index), dangling: targets.filter((id) => !document.getElementById(id)), links: targets.length };
      });
      expect(anchors.links).toBeGreaterThan(operationCount + schemaCount);
      expect(anchors.dangling).toEqual([]);
      expect(anchors.duplicated).toEqual([]);

      // 数据结构下面「作为请求体 / 作为响应体」那一行里并排的接口链接：两个链接之间要有真正的空格，每个链接是一整块。
      // 相邻的两个链接之间如果什么都没有，Safari 不会在那里换行（Chromium 会），这一行就会把整个页面撑宽。
      // 自动化测试只跑 Chromium，量不出 Safari 里的宽度，所以在这里核对结构。
      const usage = await page.locator('.doc-usage a').evaluateAll((links) => ({
        count: links.length,
        glued: links.filter((link) => !(link.nextSibling?.nodeType === Node.TEXT_NODE && /^\s/.test(link.nextSibling.textContent ?? ''))).length,
        loose: links.filter((link) => getComputedStyle(link).display !== 'inline-block' || getComputedStyle(link).whiteSpace === 'nowrap').length,
      }));
      expect(usage.count).toBeGreaterThan(30);
      expect(usage.glued, '有链接后面没有空格').toBe(0);
      expect(usage.loose, '有链接不是整块排版，或者不许换行').toBe(0);

      // 目录：点一下就到对应的位置，而且标题没有被吸顶的顶栏挡住。
      const visibleBelowHeader = async (selector: string) => {
        await expect(page.locator(selector)).toBeInViewport();
        const [top, headerBottom] = await Promise.all([
          page.locator(selector).evaluate((element) => element.getBoundingClientRect().top),
          page.getByRole('banner').evaluate((element) => element.getBoundingClientRect().bottom),
        ]);
        expect(top, `${selector} 被顶栏挡住了`).toBeGreaterThanOrEqual(headerBottom);
      };
      await page.getByTestId('docs-toc').getByRole('link', { name: /^上传/ }).click();
      await expect(page).toHaveURL(/#tag-uploads$/);
      await visibleBelowHeader('#tag-uploads');
      // 目录跟着页面走，滚到后面也还在。
      await expect(page.getByTestId('docs-toc')).toBeInViewport();
      // 类型里的链接跳到对应的数据结构。
      await page.locator('#op-getRepo').getByRole('link', { name: 'RepoDetail' }).click();
      await expect(page).toHaveURL(/#schema-RepoDetail$/);
      await visibleBelowHeader('#schema-RepoDetail');
      await expectNoHorizontalOverflow(page);

      // 直接打开（服务端渲染出来的页面）也没有被内容安全策略拦下的东西；内层的字段按层级缩进。
      await page.goto('/docs/api#schema-Error');
      await page.reload(); // 只换了 # 后面的部分不会重新加载，这里要的是一次完整的加载
      await visibleBelowHeader('#schema-Error');
      const indent = await page.locator('#schema-Error tbody th').evaluateAll((cells) =>
        cells.map((cell) => ({ name: cell.querySelector('code')?.textContent ?? '', left: parseFloat(getComputedStyle(cell).paddingLeft) })),
      );
      const leftOf = (name: string) => indent.find((cell) => cell.name === name)?.left ?? Number.NaN;
      expect(leftOf('error.code')).toBeGreaterThan(leftOf('error'));
      expect(leftOf('error.issues[].path')).toBeGreaterThan(leftOf('error.code'));

      // 手机宽度：不出现横向滚动，目录收在一个可以展开的块里。
      const small = await phone.newPage();
      const smallErrors = collectPageErrors(small);
      await small.goto('/docs/api');
      await expectNoHorizontalOverflow(small);
      await expect(small.getByTestId('docs-toc')).toBeHidden();
      await small.getByTestId('docs-toc-mobile').locator('summary').click();
      await small.getByTestId('docs-toc-mobile').getByRole('link', { name: '数据结构' }).click();
      await expect(small).toHaveURL(/#schemas$/);
      await expect(small.locator('#schemas')).toBeInViewport();
      await small.goto('/docs/api#op-listRepos');
      await expect(small.locator('#op-listRepos')).toBeInViewport();
      await expectNoHorizontalOverflow(small);

      // 「快速上手」的第一条命令，原样对着这个站点运行。
      const dir = scratchDir();
      const base = (await page.getByLabel('设置基础地址的命令', { exact: true }).textContent())!;
      expect(base).toBe(`BASE=${API_URL}`);
      const search = (await page.getByLabel('搜索仓库的命令', { exact: true }).textContent())!;
      const found = JSON.parse((await run('sh', ['-c', `${base}\n${search}`], { cwd: dir, timeout: 60_000 })).stdout) as { items: unknown[]; nextCursor: string | null };
      expect(Array.isArray(found.items)).toBe(true);
      expect(found.items.length).toBeLessThanOrEqual(5);

      // 「下载整个版本」的命令：只把示例里的用户名和仓库名换成真的，其余一个字不改。
      const shown = (await page.getByTestId('docs-script').textContent())!;
      expect(shown).toContain(`BASE=${API_URL}\n`);
      const script = shown.replace(/^OWNER=.*$/m, `OWNER=${owner.handle}`).replace(/^REPO=.*$/m, `REPO=${slug}`);
      expect(script).not.toBe(shown);
      const sh = () => run('sh', ['-c', script], { cwd: dir, timeout: 120_000 });
      const paths = [weights.name, 'configs/config.json', 'LICENSE'];
      const first = await sh();
      expect(readdirSync(dir).sort(), '清单里的文件原样落在当前目录').toEqual(['LICENSE', 'configs', weights.name].sort());
      expect(await sha256OfFile(join(dir, weights.name))).toBe(weights.sha256);
      expect(await sha256OfFile(join(dir, 'configs/config.json'))).toBe(config.sha256);
      expect(await sha256OfFile(join(dir, 'LICENSE'))).toBe(nested.sha256);
      for (const path of paths) expect(first.stdout).toContain(`./${path}: OK`);

      // 再运行一遍：都已经核对无误，不会再去下载。
      const again = await sh();
      for (const path of paths) expect(again.stdout).toContain(`./${path}: OK`);
      expect(again.stderr, '没有发起新的下载').not.toMatch(/% Total|Resuming transfer/);

      // 中断过的下载：把权重截到只剩 1 MiB，再运行会从断点接着传，结果和清单一致。
      truncateSync(join(dir, weights.name), MIB);
      const resumed = await sh();
      expect(resumed.stderr).toContain(`Resuming transfer from byte position ${MIB}`);
      expect(await sha256OfFile(join(dir, weights.name))).toBe(weights.sha256);

      // 本地文件坏了：最后的核对指出是哪个文件，整段命令以非零状态结束；删掉它再运行就恢复。
      const damaged = readFileSync(join(dir, 'configs/config.json'));
      damaged[0] = damaged[0]! ^ 0xff;
      writeFileSync(join(dir, 'configs/config.json'), damaged);
      const failed = await sh().then(
        () => null,
        (error: { code?: number; stdout?: string; stderr?: string }) => error,
      );
      expect(failed, '有文件对不上时应当以非零状态结束').not.toBeNull();
      expect(failed!.stdout).toContain('./configs/config.json: FAILED');
      expect(failed!.stdout).toContain(`./${weights.name}: OK`);
      rmSync(join(dir, 'configs/config.json'));
      const recovered = await sh();
      expect(recovered.stdout).toContain('./configs/config.json: OK');
      expect(await sha256OfFile(join(dir, 'configs/config.json'))).toBe(config.sha256);

      // 名字写错（仓库不存在）：说明原因，什么也不下载，以非零状态结束；不会出现让人看不懂的 jq 报错。
      const emptyDir = scratchDir();
      const missingRepo = unique('no-such-repo').toLowerCase();
      const missing = await run('sh', ['-c', shown.replace(/^OWNER=.*$/m, `OWNER=${owner.handle}`).replace(/^REPO=.*$/m, `REPO=${missingRepo}`)], { cwd: emptyDir, timeout: 60_000 }).then(
        () => null,
        (error: { code?: number; stdout?: string; stderr?: string }) => error,
      );
      expect(missing, '读不到版本时应当以非零状态结束').not.toBeNull();
      expect(missing!.stderr).toContain(`没有读到 ${owner.handle}/${missingRepo} 的已发布版本`);
      expect(missing!.stderr).toContain('404');
      expect(missing!.stderr).not.toContain('parse error');
      expect(readdirSync(emptyDir)).toEqual([]);

      expect(errors).toEqual([]);
      expect(smallErrors).toEqual([]);
    } finally {
      await desktop.close();
      await phone.close();
    }
  });

  test('下载地址是短期签名：有效期就是配置值，下架后旧地址最多残留这么久', async () => {
    const meta = await o.api.call<{ limits: { downloadUrlTtlSeconds: number } }>('GET', '/meta');
    const ttl = meta.limits.downloadUrlTtlSeconds;
    expect(ttl).toBeGreaterThan(0);
    expect(ttl, '签名地址的有效期不超过 15 分钟').toBeLessThanOrEqual(900);

    const release = await o.api.getRelease((await o.api.getRepo(owner.handle, slug)).latestReleaseId!);
    const entry = release.manifest!.files.find((item) => item.path === weights.name)!;
    const grant = await o.api.call<{ url: string; expiresAt: string; sha256: string; sizeBytes: number }>('GET', `/releases/${release.id}/files/${entry.id}/download`);
    const signed = new URL(grant.url);
    expect(signed.searchParams.get('X-Amz-Expires')).toBe(String(ttl));
    expect(signed.searchParams.get('X-Amz-SignedHeaders')).toBe('host');
    const remaining = (Date.parse(grant.expiresAt) - Date.now()) / 1000;
    expect(remaining).toBeGreaterThan(ttl - 60);
    expect(remaining).toBeLessThanOrEqual(ttl + 5);
    expect(grant.sha256).toBe(weights.sha256);
    expect(grant.sizeBytes).toBe(weights.sizeBytes);

    // 直接下载的入口跳到同样短期的地址；产品里的链接始终指向站内，不把签名地址写进页面。
    const redirect = await o.api.raw('GET', `/releases/${release.id}/files/${entry.id}/content`);
    expect(redirect.status()).toBe(302);
    expect(new URL(redirect.headers().location!).searchParams.get('X-Amz-Expires')).toBe(String(ttl));
    const html = await (await o.context.request.get(`${BASE_URL}${repoPath}/releases/v1.0.0`)).text();
    expect(html).toContain(weights.name);
    expect(html).not.toContain('X-Amz-Signature');

    // 签名被改动的地址，存储直接拒绝。
    signed.searchParams.set('X-Amz-Signature', '0'.repeat(64));
    expect((await fetch(signed)).status).toBe(403);
  });

  test('个人资料：修改后出现在个人主页；退出登录后会话失效', async ({ browser }) => {
    const user = account('pf-profile');
    const session = await openSession(browser, user);
    const page = session.page;
    try {
      await page.goto('/settings');
      await page.fill('#account-name', '资料 用例');
      await page.fill('#account-bio', '只在验收测试里出现的简介。');
      await page.getByRole('button', { name: '保存', exact: false }).first().click();
      await expect(page.getByText('个人资料已保存。')).toBeVisible();
      await page.goto(`/u/${user.handle}`);
      await expect(page.locator('main')).toContainText('资料 用例');
      await expect(page.locator('main')).toContainText('只在验收测试里出现的简介。');

      await page.getByRole('button', { name: new RegExp(`账号菜单（${user.handle}）`) }).click();
      await page.getByRole('button', { name: '退出登录' }).click();
      await expect(page.getByRole('link', { name: '登录' })).toBeVisible();
      expect((await session.api.failure('GET', '/me')).status).toBe(401);
      await page.goto('/settings');
      await expect(page.getByRole('heading', { name: '需要先登录' })).toBeVisible();
    } finally {
      await session.context.close();
    }
  });

  test('注销账号：名下的仓库、收藏和登录绑定一并清除', async ({ browser }) => {
    const user = account('pf-leaver');
    const session = await openSession(browser, user);
    const page = session.page;
    try {
      const file = ggufFile('leaver.gguf', { label: 'leaver-xx' });
      const published = await session.api.publishRepo({ name: unique('Leaving'), summary: '注销用例', files: [{ path: file.name, bytes: file.bytes }] });
      const mine = `/${user.handle}/${published.repo.slug}`;
      const target = await o.api.getRepo(owner.handle, slug);
      await session.api.call('PUT', `/repos/${target.id}/star`);
      expect((await o.api.getRepo(owner.handle, slug)).starCount).toBe(1);
      const fileId = published.release.manifest!.files[0]!.id;

      await page.goto('/settings');
      await page.getByRole('button', { name: '删除我的账号' }).click();
      const dialog = page.getByRole('dialog');
      await expect(dialog.getByRole('button', { name: '永久删除账号' })).toBeDisabled();
      await dialog.getByLabel(`输入你的用户名 ${user.handle} 以确认`).fill(user.handle);
      await dialog.getByRole('button', { name: '永久删除账号' }).click();
      await expect(page).toHaveURL(/\/explore/);
      await expect(page.getByRole('link', { name: '登录' })).toBeVisible();

      // 仓库、个人主页、下载都没有了；别人仓库上的星标数随之减少。
      // 发布过的仓库留下「已被发布者删除」的说明（而不是装作从未存在），地址不会被别人接手。
      const anonymousContext = await browser.newContext();
      const anonymous = new Api(anonymousContext.request);
      const gone = await anonymous.failure('GET', `/repos/${user.handle}/${published.repo.slug}`);
      expect(gone.status).toBe(410);
      expect(gone.code).toBe('repo_removed');
      expect((await anonymous.failure('GET', `/users/${user.handle}`)).status).toBe(404);
      expect([404, 410]).toContain((await anonymous.failure('GET', `/releases/${published.release.id}/files/${fileId}/download`)).status);
      expect([404, 410]).toContain((await anonymous.raw('GET', `/releases/${published.release.id}/files/${fileId}/content`)).status());
      const listed = await anonymous.call<{ items: Array<{ slug: string }> }>('GET', `/repos?q=${encodeURIComponent(published.repo.slug)}`);
      expect(listed.items.map((item) => item.slug)).not.toContain(published.repo.slug);
      await anonymousContext.close();

      await page.goto(mine);
      await expect(page.getByRole('heading', { name: '这个仓库已被发布者删除' })).toBeVisible();
      await expect(page).toHaveTitle(/这个仓库已被发布者删除/);
      expect((await page.goto(`/u/${user.handle}`))?.status()).toBe(404);
      expect((await o.api.getRepo(owner.handle, slug)).starCount).toBe(0);
      expect((await session.api.failure('GET', '/me')).status).toBe(401);

      // 同一个外部身份再登录，得到的是一个全新的账号（需要重新注册）；原来的用户名保留，不能被人再次注册后冒充。
      await page.goto('/login');
      await page.getByTestId('login-local').click();
      await page.fill('#sub', user.sub);
      await page.getByRole('button', { name: '登录' }).click();
      await expect(page).toHaveURL(/\/welcome/);
      await page.fill('#signup-handle', user.handle);
      await page.getByTestId('accept-terms').check();
      await page.getByTestId('signup-form').getByRole('button', { name: '完成注册' }).click();
      await expect(page.getByTestId('signup-form')).toContainText('这个用户名已经被使用');
      await expect(page).toHaveURL(/\/welcome/);
    } finally {
      await session.context.close();
    }
  });
});
