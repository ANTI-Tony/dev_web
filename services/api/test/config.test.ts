/**
 * 运行配置：缺省值、从部署平台变量推导的地址，以及会直接拒绝启动的错误配置。
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ConfigError, loadConfig } from '../src/config';

test('什么都不设置也能启动：缺的部分给出提醒，而不是报错', () => {
  const config = loadConfig({});
  assert.equal(config.env, 'local');
  assert.equal(config.publicBaseUrl, 'http://localhost:3000');
  assert.equal(config.apiPublicUrl, 'http://localhost:3000/api/v1');
  assert.equal(config.database.url, null);
  assert.equal(config.storage, null);
  assert.equal(config.cookieSecure, false);
  assert.ok(config.warnings.length >= 3);
  assert.ok(config.appSecret.length >= 32);
});

test('在 Vercel 上：环境与对外地址由平台变量推导，注册默认关闭', () => {
  const production = loadConfig({
    VERCEL: '1',
    VERCEL_ENV: 'production',
    VERCEL_PROJECT_PRODUCTION_URL: 'damox-dev.vercel.app',
    VERCEL_URL: 'damox-dev-abc123.vercel.app',
  });
  assert.equal(production.env, 'production');
  assert.equal(production.publicBaseUrl, 'https://damox-dev.vercel.app');
  assert.deepEqual(production.allowedOrigins, ['https://damox-dev.vercel.app', 'https://damox-dev-abc123.vercel.app']);
  assert.equal(production.cookieSecure, true);
  assert.equal(production.auth.registrationOpen, false);
  assert.equal(production.trustProxy, true);

  const preview = loadConfig({ VERCEL_ENV: 'preview', VERCEL_URL: 'damox-dev-git-x.vercel.app' });
  assert.equal(preview.env, 'staging');
  assert.equal(preview.publicBaseUrl, 'https://damox-dev-git-x.vercel.app');
});

test('预发布和生产环境拒绝非 HTTPS 的登录与站点地址', () => {
  const base = { DAMOX_ENV: 'production', PUBLIC_BASE_URL: 'https://damox.dev' };
  const oidc = { OIDC_CLIENT_ID: 'id', OIDC_CLIENT_SECRET: 'secret' };
  assert.throws(() => loadConfig({ ...base, ...oidc, OIDC_ISSUER: 'http://127.0.0.1:9911' }), ConfigError);
  assert.throws(() => loadConfig({ DAMOX_ENV: 'staging', PUBLIC_BASE_URL: 'http://staging.damox.dev' }), /PUBLIC_BASE_URL/);
  assert.throws(
    () => loadConfig({ ...base, GITHUB_CLIENT_ID: 'a', GITHUB_CLIENT_SECRET: 'b', GITHUB_TOKEN_URL: 'http://github.internal/token' }),
    /GITHUB_TOKEN_URL/,
  );
  assert.doesNotThrow(() => loadConfig({ ...base, ...oidc, OIDC_ISSUER: 'https://id.example.com' }));
  // 本地开发与自动化测试可以用 HTTP 的测试身份服务。
  assert.doesNotThrow(() => loadConfig({ DAMOX_ENV: 'local', ...oidc, OIDC_ISSUER: 'http://127.0.0.1:9911' }));
});

test('对象备份：要用另一个桶和另一套密钥；网页函数不设置时就是没有', () => {
  const primary = {
    S3_ENDPOINT: 'https://account.r2.cloudflarestorage.com',
    S3_BUCKET: 'damox-prod',
    S3_ACCESS_KEY_ID: 'primary-key',
    S3_SECRET_ACCESS_KEY: 'primary-secret',
  };
  const backup = {
    BACKUP_S3_ENDPOINT: 'https://account.r2.cloudflarestorage.com/',
    BACKUP_S3_BUCKET: 'damox-prod-backup',
    BACKUP_S3_ACCESS_KEY_ID: 'backup-key',
    BACKUP_S3_SECRET_ACCESS_KEY: 'backup-secret',
  };
  assert.equal(loadConfig(primary).backup, null);
  const config = loadConfig({ ...primary, ...backup, BACKUP_S3_KEY_PREFIX: '/prod/', VERCEL_ENV: 'production', PUBLIC_BASE_URL: 'https://damox.dev' });
  assert.deepEqual(config.backup, {
    endpoint: 'https://account.r2.cloudflarestorage.com',
    publicEndpoint: 'https://account.r2.cloudflarestorage.com',
    region: 'auto',
    bucket: 'damox-prod-backup',
    accessKeyId: 'backup-key',
    secretAccessKey: 'backup-secret',
    keyPrefix: 'prod/',
    retentionDays: 35,
  });
  assert.equal(loadConfig({ ...primary, ...backup, BACKUP_RETENTION_DAYS: '90' }).backup?.retentionDays, 90);

  assert.throws(() => loadConfig({ ...primary, BACKUP_S3_BUCKET: 'only-bucket' }), /BACKUP_S3_ENDPOINT/);
  assert.throws(() => loadConfig({ ...primary, ...backup, BACKUP_RETENTION_DAYS: '0' }), /BACKUP_RETENTION_DAYS/);
  // 备份放在主桶里等于没有备份。
  assert.throws(() => loadConfig({ ...primary, ...backup, BACKUP_S3_BUCKET: 'damox-prod' }), /不能和 S3_BUCKET 是同一个桶/);
  // 同一套密钥：生产和预发布环境拒绝启动，本地只给提醒。
  const sameKey = { ...primary, ...backup, BACKUP_S3_ACCESS_KEY_ID: 'primary-key' };
  assert.throws(() => loadConfig({ ...sameKey, VERCEL_ENV: 'production', PUBLIC_BASE_URL: 'https://damox.dev' }), /单独密钥/);
  assert.throws(() => loadConfig({ ...sameKey, DAMOX_ENV: 'staging', PUBLIC_BASE_URL: 'https://staging.damox.dev' }), /单独密钥/);
  assert.ok(loadConfig(sameKey).warnings.some((warning) => /单独密钥/.test(warning)));
  // 另一个服务商的同名桶不算同一个桶。
  assert.ok(loadConfig({ ...primary, ...backup, BACKUP_S3_ENDPOINT: 'https://s3.example.com', BACKUP_S3_BUCKET: 'damox-prod' }).backup);
});

test('成对的设置缺一半时拒绝启动，并指出是哪一项', () => {
  assert.throws(() => loadConfig({ GITHUB_CLIENT_ID: 'only-id' }), /GITHUB_CLIENT_SECRET/);
  assert.throws(() => loadConfig({ S3_ENDPOINT: 'https://r2.example.com', S3_BUCKET: 'b' }), /S3_ACCESS_KEY_ID/);
  assert.throws(() => loadConfig({ OIDC_ISSUER: 'https://id.example.com' }), /OIDC_CLIENT_ID/);
  assert.throws(() => loadConfig({ UPLOAD_PART_SIZE_BYTES: '1024' }), /5 MiB/);
  assert.throws(() => loadConfig({ REGISTRATION_OPEN: 'maybe' }), /REGISTRATION_OPEN/);
  assert.throws(() => loadConfig({ DAMOX_ENV: 'prod' }), /DAMOX_ENV/);
});
