/** 任务种类与处理器的对应表。 */
import { sendAlert, type Alert } from '../alerts';
import { backupBlobsJob } from '../backup';
import { cleanupUploadJob, expireUploadsJob, recoverUploadsJob } from './cleanup';
import { gcBlobsJob } from './gc';
import { maintenanceJob } from './maintenance';
import { reconcileStorageJob } from './reconcile';
import { PermanentError, type JobDefinition } from './types';
import { verifyUploadJob } from './verify';
import { watchJob } from './watch';

const SEVERITIES = new Set(['info', 'warning', 'critical']);

const alertJob: JobDefinition = {
  run: async (ctx, payload) => {
    if (typeof payload.title !== 'string' || typeof payload.kind !== 'string') {
      throw new PermanentError('告警任务缺少 kind 或 title');
    }
    const severity = SEVERITIES.has(String(payload.severity)) ? (payload.severity as Alert['severity']) : 'warning';
    const delivered = await sendAlert(ctx, {
      kind: payload.kind,
      severity,
      title: payload.title,
      details: (payload.details as Record<string, unknown> | undefined) ?? {},
    });
    return { delivered };
  },
};

export const jobDefinitions: Record<string, JobDefinition> = {
  verify_upload: verifyUploadJob,
  cleanup_upload: cleanupUploadJob,
  gc_blobs: gcBlobsJob,
  expire_uploads: expireUploadsJob,
  recover_uploads: recoverUploadsJob,
  reconcile_storage: reconcileStorageJob,
  watch: watchJob,
  maintenance: maintenanceJob,
  backup_blobs: backupBlobsJob,
  alert: alertJob,
};

/** 需要对象存储才能执行的任务；没有接入对象存储时不排定时任务里的这几种。 */
export const STORAGE_JOB_KINDS = new Set([
  'verify_upload',
  'cleanup_upload',
  'gc_blobs',
  'recover_uploads',
  'reconcile_storage',
  'backup_blobs',
]);

/** 需要备份桶的凭证才能执行的任务：没有配置备份的执行者既不排也不领。 */
export const BACKUP_JOB_KINDS = ['backup_blobs'];

export { Interrupted, PermanentError } from './types';
export type { JobDefinition, JobHandler, JobTools } from './types';
