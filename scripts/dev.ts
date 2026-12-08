/**
 * 本地开发：npm run dev
 *
 * 需要先起本地依赖（npm run stack start）。这个脚本会执行数据库迁移、建桶、
 * 起一个只监听本机的测试身份服务，然后启动网页的开发服务器（API 与异步任务都在同一个进程里）。
 *
 * 登录：点「本地测试账号」，填任意账号标识即可；用 admin 登录的是管理员。
 */
import { prepareLocalEnv, startWeb, stopProcess, waitForHealthy } from './local-env';

const port = Number(process.env.PORT ?? 3000);

async function main(): Promise<void> {
  const local = await prepareLocalEnv({
    port,
    database: process.env.DAMOX_DEV_DATABASE ?? 'damox_dev',
    bucket: 'damox-dev',
    oidcPort: Number(process.env.DAMOX_OIDC_PORT ?? 4810),
  });
  const web = startWeb('dev', local.env, port);
  web.stdout?.pipe(process.stdout);
  web.stderr?.pipe(process.stderr);
  const shutdown = () => {
    stopProcess(web);
    void local.close().finally(() => process.exit(0));
  };
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
  web.once('exit', (code) => {
    void local.close().finally(() => process.exit(code ?? 0));
  });
  await waitForHealthy(local.baseUrl);
  process.stdout.write(`\n  网页        ${local.baseUrl}\n  接口文档    ${local.baseUrl}/api/v1/openapi.json\n  测试登录    点「本地测试账号」，账号标识随便填；admin 是管理员\n\n`);
}

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exit(1);
});
