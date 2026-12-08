/**
 * outbox 转发：把业务事务里写下的事件变成队列里的任务。
 *
 * 事件与业务数据在同一个事务里提交，所以不会出现「数据改了但任务没发出去」；
 * 事件转成任务、标记为已转发也在同一个事务里，所以每个事件恰好转发一次。
 */
import { inTransaction, type AppContext } from '@damox/api';
import { enqueue, type EnqueueInput } from './queue';

interface OutboxEvent {
  id: number;
  topic: string;
  payload: Record<string, unknown>;
}

/** 事件对应的任务；不需要后台处理的事件返回 null。 */
export function jobForEvent(event: OutboxEvent): EnqueueInput | null {
  const payload = event.payload;
  switch (event.topic) {
    case 'upload.completed':
      return {
        kind: 'verify_upload',
        payload: { uploadId: payload.uploadId },
        dedupeKey: `verify:${String(payload.uploadId)}`,
        sizeHint: Number(payload.sizeBytes ?? 0),
      };
    case 'upload.cleanup':
      return {
        kind: 'cleanup_upload',
        payload: { uploadId: payload.uploadId },
        dedupeKey: `cleanup:${String(payload.uploadId)}`,
      };
    case 'blob.purge':
      return { kind: 'gc_blobs', payload: { blobIds: payload.blobIds }, dedupeKey: `purge:${event.id}` };
    case 'report.created':
      return {
        kind: 'alert',
        payload: {
          kind: 'report.created',
          severity: payload.rightsHolder ? 'warning' : 'info',
          title: payload.rightsHolder ? '收到权利人提交的举报，请尽快处理' : '收到新的举报',
          details: { reportId: payload.reportId, category: payload.category },
        },
        dedupeKey: `alert:report:${String(payload.reportId)}`,
        maxAttempts: 5,
      };
    default:
      // release.published、repo.taken_down 等目前没有后台动作；保留事件记录，便于以后接入索引或通知。
      return null;
  }
}

export async function relayOutbox(ctx: AppContext, batchSize = 200): Promise<{ dispatched: number; enqueued: number }> {
  let dispatched = 0;
  let enqueued = 0;
  for (;;) {
    const batch = await inTransaction(ctx.db, async (tx) => {
      const now = ctx.now();
      const events = await tx
        .selectFrom('outbox')
        .select(['id', 'topic', 'payload'])
        .where('dispatched_at', 'is', null)
        .orderBy('id')
        .limit(batchSize)
        .forUpdate()
        .skipLocked()
        .execute();
      let created = 0;
      for (const event of events) {
        const job = jobForEvent(event);
        if (job && (await enqueue(tx, now, job))) created += 1;
      }
      if (events.length > 0) {
        await tx
          .updateTable('outbox')
          .set({ dispatched_at: now })
          .where(
            'id',
            'in',
            events.map((event) => event.id),
          )
          .execute();
      }
      return { count: events.length, created };
    });
    dispatched += batch.count;
    enqueued += batch.created;
    if (batch.count < batchSize) break;
  }
  return { dispatched, enqueued };
}
