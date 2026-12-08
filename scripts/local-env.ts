/**
 * 本地运行环境：指向 scripts/local-stack.sh 起的 PostgreSQL 和 MinIO，
 * 再起一个只监听本机的测试身份服务，拼出网页进程需要的环境变量。
 * 本地开发（scripts/dev.ts）和端到端测试（tests/e2e/run.ts）共用。
 */
import { spawn, type ChildProcess } from 'node:child_process';
import net from 'node:net';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { S3ObjectStore, createDb, loadConfig } from '@damox/api';
import { migrateUp } from '@damox/api/migrate';
import { LOCAL_S3, resetDatabase, startMockOidc } from '@damox/api/testing';

export const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const WEB_DIR = resolve(REPO_ROOT, 'apps/web');

export interface LocalEnvOptions {
  /** 网页监听的端口。 */
  port: number;
  /** 数据库名：damox_dev 或 damox_e2e。 */
  database: string;
  bucket: string;
  oidcPort: number;
  /** 清空数据库和桶（端到端测试每次都从空的环境开始）。 */
  reset?: boolean;
  extraEnv?: Record<string, string>;
  log?: (line: string) => void;
}

export interface LocalEnv {
  env: Record<string, string>;
  baseUrl: string;
  oidcIssuer: string;
  close(): Promise<void>;
}

function reachable(host: string, port: number): Promise<boolean> {
  return new Promise((done) => {
    const socket = net.connect({ host, port });
    const finish = (ok: boolean) => {
      socket.destroy();
      done(ok);
    };
    socket.setTimeout(1500, () => finish(false));
    socket.once('connect', () => finish(true));
    socket.once('error', () => finish(false));
  });
}

/** 中止未完成的分片上传并删除桶里的全部对象，返回删除的对象数。只用于本地和测试用的桶。 */
export async function emptyBucket(store: S3ObjectStore): Promise<number> {
  let removed = 0;
  for (;;) {
    const { uploads } = await store.listMultipartUploads({ limit: 1000 });
    if (uploads.length === 0) break;
    for (const upload of uploads) await store.abortMultipartUpload(upload.key, upload.uploadId);
  }
  for (;;) {
    const { objects } = await store.listObjects({ limit: 1000 });
    if (objects.length === 0) break;
    for (const object of objects) {
      await store.deleteObject(object.key);
      removed += 1;
    }
  }
  return removed;
}

export async function prepareLocalEnv(options: LocalEnvOptions): Promise<LocalEnv> {
  const log = options.log ?? ((line: string) => process.stdout.write(`${line}\n`));
  const s3 = new URL(LOCAL_S3.S3_ENDPOINT);
  const databaseUrl = `postgres://damox@127.0.0.1:${process.env.DAMOX_PG_PORT ?? '54329'}/${options.database}`;
  const pgPort = Number(new URL(databaseUrl).port);
  if (!(await reachable('127.0.0.1', pgPort)) || !(await reachable(s3.hostname, Number(s3.port)))) {
    throw new Error('本地依赖没有运行。先执行：npm run stack start');
  }

  const baseUrl = `http://localhost:${options.port}`;
  const oidc = await startMockOidc({ port: options.oidcPort });
  const env: Record<string, string> = {
    DAMOX_ENV: 'local',
    PUBLIC_BASE_URL: baseUrl,
    DATABASE_URL: databaseUrl,
    ...LOCAL_S3,
    S3_BUCKET: options.bucket,
    APP_SECRET: 'local-app-secret-not-for-production',
    OIDC_ISSUER: oidc.issuer,
    OIDC_CLIENT_ID: oidc.clientId,
    OIDC_CLIENT_SECRET: oidc.clientSecret,
    OIDC_PROVIDER_ID: 'local',
    OIDC_PROVIDER_NAME: '本地测试账号',
    // 在测试身份服务里用账号标识 admin 登录的人是管理员。
    ADMIN_IDENTITIES: 'local:admin',
    REGISTRATION_OPEN: 'true',
    CRON_SECRET: 'local-cron-secret',
    NEXT_TELEMETRY_DISABLED: '1',
    ...options.extraEnv,
  };

  try {
    const executed = await migrateUp(databaseUrl);
    if (executed.length > 0) log(`数据库迁移：执行了 ${executed.join('、')}`);
    const config = loadConfig({ ...env });
    const store = new S3ObjectStore(config.storage!);
    await store.ensureBucket();
    if (options.reset) {
      const handle = createDb({ connectionString: databaseUrl, max: 2 });
      try {
        await resetDatabase(handle.db);
      } finally {
        await handle.close();
      }
      const removed = await emptyBucket(store);
      log(`已清空数据库 ${options.database} 和桶 ${options.bucket}（删除了 ${removed} 个对象）`);
    }
  } catch (error) {
    await oidc.close();
    throw error;
  }

  return { env, baseUrl, oidcIssuer: oidc.issuer, close: () => oidc.close() };
}

/** 启动网页进程。mode 为 dev 时是开发服务器，start 时运行已经构建好的产物。 */
export function startWeb(mode: 'dev' | 'start', env: Record<string, string>, port: number): ChildProcess {
  return spawn('npx', ['next', mode, '-p', String(port)], {
    cwd: WEB_DIR,
    env: { ...process.env, ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: true,
  });
}

export function runCommand(command: string, args: string[], cwd: string, env: Record<string, string>): Promise<number> {
  return new Promise((done, fail) => {
    const child = spawn(command, args, { cwd, env: { ...process.env, ...env }, stdio: 'inherit' });
    child.once('error', fail);
    child.once('exit', (code) => done(code ?? 1));
  });
}

export async function waitForHealthy(baseUrl: string, timeoutMs = 90_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  let last = '';
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`${baseUrl}/healthz`);
      if (response.ok) return;
      last = `状态 ${response.status}`;
    } catch (error) {
      last = error instanceof Error ? error.message : String(error);
    }
    await new Promise((resolveTimer) => setTimeout(resolveTimer, 500));
  }
  throw new Error(`网页进程没有在 ${Math.round(timeoutMs / 1000)} 秒内就绪：${last}`);
}

/** 结束网页进程及其子进程。 */
export function stopProcess(child: ChildProcess | null): void {
  if (!child || child.pid === undefined || child.exitCode !== null) return;
  try {
    process.kill(-child.pid, 'SIGTERM');
  } catch {
    child.kill('SIGTERM');
  }
}
