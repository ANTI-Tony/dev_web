/** 界面操作的公共步骤。 */
import { expect, type Browser, type BrowserContext, type Locator, type Page } from '@playwright/test';
import { Api } from './api';
import { BASE_URL, type Account } from './env';
import type { TestFile } from './files';

const ORIGIN = new URL(BASE_URL).origin;

/** 通过测试身份服务登录；第一次登录时顺带完成注册。 */
export async function signIn(page: Page, who: Account, returnTo = '/explore'): Promise<void> {
  await page.goto(`/login?returnTo=${encodeURIComponent(returnTo)}`);
  await page.getByTestId('login-local').click();
  await page.waitForURL(/\/authorize\?/);
  await page.fill('#sub', who.sub);
  await page.fill('#username', who.handle);
  await page.getByRole('button', { name: '登录' }).click();
  await page.waitForURL((url) => url.origin === ORIGIN);
  if (new URL(page.url()).pathname === '/welcome') {
    await page.fill('#signup-handle', who.handle);
    await page.getByTestId('accept-terms').check();
    await page.getByTestId('signup-form').getByRole('button', { name: '完成注册' }).click();
    await page.waitForURL((url) => url.origin === ORIGIN && url.pathname !== '/welcome');
  }
}

export interface Session {
  context: BrowserContext;
  page: Page;
  api: Api;
}

/** 开一个新的浏览器上下文（相当于另一台设备）并登录。 */
export async function openSession(browser: Browser, who: Account | null, options: Parameters<Browser['newContext']>[0] = {}): Promise<Session> {
  const context = await browser.newContext({ acceptDownloads: true, ...options });
  const page = await context.newPage();
  if (who) await signIn(page, who);
  return { context, page, api: new Api(context.request) };
}

export interface NewRepoInput {
  name: string;
  summary: string;
  task?: string;
  license?: string;
  files?: TestFile[];
}

/** 在 /new 填表创建仓库，停在草稿页。返回仓库地址（/owner/slug）。 */
export async function createRepoViaUi(page: Page, input: NewRepoInput): Promise<string> {
  await page.goto('/new');
  await page.fill('#repo-name', input.name);
  await page.fill('#repo-summary', input.summary);
  await page.selectOption('#repo-task', input.task ?? 'text-generation');
  if (input.license) await page.selectOption('#repo-license', input.license);
  if (input.files?.length) await page.getByTestId('new-file-input').setInputFiles(input.files.map((file) => file.path));
  await page.getByTestId('new-repo-form').getByRole('button', { name: '创建仓库并开始上传' }).click();
  await page.waitForURL(/\/draft$/);
  return new URL(page.url()).pathname.replace(/\/draft$/, '');
}

/** 草稿页里服务端已经记下的文件行。 */
export function fileRow(page: Page, path: string): Locator {
  return page.locator(`[data-testid="file-row"][data-path="${path}"]`);
}

/** 草稿页里正在进行的上传行。 */
export function uploadRow(page: Page, path: string): Locator {
  return page.locator(`[data-testid="upload-row"][data-path="${path}"]`);
}

export async function expectFileState(page: Page, path: string, state: string, timeout = 120_000): Promise<void> {
  await expect(fileRow(page, path)).toHaveAttribute('data-state', state, { timeout });
}

export async function addFiles(page: Page, files: Array<Pick<TestFile, 'path'>>): Promise<void> {
  await page.getByTestId('file-input').setInputFiles(files.map((file) => file.path));
}

export interface CardInput {
  version: string;
  license?: string;
  description?: string;
}

/** 在草稿页填好发布所需的全部内容。 */
export async function fillDraft(page: Page, input: CardInput): Promise<void> {
  await page.fill('#draft-version', input.version);
  await page.selectOption('#draft-license', input.license ?? 'apache-2.0');
  await page.fill('#card-description', input.description ?? '# 测试模型\n\n只用于验收测试。');
  await page.fill('#prov-source', '由测试脚本生成的占位权重。');
  await page.fill('#prov-base', '无');
  await page.fill('#prov-redistribution', '测试脚本的作者即权利人。');
  await page.getByTestId('confirm-redistribution').check();
}

/** 点「发布这个版本」并确认，停在版本页。 */
export async function publishDraft(page: Page): Promise<void> {
  await page.getByRole('button', { name: '发布这个版本' }).click();
  await page.getByRole('dialog').getByRole('button', { name: '确认发布' }).click();
  await page.waitForURL(/\/releases\/[^/]+$/);
}

/** 页面上没有横向滚动条（内容没有撑破视口）。 */
export async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const overflow = await page.evaluate(() => {
    const root = document.scrollingElement ?? document.documentElement;
    return root.scrollWidth - root.clientWidth;
  });
  expect(overflow, '页面出现了横向滚动').toBeLessThanOrEqual(1);
}

/** 收集页面上的脚本错误，测试结束时断言为空。 */
export function collectPageErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() !== 'error') return;
    // 「资源加载失败」的报错本身不带地址，补上才看得出是哪个请求。
    const url = message.location().url;
    errors.push(url && !message.text().includes(url) ? `${message.text()}（${url}）` : message.text());
  });
  return errors;
}
