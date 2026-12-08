/**
 * 直接调用 HTTP 接口：用来快速造数据，以及核对界面背后的服务端行为。
 * 请求走浏览器上下文自己的请求通道（context.request），所以带着同一份登录 Cookie。
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { APIRequestContext, APIResponse } from '@playwright/test';
import type { components } from '@damox/contracts/api-types';
import { ContractChecker } from '../../../services/api/src/testing/client';
import { API_URL, BASE_URL, RUN_ID } from './env';
import { sha256Hex } from './files';

/**
 * 契约校验：经真实 HTTP 拿到的每个 JSON 响应，都对照已发布的 OpenAPI 文档核对状态码和结构
 * （用 Ajv 独立校验，不经过服务端自己的校验代码）。调用过哪些「接口 状态码」记到
 * test-results/contract-coverage.json，作为契约验收的证据。
 */
const contract = new ContractChecker();
const COVERAGE_FILE = resolve(dirname(fileURLToPath(import.meta.url)), '../test-results/contract-coverage.json');

process.on('exit', () => {
  if (contract.seen.size === 0) return;
  let previous: string[] = [];
  try {
    const saved = JSON.parse(readFileSync(COVERAGE_FILE, 'utf8')) as { run?: string; seen?: string[] };
    if (saved.run === RUN_ID && Array.isArray(saved.seen)) previous = saved.seen;
  } catch {
    previous = [];
  }
  const seen = [...new Set([...previous, ...contract.seen])].sort();
  mkdirSync(dirname(COVERAGE_FILE), { recursive: true });
  writeFileSync(COVERAGE_FILE, `${JSON.stringify({ run: RUN_ID, operations: new Set(seen.map((item) => item.split(' ')[0])).size, seen }, null, 2)}\n`);
});

type S = components['schemas'];
export type RepoDetail = S['RepoDetail'];
export type ReleaseDetail = S['ReleaseDetail'];
export type UploadSession = S['UploadSession'];
export type ModelCard = S['ModelCard'];
export type ApiErrorBody = S['Error'];

export class ApiFailure extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly body: ApiErrorBody | null,
  ) {
    super(`${status} ${code}: ${message}`);
  }
}

export const COMPLETE_CARD: ModelCard = {
  description: '# 端到端测试模型\n\n只用于验收测试，没有实际用途。',
  examples: [{ input: '你好', output: '你好，我是测试模型。', note: '' }],
  provenance: {
    weightsSource: '由测试脚本生成的占位权重。',
    baseModel: '无',
    redistribution: '测试脚本的作者即权利人。',
    redistributionConfirmed: true,
  },
  intendedUse: '验收测试。',
  limitations: '不能用于任何真实任务。',
  devices: [],
};

export interface SeedFile {
  path: string;
  bytes: Uint8Array;
}

export class Api {
  constructor(private readonly request: APIRequestContext) {}

  async raw(method: string, path: string, options: { body?: unknown; headers?: Record<string, string>; origin?: string | null } = {}): Promise<APIResponse> {
    const headers: Record<string, string> = { ...(options.headers ?? {}) };
    // 写操作要带来源：服务端据此拒绝跨站请求。传 null 可以故意不带。
    if (options.origin !== null) headers.Origin = options.origin ?? BASE_URL;
    return this.request.fetch(`${API_URL}${path}`, {
      method,
      headers,
      ...(options.body !== undefined ? { data: options.body } : {}),
      maxRedirects: 0,
      failOnStatusCode: false,
    });
  }

  async call<T>(method: string, path: string, options: { body?: unknown; headers?: Record<string, string> } = {}): Promise<T> {
    const response = await this.raw(method, path, options);
    const route = path.split('?')[0]!;
    const documented = contract.knows(method, route);
    if (response.status() >= 400) {
      let body: ApiErrorBody | null = null;
      try {
        body = (await response.json()) as ApiErrorBody;
      } catch {
        body = null;
      }
      if (documented && body) contract.check(method, route, response.status(), body);
      throw new ApiFailure(response.status(), body?.error.code ?? 'unknown', body?.error.message ?? (await response.text()).slice(0, 200), body);
    }
    if (response.status() === 204) {
      if (documented) contract.check(method, route, 204, null);
      return undefined as T;
    }
    const body = (await response.json()) as T;
    if (documented) contract.check(method, route, response.status(), body);
    return body;
  }

  /** 期望这次调用失败，返回错误。 */
  async failure(method: string, path: string, options: { body?: unknown; headers?: Record<string, string> } = {}): Promise<ApiFailure> {
    try {
      await this.call(method, path, options);
    } catch (error) {
      if (error instanceof ApiFailure) return error;
      throw error;
    }
    throw new Error(`${method} ${path} 本应失败，却成功了。`);
  }

  getRepo(owner: string, slug: string): Promise<RepoDetail> {
    return this.call('GET', `/repos/${owner}/${slug}`);
  }

  getRelease(id: string): Promise<ReleaseDetail> {
    return this.call('GET', `/releases/${id}`);
  }

  createRepo(input: { name: string; summary: string; task?: string }): Promise<RepoDetail> {
    return this.call('POST', '/repos', { body: { name: input.name, summary: input.summary, task: input.task ?? 'text-generation' } });
  }

  /** 给仓库建一份草稿版本（新建的仓库没有草稿）。 */
  createDraft(repoId: string, options: { copyFromLatest?: boolean } = {}): Promise<ReleaseDetail> {
    return this.call('POST', `/repos/${repoId}/releases`, { body: options });
  }

  /** 走完整的直传流程上传一个文件：声明 → 签名 → 直接 PUT 到对象存储 → 合并 → 等服务端校验。 */
  async uploadFile(releaseId: string, file: SeedFile, options: { waitUntilChecked?: boolean } = {}): Promise<S['ReleaseFile']> {
    const sha256 = sha256Hex(file.bytes);
    const created = await this.call<S['CreateUploadResponse']>('POST', `/releases/${releaseId}/uploads`, {
      body: { path: file.path, sizeBytes: file.bytes.length, sha256 },
    });
    const upload = created.upload;
    if (upload) {
      const numbers = Array.from({ length: upload.partCount }, (_, index) => index + 1);
      const signed = await this.call<S['SignPartsResponse']>('POST', `/uploads/${upload.id}/parts/sign`, { body: { partNumbers: numbers } });
      const parts: Array<{ partNumber: number; etag: string }> = [];
      for (const part of signed.parts) {
        const start = (part.partNumber - 1) * upload.partSizeBytes;
        const chunk = file.bytes.subarray(start, start + part.sizeBytes);
        const response = await fetch(part.url, { method: 'PUT', body: chunk as unknown as RequestInit['body'] });
        if (!response.ok) throw new Error(`分片 ${part.partNumber} 上传失败：${response.status}`);
        parts.push({ partNumber: part.partNumber, etag: response.headers.get('etag') ?? '' });
      }
      await this.call('POST', `/uploads/${upload.id}/complete`, { body: { sha256, parts } });
    }
    if (options.waitUntilChecked === false) return created.file;
    return this.waitForFile(releaseId, created.file.id);
  }

  /** 等一个文件离开「上传中／校验中」。 */
  async waitForFile(releaseId: string, fileId: string, timeoutMs = 120_000): Promise<S['ReleaseFile']> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const release = await this.getRelease(releaseId);
      const file = release.files.find((item) => item.id === fileId);
      if (!file) throw new Error(`版本里没有文件 ${fileId}`);
      if (file.state !== 'uploading' && file.state !== 'verifying') return file;
      if (Date.now() > deadline) throw new Error(`文件 ${file.path} 一直停在 ${file.state}`);
      await new Promise((resolve) => setTimeout(resolve, 400));
    }
  }

  async updateDraft(releaseId: string, changes: S['UpdateReleaseRequest']): Promise<ReleaseDetail> {
    const current = await this.getRelease(releaseId);
    return this.call('PATCH', `/releases/${releaseId}`, { body: changes, headers: { 'If-Match': String(current.revision) } });
  }

  publish(releaseId: string): Promise<ReleaseDetail> {
    return this.call('POST', `/releases/${releaseId}/publish`, { body: {} });
  }

  /** 建仓库、传文件、填好模型卡并发布。 */
  async publishRepo(input: {
    name: string;
    summary: string;
    task?: string;
    version?: string;
    license?: string;
    files: SeedFile[];
    card?: ModelCard;
  }): Promise<{ repo: RepoDetail; release: ReleaseDetail }> {
    const repo = await this.createRepo(input);
    const releaseId = (await this.createDraft(repo.id)).id;
    for (const file of input.files) {
      const checked = await this.uploadFile(releaseId, file);
      if (checked.state !== 'ready') throw new Error(`文件 ${file.path} 没有通过校验：${checked.failure?.message ?? checked.state}`);
    }
    await this.updateDraft(releaseId, {
      version: input.version ?? 'v1.0.0',
      license: (input.license ?? 'apache-2.0') as S['LicenseId'],
      card: input.card ?? COMPLETE_CARD,
    });
    const release = await this.publish(releaseId);
    return { repo: await this.getRepo(repo.owner.handle, repo.slug), release };
  }
}
