/**
 * 统一错误。业务代码抛出 AppError，HTTP 层把它转成契约里的错误结构。
 *
 * 状态码的含义固定：401 需要登录，403 无权，404 不存在或不可见，409 并发冲突，
 * 410 已下架，413 超限，422 内容无效，429 限流，503 暂不可用。
 */
export interface ErrorIssue {
  path: string;
  code: string;
  message: string;
}

export interface AppErrorOptions {
  details?: Record<string, unknown>;
  issues?: ErrorIssue[];
  retryAfterSeconds?: number;
}

export class AppError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: Record<string, unknown>;
  readonly issues?: ErrorIssue[];
  readonly retryAfterSeconds?: number;

  constructor(status: number, code: string, message: string, options: AppErrorOptions = {}) {
    super(message);
    this.name = 'AppError';
    this.status = status;
    this.code = code;
    this.details = options.details;
    this.issues = options.issues;
    this.retryAfterSeconds = options.retryAfterSeconds;
  }
}

export const errors = {
  unauthenticated: (message = '请先登录。') => new AppError(401, 'unauthenticated', message),
  signupRequired: () => new AppError(401, 'signup_required', '请先完成注册：选定用户名并同意服务条款。'),
  forbidden: (message = '没有权限执行这个操作。', code = 'forbidden') => new AppError(403, code, message),
  accountFrozen: () =>
    new AppError(403, 'account_frozen', '账号已被冻结，暂时不能创建、上传或发布内容。如有异议请通过举报与申诉渠道联系我们。'),
  notFound: (message = '内容不存在，或者你没有查看权限。') => new AppError(404, 'not_found', message),
  conflict: (code: string, message: string, details?: Record<string, unknown>) =>
    new AppError(409, code, message, { details }),
  gone: (code: string, message: string, details?: Record<string, unknown>) =>
    new AppError(410, code, message, { details }),
  tooLarge: (code: string, message: string, details?: Record<string, unknown>) =>
    new AppError(413, code, message, { details }),
  invalid: (code: string, message: string, options: AppErrorOptions = {}) =>
    new AppError(422, code, message, options),
  rateLimited: (retryAfterSeconds: number, message = '请求过于频繁，请稍后再试。', code = 'rate_limited') =>
    new AppError(429, code, message, { retryAfterSeconds }),
  unavailable: (code: string, message: string, retryAfterSeconds?: number) =>
    new AppError(503, code, message, { retryAfterSeconds }),
};

export function isAppError(error: unknown): error is AppError {
  return error instanceof AppError;
}
