/**
 * 主链路：注册用户 → 建仓库 → 草稿 → 多文件分片上传 → 校验 → 发布 → 匿名搜索与下载 → 星标。
 */
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { MIB } from '@damox/contracts';
import type { AppContext } from '../src/context';
import {
  addReadyFile,
  createRepoWithDraft,
  createTestContext,
  createUser,
  deterministicBytes,
  fillCardAndPublish,
  sha256Of,
  testClient,
  type TestClient,
  type TestUser,
} from '../src/testing/index';

let ctx: AppContext;
let api: TestClient;
let alice: TestUser;
let bob: TestUser;

before(async () => {
  ctx = await createTestContext();
  api = testClient(ctx);
  alice = await createUser(ctx, 'alice');
  bob = await createUser(ctx, 'bob');
});
after(async () => {
  await ctx.close();
});

test('A 发布模型，B 搜索、点星并下载，摘要与原文件一致', async () => {
  const a = api.as(alice.cookie);
  const b = api.as(bob.cookie);
  const anonymous = api.as(undefined);

  const { repo, release } = await createRepoWithDraft(a, { name: 'Tiny-Chat', summary: '端侧中文对话小模型' });
  assert.equal(repo.published, false);

  // B 和匿名访客都看不到 A 的草稿。
  await b.expect(404, 'GET', '/repos/alice/tiny-chat');
  await anonymous.expect(404, 'GET', `/releases/${release.id}`);

  const weights = deterministicBytes(5 * MIB + 4321, 7);
  const config = new TextEncoder().encode('{"architecture":"tiny"}');
  const weightFile = await addReadyFile(ctx, a, release.id, 'tiny-chat.Q4_K_M.gguf', weights, {
    details: { architecture: 'llama', quantization: 'Q4_K_M' },
  });
  await addReadyFile(ctx, a, release.id, 'config.json', config);

  const published = await fillCardAndPublish(a, release.id);
  assert.equal(published.state, 'published');
  assert.equal(published.permalink, 'http://localhost:3000/alice/tiny-chat/releases/v1.0.0');
  assert.equal(published.manifest?.files.length, 2);
  assert.equal(published.manifest?.totalSizeBytes, weights.length + config.length);

  // B 搜索得到，匿名访客也能看到。
  const found = await b.expect(200, 'GET', '/repos', { query: { q: '中文对话' } });
  assert.deepEqual(found.items.map((item: { slug: string }) => item.slug), ['tiny-chat']);
  const detail = await anonymous.expect(200, 'GET', '/repos/alice/tiny-chat');
  assert.equal(detail.latestVersion, 'v1.0.0');
  assert.deepEqual(detail.formats, ['gguf']);

  // 点星：重复请求只计一颗。
  assert.deepEqual(await b.expect(200, 'PUT', `/repos/${repo.id}/star`), { starred: true, starCount: 1 });
  assert.deepEqual(await b.expect(200, 'PUT', `/repos/${repo.id}/star`), { starred: true, starCount: 1 });
  const stars = await b.expect(200, 'GET', '/me/stars');
  assert.deepEqual(stars.items.map((item: { id: string }) => item.id), [repo.id]);
  assert.equal((await a.expect(200, 'GET', '/repos/alice/tiny-chat')).starCount, 1);

  // 下载：授权里的大小和摘要与 A 的原文件一致，实际下载到的内容也一致。
  const grant = await anonymous.expect(200, 'GET', `/releases/${release.id}/files/${weightFile.fileId}/download`);
  assert.equal(grant.sizeBytes, weights.length);
  assert.equal(grant.sha256, sha256Of(weights));
  const downloaded = new Uint8Array(await (await fetch(grant.url)).arrayBuffer());
  assert.equal(sha256Of(downloaded), sha256Of(weights));

  // 配额：预留全部归集为实际用量。
  const me = await a.expect(200, 'GET', '/me');
  assert.equal(me.quota.usedBytes, weights.length + config.length);
  assert.equal(me.quota.reservedBytes, 0);
});
