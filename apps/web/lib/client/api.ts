/**
 * 浏览器端的接口调用。接口与网页同源，会话 Cookie 由浏览器自动带上。
 */
import createClient from 'openapi-fetch';
import { ApiError, failureFrom, toApiError } from '../api-error';
import type { paths } from '../types';

export const api = createClient<paths>({ baseUrl: '/api/v1', credentials: 'same-origin' });

interface FetchOutcome<T> {
  data?: T;
  error?: unknown;
  response: Response;
}

/** 取出成功结果；失败时抛出 ApiError。 */
export async function unwrap<T>(call: Promise<FetchOutcome<T>>): Promise<T> {
  let outcome: FetchOutcome<T>;
  try {
    outcome = await call;
  } catch (error) {
    throw toApiError(error);
  }
  const { data, error, response } = outcome;
  if (response.ok) return data as T;
  throw new ApiError(failureFrom(response.status, error, response.headers.get('x-request-id')));
}

/** 用于创建类请求的幂等键：同一次操作重试时保持不变，服务端据此不重复创建。 */
export function newIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;
}

export function errorMessage(error: unknown): string {
  const failure = toApiError(error);
  return failure.requestId && failure.status >= 500
    ? `${failure.message}（请求编号 ${failure.requestId}）`
    : failure.message;
}
