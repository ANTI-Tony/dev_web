/**
 * @damox/api 对外的入口。
 *
 * 网页（同源挂载）和后台任务都从这里取用：HTTP 应用、运行上下文，以及需要与 API
 * 保持同一套规则的领域函数（上传状态机、配额、内容回收）。
 * 数据库迁移在 `@damox/api/migrate`，测试辅助在 `@damox/api/testing`。
 */
export { loadConfig, ConfigError } from './config';
export type { BackupConfig, Config, Environment, StorageConfig } from './config';
export { createContext, requireStore, StorageOpsRecorder } from './context';
export type { AppContext, ContextOptions, Hooks } from './context';
export { createApp, handlers } from './http/app';
export type { AppOptions } from './http/app';
export { sessionCookieName } from './http/session';

export { createDb, inTransaction, isUniqueViolation, pgErrorCode } from './db/connection';
export type { Db, DbOrTx, Tx } from './db/connection';
export type * from './db/schema';

export { AppError, errors, isAppError } from './lib/errors';
export { createLogger, redact, redactString } from './lib/logger';
export type { Logger, LogLevel } from './lib/logger';
export { newId } from './lib/ids';
export { hmacHex, randomToken, sha256Hex } from './lib/crypto';

export { S3ObjectStore, StorageError, OPERATION_CLASS, isNoSuchKey, isNoSuchUpload } from './storage/s3';
export type { ObjectStore, StorageOperation, StoredObject, StoredPart, PendingMultipartUpload } from './storage/s3';

export { audit } from './domain/audit';
export { emit } from './domain/outbox';
export type { OutboxTopic } from './domain/outbox';
export { FLAG_BACKUP_STATE, FLAG_UPLOADS_PAUSED, getFlag, setFlag, uploadsPaused } from './domain/flags';
export type { BackupStateFlag, UploadsPausedFlag } from './domain/flags';
export { applyQuota, lockQuota, lockQuotas, settleReservation } from './domain/quota';
export { orphanUnreferencedBlobs } from './domain/blobs';
export {
  checkParts,
  cleanupUpload,
  expireUploads,
  finalizeVerification,
  finishCompleting,
} from './domain/uploads';
export type { CleanupResult, FinalizeResult, VerificationOutcome } from './domain/uploads';
export { collectOpsStats, estimateStorageCostUsd, R2_PRICING } from './domain/stats';
export { MetricsRecorder, METRIC_BUCKET_SECONDS, metricBucket, readMetricTotals } from './domain/metrics';
export type { MetricName, MetricTotals } from './domain/metrics';
export { recountAll } from './domain/recount';
export type { QuotaDrift, RecountReport } from './domain/recount';
