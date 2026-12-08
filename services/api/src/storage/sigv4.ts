/**
 * AWS Signature Version 4（S3 兼容服务通用）。
 *
 * 自己实现而不引入完整的 SDK，原因有两个：
 * 1. 预签名地址需要精确控制哪些请求头参与签名。分片上传把 Content-Length 签进去，
 *    一条签名只能上传恰好那么多字节，防止签名被拿去写入超大分片。
 * 2. 这段代码运行在无服务器函数里，体积和冷启动时间都更小。
 *
 * 算法见 AWS 文档「Authenticating Requests (AWS Signature Version 4)」，
 * sigv4.test.ts 用文档里的示例值核对。
 */
import { createHash, createHmac } from 'node:crypto';

export interface SigningCredentials {
  accessKeyId: string;
  secretAccessKey: string;
  region: string;
}

const SERVICE = 's3';
const ALGORITHM = 'AWS4-HMAC-SHA256';
export const UNSIGNED_PAYLOAD = 'UNSIGNED-PAYLOAD';
export const EMPTY_SHA256 = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';

/** RFC 3986 百分号编码：只保留 A-Z a-z 0-9 - _ . ~。 */
export function uriEncode(value: string): string {
  let result = '';
  for (const byte of Buffer.from(value, 'utf8')) {
    const isUnreserved =
      (byte >= 0x41 && byte <= 0x5a) ||
      (byte >= 0x61 && byte <= 0x7a) ||
      (byte >= 0x30 && byte <= 0x39) ||
      byte === 0x2d ||
      byte === 0x5f ||
      byte === 0x2e ||
      byte === 0x7e;
    result += isUnreserved ? String.fromCharCode(byte) : `%${byte.toString(16).toUpperCase().padStart(2, '0')}`;
  }
  return result;
}

/** 对象键按段编码，保留分隔用的斜杠。S3 对路径只编码一次，也不做规范化。 */
export function encodeKeyPath(key: string): string {
  return key.split('/').map(uriEncode).join('/');
}

export function amzDate(date: Date): string {
  return date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
}

const sha256 = (input: string | Uint8Array): string => createHash('sha256').update(input).digest('hex');
const hmac = (key: string | Buffer, input: string): Buffer => createHmac('sha256', key).update(input).digest();

function signingKey(credentials: SigningCredentials, dateStamp: string): Buffer {
  const dateKey = hmac(`AWS4${credentials.secretAccessKey}`, dateStamp);
  const regionKey = hmac(dateKey, credentials.region);
  const serviceKey = hmac(regionKey, SERVICE);
  return hmac(serviceKey, 'aws4_request');
}

function canonicalQuery(params: ReadonlyArray<readonly [string, string]>): string {
  return params
    .map(([name, value]) => [uriEncode(name), uriEncode(value)] as const)
    .sort((a, b) => (a[0] === b[0] ? (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0) : a[0] < b[0] ? -1 : 1))
    .map(([name, value]) => `${name}=${value}`)
    .join('&');
}

function canonicalHeaders(headers: Record<string, string>): { block: string; names: string } {
  const names = Object.keys(headers)
    .map((name) => name.toLowerCase())
    .sort();
  const lowered: Record<string, string> = {};
  for (const [name, value] of Object.entries(headers)) lowered[name.toLowerCase()] = value;
  const block = names.map((name) => `${name}:${lowered[name]!.trim().replace(/\s+/g, ' ')}\n`).join('');
  return { block, names: names.join(';') };
}

function signature(
  credentials: SigningCredentials,
  dateTime: string,
  canonicalRequest: string,
): { signature: string; scope: string } {
  const dateStamp = dateTime.slice(0, 8);
  const scope = `${dateStamp}/${credentials.region}/${SERVICE}/aws4_request`;
  const stringToSign = [ALGORITHM, dateTime, scope, sha256(canonicalRequest)].join('\n');
  return { signature: hmac(signingKey(credentials, dateStamp), stringToSign).toString('hex'), scope };
}

export interface PresignOptions {
  method: 'GET' | 'PUT' | 'HEAD' | 'DELETE';
  /** 形如 https://host[:port]，不含路径。 */
  origin: string;
  /** 已编码的路径，以 / 开头。 */
  path: string;
  /** 操作自身的查询参数，例如 partNumber、uploadId、response-content-disposition。 */
  query?: Record<string, string>;
  /** 除 host 外参与签名的请求头。浏览器发出的请求必须带有完全相同的值。 */
  signedHeaders?: Record<string, string>;
  expiresInSeconds: number;
  now: Date;
  credentials: SigningCredentials;
}

/** 生成预签名地址（查询串鉴权）。请求体不参与签名。 */
export function presignUrl(options: PresignOptions): string {
  const host = new URL(options.origin).host;
  const dateTime = amzDate(options.now);
  const dateStamp = dateTime.slice(0, 8);
  const scope = `${dateStamp}/${options.credentials.region}/${SERVICE}/aws4_request`;
  const headers = canonicalHeaders({ host, ...(options.signedHeaders ?? {}) });
  const params: Array<[string, string]> = [
    ...Object.entries(options.query ?? {}),
    ['X-Amz-Algorithm', ALGORITHM],
    ['X-Amz-Credential', `${options.credentials.accessKeyId}/${scope}`],
    ['X-Amz-Date', dateTime],
    ['X-Amz-Expires', String(options.expiresInSeconds)],
    ['X-Amz-SignedHeaders', headers.names],
  ];
  const query = canonicalQuery(params);
  const canonicalRequest = [options.method, options.path, query, headers.block, headers.names, UNSIGNED_PAYLOAD].join('\n');
  const signed = signature(options.credentials, dateTime, canonicalRequest);
  return `${options.origin}${options.path}?${query}&X-Amz-Signature=${signed.signature}`;
}

export interface SignRequestOptions {
  method: string;
  origin: string;
  path: string;
  query?: Record<string, string>;
  /** 要发送的请求头。x-amz-* 一律参与签名；其余的只有列在 alsoSign 里才参与。 */
  headers?: Record<string, string>;
  alsoSign?: string[];
  /** 请求体的 SHA-256（十六进制），或 UNSIGNED-PAYLOAD。 */
  payloadHash: string;
  now: Date;
  credentials: SigningCredentials;
}

/** 为服务端发出的请求签名（Authorization 请求头鉴权），返回完整地址与要发送的请求头。 */
export function signRequest(options: SignRequestOptions): { url: string; headers: Record<string, string> } {
  const host = new URL(options.origin).host;
  const dateTime = amzDate(options.now);
  const sending: Record<string, string> = {};
  for (const [name, value] of Object.entries(options.headers ?? {})) sending[name.toLowerCase()] = value;
  sending['x-amz-date'] = dateTime;
  sending['x-amz-content-sha256'] = options.payloadHash;

  const alsoSign = new Set((options.alsoSign ?? []).map((name) => name.toLowerCase()));
  const toSign: Record<string, string> = { host };
  for (const [name, value] of Object.entries(sending)) {
    if (name.startsWith('x-amz-') || alsoSign.has(name)) toSign[name] = value;
  }
  const headers = canonicalHeaders(toSign);
  const query = canonicalQuery(Object.entries(options.query ?? {}));
  const canonicalRequest = [options.method, options.path, query, headers.block, headers.names, options.payloadHash].join('\n');
  const signed = signature(options.credentials, dateTime, canonicalRequest);
  sending.authorization = `${ALGORITHM} Credential=${options.credentials.accessKeyId}/${signed.scope}, SignedHeaders=${headers.names}, Signature=${signed.signature}`;
  return { url: `${options.origin}${options.path}${query ? `?${query}` : ''}`, headers: sending };
}

export function payloadHash(body: Uint8Array | string | undefined): string {
  return body === undefined ? EMPTY_SHA256 : sha256(body);
}
