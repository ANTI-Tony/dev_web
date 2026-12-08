/**
 * 校验上传的文件：流式读取对象，独立计算 SHA-256，同时检查文件头与结构。
 *
 * - 内存有界：字节一边读一边喂给哈希和格式检查器，不落盘、不整段缓存。
 * - 读到一半断了：从已读到的位置用 Range 续读，哈希状态保持不变。
 * - 结果只认服务端自己算出来的：大小、摘要与客户端声明不一致就判失败。
 * - 像可执行文件、压缩包、pickle 的内容判为可疑：隔离、阻止发布并留下审计记录。
 */
import { createHash } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import {
  finalizeVerification,
  isNoSuchKey,
  requireStore,
  type AppContext,
  type FinalizeResult,
  type VerificationOutcome,
} from '@damox/api';
import type { FileFormat } from '@damox/contracts';
import { createInspector, type InspectionResult } from '../inspect/index';
import { Interrupted, PermanentError, requireString, type JobDefinition, type JobTools } from './types';

/** 读到的内容比核对过的大小还长：对象在读取期间变了，这份内容不能用。 */
class ObjectChanged extends Error {}

/** 这么久没有读到新的字节就认为连接卡死，断开重连。 */
const STALL_MS = 60_000;
/** 连续多少次重连都没有任何进展后放弃这一轮（任务会按退避重试）。 */
const MAX_FRUITLESS_RECONNECTS = 4;

export interface VerifyResult {
  result: FinalizeResult | 'not_verifying';
  sha256?: string;
  bytes?: number;
  reconnects?: number;
}

export async function verifyUpload(ctx: AppContext, uploadId: string, tools: JobTools): Promise<VerifyResult> {
  const store = requireStore(ctx);
  const upload = await ctx.db.selectFrom('uploads').selectAll().where('id', '=', uploadId).executeTakeFirst();
  if (!upload || upload.state !== 'verifying') return { result: 'not_verifying' };

  const size = upload.declared_size_bytes;
  const settle = async (outcome: VerificationOutcome, extra: Partial<VerifyResult> = {}): Promise<VerifyResult> => ({
    result: await finalizeVerification(ctx, uploadId, outcome),
    ...extra,
  });

  // 先看对象在不在、有多大：不对就不用读了。
  const head = await store.headObject(upload.object_key);
  if (!head) {
    return settle({
      ok: false,
      kind: 'failed',
      code: 'object_missing',
      message: '对象存储上找不到这个文件的内容。请删除后重新上传。',
    });
  }
  if (head.sizeBytes !== size) {
    return settle({
      ok: false,
      kind: 'failed',
      code: 'size_mismatch',
      message: `文件实际大小是 ${head.sizeBytes} 字节，与声明的 ${size} 字节不一致。`,
    });
  }

  const hash = createHash('sha256');
  const inspector = createInspector(upload.format as FileFormat, { path: upload.path, sizeBytes: size });
  let offset = 0;
  let reconnects = 0;
  let fruitless = 0;
  let lastError: unknown = null;
  let inspectorError: unknown = null;

  while (offset < size) {
    if (tools.signal.aborted) throw new Interrupted();
    const startedAt = offset;
    try {
      const object = await store.getObject(upload.object_key, offset === 0 ? undefined : { start: offset, end: size - 1 });
      // 续读必须拿到 206；拿到 200 说明服务端忽略了 Range，从头给了整个对象，不能接在后面算。
      if (offset > 0 && object.status !== 206) {
        throw new Error(`续读对象时期望 206，实际 ${object.status}`);
      }
      const reader = object.body.getReader();
      let lastProgress = Date.now();
      let finished = false;
      const watchdog = setInterval(() => {
        if (Date.now() - lastProgress > STALL_MS || tools.signal.aborted) {
          void reader.cancel(new Error('读取停滞')).catch(() => undefined);
        }
      }, 2_000);
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) {
            finished = true;
            break;
          }
          if (offset + value.length > size) throw new ObjectChanged();
          hash.update(value);
          offset += value.length;
          lastProgress = Date.now();
          // 检查器出错是我们自己的问题，不是连接问题：记下来，读完后单独处理，不能当成断线重读。
          if (inspectorError === null) {
            try {
              inspector.write(value);
            } catch (error) {
              inspectorError = error;
            }
          }
        }
      } finally {
        clearInterval(watchdog);
        // 没读完就离开：把连接关掉，不留半开的流。
        if (!finished) void reader.cancel().catch(() => undefined);
      }
    } catch (error) {
      if (error instanceof ObjectChanged) {
        return settle({
          ok: false,
          kind: 'failed',
          code: 'size_mismatch',
          message: `文件实际内容超过了声明的 ${size} 字节。请删除后重新上传。`,
        });
      }
      if (isNoSuchKey(error)) {
        return settle({
          ok: false,
          kind: 'failed',
          code: 'object_missing',
          message: '对象存储上找不到这个文件的内容。请删除后重新上传。',
        });
      }
      lastError = error;
    }
    if (tools.signal.aborted) throw new Interrupted();
    if (offset >= size) break;

    // 没读完：从断点续读。有进展就一直续；连续多次毫无进展才放弃。
    reconnects += 1;
    fruitless = offset > startedAt ? 0 : fruitless + 1;
    if (fruitless >= MAX_FRUITLESS_RECONNECTS) {
      throw lastError instanceof Error ? lastError : new Error('读取对象多次中断且没有进展');
    }
    tools.log.warn('读取对象中断，从断点续读', { uploadId, offset, size, reconnects, error: lastError });
    await sleep(Math.min(5_000, 250 * 2 ** fruitless));
  }

  const sha256 = hash.digest('hex');
  let inspection: InspectionResult;
  try {
    if (inspectorError !== null) throw inspectorError;
    inspection = inspector.end();
  } catch (error) {
    // 重试也会在同一个地方出错，而且每次都要把整个对象重读一遍：直接进入死信，由人来处理。
    const detail = error instanceof Error ? error.message : String(error);
    throw new PermanentError(`格式检查器内部出错（${upload.format}，${upload.path}）：${detail}`);
  }
  if (!inspection.ok) {
    return settle(
      {
        ok: false,
        kind: inspection.suspicious ? 'quarantined' : 'failed',
        code: inspection.code ?? 'invalid_structure',
        message: inspection.message ?? '文件结构无效。',
        sha256,
        sizeBytes: offset,
      },
      { sha256, bytes: offset, reconnects },
    );
  }
  return settle(
    {
      ok: true,
      sha256,
      sizeBytes: offset,
      inspection: {
        details: inspection.details,
        references: inspection.references,
        ...(inspection.shard ? { shard: inspection.shard } : {}),
      },
    },
    { sha256, bytes: offset, reconnects },
  );
}

export const verifyUploadJob: JobDefinition = {
  run: async (ctx, payload, tools) => ({ ...(await verifyUpload(ctx, requireString(payload, 'uploadId'), tools)) }),
  // 多次重试仍然读不下来：不让文件永远停在「校验中」，标记失败并说明原因，发布者可以删掉重传。
  onDead: async (ctx, job) => {
    const uploadId = typeof job.payload.uploadId === 'string' ? job.payload.uploadId : null;
    if (!uploadId) return;
    await finalizeVerification(ctx, uploadId, {
      ok: false,
      kind: 'failed',
      code: 'verification_unavailable',
      message: '校验任务多次执行失败，没能完成对这个文件的校验。请删除后重新上传；如果反复出现请联系我们。',
    });
  },
};
