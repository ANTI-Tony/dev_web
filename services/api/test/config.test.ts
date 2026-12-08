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

test('成对的设置缺一半时拒绝启动，并指出是哪一项', () => {
  assert.throws(() => loadConfig({ GITHUB_CLIENT_ID: 'only-id' }), /GITHUB_CLIENT_SECRET/);
  assert.throws(() => loadConfig({ S3_ENDPOINT: 'https://r2.example.com', S3_BUCKET: 'b' }), /S3_ACCESS_KEY_ID/);
  assert.throws(() => loadConfig({ OIDC_ISSUER: 'https://id.example.com' }), /OIDC_CLIENT_ID/);
  assert.throws(() => loadConfig({ UPLOAD_PART_SIZE_BYTES: '1024' }), /5 MiB/);
  assert.throws(() => loadConfig({ REGISTRATION_OPEN: 'maybe' }), /REGISTRATION_OPEN/);
  assert.throws(() => loadConfig({ DAMOX_ENV: 'prod' }), /DAMOX_ENV/);
});
