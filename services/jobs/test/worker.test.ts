/**
 * 常驻 worker 进程：真的启动一个进程，看它处理上传、提供健康检查，并在收到 SIGTERM 后正常退出。
 *
 * 设置 WORKER_IMAGE=<镜像名> 时，被测的 worker 换成用这个镜像启动的容器，其余步骤和断言不变。
 * 持续集成用它检查 services/jobs/Dockerfile 构建出来的镜像确实能工作：
 *   docker build -f services/jobs/Dockerfile -t damox-jobs:ci .
 *   cd services/jobs && WORKER_IMAGE=damox-jobs:ci node ../../scripts/run-tests.mjs test/worker.test.ts
 * 容器用宿主机网络去连本机的数据库和对象存储，所以这种方式只在 Linux 上可用。
 */
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createServer } from 'node:net';
import { dirname, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import type { AppContext } from '@damox/api';
import { createRepoWithDraft, createUser, resetDatabase, sha256Of, testClient, testEnv, uploadBytes } from '@damox/api/testing';
import type { ReleaseDetail } from '@damox/contracts';
import { buildGguf } from '../src/inspect/testing';
import { createHarness, emptyPrefix, type Harness } from './helpers';

let h: Harness;
let ctx: AppContext;

before(async () => {
  h = await createHarness();
  ctx = h.ctx;
  await emptyPrefix(h.realStore, h.prefix);
  await resetDatabase(ctx.db);
});
after(async () => h.close());

async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  await new Promise<void>((done) => server.close(() => done()));
  return port;
}

test('worker 进程：处理校验任务、提供健康检查、收到 SIGTERM 后正常退出', async () => {
  const port = await freePort();
  const jobsDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const workerEnv: Record<string, string | undefined> = {
    ...testEnv({ S3_KEY_PREFIX: h.prefix.replace(/\/$/, '') }),
    WORKER_POLL_MS: '200',
    WORKER_IDLE_MAX_MS: '400',
    WORKER_CONCURRENCY: '2',
    PORT: String(port),
    HOST: '127.0.0.1',
    LOG_LEVEL: 'info',
  };
  const image = process.env.WORKER_IMAGE;
  const container = `damox-worker-test-${process.pid}`;
  const child = image
    ? // 容器只拿到这里列出的变量；docker 会把收到的 SIGTERM 转给容器里的进程。
      spawn(
        'docker',
        [
          'run',
          '--rm',
          '--network',
          'host',
          '--name',
          container,
          ...Object.entries(workerEnv).flatMap(([name, value]) => (value === undefined ? [] : ['-e', `${name}=${value}`])),
          image,
        ],
        { stdio: ['ignore', 'pipe', 'pipe'] },
      )
    : spawn(process.execPath, ['--import', 'tsx', 'src/worker.ts'], {
        cwd: jobsDir,
        env: { ...process.env, ...workerEnv } as NodeJS.ProcessEnv,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
  // 容器要先启动再加载代码，比直接起进程慢，多等一会儿。
  const attempts = image ? 450 : 100;
  let output = '';
  child.stdout.on('data', (chunk: Buffer) => (output += chunk.toString('utf8')));
  child.stderr.on('data', (chunk: Buffer) => (output += chunk.toString('utf8')));
  const exited = new Promise<number | null>((done) => child.on('exit', (code) => done(code)));

  try {
    const alice = await createUser(ctx, 'alice');
    const a = testClient(ctx).as(alice.cookie);
    const { release } = await createRepoWithDraft(a, { name: 'weights' });
    const bytes = buildGguf({ name: 'Worker Process' });
    await uploadBytes(a, release.id, 'model.gguf', bytes);

    let state = '';
    let sha256: string | null = null;
    for (let i = 0; i < attempts && state !== 'ready'; i += 1) {
      await sleep(200);
      const file = (await a.expect<ReleaseDetail>(200, 'GET', `/releases/${release.id}`)).files[0]!;
      state = file.state;
      sha256 = file.sha256;
    }
    assert.equal(state, 'ready', `worker 没有在 ${attempts / 5} 秒内完成校验。输出：\n${output}`);
    assert.equal(sha256, sha256Of(bytes));

    const health = await fetch(`http://127.0.0.1:${port}/healthz`);
    assert.equal(health.status, 200);
    const body = (await health.json()) as { status: string; paused: boolean };
    assert.equal(body.status, 'ok');
    assert.equal(body.paused, false);

    child.kill('SIGTERM');
    const code = await Promise.race([exited, sleep(image ? 40_000 : 15_000, undefined, { ref: false }).then(() => 'timeout' as const)]);
    assert.equal(code, 0, `worker 应当正常退出。输出：\n${output}`);
    assert.match(output, /worker 已退出/);
    // 日志是一行一个 JSON，且不含密钥。
    assert.ok(!output.includes('damoxlocal-secret-key'));
  } finally {
    if (child.exitCode === null) child.kill('SIGKILL');
    // SIGKILL 只能杀掉 docker 命令本身，容器要另外清理。
    if (image) spawnSync('docker', ['rm', '-f', container], { stdio: 'ignore' });
  }
});
