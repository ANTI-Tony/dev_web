/**
 * 端到端测试的入口：npm run test:e2e [-- <playwright 参数>]
 *
 * 1. 清空 damox_e2e 数据库和 damox-e2e 桶，执行迁移；
 * 2. 起只监听本机的测试身份服务；
 * 3. 构建网页（设 E2E_SKIP_BUILD=1 跳过）并以生产模式启动；
 * 4. 用系统里的 Chrome 跑 Playwright；
 * 5. 收尾，以测试的退出码退出。
 *
 * 设 E2E_SERVE=1 时只把环境起好并保持运行，方便手工查看；
 * 再加上 E2E_MODE=dev 用开发服务器（改代码即时生效，不需要重新构建）。
 * 需要先起本地依赖：npm run stack start
 */
import { createWriteStream, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { MIB } from '@damox/contracts';
import { REPO_ROOT, WEB_DIR, prepareLocalEnv, runCommand, startWeb, stopProcess, waitForHealthy } from '../../scripts/local-env';

const port = Number(process.env.E2E_PORT ?? 3210);
const mode = process.env.E2E_MODE === 'dev' ? 'dev' : 'start';
const here = resolve(REPO_ROOT, 'tests/e2e');

async function main(): Promise<number> {
  const local = await prepareLocalEnv({
    port,
    database: 'damox_e2e',
    bucket: 'damox-e2e',
    oidcPort: Number(process.env.E2E_OIDC_PORT ?? 4811),
    reset: true,
    extraEnv: {
      // 用 S3 协议允许的最小分片，十几 MiB 的文件就能测到多分片、断点续传。
      UPLOAD_PART_SIZE_BYTES: String(5 * MIB),
      // 测试里登录、建仓库的次数远多于真实用户。
      RATE_AUTH_STARTS_PER_HOUR: '2000',
      RATE_REPO_CREATE_PER_HOUR: '500',
      RATE_REPORTS_PER_HOUR: '200',
      RATE_UPLOAD_CREATE_PER_HOUR: '5000',
      RATE_SIGN_PER_MINUTE: '5000',
      RATE_DOWNLOAD_GRANTS_PER_HOUR: '5000',
      SITE_OPERATOR: '端到端测试',
      CONTACT_EMAIL: 'abuse@example.test',
      ...(process.env.E2E_EXTRA_ENV ? (JSON.parse(process.env.E2E_EXTRA_ENV) as Record<string, string>) : {}),
    },
  });

  let web: ReturnType<typeof startWeb> | null = null;
  try {
    if (mode === 'start' && process.env.E2E_SKIP_BUILD !== '1') {
      const built = await runCommand('npx', ['next', 'build'], WEB_DIR, local.env);
      if (built !== 0) return built;
    }
    mkdirSync(resolve(here, 'test-results'), { recursive: true });
    const serverLog = createWriteStream(resolve(here, 'test-results/server.log'));
    web = startWeb(mode, local.env, port);
    web.stdout?.pipe(serverLog);
    web.stderr?.pipe(serverLog);
    await waitForHealthy(local.baseUrl);

    if (process.env.E2E_SERVE === '1') {
      process.stdout.write(`\n  环境已就绪：${local.baseUrl}（Ctrl+C 结束）\n\n`);
      await new Promise<void>((done) => {
        process.once('SIGINT', done);
        process.once('SIGTERM', done);
      });
      return 0;
    }
    return await runCommand('npx', ['playwright', 'test', ...process.argv.slice(2)], here, {
      ...local.env,
      E2E_BASE_URL: local.baseUrl,
      E2E_OIDC_ISSUER: local.oidcIssuer,
      // 数据库刚清空：可以检查「全站还没有任何仓库」的空状态。
      E2E_FRESH: '1',
    });
  } finally {
    stopProcess(web);
    await local.close();
  }
}

main().then(
  (code) => process.exit(code),
  (error: unknown) => {
    process.stderr.write(`${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`);
    process.exit(1);
  },
);
