import { defineConfig } from '@playwright/test';

// 同一轮测试里各个用例文件共用一个后缀：账号和仓库名带上它，重复运行也不会互相撞名。
process.env.E2E_RUN_ID ??= Date.now().toString(36).slice(-6);

// 默认用系统里装的 Chrome；设 E2E_BROWSER_CHANNEL=bundled 改用 Playwright 自带的 Chromium（需要先 npx playwright install chromium）。
const channel = process.env.E2E_BROWSER_CHANNEL ?? 'chrome';

export default defineConfig({
  testDir: './specs',
  outputDir: './test-results/artifacts',
  // 用例共用一个数据库，并且有管理员改配额、下架这类全局操作：按文件顺序逐个执行。
  fullyParallel: false,
  workers: 1,
  forbidOnly: Boolean(process.env.CI),
  retries: 0,
  timeout: 180_000,
  expect: { timeout: 20_000 },
  reporter: [['list'], ['json', { outputFile: 'test-results/results.json' }]],
  use: {
    baseURL: process.env.E2E_BASE_URL ?? 'http://localhost:3210',
    ...(channel === 'bundled' ? {} : { channel }),
    locale: 'zh-CN',
    actionTimeout: 20_000,
    navigationTimeout: 30_000,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
});
