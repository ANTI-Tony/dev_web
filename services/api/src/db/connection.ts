import { Kysely, PostgresDialect, type Transaction } from 'kysely';
import pg from 'pg';
import type { Database } from './schema';

export type Db = Kysely<Database>;
export type Tx = Transaction<Database>;
/** 事务对象也是 Kysely，所以读写函数可以同时接受两者。 */
export type DbOrTx = Kysely<Database>;

const OID_INT8 = 20;
const OID_NUMERIC = 1700;
const OID_DATE = 1082;

/**
 * 类型解析：
 * - int8 和 numeric 默认以字符串返回。这里的数值（字节数、计数、求和）都远小于 2^53，转成 number 使用。
 * - date 原样返回 'YYYY-MM-DD'，不转成带时区的 Date。
 */
const types = {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  getTypeParser(oid: number, format?: any) {
    if (format !== 'binary') {
      if (oid === OID_INT8 || oid === OID_NUMERIC) return (value: string) => Number(value);
      if (oid === OID_DATE) return (value: string) => value;
    }
    return pg.types.getTypeParser(oid, format);
  },
};

export interface DbHandle {
  db: Db;
  close(): Promise<void>;
}

export function createDb(options: { connectionString: string; max?: number; applicationName?: string }): DbHandle {
  const pool = new pg.Pool({
    connectionString: options.connectionString,
    max: options.max ?? 5,
    idleTimeoutMillis: 10_000,
    connectionTimeoutMillis: 10_000,
    application_name: options.applicationName ?? 'damox',
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    types: types as any,
  });
  // 空闲连接被服务端断开时会触发 error；不处理的话进程会直接退出。
  pool.on('error', () => undefined);
  const db = new Kysely<Database>({ dialect: new PostgresDialect({ pool }) });
  return { db, close: () => db.destroy() };
}

const RETRYABLE = new Set(['40001', '40P01']);

export function pgErrorCode(error: unknown): string | undefined {
  if (error && typeof error === 'object' && 'code' in error) {
    const code = (error as { code?: unknown }).code;
    return typeof code === 'string' ? code : undefined;
  }
  return undefined;
}

export function pgConstraint(error: unknown): string | undefined {
  if (error && typeof error === 'object' && 'constraint' in error) {
    const name = (error as { constraint?: unknown }).constraint;
    return typeof name === 'string' ? name : undefined;
  }
  return undefined;
}

/** 唯一约束冲突；传入约束名时只匹配那一个。 */
export function isUniqueViolation(error: unknown, constraint?: string): boolean {
  if (pgErrorCode(error) !== '23505') return false;
  return constraint === undefined || pgConstraint(error) === constraint;
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * 在事务里执行 fn。遇到死锁或可串行化失败时整体重试，
 * 所以 fn 里不能有无法重复的外部副作用（例如调用对象存储）。
 */
export async function inTransaction<T>(db: Db, fn: (tx: Tx) => Promise<T>, maxAttempts = 3): Promise<T> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await db.transaction().execute(fn);
    } catch (error) {
      const code = pgErrorCode(error);
      if (attempt >= maxAttempts || !code || !RETRYABLE.has(code)) throw error;
      await sleep(15 * attempt + Math.random() * 40);
    }
  }
}
