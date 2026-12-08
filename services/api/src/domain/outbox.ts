import type { DbOrTx } from '../db/connection';

/**
 * 事务内发出的事件。转发器（services/jobs）把需要处理的事件变成队列里的任务。
 *
 * - upload.completed  对象已合并，等待流式校验        { uploadId, sizeBytes }
 * - upload.cleanup    会话已结束，清除对象或未完成的分片 { uploadId }
 * - blob.purge        加急处置：立即回收这些内容        { blobIds }
 * - release.published / release.removed / repo.deleted / repo.taken_down / repo.restored
 * - report.created    新举报，通知值班                  { reportId, category }
 */
export type OutboxTopic =
  | 'upload.completed'
  | 'upload.cleanup'
  | 'blob.purge'
  | 'release.published'
  | 'release.removed'
  | 'release.taken_down'
  | 'release.restored'
  | 'repo.deleted'
  | 'repo.taken_down'
  | 'repo.restored'
  | 'report.created';

export async function emit(
  tx: DbOrTx,
  now: Date,
  topic: OutboxTopic,
  payload: Record<string, unknown>,
): Promise<void> {
  await tx.insertInto('outbox').values({ topic, payload: JSON.stringify(payload), created_at: now }).execute();
}
