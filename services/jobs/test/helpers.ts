/**
 * 后台任务测试的公共部分：指向本地 PostgreSQL 与 S3 兼容存储的上下文、可调的时钟、
 * 收告警的本地 HTTP 服务，以及清理测试对象的工具。
 */
import { createServer } from 'node:http';
import { randomToken, type AppContext, type ObjectStore } from '@damox/api';
import { createTestContext } from '@damox/api/testing';

export interface ReceivedAlert {
  text: string;
  severity: string;
  kind: string;
  environment: string;
  details: Record<string, unknown>;
}

export interface AlertSink {
  url: string;
  received: ReceivedAlert[];
  /** 设为非 200 时模拟通知渠道故障。 */
  status: number;
  close(): Promise<void>;
}

export async function startAlertSink(): Promise<AlertSink> {
  const sink: AlertSink = { url: '', received: [], status: 200, close: async () => undefined };
  const server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on('data', (chunk: Buffer) => chunks.push(chunk));
    request.on('end', () => {
      if (sink.status === 200) sink.received.push(JSON.parse(Buffer.concat(chunks).toString('utf8')) as ReceivedAlert);
      response.writeHead(sink.status, { 'content-type': 'application/json' });
      response.end('{}');
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  sink.url = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}/alerts`;
  sink.close = () => new Promise<void>((resolve) => server.close(() => resolve()));
  return sink;
}

export interface Harness {
  ctx: AppContext;
  alerts: AlertSink;
  /** 时钟往前拨多少毫秒。预签名地址用的是这个时钟，所以要用它们的时候别拨超过 15 分钟。 */
  clock: { offsetMs: number };
  /** 对象存储的真身；ctx.store 可以被换成带故障的替身。 */
  realStore: ObjectStore;
  prefix: string;
  close(): Promise<void>;
}

/** 每个测试文件用自己的对象键前缀，对账时只看得到自己的对象。 */
export async function createHarness(overrides: Record<string, string | undefined> = {}): Promise<Harness> {
  const alerts = await startAlertSink();
  const clock = { offsetMs: 0 };
  const prefix = `t-${randomToken(6)}`;
  const ctx = await createTestContext(
    { S3_KEY_PREFIX: prefix, ALERT_WEBHOOK_URL: alerts.url, ...overrides },
    { now: () => new Date(Date.now() + clock.offsetMs) },
  );
  const realStore = ctx.store!;
  return {
    ctx,
    alerts,
    clock,
    realStore,
    prefix: `${prefix}/`,
    close: async () => {
      await emptyPrefix(realStore, `${prefix}/`);
      await ctx.close();
      await alerts.close();
    },
  };
}

export function useStore(ctx: AppContext, store: ObjectStore): void {
  (ctx as { store: ObjectStore }).store = store;
}

/** 删掉这个前缀下的所有对象，中止所有挂着的分片上传。 */
export async function emptyPrefix(store: ObjectStore, prefix: string): Promise<void> {
  let cursor: string | undefined;
  do {
    const page = await store.listObjects({ prefix, cursor });
    for (const object of page.objects) await store.deleteObject(object.key);
    cursor = page.nextCursor ?? undefined;
  } while (cursor);
  const pending = await store.listMultipartUploads();
  for (const upload of pending.uploads) {
    if (upload.key.startsWith(prefix)) await store.abortMultipartUpload(upload.key, upload.uploadId);
  }
}

export async function objectKeys(store: ObjectStore, prefix: string): Promise<string[]> {
  const keys: string[] = [];
  let cursor: string | undefined;
  do {
    const page = await store.listObjects({ prefix, cursor });
    keys.push(...page.objects.map((object) => object.key));
    cursor = page.nextCursor ?? undefined;
  } while (cursor);
  return keys;
}

export async function pendingMultipart(store: ObjectStore, prefix: string): Promise<number> {
  const pending = await store.listMultipartUploads();
  return pending.uploads.filter((upload) => upload.key.startsWith(prefix)).length;
}

/** 包一层对象存储，替换其中几个方法。 */
export function wrapStore(real: ObjectStore, overrides: Partial<ObjectStore>): ObjectStore {
  return new Proxy(real, {
    get(target, property, receiver) {
      if (property in overrides) return (overrides as Record<string | symbol, unknown>)[property];
      const value = Reflect.get(target, property, receiver);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
}
