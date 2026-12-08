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

/**
 * 托管数据库给的连接串通常带 sslmode=require。pg 现在把 require、prefer、verify-ca 都当作 verify-full
 * （校验证书链和主机名），并预告下一个大版本会改成 libpq 的宽松语义，所以每次建立连接都打印一条安全警告。
 * 这里把它显式写成 verify-full：现在的行为不变，警告消失，以后升级 pg 也不会悄悄变宽松。
 * 明确选择了 libpq 语义（uselibpqcompat=true）或其他模式（disable、no-verify、verify-full）的连接串原样返回。
 * 只改查询串里的这一个参数，账号、密码、主机部分逐字保留。
 */
export function normalizeConnectionString(connectionString: string): string {
  const queryStart = connectionString.indexOf('?');
  if (queryStart < 0) return connectionString;
  const query = connectionString.slice(queryStart + 1);
  if (/(^|&)uselibpqcompat=true(&|$)/.test(query)) return connectionString;
  const strict = query.replace(/(^|&)sslmode=(?:require|prefer|verify-ca)(?=&|$)/, '$1sslmode=verify-full');
  return connectionString.slice(0, queryStart + 1) + strict;
}

export function createDb(options: { connectionString: string; max?: number; applicationName?: string }): DbHandle {
  const pool = new pg.Pool({
    connectionString: normalizeConnectionString(options.connectionString),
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
