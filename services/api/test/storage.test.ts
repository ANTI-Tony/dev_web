/**
 * 对象存储客户端的集成测试：对真实的 S3 兼容服务（本地 MinIO）走一遍分片上传与下载。
 * 同一份脚本逻辑也用于在预发布环境核对 R2 的行为（见 scripts/verify-storage.ts）。
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { before, test } from 'node:test';
import { MIB } from '@damox/contracts';
import { S3ObjectStore, StorageError, isNoSuchUpload, type StorageOperation } from '../src/storage/s3';
import { deterministicBytes, testConfig } from '../src/testing/index';

const operations: StorageOperation[] = [];
const store = new S3ObjectStore(testConfig().storage!, { onOperation: (operation) => operations.push(operation) });
const key = () => store.objectKey(`test/${Date.now()}-${Math.random().toString(16).slice(2)}`);

async function put(url: string, body: Uint8Array): Promise<Response> {
  return fetch(url, { method: 'PUT', body });
}

before(async () => {
  await store.ensureBucket();
});

test('分片上传：签名、上传、列出、合并、读取与删除', async () => {
  const objectKey = key();
  const first = deterministicBytes(5 * MIB, 11);
  const second = deterministicBytes(123_457, 12);
  const whole = Buffer.concat([first, second]);
  const now = new Date();

  const uploadId = await store.createMultipartUpload(objectKey);
  assert.ok(uploadId.length > 0);

  const pending = await store.listMultipartUploads();
  assert.ok(pending.uploads.some((upload) => upload.key === objectKey && upload.uploadId === uploadId));

  const sign = (partNumber: number, contentLength: number) =>
    store.presignUploadPart({ key: objectKey, uploadId, partNumber, contentLength, expiresInSeconds: 300, now });

  const firstResponse = await put(sign(1, first.length), first);
  assert.equal(firstResponse.status, 200);
  const firstEtag = firstResponse.headers.get('etag');
  assert.ok(firstEtag);

  // 长度签在地址里：用同一条地址上传别的长度会被拒绝。
  const wrongLength = await put(sign(2, second.length), second.subarray(0, 1000));
  assert.equal(wrongLength.status, 403);

  const secondResponse = await put(sign(2, second.length), second);
  assert.equal(secondResponse.status, 200);

  const listed = await store.listAllParts(objectKey, uploadId);
  assert.deepEqual(
    listed.map((part) => [part.partNumber, part.sizeBytes]),
    [
      [1, first.length],
      [2, second.length],
    ],
  );
  assert.equal(listed[0]!.etag, firstEtag);

  const paged = await store.listParts(objectKey, uploadId, { limit: 1 });
  assert.equal(paged.parts.length, 1);
  assert.equal(paged.nextAfter, 1);
  const rest = await store.listParts(objectKey, uploadId, { after: paged.nextAfter!, limit: 1 });
  assert.equal(rest.parts[0]!.partNumber, 2);
  assert.equal(rest.nextAfter, null);

  assert.equal(await store.headObject(objectKey), null);
  await store.completeMultipartUpload(objectKey, uploadId, listed);

  const head = await store.headObject(objectKey);
  assert.equal(head?.sizeBytes, whole.length);

  // 合并之后上传会话不再存在：重复合并得到 NoSuchUpload，调用方据此改查对象。
  await assert.rejects(
    () => store.completeMultipartUpload(objectKey, uploadId, listed),
    (error) => isNoSuchUpload(error),
  );

  const full = await store.getObject(objectKey);
  const hash = createHash('sha256');
  let total = 0;
  for await (const chunk of full.body) {
    hash.update(chunk);
    total += chunk.length;
  }
  assert.equal(total, whole.length);
  assert.equal(hash.digest('hex'), createHash('sha256').update(whole).digest('hex'));

  const ranged = await store.getObject(objectKey, { start: 5 * MIB - 2, end: 5 * MIB + 1 });
  assert.equal(ranged.status, 206);
  const piece = Buffer.from(await new Response(ranged.body).arrayBuffer());
  assert.deepEqual(piece, whole.subarray(5 * MIB - 2, 5 * MIB + 2));

  const listedObjects = await store.listObjects({ prefix: objectKey });
  assert.deepEqual(
    listedObjects.objects.map((object) => [object.key, object.sizeBytes]),
    [[objectKey, whole.length]],
  );

  await store.deleteObject(objectKey);
  assert.equal(await store.headObject(objectKey), null);
  await store.deleteObject(objectKey);
});

test('预签名下载：文件名、续传与过期', async () => {
  const objectKey = key();
  const body = deterministicBytes(70_000, 21);
  await store.putObject(objectKey, body);

  const url = store.presignGetObject({ key: objectKey, fileName: '模型 v1.gguf', expiresInSeconds: 300, now: new Date() });
  const response = await fetch(url);
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-disposition') ?? '', /attachment/);
  assert.match(response.headers.get('content-disposition') ?? '', /filename\*=UTF-8''%E6%A8%A1%E5%9E%8B%20v1\.gguf/);
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), Buffer.from(body));

  const partial = await fetch(url, { headers: { range: 'bytes=100-199' } });
  assert.equal(partial.status, 206);
  assert.equal(partial.headers.get('content-range'), `bytes 100-199/${body.length}`);
  assert.equal((await partial.arrayBuffer()).byteLength, 100);

  // 签发时间在一小时前、有效期 60 秒：已经过期。
  const expired = store.presignGetObject({
    key: objectKey,
    fileName: 'a.bin',
    expiresInSeconds: 60,
    now: new Date(Date.now() - 3600_000),
  });
  assert.equal((await fetch(expired)).status, 403);

  // 改动地址里的对象键，签名失效。
  const tampered = url.replace(encodeURIComponent(objectKey.split('/').pop()!), 'other');
  assert.equal((await fetch(tampered)).status, 403);

  await store.deleteObject(objectKey);
});

test('中止分片上传：幂等，之后列不到分片', async () => {
  const objectKey = key();
  const uploadId = await store.createMultipartUpload(objectKey);
  const part = deterministicBytes(1024, 31);
  const url = store.presignUploadPart({
    key: objectKey,
    uploadId,
    partNumber: 1,
    contentLength: part.length,
    expiresInSeconds: 300,
    now: new Date(),
  });
  assert.equal((await put(url, part)).status, 200);

  await store.abortMultipartUpload(objectKey, uploadId);
  await store.abortMultipartUpload(objectKey, uploadId);
  await assert.rejects(
    () => store.listAllParts(objectKey, uploadId),
    (error) => error instanceof StorageError && isNoSuchUpload(error),
  );
  assert.equal(await store.headObject(objectKey), null);
});

test('操作计数覆盖了发出的请求和签发的地址', () => {
  for (const expected of ['CreateMultipartUpload', 'UploadPart', 'ListParts', 'CompleteMultipartUpload', 'HeadObject', 'GetObject', 'DeleteObject'] as const) {
    assert.ok(operations.includes(expected), `缺少 ${expected}`);
  }
});
