/**
 * 仓库：创建规则、幂等、版本戳、可见性、搜索（中文子串与英文前缀）、筛选、分页与星标。
 */
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import type { RepoSummary } from '@damox/contracts';
import type { AppContext } from '../src/context';
import {
  addReadyFile,
  createRepoWithDraft,
  createTestContext,
  createUser,
  deterministicBytes,
  fillCardAndPublish,
  testClient,
  type TestClient,
  type TestUser,
} from '../src/testing/index';

let ctx: AppContext;
let api: TestClient;
let alice: TestUser;
let bob: TestUser;
let seed = 100;

/** 建仓库并发布一个只含一个小权重文件的版本。 */
async function publishRepo(
  owner: TestUser,
  input: { name: string; summary: string; task?: string; license?: string; file?: string },
) {
  const client = api.as(owner.cookie);
  const { repo, release } = await createRepoWithDraft(client, input);
  seed += 1;
  await addReadyFile(ctx, client, release.id, input.file ?? 'model.gguf', deterministicBytes(2048, seed));
  await fillCardAndPublish(client, release.id);
  return repo;
}

const names = (page: { items: RepoSummary[] }) => page.items.map((item) => `${item.owner.handle}/${item.name}`);
const search = async (query: Record<string, string | number>) => api.expect(200, 'GET', '/repos', { query });

before(async () => {
  ctx = await createTestContext();
  api = testClient(ctx);
  alice = await createUser(ctx, 'alice');
  bob = await createUser(ctx, 'bob-smith');
  await publishRepo(alice, { name: 'TinyLlama-Chat', summary: '端侧中文对话小模型，适合离线问答', task: 'chat' });
  await publishRepo(alice, { name: 'Invoice-Extract', summary: '发票与合同的信息抽取', task: 'information-extraction', license: 'mit', file: 'model.safetensors' });
  await publishRepo(bob, { name: 'zh-embed-small', summary: '中文向量模型，检索用', task: 'embedding', file: 'model.onnx' });
  await publishRepo(bob, { name: 'Sentiment.v2', summary: '评论情感分类 a_b，准确率 100%', task: 'text-classification', license: 'cc-by-4.0', file: 'model.tflite' });
  // 只有草稿、没有发布的仓库。
  await createRepoWithDraft(api.as(alice.cookie), { name: 'Secret-Draft', summary: '尚未发布的中文对话实验' });
});
after(async () => {
  await ctx.close();
});

test('中文子串搜索', async () => {
  assert.deepEqual(names(await search({ q: '中文对话' })), ['alice/TinyLlama-Chat']);
  assert.deepEqual(names(await search({ q: '离线问答' })), ['alice/TinyLlama-Chat']);
  // 两个字的子串同样命中（短于三个字符时不走索引，结果不变）。
  assert.deepEqual(names(await search({ q: '发票' })), ['alice/Invoice-Extract']);
  assert.deepEqual(names(await search({ q: '中文' })).sort(), ['alice/TinyLlama-Chat', 'bob-smith/zh-embed-small']);
  assert.deepEqual(names(await search({ q: '不存在的词' })), []);
  // 任务标签的中文名也能搜到。
  assert.deepEqual(names(await search({ q: '信息抽取' })), ['alice/Invoice-Extract']);
  assert.deepEqual(names(await search({ q: '向量表示' })), ['bob-smith/zh-embed-small']);
});

test('英文前缀搜索，不区分大小写', async () => {
  assert.deepEqual(names(await search({ q: 'tiny' })), ['alice/TinyLlama-Chat']);
  assert.deepEqual(names(await search({ q: 'TINYLL' })), ['alice/TinyLlama-Chat']);
  assert.deepEqual(names(await search({ q: 'invo' })), ['alice/Invoice-Extract']);
  // 用户名前缀，以及「用户名/仓库名」的写法。
  assert.deepEqual(names(await search({ q: 'bob-s' })).sort(), ['bob-smith/Sentiment.v2', 'bob-smith/zh-embed-small']);
  assert.deepEqual(names(await search({ q: 'alice/tiny' })), ['alice/TinyLlama-Chat']);
  assert.deepEqual(names(await search({ q: 'embedding' })), ['bob-smith/zh-embed-small']);
});

test('多个词需要同时命中；通配符按字面处理', async () => {
  assert.deepEqual(names(await search({ q: 'tiny 对话' })), ['alice/TinyLlama-Chat']);
  assert.deepEqual(names(await search({ q: 'tiny 发票' })), []);
  assert.deepEqual(names(await search({ q: '100%' })), ['bob-smith/Sentiment.v2']);
  assert.deepEqual(names(await search({ q: '%' })), ['bob-smith/Sentiment.v2']);
  assert.deepEqual(names(await search({ q: 'a_b' })), ['bob-smith/Sentiment.v2']);
  assert.deepEqual(names(await search({ q: '_' })), ['bob-smith/Sentiment.v2']);
});

test('未发布的仓库不出现在搜索里，其他人也打不开', async () => {
  assert.deepEqual(names(await search({ q: 'secret' })), []);
  assert.deepEqual(names(await search({ q: '实验' })), []);
  await api.expect(404, 'GET', '/repos/alice/secret-draft');
  await api.as(bob.cookie).expect(404, 'GET', '/repos/alice/secret-draft');
  const own = await api.as(alice.cookie).expect(200, 'GET', '/repos/alice/secret-draft');
  assert.equal(own.published, false);
  assert.ok(own.draftReleaseId);
  // 本人的仓库列表包含草稿。
  const mine = await api.as(alice.cookie).expect(200, 'GET', '/me/repos');
  assert.equal(mine.items.length, 3);
});

test('按任务、格式、许可证和用户筛选', async () => {
  assert.deepEqual(names(await search({ task: 'embedding' })), ['bob-smith/zh-embed-small']);
  assert.deepEqual(names(await search({ format: 'safetensors' })), ['alice/Invoice-Extract']);
  assert.deepEqual(names(await search({ format: 'tflite' })), ['bob-smith/Sentiment.v2']);
  assert.deepEqual(names(await search({ license: 'mit' })), ['alice/Invoice-Extract']);
  assert.deepEqual(names(await search({ owner: 'alice' })).sort(), ['alice/Invoice-Extract', 'alice/TinyLlama-Chat']);
  assert.deepEqual(names(await search({ owner: 'alice', q: '中文' })), ['alice/TinyLlama-Chat']);
  assert.deepEqual(names(await search({ task: 'chat', format: 'onnx' })), []);
  const invalid = await api.expect(422, 'GET', '/repos', { query: { task: 'not-a-task' } });
  assert.equal(invalid.error.code, 'invalid_query');
});

test('分页不重不漏，筛选条件随游标保持', async () => {
  const seen: string[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < 10; page += 1) {
    const result = await api.expect(200, 'GET', '/repos', { query: { limit: 1, cursor, q: '中文' } });
    seen.push(...names(result));
    if (!result.nextCursor) break;
    cursor = result.nextCursor;
  }
  assert.deepEqual(seen, ['bob-smith/zh-embed-small', 'alice/TinyLlama-Chat']);

  const all: string[] = [];
  cursor = undefined;
  do {
    const result: { items: RepoSummary[]; nextCursor: string | null } = await api.expect(200, 'GET', '/repos', { query: { limit: 3, cursor } });
    all.push(...names(result));
    cursor = result.nextCursor ?? undefined;
  } while (cursor);
  // 默认按最近更新排序：后发布的在前。
  assert.deepEqual(all, ['bob-smith/Sentiment.v2', 'bob-smith/zh-embed-small', 'alice/Invoice-Extract', 'alice/TinyLlama-Chat']);

  assert.equal((await api.expect(422, 'GET', '/repos', { query: { cursor: 'not-a-cursor' } })).error.code, 'invalid_cursor');
  // 排序方式变了，旧游标不能混用。
  const first = await api.expect(200, 'GET', '/repos', { query: { limit: 1 } });
  assert.equal((await api.expect(422, 'GET', '/repos', { query: { limit: 1, sort: 'stars', cursor: first.nextCursor } })).error.code, 'invalid_cursor');
});

test('星标：幂等、计数、排序与跨会话一致', async () => {
  const a = api.as(alice.cookie);
  const b = api.as(bob.cookie);
  const target = await api.expect(200, 'GET', '/repos/bob-smith/zh-embed-small');
  const other = await api.expect(200, 'GET', '/repos/alice/invoice-extract');

  assert.equal((await api.request('PUT', `/repos/${target.id}/star`)).status, 401);
  assert.deepEqual(await a.expect(200, 'PUT', `/repos/${target.id}/star`), { starred: true, starCount: 1 });
  assert.deepEqual(await a.expect(200, 'PUT', `/repos/${target.id}/star`), { starred: true, starCount: 1 });
  assert.deepEqual(await b.expect(200, 'PUT', `/repos/${target.id}/star`), { starred: true, starCount: 2 });
  assert.deepEqual(await b.expect(200, 'PUT', `/repos/${other.id}/star`), { starred: true, starCount: 1 });

  // 并发的重复请求也只计一颗。
  const burst = await Promise.all(Array.from({ length: 8 }, () => a.expect(200, 'PUT', `/repos/${other.id}/star`)));
  assert.ok(burst.every((state) => state.starred && state.starCount === 2));
  assert.equal((await api.expect(200, 'GET', '/repos/alice/invoice-extract')).starCount, 2);

  assert.deepEqual(names(await search({ sort: 'stars', limit: 2 })), ['bob-smith/zh-embed-small', 'alice/Invoice-Extract']);
  const page2 = await search({ sort: 'stars', limit: 2 });
  assert.ok(page2.nextCursor);
  assert.equal((await api.expect(200, 'GET', '/repos', { query: { sort: 'stars', limit: 2, cursor: page2.nextCursor } })).items.length, 2);

  // 同一个账号换一台设备（另一个会话）看到相同的收藏。
  const second = await createUser(ctx, 'carol');
  await api.as(second.cookie).expect(200, 'PUT', `/repos/${target.id}/star`);
  const elsewhere = await ctx.db.selectFrom('sessions').select('id').where('user_id', '=', second.id).execute();
  assert.equal(elsewhere.length, 1);
  const stars = await b.expect(200, 'GET', '/me/stars');
  assert.deepEqual(names(stars), ['alice/Invoice-Extract', 'bob-smith/zh-embed-small']);
  assert.equal((await b.expect(200, 'GET', '/repos/bob-smith/zh-embed-small')).viewer.starred, true);
  assert.equal((await api.expect(200, 'GET', '/repos/bob-smith/zh-embed-small')).viewer.starred, false);

  // 取消：同样幂等。
  assert.deepEqual(await a.expect(200, 'DELETE', `/repos/${target.id}/star`), { starred: false, starCount: 2 });
  assert.deepEqual(await a.expect(200, 'DELETE', `/repos/${target.id}/star`), { starred: false, starCount: 2 });

  // 看不到的仓库不能点星，也读不到它的计数。
  const hidden = await a.expect(200, 'GET', '/repos/alice/secret-draft');
  await b.expect(404, 'PUT', `/repos/${hidden.id}/star`);
  await b.expect(404, 'DELETE', `/repos/${hidden.id}/star`);
  await b.expect(404, 'PUT', '/repos/not-a-uuid/star');
});

test('建仓：命名规则、大小写不敏感的重名、幂等键', async () => {
  const a = api.as(alice.cookie);
  for (const name of ['-bad', 'bad-', 'has space', 'a..b', 'repo.git', '中文名']) {
    const response = await a.expect(422, 'POST', '/repos', { body: { name, summary: 'x', task: 'chat' } });
    assert.equal(response.error.code, 'invalid_repo_name', name);
    assert.equal(response.error.issues[0].path, 'name');
  }
  const duplicate = await a.expect(409, 'POST', '/repos', { body: { name: 'tinyllama-CHAT', summary: 'x', task: 'chat' } });
  assert.equal(duplicate.error.code, 'repo_name_taken');
  // 别的用户可以用同样的名字。
  await api.as(bob.cookie).expect(201, 'POST', '/repos', { body: { name: 'TinyLlama-Chat', summary: 'x', task: 'chat' } });

  const body = { name: 'Idem-Repo', summary: '幂等测试', task: 'other' };
  const first = await a.request('POST', '/repos', { body, key: 'create-repo-0001' });
  assert.equal(first.status, 201);
  const replay = await a.request('POST', '/repos', { body, key: 'create-repo-0001' });
  assert.equal(replay.status, 201);
  assert.equal(replay.headers.get('idempotent-replayed'), 'true');
  assert.equal(replay.body.id, first.body.id);
  const reused = await a.expect(422, 'POST', '/repos', { body: { ...body, summary: '换了内容' }, key: 'create-repo-0001' });
  assert.equal(reused.error.code, 'idempotency_key_reused');
  // 不带键的重试会撞上重名。
  await a.expect(409, 'POST', '/repos', { body });
  // 并发的同键请求只创建一个仓库。
  const parallel = await Promise.all(
    Array.from({ length: 6 }, () => a.request('POST', '/repos', { body: { ...body, name: 'Idem-Parallel' }, key: 'create-repo-0002' })),
  );
  assert.deepEqual([...new Set(parallel.map((response) => response.status))], [201]);
  assert.equal(new Set(parallel.map((response) => response.body.id)).size, 1);
  assert.equal((await a.expect(422, 'POST', '/repos', { body, key: 'short' })).error.code, 'invalid_idempotency_key');
});

test('修改需要版本戳，过期的版本戳返回 409；只有主人能改', async () => {
  const a = api.as(alice.cookie);
  const repo = await a.expect(200, 'GET', '/repos/alice/invoice-extract');
  assert.equal((await a.expect(422, 'PATCH', `/repos/${repo.id}`, { body: { summary: '新用途' } })).error.code, 'precondition_required');
  const updated = await a.expect(200, 'PATCH', `/repos/${repo.id}`, { body: { summary: '票据要素抽取' }, ifMatch: repo.revision });
  assert.equal(updated.summary, '票据要素抽取');
  assert.equal(updated.revision, repo.revision + 1);
  const stale = await a.expect(409, 'PATCH', `/repos/${repo.id}`, { body: { summary: '旧页面的修改' }, ifMatch: repo.revision });
  assert.equal(stale.error.code, 'revision_conflict');
  assert.equal(stale.error.details.currentRevision, repo.revision + 1);
  // 搜索内容随之更新。
  assert.deepEqual(names(await search({ q: '票据' })), ['alice/Invoice-Extract']);
  assert.deepEqual(names(await search({ q: '发票' })), []);

  const b = api.as(bob.cookie);
  assert.equal((await b.expect(403, 'PATCH', `/repos/${repo.id}`, { body: { summary: '别人改的' }, ifMatch: updated.revision })).error.code, 'forbidden');
  await b.expect(403, 'DELETE', `/repos/${repo.id}`);
  // 看不到的仓库按不存在处理。
  const hidden = await a.expect(200, 'GET', '/repos/alice/secret-draft');
  await b.expect(404, 'PATCH', `/repos/${hidden.id}`, { body: { summary: 'x' }, ifMatch: 1 });
  await b.expect(404, 'DELETE', `/repos/${hidden.id}`);
});

test('删除：未发布过的让出名字，发布过的名字保持占用并显示为已删除', async () => {
  const a = api.as(alice.cookie);
  const draftOnly = await a.expect(200, 'GET', '/repos/alice/secret-draft');
  await a.expect(204, 'DELETE', `/repos/${draftOnly.id}`);
  await a.expect(404, 'GET', '/repos/alice/secret-draft');
  await a.expect(201, 'POST', '/repos', { body: { name: 'Secret-Draft', summary: '重新创建', task: 'chat' } });

  const published = await a.expect(200, 'GET', '/repos/alice/tinyllama-chat');
  await api.as(bob.cookie).expect(200, 'PUT', `/repos/${published.id}/star`);
  await a.expect(204, 'DELETE', `/repos/${published.id}`);
  const gone = await api.expect(410, 'GET', '/repos/alice/tinyllama-chat');
  assert.equal(gone.error.code, 'repo_removed');
  // 另一位用户的同名仓库还没有发布，所以搜索结果为空。
  assert.deepEqual(names(await search({ q: 'tinyllama' })), []);
  assert.equal((await a.expect(409, 'POST', '/repos', { body: { name: 'TinyLlama-Chat', summary: 'x', task: 'chat' } })).error.code, 'repo_name_taken');
  // 收藏列表里不再出现。
  const stars = await api.as(bob.cookie).expect(200, 'GET', '/me/stars');
  assert.ok(!names(stars).includes('alice/TinyLlama-Chat'));
  // 文件引用归零：配额立即释放，内容进入回收期。
  const me = await a.expect(200, 'GET', '/me');
  assert.equal(me.quota.usedBytes, 2048);
  const orphans = await ctx.db.selectFrom('blobs').select(['orphaned_at', 'purge_after', 'deleted_at']).where('repo_id', '=', published.id).execute();
  assert.equal(orphans.length, 1);
  assert.ok(orphans[0]!.orphaned_at && orphans[0]!.purge_after && !orphans[0]!.deleted_at);
  assert.ok(orphans[0]!.purge_after!.getTime() - orphans[0]!.orphaned_at!.getTime() >= 7 * 24 * 3600_000 - 1000);
});

test('公开的个人主页', async () => {
  const profile = await api.expect(200, 'GET', '/users/Bob-Smith');
  assert.equal(profile.handle, 'bob-smith');
  assert.equal(profile.publicRepoCount, 2);
  await api.expect(404, 'GET', '/users/nobody');
  const me = await api.as(bob.cookie).expect(200, 'PATCH', '/me', { body: { displayName: ' Bob ', bio: '做小模型' } });
  assert.equal(me.displayName, 'Bob');
  assert.equal((await api.expect(200, 'GET', '/users/bob-smith')).bio, '做小模型');
});
