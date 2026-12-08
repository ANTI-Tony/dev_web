/**
 * @damox/jobs 对外的入口：队列、outbox 转发、各项后台处理，以及给无服务器环境用的 drainOnce。
 * 常驻进程的入口是 src/worker.ts，运维命令在 src/cli.ts。
 */
export { sendAlert, sendAlertThrottled } from './alerts';
export type { Alert } from './alerts';
export { backupStatus, openBackupStore, pruneUnknown, restoreFromBackup, runBackup, verifyBackup } from './backup';
export type { BackupProblem, BackupRunResult, BackupStatus, RestoreResult, VerifyResult as BackupVerifyResult } from './backup';
export { drainOnce } from './drain';
export type { DrainOptions, DrainResult } from './drain';
export { FLAG_JOBS_PAUSED, jobsPaused, setJobsPaused } from './flags';
export type { JobsPausedFlag } from './flags';
export { Interrupted, PermanentError, jobDefinitions } from './handlers/index';
export type { JobDefinition, JobHandler, JobTools } from './handlers/index';
export { recoverUploads } from './handlers/cleanup';
export { gcBlobs } from './handlers/gc';
export type { GcResult } from './handlers/gc';
export { RETENTION_DAYS, maintenance } from './handlers/maintenance';
export { reconcileStorage } from './handlers/reconcile';
export type { ReconcileOptions, ReconcileReport } from './handlers/reconcile';
export { verifyUpload } from './handlers/verify';
export type { VerifyResult } from './handlers/verify';
export { watch } from './handlers/watch';
export type { WatchResult } from './handlers/watch';
export { backoffSeconds, claim, complete, enqueue, fail, heartbeat, reclaimExpired, release, retryDead } from './queue';
export type { ClaimOptions, EnqueueInput, FailOutcome } from './queue';
export { jobForEvent, relayOutbox } from './relay';
export { handleDead, runNext } from './runner';
export type { RunOptions, RunOutcome, RunResult, StopReason } from './runner';
export { SCHEDULE, enqueueDue, slotOf } from './scheduler';
export type { ScheduleEntry } from './scheduler';
export { runStorageProbe } from './storage-probe';
export type { ProbeCheck, ProbeOptions, ProbeResult } from './storage-probe';
