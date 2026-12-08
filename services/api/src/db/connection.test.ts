/**
 * 连接串里的 TLS 模式：托管数据库常给 sslmode=require，这里统一成显式的 verify-full。
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import pg from 'pg';
import { normalizeConnectionString } from './connection';

test('sslmode=require、prefer、verify-ca 写成 verify-full，其余部分逐字保留', () => {
  const base = 'postgresql://owner:p%40ss%2Fw0rd@ep-example-pooler.c-5.us-east-1.aws.neon.tech/neondb';
  assert.equal(normalizeConnectionString(`${base}?sslmode=require`), `${base}?sslmode=verify-full`);
  assert.equal(
    normalizeConnectionString(`${base}?channel_binding=require&sslmode=require`),
    `${base}?channel_binding=require&sslmode=verify-full`,
  );
  assert.equal(
    normalizeConnectionString(`${base}?sslmode=prefer&connect_timeout=15`),
    `${base}?sslmode=verify-full&connect_timeout=15`,
  );
  assert.equal(normalizeConnectionString(`${base}?sslmode=verify-ca`), `${base}?sslmode=verify-full`);
});

test('没有 sslmode、已经是 verify-full、明确关闭或选择 libpq 语义的连接串不动', () => {
  for (const url of [
    'postgres://damox@127.0.0.1:54329/damox_dev',
    'postgres://u:p@db.example.com/app?sslmode=verify-full',
    'postgres://u:p@db.example.com/app?sslmode=disable',
    'postgres://u:p@db.example.com/app?sslmode=no-verify',
    'postgres://u:p@db.example.com/app?uselibpqcompat=true&sslmode=require',
    'postgres://u:p@db.example.com/app?sslmode=require&uselibpqcompat=true',
    // 参数名只是以 sslmode 结尾、或者值只是以 require 开头的，不算。
    'postgres://u:p@db.example.com/app?xsslmode=require',
    'postgres://u:p@db.example.com/app?sslmode=required',
    // 密码里出现同样的字样也不动：只看问号后面的查询串。
    'postgres://u:sslmode=require@db.example.com/app',
  ]) {
    assert.equal(normalizeConnectionString(url), url);
  }
});

test('改写之后驱动不再打印 TLS 模式的安全警告，解析结果仍然要求校验证书', async () => {
  const raw = 'postgresql://u:p%40ss@db.example.com/app?channel_binding=require&sslmode=require';
  // 不发起连接：只看驱动怎么理解这条连接串。
  const parse = (connectionString: string) =>
    (new pg.Client({ connectionString }) as unknown as {
      connectionParameters: { host: string; database: string; user: string; password: string; ssl: unknown };
    }).connectionParameters;
  const warningsDuring = async (fn: () => void): Promise<string[]> => {
    const seen: string[] = [];
    const onWarning = (warning: Error) => seen.push(warning.message);
    process.on('warning', onWarning);
    try {
      fn();
      // 警告是异步派发的，等一拍再看。
      await new Promise((resolve) => setImmediate(resolve));
    } finally {
      process.off('warning', onWarning);
    }
    return seen.filter((message) => /SSL modes/i.test(message));
  };

  let strict!: ReturnType<typeof parse>;
  assert.deepEqual(await warningsDuring(() => (strict = parse(normalizeConnectionString(raw)))), []);
  assert.equal(strict.host, 'db.example.com');
  assert.equal(strict.database, 'app');
  assert.equal(strict.user, 'u');
  assert.equal(strict.password, 'p@ss');
  // verify-full：启用 TLS，并且没有关掉证书校验。
  assert.ok(strict.ssl !== false && strict.ssl !== undefined);
  assert.notEqual((strict.ssl as { rejectUnauthorized?: boolean }).rejectUnauthorized, false);

  // 对照：不改写时，同一条连接串解析出同样的 TLS 配置。警告每个进程只打印一次，所以不对它计数。
  let loose!: ReturnType<typeof parse>;
  await warningsDuring(() => (loose = parse(raw)));
  assert.deepEqual(loose.ssl, strict.ssl);
});
