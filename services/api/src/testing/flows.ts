/**
 * 测试里反复用到的操作：建用户、建仓库和草稿、走一遍真实的分片上传、模拟校验结果、发布。
 * 上传的字节确实经过对象存储（本地的 S3 兼容服务），与浏览器走的是同一套协议。
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import type {
  CreateUploadResponse,
  ReleaseDetail,
  RepoDetail,
  SignPartsResponse,
  UploadSession,
} from '@damox/contracts';
import type { AppContext } from '../context';
import type { BlobInspection } from '../db/schema';
import { finalizeVerification, type FinalizeResult } from '../domain/uploads';
import { createApp } from '../http/app';
import { sessionCookieName } from '../http/session';
import { randomToken, sha256Hex } from '../lib/crypto';
import { newId } from '../lib/ids';
import { TestClient } from './client';

export interface TestUser {
  id: string;
  handle: string;
  cookie: string;
}

export function testClient(ctx: AppContext): TestClient {
  const app = createApp(ctx);
  return new TestClient((request) => app.fetch(request), { origin: ctx.config.publicBaseUrl });
}

/** 直接在库里建一个已注册的用户和会话（登录流程本身由专门的测试覆盖）。 */
export async function createUser(
  ctx: AppContext,
  handle: string,
  options: { role?: 'user' | 'admin'; displayName?: string } = {},
): Promise<TestUser> {
  const now = ctx.now();
  const id = newId(now.getTime());
  const { limits } = ctx.config;
  await ctx.db
    .insertInto('users')
    .values({
      id,
      handle,
      display_name: options.displayName ?? handle,
      role: options.role ?? 'user',
      terms_version: 'test',
      terms_accepted_at: now,
      created_at: now,
      updated_at: now,
    })
    .execute();
  await ctx.db
    .insertInto('identities')
    .values({ id: newId(now.getTime()), user_id: id, provider: 'test', subject: handle, login: handle, created_at: now, last_login_at: now })
    .execute();
  await ctx.db
    .insertInto('quotas')
    .values({
      user_id: id,
      storage_limit_bytes: limits.accountBytes,
      max_file_bytes: limits.maxFileBytes,
      max_release_bytes: limits.maxReleaseBytes,
      max_concurrent_uploads: limits.maxConcurrentUploads,
      updated_at: now,
    })
    .execute();
  const token = randomToken(32);
  await ctx.db
    .insertInto('sessions')
    .values({
      id: newId(now.getTime()),
      token_hash: sha256Hex(token),
      user_id: id,
      created_at: now,
      last_seen_at: now,
      expires_at: new Date(now.getTime() + 24 * 3600_000),
    })
    .execute();
  return { id, handle, cookie: `${sessionCookieName(ctx.config.cookieSecure)}=${token}` };
}

export const sha256Of = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

export async function createRepoWithDraft(
  client: TestClient,
  input: { name: string; summary?: string; task?: string; version?: string; license?: string } ,
): Promise<{ repo: RepoDetail; release: ReleaseDetail }> {
  const repo = await client.expect<RepoDetail>(201, 'POST', '/repos', {
    body: { name: input.name, summary: input.summary ?? `${input.name} 的用途说明`, task: input.task ?? 'chat' },
  });
  const release = await client.expect<ReleaseDetail>(201, 'POST', `/repos/${repo.id}/releases`, {
    body: { version: input.version ?? 'v1.0.0', license: input.license ?? 'apache-2.0' },
  });
  return { repo, release };
}

/** 把一批分片直接 PUT 到对象存储。返回每片的 ETag。 */
export async function putParts(
  client: TestClient,
  uploadId: string,
  session: Pick<UploadSession, 'partSizeBytes' | 'partCount'>,
  bytes: Uint8Array,
  partNumbers?: number[],
): Promise<Array<{ partNumber: number; etag: string }>> {
  const wanted = partNumbers ?? Array.from({ length: session.partCount }, (_, index) => index + 1);
  const signed = await client.expect<SignPartsResponse>(200, 'POST', `/uploads/${uploadId}/parts/sign`, {
    body: { partNumbers: wanted },
  });
  const done: Array<{ partNumber: number; etag: string }> = [];
  for (const part of signed.parts) {
    const start = (part.partNumber - 1) * session.partSizeBytes;
    const chunk = bytes.subarray(start, start + part.sizeBytes);
    // 类型断言：带浏览器类型库编译时（端到端测试），Uint8Array 的宽类型不被接受为请求体。
    const response = await fetch(part.url, { method: part.method, body: chunk as unknown as RequestInit['body'] });
    assert.equal(response.status, 200, `分片 ${part.partNumber} 上传失败：${await response.text()}`);
    done.push({ partNumber: part.partNumber, etag: response.headers.get('etag') ?? '' });
  }
  return done;
}

/** 声明、上传全部分片并请求完成。返回处于 verifying 的会话。 */
export async function uploadBytes(
  client: TestClient,
  releaseId: string,
  path: string,
  bytes: Uint8Array,
  options: { declareSha256?: boolean } = {},
): Promise<{ created: CreateUploadResponse; session: UploadSession; sha256: string }> {
  const sha256 = sha256Of(bytes);
  const created = await client.expect<CreateUploadResponse>(201, 'POST', `/releases/${releaseId}/uploads`, {
    body: { path, sizeBytes: bytes.length, ...(options.declareSha256 ? { sha256 } : {}) },
  });
  assert.ok(created.upload, '应当返回上传会话');
  const parts = await putParts(client, created.upload.id, created.upload, bytes);
  const session = await client.expect<UploadSession>(202, 'POST', `/uploads/${created.upload.id}/complete`, {
    body: { sha256, parts },
  });
  return { created, session, sha256 };
}

/** 代替后台校验任务写入「通过」的结果：摘要按给定的字节独立计算。 */
export async function verifyAsWorker(
  ctx: AppContext,
  uploadId: string,
  bytes: Uint8Array,
  inspection: BlobInspection = {},
): Promise<FinalizeResult> {
  return finalizeVerification(ctx, uploadId, { ok: true, sha256: sha256Of(bytes), sizeBytes: bytes.length, inspection });
}

/** 上传并通过校验，返回文件 ID。 */
export async function addReadyFile(
  ctx: AppContext,
  client: TestClient,
  releaseId: string,
  path: string,
  bytes: Uint8Array,
  inspection: BlobInspection = {},
): Promise<{ fileId: string; uploadId: string; sha256: string }> {
  const { created, session, sha256 } = await uploadBytes(client, releaseId, path, bytes);
  assert.equal(session.status, 'verifying');
  const result = await verifyAsWorker(ctx, session.id, bytes, inspection);
  assert.ok(result === 'ready' || result === 'deduplicated', `校验结果应为通过，实际是 ${result}`);
  return { fileId: created.file.id, uploadId: session.id, sha256 };
}

export const COMPLETE_CARD = {
  description: '# 说明\n\n一个用于测试的小模型。',
  examples: [{ input: '你好', output: '你好，有什么可以帮你？', note: '' }],
  provenance: {
    weightsSource: '自行训练',
    baseModel: '无',
    redistribution: '作者本人发布，按所选许可证分发。',
    redistributionConfirmed: true,
  },
  intendedUse: '测试。',
  limitations: '仅用于测试。',
  devices: [{ device: 'MacBook Air M2 16 GB', runtime: 'llama.cpp', performance: '40 tokens/s', memory: '1.2 GiB', notes: '' }],
};

/** 补全模型卡并发布。 */
export async function fillCardAndPublish(client: TestClient, releaseId: string): Promise<ReleaseDetail> {
  const draft = await client.expect<ReleaseDetail>(200, 'GET', `/releases/${releaseId}`);
  await client.expect(200, 'PATCH', `/releases/${releaseId}`, { body: { card: COMPLETE_CARD }, ifMatch: draft.revision });
  return client.expect<ReleaseDetail>(200, 'POST', `/releases/${releaseId}/publish`, { body: {} });
}
