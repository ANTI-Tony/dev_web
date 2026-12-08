/**
 * 上传会话的善后：清除已结束会话留在对象存储上的内容并归还预留；
 * 把过期的会话标记为过期；把卡在中间状态的会话推进下去。
 */
import { cleanupUpload, expireUploads, finishCompleting, type AppContext } from '@damox/api';
import { sql } from 'kysely';
import { enqueue } from '../queue';
import { requireString, type JobDefinition } from './types';

export const cleanupUploadJob: JobDefinition = {
  run: async (ctx, payload) => ({ result: await cleanupUpload(ctx, requireString(payload, 'uploadId')) }),
};

export const expireUploadsJob: JobDefinition = {
  run: async (ctx) => {
    let expired = 0;
    // 每批 100 个；过期的会话会各自产生一条清理事件。
    for (let round = 0; round < 20; round += 1) {
      const count = await expireUploads(ctx, 100);
      expired += count;
      if (count < 100) break;
    }
    return { expired };
  },
};

/** 停在 completing 超过这么久，说明当时的请求没走完，也没有重试。 */
const COMPLETING_STUCK_SECONDS = 120;
/** 校验中的会话超过这么久还没有结果，补发一次校验任务（原任务还在的话不会重复）。 */
const VERIFYING_STUCK_SECONDS = 15 * 60;

export async function recoverUploads(ctx: AppContext): Promise<{ completing: number; verifyingRequeued: number }> {
  const now = ctx.now();
  const stuck = await ctx.db
    .selectFrom('uploads')
    .select('id')
    .where('state', '=', 'completing')
    .where('updated_at', '<', new Date(now.getTime() - COMPLETING_STUCK_SECONDS * 1000))
    .orderBy('updated_at')
    .limit(100)
    .execute();
  let completing = 0;
  for (const { id } of stuck) {
    const result = await finishCompleting(ctx, id);
    if (result.kind !== 'unchanged') completing += 1;
  }

  // 校验任务如果丢了（理论上不会：事件与状态同事务提交），这里补一条。任务表里已有同一个键时什么都不会发生。
  const waiting = await sql<{ id: string; declared_size_bytes: number }>`
    SELECT u.id, u.declared_size_bytes
    FROM uploads u
    WHERE u.state = 'verifying'
      AND u.completed_at < ${new Date(now.getTime() - VERIFYING_STUCK_SECONDS * 1000)}
      AND NOT EXISTS (SELECT 1 FROM jobs j WHERE j.dedupe_key = 'verify:' || u.id::text)
    ORDER BY u.completed_at
    LIMIT 100
  `.execute(ctx.db);
  let verifyingRequeued = 0;
  for (const upload of waiting.rows) {
    const inserted = await enqueue(ctx.db, now, {
      kind: 'verify_upload',
      payload: { uploadId: upload.id },
      dedupeKey: `verify:${upload.id}`,
      sizeHint: upload.declared_size_bytes,
    });
    if (inserted) verifyingRequeued += 1;
  }
  return { completing, verifyingRequeued };
}

export const recoverUploadsJob: JobDefinition = {
  run: async (ctx) => ({ ...(await recoverUploads(ctx)) }),
};
