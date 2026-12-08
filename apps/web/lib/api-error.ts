/**
 * 接口错误在网页里的统一表示。服务端渲染和浏览器端调用都用它。
 */
export interface ApiIssue {
  path: string;
  code: string;
  message: string;
}

export interface ApiFailure {
  /** HTTP 状态码；0 表示请求没有到达服务（断网、被拦截）。 */
  status: number;
  /** 稳定的机器可读错误码。 */
  code: string;
  /** 给人看的说明。 */
  message: string;
  requestId: string | null;
  details?: Record<string, unknown>;
  issues?: ApiIssue[];
  retryAfterSeconds?: number;
}

export type Result<T> = { ok: true; data: T } | { ok: false; error: ApiFailure };

const FALLBACK_MESSAGES: Record<number, string> = {
  0: '网络连接失败。请检查网络后重试。',
  401: '需要先登录。',
  403: '你没有权限执行这个操作。',
  404: '没有找到对应的内容。',
  410: '这项内容已经下架。',
  413: '请求内容过大。',
  429: '操作太频繁了，请稍后再试。',
  500: '服务内部出错了，请稍后重试。',
  503: '服务暂时不可用，请稍后重试。',
};

export function failureFrom(status: number, body: unknown, fallbackRequestId: string | null = null): ApiFailure {
  const error =
    body && typeof body === 'object' && 'error' in body
      ? ((body as { error?: unknown }).error as Record<string, unknown> | undefined)
      : undefined;
  if (error && typeof error.code === 'string' && typeof error.message === 'string') {
    return {
      status,
      code: error.code,
      message: error.message,
      requestId: typeof error.requestId === 'string' ? error.requestId : fallbackRequestId,
      details: (error.details as Record<string, unknown> | undefined) ?? undefined,
      issues: Array.isArray(error.issues) ? (error.issues as ApiIssue[]) : undefined,
      retryAfterSeconds: typeof error.retryAfterSeconds === 'number' ? error.retryAfterSeconds : undefined,
    };
  }
  return {
    status,
    code: status === 0 ? 'network_error' : `http_${status}`,
    message: FALLBACK_MESSAGES[status] ?? `请求失败（${status}）。`,
    requestId: fallbackRequestId,
  };
}

export function networkFailure(): ApiFailure {
  return failureFrom(0, null);
}

/** 浏览器端调用失败时抛出的错误。 */
export class ApiError extends Error implements ApiFailure {
  readonly status: number;
  readonly code: string;
  readonly requestId: string | null;
  readonly details?: Record<string, unknown>;
  readonly issues?: ApiIssue[];
  readonly retryAfterSeconds?: number;

  constructor(failure: ApiFailure) {
    super(failure.message);
    this.name = 'ApiError';
    this.status = failure.status;
    this.code = failure.code;
    this.requestId = failure.requestId;
    this.details = failure.details;
    this.issues = failure.issues;
    this.retryAfterSeconds = failure.retryAfterSeconds;
  }

  /** 值得自动重试的错误：断网、限流、服务端暂时性故障。 */
  get transient(): boolean {
    return this.status === 0 || this.status === 429 || this.status === 502 || this.status === 503 || this.status === 504;
  }
}

export function toApiError(error: unknown): ApiError {
  if (error instanceof ApiError) return error;
  if (error instanceof DOMException && error.name === 'AbortError') {
    return new ApiError({ status: 0, code: 'aborted', message: '操作已取消。', requestId: null });
  }
  return new ApiError(networkFailure());
}

/** 把逐项问题整理成「字段路径 → 说明」，方便表单在对应输入框下显示。 */
export function issuesByPath(failure: Pick<ApiFailure, 'issues'> | null | undefined): Record<string, string> {
  const map: Record<string, string> = {};
  for (const issue of failure?.issues ?? []) {
    // 只看自己的条目：字段路径恰好叫 constructor、toString 之类时不能被原型上的同名属性挡掉。
    if (!Object.hasOwn(map, issue.path)) map[issue.path] = issue.message;
  }
  return map;
}

/**
 * 410：内容曾经公开、现在不再提供。按原因给出标题，
 * 不把发布者自己删除或撤下的内容说成被「下架」。
 */
export function goneTitle(failure: Pick<ApiFailure, 'code'>, subject: string): string {
  switch (failure.code) {
    case 'repo_removed':
      return '这个仓库已被发布者删除';
    case 'repo_no_public_release':
      return '这个仓库目前没有公开的版本';
    case 'release_removed':
      return '这个版本已被发布者撤下';
    case 'repo_taken_down':
      return '这个仓库已下架';
    case 'release_taken_down':
      return '这个版本已下架';
    default:
      return `这个${subject}已不再提供`;
  }
}

/** 是不是管理员处置造成的不可访问（区别于发布者自己的操作）。 */
export function isTakedown(failure: Pick<ApiFailure, 'code'>): boolean {
  return failure.code === 'repo_taken_down' || failure.code === 'release_taken_down';
}

