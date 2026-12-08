/**
 * 测试用的 HTTP 客户端：直接调用应用的 fetch 入口，不占用端口。
 *
 * 每个响应都会对照已发布的 OpenAPI 文档（packages/contracts/openapi/v1.json）独立校验一遍：
 * 状态码必须是文档里声明过的，响应体必须符合文档里的结构。这样所有集成测试同时也是契约测试。
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import Ajv2020 from 'ajv/dist/2020.js';
import type { ValidateFunction } from 'ajv';

type JsonObject = Record<string, unknown>;

const OPENAPI_PATH = resolve(
  dirname(fileURLToPath(import.meta.url)),
  '../../../../packages/contracts/openapi/v1.json',
);

interface Operation {
  operationId: string;
  pattern: RegExp;
  method: string;
  template: string;
  responses: Record<string, JsonObject>;
}

export class ContractChecker {
  private readonly ajv: InstanceType<typeof Ajv2020>;
  private readonly operations: Operation[] = [];
  private readonly validators = new Map<string, ValidateFunction>();
  /** 实际调用过的「接口 状态码」组合，用来统计契约覆盖面。 */
  readonly seen = new Set<string>();

  constructor(document?: JsonObject) {
    const doc = document ?? (JSON.parse(readFileSync(OPENAPI_PATH, 'utf8')) as JsonObject);
    this.ajv = new Ajv2020({ strict: false, allErrors: true });
    this.ajv.addFormat('uuid', /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);
    this.ajv.addFormat('date-time', /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/);
    this.ajv.addFormat('email', /^[^\s@]+@[^\s@]+\.[^\s@]+$/);
    this.ajv.addSchema(doc, 'openapi');
    const paths = doc.paths as Record<string, Record<string, JsonObject>>;
    for (const [template, methods] of Object.entries(paths)) {
      const pattern = new RegExp(`^${template.replace(/\{[^}]+\}/g, '[^/]+')}$`);
      for (const [method, operation] of Object.entries(methods)) {
        this.operations.push({
          operationId: operation.operationId as string,
          pattern,
          method: method.toUpperCase(),
          template,
          responses: operation.responses as Record<string, JsonObject>,
        });
      }
    }
  }

  get operationIds(): string[] {
    return this.operations.map((operation) => operation.operationId);
  }

  /** @param path 相对于 /v1 的路径，不含查询串 */
  /** 文档里有没有这个接口（探测不存在的地址这类用例用它先问一下）。 */
  knows(method: string, path: string): boolean {
    return this.operations.some((item) => item.method === method && item.pattern.test(path));
  }

  check(method: string, path: string, status: number, body: unknown): void {
    // 模板里字面量更多的优先，避免 /me/repos 被 /{a}/{b} 这类模板抢先匹配。
    const operation = this.operations
      .filter((item) => item.method === method && item.pattern.test(path))
      .sort((a, b) => b.template.replace(/\{[^}]+\}/g, '').length - a.template.replace(/\{[^}]+\}/g, '').length)[0];
    assert.ok(operation, `OpenAPI 文档里没有 ${method} ${path} 这个接口`);
    this.seen.add(`${operation.operationId} ${status}`);
    const declared = operation.responses[String(status)];
    assert.ok(
      declared,
      `${operation.operationId} 返回了文档里没有声明的状态码 ${status}：${JSON.stringify(body)?.slice(0, 400)}`,
    );
    const hasSchema = Boolean((declared.content as JsonObject | undefined)?.['application/json']);
    if (!hasSchema) {
      assert.ok(body === null || body === undefined || body === '', `${operation.operationId} ${status} 不应有响应体`);
      return;
    }
    const pointer = ['paths', operation.template, operation.method.toLowerCase(), 'responses', String(status), 'content', 'application/json', 'schema']
      .map((segment) => segment.replace(/~/g, '~0').replace(/\//g, '~1'))
      .join('/');
    let validate = this.validators.get(pointer);
    if (!validate) {
      validate = this.ajv.compile({ $ref: `openapi#/${pointer}` });
      this.validators.set(pointer, validate);
    }
    if (!validate(body)) {
      assert.fail(
        `${operation.operationId} ${status} 的响应不符合 OpenAPI 定义：${this.ajv.errorsText(validate.errors)}\n${JSON.stringify(body, null, 2).slice(0, 1500)}`,
      );
    }
  }
}

export interface TestResponse<T = any> {
  status: number;
  body: T;
  headers: Headers;
}

export interface RequestOptions {
  body?: unknown;
  query?: Record<string, string | number | boolean | undefined>;
  headers?: Record<string, string>;
  /** 幂等键 */
  key?: string;
  /** If-Match 版本戳 */
  ifMatch?: number;
  /** 不带 Origin（模拟非浏览器来源或跨站请求） */
  noOrigin?: boolean;
  /** 原样发送的请求体（测试非法 JSON 时使用） */
  rawBody?: string;
}

type Fetcher = (request: Request) => Response | Promise<Response>;

const sharedChecker = new ContractChecker();

export class TestClient {
  readonly checker: ContractChecker;

  constructor(
    private readonly fetcher: Fetcher,
    private readonly options: { origin: string; cookie?: string; basePath?: string; checker?: ContractChecker; userAgent?: string },
  ) {
    this.checker = options.checker ?? sharedChecker;
  }

  /** 换一个身份（或匿名）发请求。 */
  as(cookie: string | undefined): TestClient {
    return new TestClient(this.fetcher, { ...this.options, cookie });
  }

  withUserAgent(userAgent: string): TestClient {
    return new TestClient(this.fetcher, { ...this.options, userAgent });
  }

  get cookie(): string | undefined {
    return this.options.cookie;
  }

  async raw(method: string, path: string, options: RequestOptions = {}): Promise<Response> {
    const url = new URL(`${this.options.basePath ?? ''}/v1${path}`, 'http://api.test');
    for (const [name, value] of Object.entries(options.query ?? {})) {
      if (value !== undefined) url.searchParams.set(name, String(value));
    }
    const headers: Record<string, string> = { 'user-agent': this.options.userAgent ?? 'damox-test/1.0', ...options.headers };
    if (this.options.cookie) headers.cookie = this.options.cookie;
    if (method !== 'GET' && !options.noOrigin) headers.origin = this.options.origin;
    if (options.key) headers['idempotency-key'] = options.key;
    if (options.ifMatch !== undefined) headers['if-match'] = `"${options.ifMatch}"`;
    let body: string | undefined;
    if (options.rawBody !== undefined) {
      body = options.rawBody;
      headers['content-type'] ??= 'application/json';
    } else if (options.body !== undefined) {
      body = JSON.stringify(options.body);
      headers['content-type'] = 'application/json';
    }
    return this.fetcher(new Request(url, { method, headers, body, redirect: 'manual' }));
  }

  async request<T = any>(method: string, path: string, options: RequestOptions = {}): Promise<TestResponse<T>> {
    const response = await this.raw(method, path, options);
    const text = await response.text();
    const body = text ? (JSON.parse(text) as T) : (null as T);
    assert.ok(response.headers.get('x-request-id'), '每个响应都应带有 X-Request-Id');
    if (response.status !== 302) this.checker.check(method, path, response.status, body);
    return { status: response.status, body, headers: response.headers };
  }

  get<T = any>(path: string, options?: RequestOptions) {
    return this.request<T>('GET', path, options);
  }
  post<T = any>(path: string, options?: RequestOptions) {
    return this.request<T>('POST', path, options);
  }
  put<T = any>(path: string, options?: RequestOptions) {
    return this.request<T>('PUT', path, options);
  }
  patch<T = any>(path: string, options?: RequestOptions) {
    return this.request<T>('PATCH', path, options);
  }
  delete<T = any>(path: string, options?: RequestOptions) {
    return this.request<T>('DELETE', path, options);
  }

  /** 发请求并断言状态码，返回响应体。 */
  async expect<T = any>(status: number, method: string, path: string, options: RequestOptions = {}): Promise<T> {
    const response = await this.request<T>(method, path, options);
    assert.equal(
      response.status,
      status,
      `${method} ${path} 应返回 ${status}，实际 ${response.status}：${JSON.stringify(response.body)?.slice(0, 600)}`,
    );
    return response.body;
  }
}
