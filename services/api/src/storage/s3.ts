/**
 * S3 兼容对象存储客户端（Cloudflare R2、MinIO 等），只实现本系统用到的操作。
 *
 * 浏览器上传和下载的字节不经过这里：这里只做控制面操作（创建、列出、合并、中止分片上传，
 * 查看与删除对象），并签发浏览器直连用的预签名地址。校验任务通过 getObject 流式读取对象。
 */
import type { StorageConfig } from '../config';
import {
  UNSIGNED_PAYLOAD,
  encodeKeyPath,
  payloadHash,
  presignUrl,
  signRequest,
  type SigningCredentials,
} from './sigv4';

export class StorageError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(`对象存储错误 ${status} ${code}：${message}`);
    this.name = 'StorageError';
    this.status = status;
    this.code = code;
  }
}

export const isNoSuchUpload = (error: unknown): boolean =>
  error instanceof StorageError && error.code === 'NoSuchUpload';

export const isNoSuchKey = (error: unknown): boolean =>
  error instanceof StorageError && (error.code === 'NoSuchKey' || error.code === 'NotFound');

export interface StoredPart {
  partNumber: number;
  etag: string;
  sizeBytes: number;
}

export interface StoredObject {
  key: string;
  sizeBytes: number;
  lastModified: Date;
}

export interface PendingMultipartUpload {
  key: string;
  uploadId: string;
  initiatedAt: Date;
}

export interface MultipartCursor {
  key: string;
  uploadId: string;
}

/** 操作按 R2 的计费口径分类：A 类（写与列举）、B 类（读）、免费（删除与中止）。 */
export type StorageOperation =
  | 'CreateMultipartUpload'
  | 'UploadPart'
  | 'ListParts'
  | 'CompleteMultipartUpload'
  | 'AbortMultipartUpload'
  | 'PutObject'
  | 'HeadObject'
  | 'GetObject'
  | 'DeleteObject'
  | 'ListObjectsV2'
  | 'ListMultipartUploads'
  | 'CreateBucket'
  | 'HeadBucket';

export const OPERATION_CLASS: Record<StorageOperation, 'A' | 'B' | 'free'> = {
  CreateMultipartUpload: 'A',
  UploadPart: 'A',
  ListParts: 'A',
  CompleteMultipartUpload: 'A',
  PutObject: 'A',
  ListObjectsV2: 'A',
  ListMultipartUploads: 'A',
  CreateBucket: 'A',
  HeadObject: 'B',
  GetObject: 'B',
  HeadBucket: 'B',
  DeleteObject: 'free',
  AbortMultipartUpload: 'free',
};

export interface ObjectStore {
  /** 浏览器直连对象存储时访问的源（用于内容安全策略）。 */
  readonly publicOrigin: string;
  /** 给对象键加上本环境的前缀。 */
  objectKey(suffix: string): string;
  createMultipartUpload(key: string): Promise<string>;
  presignUploadPart(input: {
    key: string;
    uploadId: string;
    partNumber: number;
    contentLength: number;
    expiresInSeconds: number;
    now: Date;
  }): string;
  listParts(
    key: string,
    uploadId: string,
    options?: { after?: number; limit?: number },
  ): Promise<{ parts: StoredPart[]; nextAfter: number | null }>;
  listAllParts(key: string, uploadId: string): Promise<StoredPart[]>;
  /** 服务端自己上传一个分片（备份与恢复用；浏览器走预签名地址）。返回 ETag。 */
  uploadPart(key: string, uploadId: string, partNumber: number, body: Uint8Array): Promise<string>;
  completeMultipartUpload(key: string, uploadId: string, parts: Array<{ partNumber: number; etag: string }>): Promise<void>;
  abortMultipartUpload(key: string, uploadId: string): Promise<void>;
  headObject(key: string): Promise<{ sizeBytes: number; etag: string } | null>;
  getObject(
    key: string,
    range?: { start: number; end: number },
  ): Promise<{ body: ReadableStream<Uint8Array>; contentLength: number; status: number }>;
  presignGetObject(input: { key: string; fileName: string; expiresInSeconds: number; now: Date }): string;
  putObject(key: string, body: Uint8Array, contentType?: string): Promise<void>;
  deleteObject(key: string): Promise<void>;
  listObjects(options?: {
    prefix?: string;
    cursor?: string;
    limit?: number;
  }): Promise<{ objects: StoredObject[]; nextCursor: string | null }>;
  listMultipartUploads(options?: {
    cursor?: MultipartCursor;
    limit?: number;
  }): Promise<{ uploads: PendingMultipartUpload[]; nextCursor: MultipartCursor | null }>;
  ensureBucket(): Promise<void>;
}

// ---------------------------------------------------------------------------
// XML：S3 的响应结构简单且由机器生成，这里只取需要的标签。
// ---------------------------------------------------------------------------

const XML_ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

export function decodeXml(text: string): string {
  return text.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-z]+);/g, (whole, entity: string) => {
    if (entity.startsWith('#x')) return String.fromCodePoint(parseInt(entity.slice(2), 16));
    if (entity.startsWith('#')) return String.fromCodePoint(parseInt(entity.slice(1), 10));
    return XML_ENTITIES[entity] ?? whole;
  });
}

export function encodeXml(text: string): string {
  return text.replace(/[&<>"']/g, (char) => {
    switch (char) {
      case '&':
        return '&amp;';
      case '<':
        return '&lt;';
      case '>':
        return '&gt;';
      case '"':
        return '&quot;';
      default:
        return '&apos;';
    }
  });
}

export function xmlTag(xml: string, name: string): string | null {
  const match = new RegExp(`<${name}>([\\s\\S]*?)</${name}>`).exec(xml);
  return match ? decodeXml(match[1]!) : null;
}

export function xmlBlocks(xml: string, name: string): string[] {
  const pattern = new RegExp(`<${name}>([\\s\\S]*?)</${name}>`, 'g');
  const result: string[] = [];
  for (let match = pattern.exec(xml); match; match = pattern.exec(xml)) result.push(match[1]!);
  return result;
}

// ---------------------------------------------------------------------------

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export interface S3StoreOptions {
  /** 每次发出（或签发）一个操作时调用，用于费用估算。 */
  onOperation?: (operation: StorageOperation) => void;
  fetch?: typeof fetch;
  /** 控制面请求的超时。 */
  timeoutMs?: number;
  maxAttempts?: number;
}

export class S3ObjectStore implements ObjectStore {
  readonly publicOrigin: string;
  private readonly origin: string;
  private readonly basePath: string;
  private readonly publicBasePath: string;
  private readonly credentials: SigningCredentials;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;
  private readonly maxAttempts: number;

  constructor(
    private readonly config: StorageConfig,
    private readonly options: S3StoreOptions = {},
  ) {
    const endpoint = new URL(config.endpoint);
    const publicEndpoint = new URL(config.publicEndpoint);
    this.origin = endpoint.origin;
    this.publicOrigin = publicEndpoint.origin;
    // 统一使用路径风格：/桶名/对象键。R2 和 MinIO 都支持。
    this.basePath = `${endpoint.pathname.replace(/\/+$/, '')}/${config.bucket}`;
    this.publicBasePath = `${publicEndpoint.pathname.replace(/\/+$/, '')}/${config.bucket}`;
    this.credentials = {
      accessKeyId: config.accessKeyId,
      secretAccessKey: config.secretAccessKey,
      region: config.region,
    };
    this.fetchImpl = options.fetch ?? fetch;
    this.timeoutMs = options.timeoutMs ?? 30_000;
    this.maxAttempts = options.maxAttempts ?? 3;
  }

  objectKey(suffix: string): string {
    return `${this.config.keyPrefix}${suffix}`;
  }

  private pathFor(key: string | null): string {
    return key === null ? this.basePath : `${this.basePath}/${encodeKeyPath(key)}`;
  }

  private async request(
    operation: StorageOperation,
    input: {
      method: string;
      key: string | null;
      query?: Record<string, string>;
      headers?: Record<string, string>;
      body?: Uint8Array | string;
      /** 返回流时不设置总超时，也不读取响应体。 */
      stream?: boolean;
      okStatuses?: number[];
    },
  ): Promise<Response> {
    let lastError: unknown;
    for (let attempt = 1; attempt <= this.maxAttempts; attempt += 1) {
      this.options.onOperation?.(operation);
      const signed = signRequest({
        method: input.method,
        origin: this.origin,
        path: this.pathFor(input.key),
        query: input.query,
        headers: input.headers,
        payloadHash: payloadHash(input.body),
        now: new Date(),
        credentials: this.credentials,
      });
      let response: Response;
      try {
        response = await this.fetchImpl(signed.url, {
          method: input.method,
          headers: signed.headers,
          // 字节数组在运行时可以直接作为请求体；这里的转换只是为了同时通过 Node 与浏览器两套类型定义。
          body: input.body as RequestInit['body'],
          signal: input.stream ? undefined : AbortSignal.timeout(this.timeoutMs),
        });
      } catch (error) {
        lastError = error;
        if (attempt < this.maxAttempts) {
          await sleep(200 * 2 ** (attempt - 1) + Math.random() * 100);
          continue;
        }
        throw new StorageError(0, 'NetworkError', error instanceof Error ? error.message : String(error));
      }
      if (response.ok || input.okStatuses?.includes(response.status)) return response;
      const text = input.method === 'HEAD' ? '' : await response.text().catch(() => '');
      const code = xmlTag(text, 'Code') ?? (response.status === 404 ? 'NotFound' : `Http${response.status}`);
      const message = xmlTag(text, 'Message') ?? response.statusText;
      lastError = new StorageError(response.status, code, message);
      const retryable = response.status >= 500 || response.status === 429;
      if (!retryable || attempt >= this.maxAttempts) throw lastError;
      await sleep(200 * 2 ** (attempt - 1) + Math.random() * 100);
    }
    throw lastError;
  }

  async createMultipartUpload(key: string): Promise<string> {
    const response = await this.request('CreateMultipartUpload', {
      method: 'POST',
      key,
      query: { uploads: '' },
      headers: { 'content-type': 'application/octet-stream' },
    });
    const uploadId = xmlTag(await response.text(), 'UploadId');
    if (!uploadId) throw new StorageError(response.status, 'MalformedResponse', '创建分片上传的响应里没有 UploadId');
    return uploadId;
  }

  presignUploadPart(input: {
    key: string;
    uploadId: string;
    partNumber: number;
    contentLength: number;
    expiresInSeconds: number;
    now: Date;
  }): string {
    this.options.onOperation?.('UploadPart');
    return presignUrl({
      method: 'PUT',
      origin: this.publicOrigin,
      path: `${this.publicBasePath}/${encodeKeyPath(input.key)}`,
      query: { partNumber: String(input.partNumber), uploadId: input.uploadId },
      // 长度签进去：这条地址只能上传恰好这么多字节。
      signedHeaders: { 'content-length': String(input.contentLength) },
      expiresInSeconds: input.expiresInSeconds,
      now: input.now,
      credentials: this.credentials,
    });
  }

  async uploadPart(key: string, uploadId: string, partNumber: number, body: Uint8Array): Promise<string> {
    const response = await this.request('UploadPart', {
      method: 'PUT',
      key,
      query: { partNumber: String(partNumber), uploadId },
      body,
    });
    await response.arrayBuffer();
    const etag = response.headers.get('etag');
    if (!etag) throw new StorageError(response.status, 'MalformedResponse', '上传分片的响应里没有 ETag');
    return etag;
  }

  async listParts(
    key: string,
    uploadId: string,
    options: { after?: number; limit?: number } = {},
  ): Promise<{ parts: StoredPart[]; nextAfter: number | null }> {
    const query: Record<string, string> = { uploadId, 'max-parts': String(options.limit ?? 1000) };
    if (options.after) query['part-number-marker'] = String(options.after);
    const response = await this.request('ListParts', { method: 'GET', key, query });
    const xml = await response.text();
    const parts = xmlBlocks(xml, 'Part').map((block) => ({
      partNumber: Number(xmlTag(block, 'PartNumber')),
      etag: xmlTag(block, 'ETag') ?? '',
      sizeBytes: Number(xmlTag(block, 'Size')),
    }));
    const truncated = xmlTag(xml, 'IsTruncated') === 'true';
    const marker = Number(xmlTag(xml, 'NextPartNumberMarker') ?? 0);
    const last = parts[parts.length - 1]?.partNumber ?? null;
    return { parts, nextAfter: truncated ? marker || last : null };
  }

  async listAllParts(key: string, uploadId: string): Promise<StoredPart[]> {
    const all: StoredPart[] = [];
    let after: number | undefined;
    for (;;) {
      const page = await this.listParts(key, uploadId, { after });
      all.push(...page.parts);
      if (page.nextAfter === null) return all;
      after = page.nextAfter;
    }
  }

  async completeMultipartUpload(
    key: string,
    uploadId: string,
    parts: Array<{ partNumber: number; etag: string }>,
  ): Promise<void> {
    const body =
      '<CompleteMultipartUpload xmlns="http://s3.amazonaws.com/doc/2006-03-01/">' +
      parts
        .map((part) => `<Part><PartNumber>${part.partNumber}</PartNumber><ETag>${encodeXml(part.etag)}</ETag></Part>`)
        .join('') +
      '</CompleteMultipartUpload>';
    const response = await this.request('CompleteMultipartUpload', {
      method: 'POST',
      key,
      query: { uploadId },
      headers: { 'content-type': 'application/xml' },
      body,
    });
    // 这个操作可能返回 200 但响应体是错误。
    const text = await response.text();
    if (/<Error>/.test(text)) {
      throw new StorageError(response.status, xmlTag(text, 'Code') ?? 'InternalError', xmlTag(text, 'Message') ?? '合并分片失败');
    }
  }

  async abortMultipartUpload(key: string, uploadId: string): Promise<void> {
    try {
      const response = await this.request('AbortMultipartUpload', { method: 'DELETE', key, query: { uploadId } });
      await response.arrayBuffer();
    } catch (error) {
      if (isNoSuchUpload(error)) return;
      throw error;
    }
  }

  async headObject(key: string): Promise<{ sizeBytes: number; etag: string } | null> {
    const response = await this.request('HeadObject', { method: 'HEAD', key, okStatuses: [404] });
    if (response.status === 404) return null;
    return {
      sizeBytes: Number(response.headers.get('content-length') ?? 0),
      etag: response.headers.get('etag') ?? '',
    };
  }

  async getObject(
    key: string,
    range?: { start: number; end: number },
  ): Promise<{ body: ReadableStream<Uint8Array>; contentLength: number; status: number }> {
    const response = await this.request('GetObject', {
      method: 'GET',
      key,
      headers: range ? { range: `bytes=${range.start}-${range.end}` } : undefined,
      stream: true,
    });
    if (!response.body) throw new StorageError(response.status, 'EmptyBody', '读取对象的响应没有内容');
    return {
      body: response.body as ReadableStream<Uint8Array>,
      contentLength: Number(response.headers.get('content-length') ?? 0),
      status: response.status,
    };
  }

  presignGetObject(input: { key: string; fileName: string; expiresInSeconds: number; now: Date }): string {
    this.options.onOperation?.('GetObject');
    const asciiName = input.fileName.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
    const disposition = `attachment; filename="${asciiName}"; filename*=UTF-8''${encodeURIComponent(input.fileName)}`;
    return presignUrl({
      method: 'GET',
      origin: this.publicOrigin,
      path: `${this.publicBasePath}/${encodeKeyPath(input.key)}`,
      query: {
        'response-content-disposition': disposition,
        'response-content-type': 'application/octet-stream',
      },
      expiresInSeconds: input.expiresInSeconds,
      now: input.now,
      credentials: this.credentials,
    });
  }

  async putObject(key: string, body: Uint8Array, contentType = 'application/octet-stream'): Promise<void> {
    const response = await this.request('PutObject', {
      method: 'PUT',
      key,
      headers: { 'content-type': contentType },
      body,
    });
    await response.arrayBuffer();
  }

  async deleteObject(key: string): Promise<void> {
    const response = await this.request('DeleteObject', { method: 'DELETE', key, okStatuses: [404] });
    await response.arrayBuffer();
  }

  async listObjects(
    options: { prefix?: string; cursor?: string; limit?: number } = {},
  ): Promise<{ objects: StoredObject[]; nextCursor: string | null }> {
    const query: Record<string, string> = { 'list-type': '2', 'max-keys': String(options.limit ?? 1000) };
    if (options.prefix) query.prefix = options.prefix;
    if (options.cursor) query['continuation-token'] = options.cursor;
    const response = await this.request('ListObjectsV2', { method: 'GET', key: null, query });
    const xml = await response.text();
    const objects = xmlBlocks(xml, 'Contents').map((block) => ({
      key: xmlTag(block, 'Key') ?? '',
      sizeBytes: Number(xmlTag(block, 'Size')),
      lastModified: new Date(xmlTag(block, 'LastModified') ?? 0),
    }));
    const truncated = xmlTag(xml, 'IsTruncated') === 'true';
    return { objects, nextCursor: truncated ? xmlTag(xml, 'NextContinuationToken') : null };
  }

  async listMultipartUploads(
    options: { cursor?: MultipartCursor; limit?: number } = {},
  ): Promise<{ uploads: PendingMultipartUpload[]; nextCursor: MultipartCursor | null }> {
    const query: Record<string, string> = { uploads: '', 'max-uploads': String(options.limit ?? 1000) };
    if (options.cursor) {
      query['key-marker'] = options.cursor.key;
      query['upload-id-marker'] = options.cursor.uploadId;
    }
    const response = await this.request('ListMultipartUploads', { method: 'GET', key: null, query });
    const xml = await response.text();
    const uploads = xmlBlocks(xml, 'Upload').map((block) => ({
      key: xmlTag(block, 'Key') ?? '',
      uploadId: xmlTag(block, 'UploadId') ?? '',
      initiatedAt: new Date(xmlTag(block, 'Initiated') ?? 0),
    }));
    const truncated = xmlTag(xml, 'IsTruncated') === 'true';
    const nextKey = xmlTag(xml, 'NextKeyMarker');
    const nextUploadId = xmlTag(xml, 'NextUploadIdMarker');
    return {
      uploads,
      nextCursor: truncated && nextKey !== null ? { key: nextKey, uploadId: nextUploadId ?? '' } : null,
    };
  }

  /** 本地与测试环境用：桶不存在时创建。生产环境的桶由基础设施配置创建。 */
  async ensureBucket(): Promise<void> {
    const head = await this.request('HeadBucket', { method: 'HEAD', key: null, okStatuses: [404] });
    if (head.status !== 404) return;
    try {
      const response = await this.request('CreateBucket', { method: 'PUT', key: null });
      await response.arrayBuffer();
    } catch (error) {
      if (error instanceof StorageError && /BucketAlready/.test(error.code)) return;
      throw error;
    }
  }
}

export { UNSIGNED_PAYLOAD };
