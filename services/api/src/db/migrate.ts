/**
 * 数据库迁移执行器。
 *
 * migrations/ 目录里每个迁移是一对文件：NNNN_name.up.sql 和 NNNN_name.down.sql。
 * 已执行的迁移记在 schema_migrations 表里并保存文件摘要；发现已执行的迁移文件被改动时拒绝继续。
 * 整个过程持有一把咨询锁，多个部署同时执行也只有一个生效。需要直连数据库（不经事务级连接池）。
 */
import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { normalizeConnectionString } from './connection';

export interface MigrationFile {
  version: string;
  name: string;
  up: string;
  down: string | null;
  checksum: string;
}

export interface MigrationStatus {
  version: string;
  name: string;
  appliedAt: Date | null;
  /** 已执行，但文件内容与执行时不同。 */
  changed: boolean;
}

const LOCK_KEY = 727_274_601;
const FILE_PATTERN = /^(\d{4})_([a-z0-9_]+)\.(up|down)\.sql$/;

export const DEFAULT_MIGRATIONS_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '../../migrations');

export async function loadMigrations(dir: string = DEFAULT_MIGRATIONS_DIR): Promise<MigrationFile[]> {
  const entries = new Map<string, { name: string; up?: string; down?: string }>();
  for (const file of await readdir(dir)) {
    const match = FILE_PATTERN.exec(file);
    if (!match) continue;
    const [, version, name, direction] = match as unknown as [string, string, string, 'up' | 'down'];
    const entry = entries.get(version) ?? { name };
    if (entry.name !== name) throw new Error(`迁移 ${version} 的 up 与 down 文件名不一致`);
    entry[direction] = await readFile(join(dir, file), 'utf8');
    entries.set(version, entry);
  }
  return [...entries.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([version, entry]) => {
      if (entry.up === undefined) throw new Error(`迁移 ${version}_${entry.name} 缺少 up 文件`);
      return {
        version,
        name: entry.name,
        up: entry.up,
        down: entry.down ?? null,
        checksum: createHash('sha256').update(entry.up).digest('hex'),
      };
    });
}

async function withLockedClient<T>(connectionString: string, fn: (client: pg.Client) => Promise<T>): Promise<T> {
  const client = new pg.Client({ connectionString: normalizeConnectionString(connectionString), application_name: 'damox-migrate' });
  await client.connect();
  try {
    await client.query('SELECT pg_advisory_lock($1)', [LOCK_KEY]);
    await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version text PRIMARY KEY,
        name text NOT NULL,
        checksum text NOT NULL,
        applied_at timestamptz NOT NULL DEFAULT now()
      )`);
    return await fn(client);
  } finally {
    await client.query('SELECT pg_advisory_unlock($1)', [LOCK_KEY]).catch(() => undefined);
    await client.end();
  }
}

async function appliedMigrations(client: pg.Client): Promise<Map<string, { checksum: string; appliedAt: Date }>> {
  const result = await client.query<{ version: string; checksum: string; applied_at: Date }>(
    'SELECT version, checksum, applied_at FROM schema_migrations ORDER BY version',
  );
  return new Map(result.rows.map((row) => [row.version, { checksum: row.checksum, appliedAt: row.applied_at }]));
}

export async function migrationStatus(
  connectionString: string,
  dir: string = DEFAULT_MIGRATIONS_DIR,
): Promise<MigrationStatus[]> {
  const files = await loadMigrations(dir);
  return withLockedClient(connectionString, async (client) => {
    const applied = await appliedMigrations(client);
    return files.map((file) => {
      const record = applied.get(file.version);
      return {
        version: file.version,
        name: file.name,
        appliedAt: record?.appliedAt ?? null,
        changed: record !== undefined && record.checksum !== file.checksum,
      };
    });
  });
}

/** 执行全部未执行的迁移，返回这次执行了哪些。 */
export async function migrateUp(
  connectionString: string,
  options: { dir?: string; log?: (line: string) => void } = {},
): Promise<string[]> {
  const files = await loadMigrations(options.dir);
  const log = options.log ?? (() => undefined);
  return withLockedClient(connectionString, async (client) => {
    const applied = await appliedMigrations(client);
    for (const file of files) {
      const record = applied.get(file.version);
      if (record && record.checksum !== file.checksum) {
        throw new Error(`迁移 ${file.version}_${file.name} 已经执行过，但文件内容被改动。请新增迁移，不要修改已执行的文件。`);
      }
    }
    const executed: string[] = [];
    for (const file of files) {
      if (applied.has(file.version)) continue;
      log(`执行 ${file.version}_${file.name}`);
      await client.query('BEGIN');
      try {
        await client.query(file.up);
        await client.query('INSERT INTO schema_migrations (version, name, checksum) VALUES ($1, $2, $3)', [
          file.version,
          file.name,
          file.checksum,
        ]);
        await client.query('COMMIT');
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      }
      executed.push(`${file.version}_${file.name}`);
    }
    return executed;
  });
}

/** 回滚最近执行的 steps 个迁移，返回回滚了哪些。 */
export async function migrateDown(
  connectionString: string,
  options: { dir?: string; steps?: number; log?: (line: string) => void } = {},
): Promise<string[]> {
  const files = await loadMigrations(options.dir);
  const log = options.log ?? (() => undefined);
  const steps = options.steps ?? 1;
  return withLockedClient(connectionString, async (client) => {
    const applied = await appliedMigrations(client);
    const targets = files.filter((file) => applied.has(file.version)).reverse().slice(0, steps);
    const reverted: string[] = [];
    for (const file of targets) {
      if (file.down === null) throw new Error(`迁移 ${file.version}_${file.name} 没有 down 文件，无法回滚`);
      log(`回滚 ${file.version}_${file.name}`);
      await client.query('BEGIN');
      try {
        await client.query(file.down);
        await client.query('DELETE FROM schema_migrations WHERE version = $1', [file.version]);
        await client.query('COMMIT');
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      }
      reverted.push(`${file.version}_${file.name}`);
    }
    return reverted;
  });
}
