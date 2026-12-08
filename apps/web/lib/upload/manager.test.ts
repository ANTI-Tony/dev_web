import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { CreateUploadResponse, SignedPart, UploadSession } from '../types';
import type { UploadEnv, UploadTransport } from './engine';
import { MemoryStore, createJournal, type UploadJournal } from './journal';
import { UploadManager, type ManagedUpload } from './manager';

/** 最小的假后端：每个文件一片，上传停在闸门处直到测试放行。 */
function setup(maxFiles: number, journal?: UploadJournal) {
  const gates = new Map<string, () => void>();
  const sessions = new Map<string, UploadSession>();
  let counter = 0;
  const transport: UploadTransport = {
    async createUpload(releaseId, input): Promise<CreateUploadResponse> {
      const id = `up_${(counter += 1)}`;
      const session: UploadSession = {
        id,
        releaseId,
        fileId: `file_${counter}`,
        path: input.path,
        sizeBytes: input.sizeBytes,
        partSizeBytes: 1024,
        partCount: 1,
        status: 'uploading',
        expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
        declaredSha256: null,
        uploadedParts: [],
        nextPartsCursor: null,
        failure: null,
      };
      sessions.set(id, session);
      return {
        reused: false,
        upload: session,
        file: {
          id: session.fileId,
          path: input.path,
          sizeBytes: input.sizeBytes,
          sha256: null,
          format: 'gguf',
          state: 'uploading',
          moderation: 'pending',
          failure: null,
          upload: null,
          details: null,
          createdAt: new Date().toISOString(),
        },
      };
    },
    async getUpload(uploadId) {
      const session = sessions.get(uploadId)!;
      if (session.status === 'verifying') session.status = 'verified';
      return { ...session };
    },
    async signParts(uploadId, partNumbers): Promise<SignedPart[]> {
      return partNumbers.map((partNumber) => ({
        partNumber,
        url: `https://storage.test/${uploadId}/${partNumber}`,
        method: 'PUT',
        sizeBytes: sessions.get(uploadId)!.sizeBytes,
        expiresAt: new Date(Date.now() + 900_000).toISOString(),
      }));
    },
    async completeUpload(uploadId) {
      const session = sessions.get(uploadId)!;
      session.status = 'verifying';
      return { ...session };
    },
    putPart(part, _body, options) {
      const uploadId = part.url.split('/')[3]!;
      return new Promise((resolve, reject) => {
        gates.set(sessions.get(uploadId)!.path, () => resolve({ etag: '"e"' }));
        options.signal.addEventListener('abort', () => {
          const error = new Error('aborted');
          error.name = 'AbortError';
          reject(error);
        });
      });
    },
  };
  const env: UploadEnv = {
    now: () => Date.now(),
    sleep: async () => undefined,
    isOnline: () => true,
    waitOnline: async () => undefined,
    random: () => 0.5,
  };
  const manager = new UploadManager(
    { transport, env, hash: async () => 'a'.repeat(64), ...(journal ? { journal } : {}) },
    () => `idem-${Math.random()}`,
    0,
  );
  manager.setMaxConcurrentFiles(maxFiles);
  const phases = () => Object.fromEntries(manager.list('rel').map((upload) => [upload.path, upload.phase]));
  return { manager, gates, phases };
}

async function until(condition: () => boolean, label: string): Promise<void> {
  for (let i = 0; i < 2000; i += 1) {
    if (condition()) return;
    await new Promise((resolve) => setImmediate(resolve));
  }
  assert.fail(`等待超时：${label}`);
}

const file = (size: number) => new Blob([new Uint8Array(size)]);

test('同时上传的文件数不超过上限，其余排队；有文件传完后自动开始下一个', async () => {
  const { manager, gates, phases } = setup(2);
  const settled: ManagedUpload[] = [];
  manager.onSettled((upload) => settled.push(upload));
  for (const name of ['a.gguf', 'b.gguf', 'c.gguf']) manager.add({ releaseId: 'rel', path: name, file: file(10) });

  await until(() => gates.size === 2, '前两个文件开始上传');
  assert.deepEqual(phases(), { 'a.gguf': 'uploading', 'b.gguf': 'uploading', 'c.gguf': 'queued' });
  assert.equal(manager.hasUnfinished(), true);

  gates.get('a.gguf')!();
  await until(() => phases()['a.gguf'] === 'ready' && gates.has('c.gguf'), '第一个传完后第三个开始');
  assert.equal(phases()['c.gguf'], 'uploading');

  gates.get('b.gguf')!();
  gates.get('c.gguf')!();
  await until(() => Object.values(phases()).every((phase) => phase === 'ready'), '全部完成');
  assert.equal(manager.hasUnfinished(), false);
  // 每个文件在进入校验和最终完成时各通知一次，便于界面刷新服务端状态。
  assert.equal(settled.filter((upload) => upload.phase === 'ready').length, 3);
  assert.equal(settled.filter((upload) => upload.phase === 'verifying').length, 3);

  manager.clearSettled('rel');
  assert.deepEqual(manager.list('rel'), []);
});

test('暂停的文件让出名额；移除会停止上传并从列表消失', async () => {
  const { manager, gates, phases } = setup(1);
  const first = manager.add({ releaseId: 'rel', path: 'a.gguf', file: file(10) });
  const second = manager.add({ releaseId: 'rel', path: 'b.gguf', file: file(10) });
  await until(() => gates.has('a.gguf'), '第一个文件开始上传');
  assert.equal(phases()['b.gguf'], 'queued');

  manager.pause(first);
  await until(() => phases()['a.gguf'] === 'paused' && gates.has('b.gguf'), '暂停后第二个文件开始');

  await manager.remove(second);
  assert.deepEqual(Object.keys(phases()), ['a.gguf']);

  gates.clear();
  manager.resume(first);
  await until(() => phases()['a.gguf'] === 'uploading' && gates.has('a.gguf'), '继续第一个文件并重新开始上传分片');
  gates.get('a.gguf')!();
  await until(() => phases()['a.gguf'] === 'ready', '完成');
});

test('撤掉一次尝试（dismiss）保留续传记录；移除（remove）才删除', async () => {
  const store = new MemoryStore();
  const journal = createJournal(() => store);
  const { manager, gates, phases } = setup(2, journal);
  const first = manager.add({ releaseId: 'rel', path: 'a.gguf', file: file(10) });
  const second = manager.add({ releaseId: 'rel', path: 'b.gguf', file: file(10) });
  await until(() => gates.has('a.gguf') && gates.has('b.gguf'), '两个文件都开始上传');
  assert.equal(journal.list().length, 2);

  await manager.dismiss(first);
  assert.deepEqual(Object.keys(phases()), ['b.gguf'], '撤掉的任务从列表消失');
  assert.deepEqual(
    journal.list().map((entry) => entry.path).sort(),
    ['a.gguf', 'b.gguf'],
    '续传记录还在：重新选择文件可以接着传',
  );

  await manager.remove(second);
  assert.deepEqual(Object.keys(phases()), []);
  assert.deepEqual(journal.list().map((entry) => entry.path), ['a.gguf'], '移除会删掉对应的续传记录');
});

test('列表快照在没有变化时保持同一个引用', async () => {
  const { manager, gates } = setup(1);
  manager.add({ releaseId: 'rel', path: 'a.gguf', file: file(10) });
  await until(() => gates.has('a.gguf'), '开始上传');
  const first = manager.list('rel');
  assert.equal(manager.list('rel'), first, '没有变化时应返回同一个数组');
  assert.deepEqual(manager.list('other'), []);
  gates.get('a.gguf')!();
  await until(() => manager.list('rel')[0]?.phase === 'ready', '完成');
  assert.notEqual(manager.list('rel'), first);
});
