/**
 * 存储探测本身的测试：对着本地的对象存储应当全部通过；存储的行为偏离预期时要报得出来。
 */
import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import { runStorageProbe } from '../src/storage-probe';
import { createHarness, emptyPrefix, objectKeys, pendingMultipart, wrapStore, type Harness } from './helpers';

let h: Harness;

before(async () => {
  h = await createHarness();
});
beforeEach(async () => {
  await emptyPrefix(h.realStore, h.prefix);
});
after(async () => {
  await emptyPrefix(h.realStore, h.prefix);
  await h.close();
});

const failed = (result: Awaited<ReturnType<typeof runStorageProbe>>) =>
  result.checks.filter((item) => !item.ok).map((item) => `${item.name}${item.detail ? `（${item.detail}）` : ''}`);

test('对着本地的对象存储：每一项都通过，结束后不留下任何东西', async () => {
  const result = await runStorageProbe(h.realStore, { origin: 'https://damox.example' });
  assert.deepEqual(failed(result), []);
  assert.equal(result.ok, true);
  assert.ok(result.checks.length >= 30, `检查项只有 ${result.checks.length} 个`);
  assert.ok(result.checks.some((item) => item.name === '分片的响应把 ETag 暴露给页面脚本'));
  assert.deepEqual(result.leftover, { objects: 0, multipartUploads: 0 });
  assert.deepEqual(await objectKeys(h.realStore, h.prefix), []);
  assert.equal(await pendingMultipart(h.realStore, h.prefix), 0);
});

test('不给来源（备份桶）：不核对跨域，其余照常', async () => {
  const result = await runStorageProbe(h.realStore);
  assert.deepEqual(failed(result), []);
  assert.ok(!result.checks.some((item) => /来源|预检/.test(item.name)));
});

test('列出来的上传编号每次都不一样（R2 的做法）：照样通过，并在说明里指出来', async () => {
  let serial = 0;
  const aliases = new Map<string, string>();
  const real = (id: string): string => aliases.get(id) ?? id;
  const r2Like = wrapStore(h.realStore, {
    listMultipartUploads: async (options) => {
      const page = await h.realStore.listMultipartUploads(options);
      return {
        ...page,
        uploads: page.uploads.map((upload) => {
          serial += 1;
          aliases.set(`listed-${serial}`, upload.uploadId);
          return { ...upload, uploadId: `listed-${serial}` };
        }),
      };
    },
    abortMultipartUpload: (key, id) => h.realStore.abortMultipartUpload(key, real(id)),
    listParts: (key, id, options) => h.realStore.listParts(key, real(id), options),
    listAllParts: (key, id) => h.realStore.listAllParts(key, real(id)),
  });
  const result = await runStorageProbe(r2Like, { origin: 'https://damox.example' });
  assert.deepEqual(failed(result), []);
  assert.ok(result.notes.some((note) => /不能按编号是否相等/.test(note)), result.notes.join(' | '));
});

test('存储的行为偏离预期时报得出来：中止不生效、别的来源被放行', async () => {
  const broken = wrapStore(h.realStore, { abortMultipartUpload: async () => undefined });
  const result = await runStorageProbe(broken, { origin: 'https://damox.example', expectForeignOriginBlocked: true });
  assert.equal(result.ok, false);
  const names = result.checks.filter((item) => !item.ok).map((item) => item.name);
  assert.ok(names.includes('用列出来的编号中止之后不再列出'), names.join(' | '));
  assert.ok(names.includes('探测用的对象和分片上传已经清干净'), names.join(' | '));
  // 本地的对象存储放行所有来源；线上的桶只应当放行本站。
  assert.ok(names.includes('别的来源的预检被拒绝'), names.join(' | '));
  assert.ok(result.leftover.multipartUploads > 0);
});
