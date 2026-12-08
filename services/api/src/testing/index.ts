/**
 * 测试辅助：指向本地依赖（scripts/local-stack.sh）的配置、建库与清库。
 * API、异步任务和端到端测试共用。
 */
import { sql } from 'kysely';
import { MIB } from '@damox/contracts';
import { loadConfig, type Config } from '../config';
import { createContext, type AppContext, type ContextOptions } from '../context';
import type { Db } from '../db/connection';
import { migrateUp } from '../db/migrate';

export const LOCAL_S3 = {
  S3_ENDPOINT: process.env.TEST_S3_ENDPOINT ?? 'http://127.0.0.1:9100',
  S3_REGION: process.env.TEST_S3_REGION ?? 'us-east-1',
  S3_ACCESS_KEY_ID: process.env.TEST_S3_ACCESS_KEY_ID ?? 'damoxlocal',
  S3_SECRET_ACCESS_KEY: process.env.TEST_S3_SECRET_ACCESS_KEY ?? 'damoxlocal-secret-key',
};

/** 对象备份的测试用同一个本地对象存储上的另一个桶。 */
export const TEST_BACKUP_S3 = {
  BACKUP_S3_ENDPOINT: LOCAL_S3.S3_ENDPOINT,
  BACKUP_S3_REGION: LOCAL_S3.S3_REGION,
  BACKUP_S3_ACCESS_KEY_ID: LOCAL_S3.S3_ACCESS_KEY_ID,
  BACKUP_S3_SECRET_ACCESS_KEY: LOCAL_S3.S3_SECRET_ACCESS_KEY,
  BACKUP_S3_BUCKET: 'damox-test-backup',
};

export const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL ?? 'postgres://damox@127.0.0.1:54329/damox_test';

export function testEnv(overrides: Record<string, string | undefined> = {}): Record<string, string | undefined> {
  return {
    DAMOX_ENV: 'test',
    PUBLIC_BASE_URL: 'http://localhost:3000',
    DATABASE_URL: TEST_DATABASE_URL,
    ...LOCAL_S3,
    S3_BUCKET: 'damox-test',
    APP_SECRET: 'test-app-secret',
    // MinIO 与 S3 一样要求非末片不小于 5 MiB，测试用这个下限以减少数据量。
    UPLOAD_PART_SIZE_BYTES: String(5 * MIB),
    REGISTRATION_OPEN: 'true',
    ...overrides,
  };
}

export function testConfig(overrides: Record<string, string | undefined> = {}): Config {
  return loadConfig(testEnv(overrides));
}

const TABLES = [
  'reconciliation_runs',
  'storage_ops',
  'metric_counters',
  'system_flags',
  'rate_limits',
  'download_sessions',
  'idempotency_keys',
  'audit_events',
  'reports',
  'jobs',
  'outbox',
  'stars',
  'reservations',
  'upload_parts',
  'uploads',
  'release_files',
  'blobs',
  'releases',
  'repositories',
  'quota_ledger',
  'quotas',
  'auth_flows',
  'sessions',
  'identities',
  'users',
];

export async function resetDatabase(db: Db): Promise<void> {
  await sql.raw(`TRUNCATE TABLE ${TABLES.join(', ')} RESTART IDENTITY CASCADE`).execute(db);
}

let migrated: Promise<unknown> | null = null;

/** 建好表结构并清空数据，返回可用的上下文。 */
export async function createTestContext(
  overrides: Record<string, string | undefined> = {},
  options: ContextOptions = {},
): Promise<AppContext> {
  const config = testConfig(overrides);
  migrated ??= migrateUp(config.database.url!);
  await migrated;
  const ctx = createContext(config, options);
  await resetDatabase(ctx.db);
  if (ctx.store) await ctx.store.ensureBucket();
  return ctx;
}

/** 生成确定性的伪随机字节，便于在不落盘的情况下构造大文件并核对摘要。 */
export function deterministicBytes(length: number, seed = 1): Uint8Array {
  const out = new Uint8Array(length);
  let state = (seed * 2654435761) >>> 0 || 1;
  for (let i = 0; i < length; i += 1) {
    state ^= state << 13;
    state >>>= 0;
    state ^= state >>> 17;
    state ^= state << 5;
    state >>>= 0;
    out[i] = state & 0xff;
  }
  return out;
}

export { ContractChecker, TestClient } from './client';
export type { RequestOptions, TestResponse } from './client';
export {
  COMPLETE_CARD,
  addReadyFile,
  createRepoWithDraft,
  createUser,
  fillCardAndPublish,
  putParts,
  sha256Of,
  testClient,
  uploadBytes,
  verifyAsWorker,
} from './flows';
export type { TestUser } from './flows';
export { startMockOidc } from './mock-oidc';
export type { MockOidc } from './mock-oidc';
