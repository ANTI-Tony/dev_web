import assert from 'node:assert/strict';
import { test } from 'node:test';
import { EMPTY_SHA256, amzDate, encodeKeyPath, presignUrl, signRequest, uriEncode } from './sigv4';

// AWS 文档里的示例凭证与请求（Signature Version 4 的 S3 示例）。
const credentials = {
  accessKeyId: 'AKIAIOSFODNN7EXAMPLE',
  secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
  region: 'us-east-1',
};
const now = new Date('2013-05-24T00:00:00Z');
const origin = 'https://examplebucket.s3.amazonaws.com';

test('预签名地址与 AWS 文档示例的签名一致', () => {
  const url = presignUrl({ method: 'GET', origin, path: '/test.txt', expiresInSeconds: 86400, now, credentials });
  assert.equal(
    new URL(url).searchParams.get('X-Amz-Signature'),
    'aeeed9bbccd4d02ee5c0109b86d86835f995330da4c265957d157751f604d404',
  );
  assert.equal(new URL(url).searchParams.get('X-Amz-SignedHeaders'), 'host');
});

test('请求头鉴权与 AWS 文档示例的签名一致（GET Object，带 Range）', () => {
  const signed = signRequest({
    method: 'GET',
    origin,
    path: '/test.txt',
    headers: { range: 'bytes=0-9' },
    alsoSign: ['range'],
    payloadHash: EMPTY_SHA256,
    now,
    credentials,
  });
  assert.match(signed.headers.authorization!, /SignedHeaders=host;range;x-amz-content-sha256;x-amz-date/);
  assert.match(
    signed.headers.authorization!,
    /Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41$/,
  );
});

test('请求头鉴权与 AWS 文档示例的签名一致（带查询参数的列表请求）', () => {
  const signed = signRequest({
    method: 'GET',
    origin,
    path: '/',
    query: { 'max-keys': '2', prefix: 'J' },
    payloadHash: EMPTY_SHA256,
    now,
    credentials,
  });
  assert.match(
    signed.headers.authorization!,
    /Signature=34b48302e7b5fa45bde8084f4b7868a86f0a534bc59db6670ed5711ef69dc6f7$/,
  );
  assert.equal(signed.url, `${origin}/?max-keys=2&prefix=J`);
});

test('把 Content-Length 签进预签名地址', () => {
  const url = new URL(
    presignUrl({
      method: 'PUT',
      origin: 'http://127.0.0.1:9100',
      path: '/bucket/blobs/abc',
      query: { partNumber: '3', uploadId: 'u-1' },
      signedHeaders: { 'content-length': '5242880' },
      expiresInSeconds: 900,
      now,
      credentials,
    }),
  );
  assert.equal(url.searchParams.get('X-Amz-SignedHeaders'), 'content-length;host');
  assert.equal(url.searchParams.get('partNumber'), '3');
  assert.equal(url.searchParams.get('X-Amz-Expires'), '900');
});

test('编码规则：只保留非保留字符，对象键按段编码', () => {
  assert.equal(uriEncode("a b/c~d_e-f.g!*'()"), 'a%20b%2Fc~d_e-f.g%21%2A%27%28%29');
  assert.equal(uriEncode('模型'), '%E6%A8%A1%E5%9E%8B');
  assert.equal(encodeKeyPath('blobs/a b/模型.gguf'), 'blobs/a%20b/%E6%A8%A1%E5%9E%8B.gguf');
  assert.equal(amzDate(new Date('2026-12-08T03:04:05.678Z')), '20261208T030405Z');
});
