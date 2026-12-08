-- 回滚 0001_init：按依赖的反序删除全部表。扩展 pg_trgm 保留（可能被其他库对象使用）。
-- 这会清空所有业务数据，只应在预发布环境或新库上执行。

ALTER TABLE IF EXISTS repositories DROP CONSTRAINT IF EXISTS repositories_latest_release_fk;

DROP TABLE IF EXISTS reconciliation_runs;
DROP TABLE IF EXISTS storage_ops;
DROP TABLE IF EXISTS system_flags;
DROP TABLE IF EXISTS rate_limits;
DROP TABLE IF EXISTS download_sessions;
DROP TABLE IF EXISTS idempotency_keys;
DROP TABLE IF EXISTS audit_events;
DROP TABLE IF EXISTS reports;
DROP TABLE IF EXISTS jobs;
DROP TABLE IF EXISTS outbox;
DROP TABLE IF EXISTS stars;
DROP TABLE IF EXISTS reservations;
DROP TABLE IF EXISTS upload_parts;
DROP TABLE IF EXISTS uploads;
DROP TABLE IF EXISTS release_files;
DROP TABLE IF EXISTS blobs;
DROP TABLE IF EXISTS releases;
DROP TABLE IF EXISTS repositories;
DROP TABLE IF EXISTS quota_ledger;
DROP TABLE IF EXISTS quotas;
DROP TABLE IF EXISTS auth_flows;
DROP TABLE IF EXISTS sessions;
DROP TABLE IF EXISTS identities;
DROP TABLE IF EXISTS users;
