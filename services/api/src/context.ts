/**
 * 运行上下文：配置、数据库、对象存储、时钟与日志。
 * 所有业务函数都从这里取依赖，测试可以替换其中任何一项。
 */
import { sql } from 'kysely';
import type { Config } from './config';
import { createDb, type Db } from './db/connection';
import { MetricsRecorder } from './domain/metrics';
import { errors } from './lib/errors';
import { createLogger, type Logger } from './lib/logger';
import { OPERATION_CLASS, S3ObjectStore, type ObjectStore, type StorageOperation } from './storage/s3';

export interface Hooks {
  /**
   * 业务事务提交后写入了待处理的异步事件时调用。
   * 独立部署时由 worker 轮询，不需要这个钩子；与网页同机部署时用它在响应之后顺手处理一批。
   */
  onWorkEnqueued?: () => void;
}

/** 累计对象存储操作次数，随请求或任务结束写入数据库，用于费用估算。 */
export class StorageOpsRecorder {
  private readonly counts = new Map<StorageOperation, number>();

  record(operation: StorageOperation, times = 1): void {
    this.counts.set(operation, (this.counts.get(operation) ?? 0) + times);
  }

  get size(): number {
    return this.counts.size;
  }

  snapshot(): Record<string, number> {
    return Object.fromEntries(this.counts);
  }

  async flush(db: Db, now: Date): Promise<void> {
    if (this.counts.size === 0) return;
    const entries = [...this.counts.entries()];
    this.counts.clear();
    const day = now.toISOString().slice(0, 10);
    await db
      .insertInto('storage_ops')
      .values(entries.map(([operation, hits]) => ({ day, operation, op_class: OPERATION_CLASS[operation], hits })))
      .onConflict((oc) =>
        oc.columns(['day', 'operation']).doUpdateSet({ hits: sql<number>`storage_ops.hits + excluded.hits` }),
      )
      .execute();
  }
}

export interface AppContext {
  config: Config;
  db: Db;
  store: ObjectStore | null;
  log: Logger;
  now(): Date;
  hooks: Hooks;
  storageOps: StorageOpsRecorder;
  /** 接口请求与分片上传的运行计数，随请求结束分批写入数据库。 */
  metrics: MetricsRecorder;
  close(): Promise<void>;
}

export interface ContextOptions {
  now?: () => Date;
  log?: Logger;
  hooks?: Hooks;
  /** 传入时替换默认的对象存储客户端（测试里用于注入故障）。 */
  store?: ObjectStore | null;
  db?: Db;
}

function unconfiguredDb(): Db {
  const fail = (): never => {
    throw errors.unavailable('database_not_configured', '服务尚未接入数据库，暂时无法提供数据。');
  };
  return new Proxy({} as Db, { get: fail });
}

export function createContext(config: Config, options: ContextOptions = {}): AppContext {
  const log = options.log ?? createLogger(config.logLevel, { service: 'api', env: config.env });
  const storageOps = new StorageOpsRecorder();

  let db: Db;
  let closeDb: () => Promise<void> = async () => undefined;
  if (options.db) {
    db = options.db;
  } else if (config.database.url) {
    const handle = createDb({ connectionString: config.database.url, max: config.database.poolMax });
    db = handle.db;
    closeDb = handle.close;
  } else {
    db = unconfiguredDb();
  }

  const store =
    options.store !== undefined
      ? options.store
      : config.storage
        ? new S3ObjectStore(config.storage, { onOperation: (operation) => storageOps.record(operation) })
        : null;

  for (const warning of config.warnings) log.warn(warning);

  return {
    config,
    db,
    store,
    log,
    now: options.now ?? (() => new Date()),
    hooks: options.hooks ?? {},
    storageOps,
    metrics: new MetricsRecorder(),
    close: closeDb,
  };
}

export function requireStore(ctx: AppContext): ObjectStore {
  if (!ctx.store) {
    throw errors.unavailable('storage_not_configured', '服务尚未接入对象存储，暂时不能上传或下载文件。');
  }
  return ctx.store;
}
