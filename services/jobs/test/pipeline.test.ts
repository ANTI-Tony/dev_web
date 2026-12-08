/**
 * 上传之后的校验流水线，走真实的对象存储：
 * 流式计算 SHA-256、检查文件头与结构、归集账务；以及断线续读、执行者崩溃、重复执行、死信。
 */
import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import { StorageError, type AppContext } from '@damox/api';
import {
  createRepoWithDraft,
  createUser,
  deterministicBytes,
  putParts,
  resetDatabase,
  sha256Of,
  testClient,
  uploadBytes,
  type TestClient,
} from '@damox/api/testing';
import { MIB, type CreateUploadResponse, type ReleaseDetail } from '@damox/contracts';
import { drainOnce } from '../src/drain';
import { verifyUpload } from '../src/handlers/verify';
import { DISGUISES, buildGguf, buildSafetensors, utf8 } from '../src/inspect/testing';
import { claim } from '../src/queue';
import { relayOutbox } from '../src/relay';
import { createHarness, emptyPrefix, objectKeys, useStore, wrapStore, type Harness } from './helpers';

let h: Harness;
let ctx: AppContext;
let a: TestClient;
let releaseId: string;
let aliceId: string;

/** 约 6 MiB 的 GGUF：按 5 MiB 分片会分成两片。 */
const gguf = buildGguf({ tensors: [{ name: 'blk.0.attn_q.weight', dims: [1024, 1536] }], name: 'Pipeline Test' });

before(async () => {
  h = await createHarness();
  ctx = h.ctx;
});
beforeEach(async () => {
  h.clock.offsetMs = 0;
  h.alerts.received.length = 0;
  useStore(ctx, h.realStore);
  await emptyPrefix(h.realStore, h.prefix);
  await resetDatabase(ctx.db);
  const alice = await createUser(ctx, 'alice');
  aliceId = alice.id;
  a = testClient(ctx).as(alice.cookie);
  releaseId = (await createRepoWithDraft(a, { name: 'weights' })).release.id;
});
after(async () => h.close());

const drain = (extra: Partial<Parameters<typeof drainOnce>[1]> = {}) =>
  drainOnce(ctx, { budgetMs: 60_000, schedule: false, ...extra });
const files = async () => (await a.expect<ReleaseDetail>(200, 'GET', `/releases/${releaseId}`)).files;
const fileAt = async (path: string) => (await files()).find((file) => file.path === path)!;
const quota = async () => (await a.expect(200, 'GET', '/me')).quota as { usedBytes: number; reservedBytes: number };
const ledgerKinds = async () =>
  (await ctx.db.selectFrom('quota_ledger').select('kind').where('user_id', '=', aliceId).orderBy('id').execute()).map(
    (row) => row.kind,
  );
const tools = () => ({ signal: new AbortController().signal, log: ctx.log });

test('有效的 GGUF：流式校验通过，摘要由服务端独立计算，账务只归集一次', async () => {
  assert.ok(gguf.length > 5 * MIB, '样本应当跨两个分片');
  const { session } = await uploadBytes(a, releaseId, 'model-q4.gguf', gguf);
  assert.equal(session.status, 'verifying');
  assert.equal((await fileAt('model-q4.gguf')).state, 'verifying');
  assert.deepEqual(await quota().then((q) => [q.usedBytes, q.reservedBytes]), [0, gguf.length]);

  const result = await drain();
  assert.equal(result.outcomes.succeeded, 1);
  assert.equal(result.backlog, 0);

  const file = await fileAt('model-q4.gguf');
  assert.equal(file.state, 'ready');
  assert.equal(file.sha256, sha256Of(gguf));
  assert.equal(file.details?.architecture, 'llama');
  assert.equal(file.details?.name, 'Pipeline Test');
  assert.deepEqual(await quota().then((q) => [q.usedBytes, q.reservedBytes]), [gguf.length, 0]);
  assert.deepEqual(await ledgerKinds(), ['reserve', 'commit']);

  // 读取对象的次数记进了操作计数，用于费用估算。
  const ops = await ctx.db.selectFrom('storage_ops').select(['operation', 'op_class', 'hits']).execute();
  const get = ops.find((row) => row.operation === 'GetObject');
  assert.ok(get && get.hits >= 1 && get.op_class === 'B');

  // 再跑一轮什么都不会发生。
  const again = await drain();
  assert.equal(again.ran, 0);
});

test('SafeTensors、JSON 与文本各自按自己的规则检查', async () => {
  const st = buildSafetensors([{ name: 'encoder.weight', dtype: 'F32', shape: [4, 8] }], { format: 'pt' });
  await uploadBytes(a, releaseId, 'model.safetensors', st);
  await uploadBytes(a, releaseId, 'config.json', utf8(JSON.stringify({ hidden_size: 64, layers: [1, 2, 3] })));
  await uploadBytes(a, releaseId, 'broken.json', utf8('{"hidden_size": 64,'));
  await uploadBytes(a, releaseId, 'NOTES.md', utf8('# 说明\n\n量化方式：Q4_K_M。\n'));
  await uploadBytes(a, releaseId, 'bad.txt', new Uint8Array([0x48, 0x69, 0xff, 0xfe, 0x00, 0x41]));
  await drain();

  const byPath = Object.fromEntries((await files()).map((file) => [file.path, file]));
  assert.equal(byPath['model.safetensors']!.state, 'ready');
  assert.equal(byPath['config.json']!.state, 'ready');
  assert.equal(byPath['NOTES.md']!.state, 'ready');
  assert.equal(byPath['broken.json']!.state, 'failed');
  assert.ok(byPath['broken.json']!.failure?.message);
  assert.equal(byPath['bad.txt']!.state, 'failed');
});

test('声明的摘要与实际内容不符：失败，并清除对象、归还预留', async () => {
  const wrong = sha256Of(deterministicBytes(64, 9));
  const created = await a.expect<CreateUploadResponse>(201, 'POST', `/releases/${releaseId}/uploads`, {
    body: { path: 'model.gguf', sizeBytes: gguf.length, sha256: wrong },
  });
  const parts = await putParts(a, created.upload!.id, created.upload!, gguf);
  await a.expect(202, 'POST', `/uploads/${created.upload!.id}/complete`, { body: { sha256: wrong, parts } });
  await drain();

  const file = await fileAt('model.gguf');
  assert.equal(file.state, 'failed');
  assert.equal(file.failure?.code, 'sha256_mismatch');
  assert.deepEqual(await objectKeys(h.realStore, h.prefix), [], '失败的内容不应留在对象存储上');
  assert.deepEqual(await quota().then((q) => [q.usedBytes, q.reservedBytes]), [0, 0]);
  assert.deepEqual(await ledgerKinds(), ['reserve', 'release']);
});

test('文件头不对或内容被截断：失败并给出原因', async () => {
  await uploadBytes(a, releaseId, 'random.gguf', deterministicBytes(200_000, 3));
  // 三个张量的文件，从第二个张量中间截断：最后一个张量的数据完全不在文件里。
  const three = buildGguf({
    tensors: [
      { name: 'blk.0.weight', dims: [256, 256] },
      { name: 'blk.1.weight', dims: [256, 256] },
      { name: 'output.weight', dims: [256, 256] },
    ],
  });
  await uploadBytes(a, releaseId, 'cut.gguf', three.subarray(0, Math.floor(three.length / 2)));
  await drain();
  const random = await fileAt('random.gguf');
  assert.equal(random.state, 'failed');
  assert.equal(random.failure?.code, 'bad_magic');
  const cut = await fileAt('cut.gguf');
  assert.equal(cut.state, 'failed');
  assert.equal(cut.failure?.code, 'truncated');
  assert.deepEqual(await objectKeys(h.realStore, h.prefix), []);
});

test('伪装成权重的可执行文件、压缩包和 pickle：隔离、留下审计记录、不能发布', async () => {
  const pick = (name: string) => DISGUISES.find((item) => item.name === name)!.bytes;
  await uploadBytes(a, releaseId, 'model.gguf', pick('elf'));
  await uploadBytes(a, releaseId, 'model.safetensors', pick('zip'));
  await uploadBytes(a, releaseId, 'model.onnx', pick('pickle-4'));
  await uploadBytes(a, releaseId, 'model.tflite', pick('pe'));
  await drain();

  for (const file of await files()) {
    assert.equal(file.state, 'quarantined', `${file.path} 应当被隔离`);
    assert.equal(file.sha256, null);
  }
  const audits = await ctx.db
    .selectFrom('audit_events')
    .select(['action', 'metadata', 'actor_kind'])
    .where('action', '=', 'file.quarantine')
    .execute();
  assert.equal(audits.length, 4);
  assert.ok(audits.every((event) => event.actor_kind === 'system'));
  assert.ok(audits.every((event) => typeof (event.metadata as { sha256?: unknown }).sha256 === 'string'), '审计记录保留内容的摘要');
  assert.deepEqual(await objectKeys(h.realStore, h.prefix), [], '可疑内容不保留');

  const publish = await a.post(`/releases/${releaseId}/publish`, { body: {} });
  assert.notEqual(publish.status, 200);
});

test('读到一半连接断开：从断点续读，摘要仍然正确', async () => {
  await uploadBytes(a, releaseId, 'model.gguf', gguf);
  const ranges: Array<{ start: number; end: number } | undefined> = [];
  let passed = 0;
  useStore(
    ctx,
    wrapStore(h.realStore, {
      getObject: async (key, range) => {
        ranges.push(range);
        const object = await h.realStore.getObject(key, range);
        if (ranges.length > 1) return object;
        // 第一次只放行大约 1 MiB，然后让连接出错。
        const reader = object.body.getReader();
        const body = new ReadableStream<Uint8Array>({
          async pull(controller) {
            const { done, value } = await reader.read();
            if (done) return controller.close();
            if (passed + value.length > MIB) {
              await reader.cancel();
              return controller.error(new Error('模拟：连接被重置'));
            }
            passed += value.length;
            controller.enqueue(value);
          },
        });
        return { ...object, body };
      },
    }),
  );
  await drain();

  assert.equal(ranges.length, 2);
  assert.equal(ranges[0], undefined);
  assert.ok(passed > 0 && passed <= MIB);
  assert.deepEqual(ranges[1], { start: passed, end: gguf.length - 1 }, '续读应当正好从已读到的位置开始');
  const file = await fileAt('model.gguf');
  assert.equal(file.state, 'ready');
  assert.equal(file.sha256, sha256Of(gguf));
});

test('执行者中途崩溃：租约到期后由别的执行者重做，不会重复记账', async () => {
  const { session } = await uploadBytes(a, releaseId, 'model.gguf', gguf);
  await relayOutbox(ctx);
  // 一个执行者领走了校验任务，然后就没了下文。
  const lost = await claim(ctx.db, { workerId: 'crashed-worker', now: ctx.now(), leaseSeconds: 60 });
  assert.equal(lost?.kind, 'verify_upload');
  assert.equal((await drain()).ran, 0, '任务还在别人手里');
  assert.equal((await fileAt('model.gguf')).state, 'verifying');

  h.clock.offsetMs = 180_000;
  const result = await drain();
  assert.equal(result.reclaimed, 1);
  assert.equal(result.outcomes.succeeded, 1);
  assert.equal((await fileAt('model.gguf')).state, 'ready');
  assert.deepEqual(await ledgerKinds(), ['reserve', 'commit']);
  const job = await ctx.db.selectFrom('jobs').select(['attempts', 'state']).where('dedupe_key', '=', `verify:${session.id}`).executeTakeFirstOrThrow();
  assert.deepEqual(job, { attempts: 2, state: 'succeeded' });
});

test('同一个校验任务被两个执行者同时执行：只归集一次', async () => {
  const { session } = await uploadBytes(a, releaseId, 'model.gguf', gguf);
  const results = await Promise.all([verifyUpload(ctx, session.id, tools()), verifyUpload(ctx, session.id, tools())]);
  const outcomes = results.map((item) => item.result).sort();
  assert.equal(outcomes.filter((item) => item === 'ready').length, 1, `应当只有一方归集成功，实际 ${outcomes.join('、')}`);
  assert.ok(outcomes.some((item) => item === 'skipped' || item === 'not_verifying'));

  const blobs = await ctx.db.selectFrom('blobs').select('id').execute();
  assert.equal(blobs.length, 1);
  assert.deepEqual(await ledgerKinds(), ['reserve', 'commit']);
  assert.deepEqual(await quota().then((q) => [q.usedBytes, q.reservedBytes]), [gguf.length, 0]);
});

test('同一仓库里内容相同的文件只保留一份，多出来的对象被清除', async () => {
  const small = buildGguf({ name: 'Dup' });
  await uploadBytes(a, releaseId, 'a.gguf', small);
  await drain();
  await uploadBytes(a, releaseId, 'copy/b.gguf', small);
  const result = await drain();
  assert.ok((result.outcomes.succeeded ?? 0) >= 2, '校验任务和随后的清理任务都应执行');

  const all = await files();
  assert.deepEqual(all.map((file) => file.state), ['ready', 'ready']);
  assert.equal(new Set(all.map((file) => file.sha256)).size, 1);
  assert.equal((await ctx.db.selectFrom('blobs').select('id').execute()).length, 1);
  assert.equal((await objectKeys(h.realStore, h.prefix)).length, 1);
  assert.deepEqual(await quota().then((q) => [q.usedBytes, q.reservedBytes]), [small.length, 0]);
});

test('校验前对象已经不在了：标记失败，不会一直停在校验中', async () => {
  await uploadBytes(a, releaseId, 'model.gguf', gguf);
  for (const key of await objectKeys(h.realStore, h.prefix)) await h.realStore.deleteObject(key);
  await drain();
  const file = await fileAt('model.gguf');
  assert.equal(file.state, 'failed');
  assert.equal(file.failure?.code, 'object_missing');
  assert.deepEqual(await quota().then((q) => [q.usedBytes, q.reservedBytes]), [0, 0]);
});

test('对象存储一直读不出来：重试用尽后进入死信，文件标记失败并告警', async () => {
  const small = buildGguf({ name: 'Unreadable' });
  const { session } = await uploadBytes(a, releaseId, 'model.gguf', small);
  await relayOutbox(ctx);
  await ctx.db.updateTable('jobs').set({ max_attempts: 2 }).where('dedupe_key', '=', `verify:${session.id}`).execute();
  useStore(
    ctx,
    wrapStore(h.realStore, {
      getObject: async () => {
        throw new StorageError(503, 'SlowDown', '模拟：对象存储暂时不可用');
      },
    }),
  );

  const first = await drain();
  assert.equal(first.outcomes.retry, 1);
  assert.equal((await fileAt('model.gguf')).state, 'verifying', '还有重试机会时保持校验中');

  h.clock.offsetMs = 60_000;
  const second = await drain();
  assert.equal(second.outcomes.dead, 1);
  const file = await fileAt('model.gguf');
  assert.equal(file.state, 'failed');
  assert.equal(file.failure?.code, 'verification_unavailable');
  const alert = h.alerts.received.find((item) => item.kind === 'job.dead');
  assert.ok(alert, '死信应当通知负责人');
  assert.equal(alert.severity, 'critical');

  // 存储恢复后，失败的会话照常清理、归还预留。
  useStore(ctx, h.realStore);
  await drain();
  assert.deepEqual(await quota().then((q) => [q.usedBytes, q.reservedBytes]), [0, 0]);
  assert.deepEqual(await objectKeys(h.realStore, h.prefix), []);
});
