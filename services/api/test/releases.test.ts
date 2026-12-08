/**
 * 版本：草稿维护、发布前检查、原子发布、清单、版本冲突、新版本沿用文件、撤下与并发。
 */
import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import type { ReleaseDetail } from '@damox/contracts';
import type { AppContext } from '../src/context';
import {
  COMPLETE_CARD,
  addReadyFile,
  createRepoWithDraft,
  createTestContext,
  createUser,
  deterministicBytes,
  fillCardAndPublish,
  resetDatabase,
  sha256Of,
  testClient,
  uploadBytes,
  verifyAsWorker,
  type TestClient,
  type TestUser,
} from '../src/testing/index';

let ctx: AppContext;
let api: TestClient;
let alice: TestUser;
let bob: TestUser;
let a: TestClient;
let b: TestClient;

const weights = (seed: number, size = 3000) => deterministicBytes(size, seed);
const quotaOf = async (client: TestClient) => (await client.expect(200, 'GET', '/me')).quota;
const problemsOf = (body: any): string[] => (body.error.details?.problems ?? [{ code: body.error.code }]).map((item: { code: string }) => item.code);

before(async () => {
  ctx = await createTestContext();
  api = testClient(ctx);
});
beforeEach(async () => {
  await resetDatabase(ctx.db);
  alice = await createUser(ctx, 'alice');
  bob = await createUser(ctx, 'bob');
  a = api.as(alice.cookie);
  b = api.as(bob.cookie);
});
after(async () => {
  await ctx.close();
});

test('草稿：一个仓库同时只有一份，修改带版本戳，别人看不到', async () => {
  const repo = await a.expect(201, 'POST', '/repos', { body: { name: 'Draft-Rules', summary: '草稿规则', task: 'chat' } });
  const draft = await a.expect<ReleaseDetail>(201, 'POST', `/repos/${repo.id}/releases`, { body: {} });
  assert.equal(draft.state, 'draft');
  assert.equal(draft.version, null);
  assert.equal(draft.permalink, null);
  assert.equal(draft.viewer.canEdit, true);
  assert.equal(draft.card.provenance.redistributionConfirmed, false);

  const second = await a.expect(409, 'POST', `/repos/${repo.id}/releases`, { body: {} });
  assert.equal(second.error.code, 'draft_exists');
  assert.equal(second.error.details.releaseId, draft.id);
  // 并发创建也只会有一份。
  await a.expect(204, 'DELETE', `/releases/${draft.id}`);
  const burst = await Promise.all(Array.from({ length: 5 }, () => a.request('POST', `/repos/${repo.id}/releases`, { body: {} })));
  assert.equal(burst.filter((response) => response.status === 201).length, 1);
  assert.ok(burst.filter((response) => response.status !== 201).every((response) => response.status === 409 && response.body.error.code === 'draft_exists'));
  const current = burst.find((response) => response.status === 201)!.body as ReleaseDetail;

  // 幂等键：重试得到同一份草稿。
  await a.expect(204, 'DELETE', `/releases/${current.id}`);
  const keyed = await a.request('POST', `/repos/${repo.id}/releases`, { body: { version: 'v0.1' }, key: 'draft-key-00001' });
  const replay = await a.request('POST', `/repos/${repo.id}/releases`, { body: { version: 'v0.1' }, key: 'draft-key-00001' });
  assert.equal(keyed.status, 201);
  assert.equal(replay.status, 201);
  assert.equal(replay.body.id, keyed.body.id);
  const id = keyed.body.id as string;

  // 修改：需要版本戳；过期的版本戳返回 409。
  assert.equal((await a.expect(422, 'PATCH', `/releases/${id}`, { body: { license: 'mit' } })).error.code, 'precondition_required');
  const updated = await a.expect<ReleaseDetail>(200, 'PATCH', `/releases/${id}`, { body: { license: 'mit', version: ' v0.2.0 ' }, ifMatch: keyed.body.revision });
  assert.equal(updated.license, 'mit');
  assert.equal(updated.licenseName, 'MIT License');
  assert.equal(updated.version, 'v0.2.0');
  const stale = await a.expect(409, 'PATCH', `/releases/${id}`, { body: { license: 'apache-2.0' }, ifMatch: keyed.body.revision });
  assert.equal(stale.error.code, 'revision_conflict');
  assert.equal(stale.error.details.currentRevision, updated.revision);

  // 版本号规则。
  for (const [version, code] of [['latest', 'reserved_version'], ['has space', 'invalid_version'], ['../x', 'invalid_version'], ['-rc', 'invalid_version']] as const) {
    const response = await a.expect(422, 'PATCH', `/releases/${id}`, { body: { version }, ifMatch: updated.revision });
    assert.equal(response.error.code, code, version);
  }
  // 「其他许可证」保留发布者填写的名称和链接；换回标准许可证后清掉。
  const custom = await a.expect<ReleaseDetail>(200, 'PATCH', `/releases/${id}`, {
    body: { license: 'other', licenseName: ' 自定义许可 ', licenseUrl: 'https://example.com/license' },
    ifMatch: updated.revision,
  });
  assert.deepEqual([custom.license, custom.licenseName, custom.licenseUrl], ['other', '自定义许可', 'https://example.com/license']);
  assert.equal((await a.expect(422, 'PATCH', `/releases/${id}`, { body: { licenseUrl: 'javascript:alert(1)' }, ifMatch: custom.revision })).error.code, 'invalid_request');
  const standard = await a.expect<ReleaseDetail>(200, 'PATCH', `/releases/${id}`, { body: { license: 'cc-by-4.0' }, ifMatch: custom.revision });
  assert.equal(standard.licenseName, 'Creative Commons Attribution 4.0');

  // 别人和匿名访客：不存在。
  for (const client of [b, api]) {
    await client.expect(404, 'GET', `/releases/${id}`);
    await client.expect(404, 'GET', `/releases/${id}/manifest`);
    await client.expect(client === api ? 401 : 404, 'PATCH', `/releases/${id}`, { body: { license: 'mit' }, ifMatch: standard.revision });
    await client.expect(client === api ? 401 : 404, 'POST', `/releases/${id}/publish`, { body: {} });
    await client.expect(client === api ? 401 : 404, 'DELETE', `/releases/${id}`);
    await client.expect(404, 'GET', `/repos/alice/draft-rules/releases`);
  }
  await b.expect(404, 'POST', `/repos/${repo.id}/releases`, { body: {} });
  // 草稿没有清单。
  await a.expect(404, 'GET', `/releases/${id}/manifest`);
});

test('发布前检查：缺什么就明确说缺什么', async () => {
  const repo = await a.expect(201, 'POST', '/repos', { body: { name: 'Checks', summary: '检查', task: 'chat' } });
  const draft = await a.expect<ReleaseDetail>(201, 'POST', `/repos/${repo.id}/releases`, { body: {} });
  const id = draft.id;

  let attempt = await a.expect(422, 'POST', `/releases/${id}/publish`, { body: {} });
  assert.equal(attempt.error.code, 'not_publishable');
  assert.deepEqual(problemsOf(attempt), ['version_required', 'license_required', 'provenance_required', 'no_weight_file']);
  assert.equal(attempt.error.issues.length, 4);

  let current = await a.expect<ReleaseDetail>(200, 'PATCH', `/releases/${id}`, { body: { version: '1.0.0' }, ifMatch: draft.revision });
  attempt = await a.expect(422, 'POST', `/releases/${id}/publish`, { body: {} });
  assert.ok(problemsOf(attempt).includes('license_required'), '没有许可证不能发布');

  current = await a.expect<ReleaseDetail>(200, 'PATCH', `/releases/${id}`, { body: { license: 'other' }, ifMatch: current.revision });
  attempt = await a.expect(422, 'POST', `/releases/${id}/publish`, { body: {} });
  assert.ok(problemsOf(attempt).includes('license_name_required'));
  current = await a.expect<ReleaseDetail>(200, 'PATCH', `/releases/${id}`, { body: { license: 'apache-2.0' }, ifMatch: current.revision });

  // 来源声明三项都要写，并且要确认有权分发。
  const provenance = { ...COMPLETE_CARD.provenance, redistributionConfirmed: false };
  current = await a.expect<ReleaseDetail>(200, 'PATCH', `/releases/${id}`, { body: { card: { ...COMPLETE_CARD, provenance: { ...provenance, baseModel: ' ' } } }, ifMatch: current.revision });
  assert.deepEqual(problemsOf(await a.expect(422, 'POST', `/releases/${id}/publish`, { body: {} })), ['provenance_required', 'no_weight_file']);
  current = await a.expect<ReleaseDetail>(200, 'PATCH', `/releases/${id}`, { body: { card: { ...COMPLETE_CARD, provenance } }, ifMatch: current.revision });
  assert.deepEqual(problemsOf(await a.expect(422, 'POST', `/releases/${id}/publish`, { body: {} })), ['provenance_unconfirmed', 'no_weight_file']);
  current = await a.expect<ReleaseDetail>(200, 'PATCH', `/releases/${id}`, { body: { card: COMPLETE_CARD }, ifMatch: current.revision });

  // 只有配套文件、没有权重。
  await addReadyFile(ctx, a, id, 'config.json', new TextEncoder().encode('{}'));
  attempt = await a.expect(422, 'POST', `/releases/${id}/publish`, { body: {} });
  assert.equal(attempt.error.code, 'no_weight_file');

  // 权重还在校验：不能发布。
  const bytes = weights(1);
  const pending = await uploadBytes(a, id, 'model.gguf', bytes);
  attempt = await a.expect(422, 'POST', `/releases/${id}/publish`, { body: {} });
  assert.equal(attempt.error.code, 'files_not_ready');
  assert.deepEqual(attempt.error.details.problems[0].details.files.map((file: { path: string; state: string }) => [file.path, file.state]), [['model.gguf', 'verifying']]);
  assert.equal(await verifyAsWorker(ctx, pending.session.id, bytes), 'ready');

  // 仓库的一句话用途不能清空。
  const repoNow = await a.expect(200, 'GET', '/repos/alice/checks');
  const blank = await a.expect(422, 'PATCH', `/repos/${repo.id}`, { body: { summary: '   ' }, ifMatch: repoNow.revision });
  assert.equal(blank.error.code, 'summary_required');
  assert.equal(blank.error.issues[0].path, 'summary');
  assert.equal((await a.expect(422, 'POST', '/repos', { body: { name: 'No-Summary', summary: '', task: 'chat' } })).error.code, 'summary_required');

  const published = await a.expect<ReleaseDetail>(200, 'POST', `/releases/${id}/publish`, { body: {} });
  assert.equal(published.state, 'published');
  assert.equal(published.isLatest, true);
  assert.equal(published.viewer.canEdit, false);
});

test('多分片模型：分片要齐全，文件自述的分片信息要与文件名一致，被引用的文件要在', async () => {
  const { release } = await createRepoWithDraft(a, { name: 'Shards' });
  await ctx.db.updateTable('quotas').set({ max_concurrent_uploads: 10 }).where('user_id', '=', alice.id).execute();
  const draft = await a.expect<ReleaseDetail>(200, 'GET', `/releases/${release.id}`);
  await a.expect(200, 'PATCH', `/releases/${release.id}`, { body: { card: COMPLETE_CARD }, ifMatch: draft.revision });

  await addReadyFile(ctx, a, release.id, 'big-00001-of-00003.gguf', weights(11), { shard: { index: 1, count: 3 } });
  await addReadyFile(ctx, a, release.id, 'big-00003-of-00003.gguf', weights(13), { shard: { index: 3, count: 3 } });
  let attempt = await a.expect(422, 'POST', `/releases/${release.id}/publish`, { body: {} });
  assert.equal(attempt.error.code, 'missing_shards');
  assert.deepEqual(attempt.error.details.problems[0].details.groups[0].missing, [2]);
  assert.match(attempt.error.message, /缺第 2 片/);
  const second = await addReadyFile(ctx, a, release.id, 'big-00002-of-00003.gguf', weights(12), { shard: { index: 2, count: 3 } });

  // 文件头说自己是 4 片里的第 1 片，但文件名不是分片的写法。
  const loose = await addReadyFile(ctx, a, release.id, 'renamed.gguf', weights(14), { shard: { index: 1, count: 4 } });
  attempt = await a.expect(422, 'POST', `/releases/${release.id}/publish`, { body: {} });
  assert.equal(attempt.error.code, 'shard_name_mismatch');
  await a.expect(204, 'DELETE', `/releases/${release.id}/files/${loose.fileId}`);

  // ONNX 引用了外部数据文件，但没有一起上传。
  await addReadyFile(ctx, a, release.id, 'onnx/model.onnx', weights(15), { references: [{ path: 'model.onnx_data', minSizeBytes: 2000 }] });
  attempt = await a.expect(422, 'POST', `/releases/${release.id}/publish`, { body: {} });
  assert.equal(attempt.error.code, 'missing_references');
  assert.deepEqual(attempt.error.details.problems[0].details.references, [{ from: 'onnx/model.onnx', reference: 'model.onnx_data' }]);
  // 传了但太小（比索引里记录的偏移加长度还短）。
  const small = await addReadyFile(ctx, a, release.id, 'onnx/model.onnx_data', weights(16, 1000));
  assert.equal((await a.expect(422, 'POST', `/releases/${release.id}/publish`, { body: {} })).error.code, 'missing_references');
  await a.expect(204, 'DELETE', `/releases/${release.id}/files/${small.fileId}`);
  await addReadyFile(ctx, a, release.id, 'onnx/model.onnx_data', weights(17, 2000));

  // 外部数据文件没有被任何 ONNX 模型引用：它的内容无从检查，不能单独发布。
  const stray = await addReadyFile(ctx, a, release.id, 'onnx/extra.onnx_data', weights(18, 3000));
  attempt = await a.expect(422, 'POST', `/releases/${release.id}/publish`, { body: {} });
  assert.equal(attempt.error.code, 'unreferenced_external_data');
  assert.deepEqual(attempt.error.details.problems[0].details.files, ['onnx/extra.onnx_data']);
  assert.match(attempt.error.message, /没有被同一版本里的任何 ONNX 模型引用/);
  // 同名但在别的目录下，也不算被引用（引用是相对于 .onnx 文件所在目录的）。
  await a.expect(204, 'DELETE', `/releases/${release.id}/files/${stray.fileId}`);
  const elsewhere = await addReadyFile(ctx, a, release.id, 'model.onnx_data', weights(19, 3000));
  assert.equal((await a.expect(422, 'POST', `/releases/${release.id}/publish`, { body: {} })).error.code, 'unreferenced_external_data');
  await a.expect(204, 'DELETE', `/releases/${release.id}/files/${elsewhere.fileId}`);

  const published = await a.expect<ReleaseDetail>(200, 'POST', `/releases/${release.id}/publish`, { body: {} });
  assert.equal(published.fileCount, 5);
  assert.ok(second.fileId);
  // 每个分片都可以单独下载。
  for (const file of published.files) {
    const grant = await api.expect(200, 'GET', `/releases/${release.id}/files/${file.id}/download`);
    assert.equal(grant.sha256, file.sha256);
  }
});

test('发布：原子、可重试、清单固定，永久链接可以定位到具体版本', async () => {
  const { repo, release } = await createRepoWithDraft(a, { name: 'Tiny.Model', summary: '清单测试', task: 'embedding', license: 'mit', version: 'v1.0.0' });
  const model = weights(21, 4000);
  const config = new TextEncoder().encode('{"a":1}');
  await addReadyFile(ctx, a, release.id, 'weights/model.safetensors', model, { details: { tensors: 12 } });
  await addReadyFile(ctx, a, release.id, 'config.json', config);
  const draft = await a.expect<ReleaseDetail>(200, 'GET', `/releases/${release.id}`);
  await a.expect(200, 'PATCH', `/releases/${release.id}`, { body: { card: COMPLETE_CARD }, ifMatch: draft.revision });

  // 同时点了两次发布，再加上网络重试：结果是同一个版本，只发布了一次。
  const attempts = await Promise.all(Array.from({ length: 4 }, () => a.request('POST', `/releases/${release.id}/publish`, { body: {} })));
  assert.deepEqual([...new Set(attempts.map((response) => response.status))], [200]);
  assert.equal(new Set(attempts.map((response) => response.body.publishedAt)).size, 1);
  assert.equal((await ctx.db.selectFrom('audit_events').select('id').where('action', '=', 'release.publish').execute()).length, 1);
  assert.equal((await ctx.db.selectFrom('outbox').select('id').where('topic', '=', 'release.published').execute()).length, 1);
  const published = attempts[0]!.body as ReleaseDetail;
  assert.equal(published.permalink, 'http://localhost:3000/alice/tiny.model/releases/v1.0.0');
  assert.equal(published.totalSizeBytes, model.length + config.length);

  const manifest = await api.expect(200, 'GET', `/releases/${release.id}/manifest`);
  assert.equal(manifest.schemaVersion, 1);
  assert.deepEqual([manifest.owner, manifest.repo, manifest.version, manifest.license], ['alice', 'tiny.model', 'v1.0.0', 'mit']);
  assert.equal(manifest.licenseName, 'MIT License');
  assert.equal(manifest.card.summary, '清单测试');
  assert.equal(manifest.card.task, 'embedding');
  assert.equal(manifest.card.provenance.weightsSource, '自行训练');
  assert.deepEqual(
    manifest.files.map((file: any) => [file.path, file.sizeBytes, file.sha256, file.format]),
    [
      ['config.json', config.length, sha256Of(config), 'json'],
      ['weights/model.safetensors', model.length, sha256Of(model), 'safetensors'],
    ],
  );
  assert.ok(manifest.files.every((file: any) => /^[0-9a-f-]{36}$/.test(file.id)));
  assert.equal(manifest.totalSizeBytes, model.length + config.length);
  // 清单里没有任何下载地址：稳定清单与短期下载凭证分开获取。
  assert.ok(!JSON.stringify(manifest).includes('X-Amz-'));

  // 分享链接里的「用户名/仓库名/版本号」定位到这个版本（大小写不敏感）。
  const byVersion = await api.expect<ReleaseDetail>(200, 'GET', '/repos/Alice/Tiny.Model/releases/V1.0.0');
  assert.equal(byVersion.id, release.id);
  assert.deepEqual(byVersion.manifest, manifest);
  assert.equal(byVersion.files.find((file) => file.path === 'weights/model.safetensors')?.details?.tensors, 12);
  assert.equal(byVersion.viewer.canEdit, false);
  assert.equal(byVersion.removal, null);
  await api.expect(404, 'GET', '/repos/alice/tiny.model/releases/v9.9.9');

  // 发布之后不能再改：内容、文件、仓库改名都不影响已经固定的清单。
  assert.equal((await a.expect(409, 'PATCH', `/releases/${release.id}`, { body: { license: 'apache-2.0' }, ifMatch: published.revision })).error.code, 'not_draft');
  assert.equal((await a.expect(409, 'POST', `/releases/${release.id}/uploads`, { body: { path: 'extra.gguf', sizeBytes: 10 } })).error.code, 'not_draft');
  assert.equal((await a.expect(409, 'DELETE', `/releases/${release.id}/files/${published.files[0]!.id}`)).error.code, 'not_draft');
  const repoNow = await a.expect(200, 'GET', '/repos/alice/tiny.model');
  await a.expect(200, 'PATCH', `/repos/${repo.id}`, { body: { summary: '改过的简介' }, ifMatch: repoNow.revision });
  assert.deepEqual(await api.expect(200, 'GET', `/releases/${release.id}/manifest`), manifest);

  const list = await api.expect(200, 'GET', '/repos/alice/tiny.model/releases');
  assert.deepEqual(list.items.map((item: any) => [item.version, item.isLatest, item.fileCount]), [['v1.0.0', true, 2]]);
});

test('版本号冲突与并发发布：返回 409，旧任务不会覆盖新发布', async () => {
  const { repo, release: first } = await createRepoWithDraft(a, { name: 'Versions', version: 'v1.0.0' });
  await addReadyFile(ctx, a, first.id, 'model.gguf', weights(31));
  await fillCardAndPublish(a, first.id);

  // 已发布的版本号不能再用（大小写不敏感）。
  assert.equal((await a.expect(409, 'POST', `/repos/${repo.id}/releases`, { body: { version: 'V1.0.0' } })).error.code, 'version_taken');
  const second = await a.expect<ReleaseDetail>(201, 'POST', `/repos/${repo.id}/releases`, { body: { version: 'v1.1.0', license: 'apache-2.0' } });
  assert.equal((await a.expect(409, 'PATCH', `/releases/${second.id}`, { body: { version: 'v1.0.0' }, ifMatch: second.revision })).error.code, 'version_taken');
  await addReadyFile(ctx, a, second.id, 'model.gguf', weights(32));
  const filled = await a.expect<ReleaseDetail>(200, 'PATCH', `/releases/${second.id}`, { body: { card: COMPLETE_CARD }, ifMatch: second.revision });

  // 客户端以为最新版本还是别的：拒绝，并告诉它现在的最新版本。
  const expectedStale = await a.expect(409, 'POST', `/releases/${second.id}/publish`, { body: { expectedLatestReleaseId: null } });
  assert.equal(expectedStale.error.code, 'latest_changed');
  assert.equal(expectedStale.error.details.latestReleaseId, first.id);
  const published = await a.expect<ReleaseDetail>(200, 'POST', `/releases/${second.id}/publish`, { body: { expectedLatestReleaseId: first.id } });
  assert.equal(published.isLatest, true);
  // 重试（带着已经过时的预期）仍然返回同一个版本。
  const retry = await a.expect<ReleaseDetail>(200, 'POST', `/releases/${second.id}/publish`, { body: { expectedLatestReleaseId: first.id } });
  assert.equal(retry.publishedAt, published.publishedAt);
  assert.ok(filled.revision < published.revision);

  const detail = await api.expect(200, 'GET', '/repos/alice/versions');
  assert.equal(detail.latestReleaseId, second.id);
  assert.equal(detail.latestVersion, 'v1.1.0');
  const list = await api.expect(200, 'GET', '/repos/alice/versions/releases');
  assert.deepEqual(list.items.map((item: any) => [item.version, item.isLatest]), [['v1.1.0', true], ['v1.0.0', false]]);
  // 旧版本的链接保持可用。
  assert.equal((await api.expect<ReleaseDetail>(200, 'GET', '/repos/alice/versions/releases/v1.0.0')).id, first.id);
});

test('新版本可以沿用上一版的文件：不用重传，也不重复占用配额', async () => {
  const { repo, release: first } = await createRepoWithDraft(a, { name: 'Carry', version: 'v1' });
  const model = weights(41, 5000);
  await addReadyFile(ctx, a, first.id, 'model.gguf', model);
  await addReadyFile(ctx, a, first.id, 'config.json', new TextEncoder().encode('{"v":1}'));
  await fillCardAndPublish(a, first.id);
  const usedAfterFirst = (await quotaOf(a)).usedBytes;

  const next = await a.expect<ReleaseDetail>(201, 'POST', `/repos/${repo.id}/releases`, { body: { version: 'v2', copyFromLatest: true } });
  assert.deepEqual(next.files.map((file) => [file.path, file.state]), [['config.json', 'ready'], ['model.gguf', 'ready']]);
  assert.equal(next.license, 'apache-2.0');
  assert.equal(next.card.description, COMPLETE_CARD.description);
  // 再分发声明需要重新确认。
  assert.equal(next.card.provenance.redistributionConfirmed, false);
  assert.equal((await a.expect(422, 'POST', `/releases/${next.id}/publish`, { body: {} })).error.code, 'provenance_unconfirmed');
  assert.equal((await quotaOf(a)).usedBytes, usedAfterFirst);

  // 换掉配置文件，权重沿用。
  const oldConfig = next.files.find((file) => file.path === 'config.json')!;
  await a.expect(204, 'DELETE', `/releases/${next.id}/files/${oldConfig.id}`);
  const newConfig = new TextEncoder().encode('{"v":2,"note":"changed"}');
  await addReadyFile(ctx, a, next.id, 'config.json', newConfig);
  const published = await fillCardAndPublish(a, next.id);
  assert.equal((await quotaOf(a)).usedBytes, usedAfterFirst + newConfig.length);
  assert.equal((await ctx.db.selectFrom('blobs').select('id').where('repo_id', '=', repo.id).execute()).length, 3);

  // 两个版本的权重是同一份内容，文件 ID 不同，都能下载。
  const v1 = await api.expect<ReleaseDetail>(200, 'GET', '/repos/alice/carry/releases/v1');
  const fileV1 = v1.files.find((file) => file.path === 'model.gguf')!;
  const fileV2 = published.files.find((file) => file.path === 'model.gguf')!;
  assert.notEqual(fileV1.id, fileV2.id);
  assert.equal(fileV1.sha256, fileV2.sha256);
  const grant1 = await api.expect(200, 'GET', `/releases/${v1.id}/files/${fileV1.id}/download`);
  const grant2 = await api.expect(200, 'GET', `/releases/${published.id}/files/${fileV2.id}/download`);
  assert.equal(new URL(grant1.url).pathname, new URL(grant2.url).pathname);
  // 旧版本的配置还是旧内容。
  assert.equal(v1.files.find((file) => file.path === 'config.json')!.sha256, sha256Of(new TextEncoder().encode('{"v":1}')));

  // 撤下 v1：权重仍被 v2 引用，不会被回收；只有 v1 独有的旧配置进入回收期。
  await a.expect(204, 'DELETE', `/releases/${v1.id}`);
  const blobs = await ctx.db.selectFrom('blobs').select(['sha256', 'orphaned_at']).where('repo_id', '=', repo.id).execute();
  const orphaned = blobs.filter((blob) => blob.orphaned_at !== null).map((blob) => blob.sha256);
  assert.deepEqual(orphaned, [sha256Of(new TextEncoder().encode('{"v":1}'))]);
  assert.equal((await quotaOf(a)).usedBytes, model.length + newConfig.length);
  const stillThere = await fetch((await api.expect(200, 'GET', `/releases/${published.id}/files/${fileV2.id}/download`)).url);
  assert.equal(sha256Of(new Uint8Array(await stillThere.arrayBuffer())), sha256Of(model));
});

test('撤下版本：latest 退回上一个公开版本，版本号保持占用，其他人看到「已撤下」', async () => {
  const { repo, release: first } = await createRepoWithDraft(a, { name: 'Removal', version: 'v1' });
  await addReadyFile(ctx, a, first.id, 'model.gguf', weights(51));
  await fillCardAndPublish(a, first.id);
  const second = await a.expect<ReleaseDetail>(201, 'POST', `/repos/${repo.id}/releases`, { body: { version: 'v2', license: 'mit' } });
  await addReadyFile(ctx, a, second.id, 'model.onnx', weights(52));
  const v2 = await fillCardAndPublish(a, second.id);
  assert.deepEqual((await api.expect(200, 'GET', '/repos/alice/removal')).formats, ['onnx']);

  // 别人不能撤。
  await b.expect(403, 'DELETE', `/releases/${second.id}`);
  await api.expect(401, 'DELETE', `/releases/${second.id}`);

  await a.expect(204, 'DELETE', `/releases/${second.id}`);
  await a.expect(204, 'DELETE', `/releases/${second.id}`);
  const repoNow = await api.expect(200, 'GET', '/repos/alice/removal');
  assert.equal(repoNow.latestVersion, 'v1');
  assert.deepEqual(repoNow.formats, ['gguf']);
  assert.equal(repoNow.license, 'apache-2.0');

  const gone = await api.expect(410, 'GET', '/repos/alice/removal/releases/v2');
  assert.equal(gone.error.code, 'release_removed');
  assert.equal(gone.error.details.version, 'v2');
  await b.expect(410, 'GET', `/releases/${second.id}`);
  await api.expect(410, 'GET', `/releases/${second.id}/manifest`);
  const grant = await api.expect(410, 'GET', `/releases/${second.id}/files/${v2.files[0]!.id}/download`);
  assert.equal(grant.error.code, 'release_removed');
  // 本人还能看到这条记录，但同样没有下载。
  const own = await a.expect<ReleaseDetail>(200, 'GET', `/releases/${second.id}`);
  assert.equal(own.state, 'removed');
  assert.equal(own.removal?.by, 'owner');
  assert.deepEqual(own.files, []);
  assert.equal((await a.expect(410, 'GET', `/releases/${second.id}/files/${v2.files[0]!.id}/download`)).error.code, 'release_unavailable');
  assert.deepEqual((await api.expect(200, 'GET', '/repos/alice/removal/releases')).items.map((item: any) => item.version), ['v1']);
  assert.deepEqual((await a.expect(200, 'GET', '/repos/alice/removal/releases')).items.map((item: any) => [item.version, item.state]), [['v2', 'removed'], ['v1', 'published']]);

  // 版本号不能再用。
  assert.equal((await a.expect(409, 'POST', `/repos/${repo.id}/releases`, { body: { version: 'v2' } })).error.code, 'version_taken');

  // 把最后一个公开版本也撤下：仓库从公开列表消失，原链接显示「没有公开版本」。
  await a.expect(204, 'DELETE', `/releases/${first.id}`);
  assert.equal((await api.expect(410, 'GET', '/repos/alice/removal')).error.code, 'repo_no_public_release');
  assert.deepEqual((await api.expect(200, 'GET', '/repos', { query: { q: 'removal' } })).items, []);
  assert.equal((await a.expect(200, 'GET', '/repos/alice/removal')).published, false);
  assert.equal((await quotaOf(a)).usedBytes, 0);
});

test('删除草稿：中止进行中的上传并归还全部占用', async () => {
  const { repo, release } = await createRepoWithDraft(a, { name: 'Drop-Draft' });
  await addReadyFile(ctx, a, release.id, 'ready.gguf', weights(61));
  const verifying = await uploadBytes(a, release.id, 'verifying.gguf', weights(62));
  const uploading = await a.expect(201, 'POST', `/releases/${release.id}/uploads`, { body: { path: 'uploading.gguf', sizeBytes: 100 } });
  assert.equal((await quotaOf(a)).reservedBytes, 3100);

  await a.expect(204, 'DELETE', `/releases/${release.id}`);
  await a.expect(404, 'GET', `/releases/${release.id}`);
  await a.expect(404, 'DELETE', `/releases/${release.id}`);
  assert.equal((await a.expect(200, 'GET', `/uploads/${uploading.upload.id}`)).status, 'aborted');
  assert.equal(await verifyAsWorker(ctx, verifying.session.id, weights(62)), 'skipped');
  // 进行中的上传由清理任务清除对象后归还预留（这里直接执行清理）。
  const { cleanupUpload } = await import('../src/domain/uploads');
  assert.equal(await cleanupUpload(ctx, uploading.upload.id), 'cleaned');
  assert.equal(await cleanupUpload(ctx, verifying.session.id), 'cleaned');
  const quota = await quotaOf(a);
  assert.deepEqual([quota.usedBytes, quota.reservedBytes, quota.activeUploads], [0, 0, 0]);
  // 可以重新开始。
  await a.expect(201, 'POST', `/repos/${repo.id}/releases`, { body: {} });
});

test('发布与删除同时发生：要么发布成功后被删除，要么删除后发布失败，不会留下半个版本', async () => {
  for (let round = 0; round < 6; round += 1) {
    const { repo, release } = await createRepoWithDraft(a, { name: `Race-${round}` });
    await addReadyFile(ctx, a, release.id, 'model.gguf', weights(70 + round));
    const draft = await a.expect<ReleaseDetail>(200, 'GET', `/releases/${release.id}`);
    await a.expect(200, 'PATCH', `/releases/${release.id}`, { body: { card: COMPLETE_CARD }, ifMatch: draft.revision });

    const [publish, removeRepo, removeRelease] = await Promise.all([
      a.request('POST', `/releases/${release.id}/publish`, { body: {} }),
      round % 2 === 0 ? a.request('DELETE', `/repos/${repo.id}`) : Promise.resolve(null),
      round % 2 === 1 ? a.request('DELETE', `/releases/${release.id}`) : Promise.resolve(null),
    ]);
    assert.ok([200, 404, 409].includes(publish.status), `发布返回了 ${publish.status}：${JSON.stringify(publish.body)}`);
    if (removeRepo) assert.equal(removeRepo.status, 204);
    if (removeRelease) assert.equal(removeRelease.status, 204);

    const row = await ctx.db.selectFrom('releases').selectAll().where('id', '=', release.id).executeTakeFirst();
    const repoRow = await ctx.db.selectFrom('repositories').selectAll().where('id', '=', repo.id).executeTakeFirstOrThrow();
    const files = await ctx.db.selectFrom('release_files').select('id').where('release_id', '=', release.id).execute();
    // 最终状态只有两种：记录不存在（删的是草稿），或者是已撤下的版本；都没有文件引用，也不是 latest。
    assert.ok(!row || row.state === 'removed', `第 ${round} 轮：版本状态是 ${row?.state}`);
    assert.equal(files.length, 0);
    assert.equal(repoRow.latest_release_id, null);
    if (row) assert.ok(row.manifest, '发布过的版本应当带着完整的清单');
    const blobs = await ctx.db.selectFrom('blobs').select(['orphaned_at']).where('repo_id', '=', repo.id).execute();
    assert.ok(blobs.every((blob) => blob.orphaned_at !== null), '没有引用的内容应当进入回收期');
  }
  const quota = await quotaOf(a);
  assert.deepEqual([quota.usedBytes, quota.reservedBytes], [0, 0]);
});

test('两份草稿内容相同、同时通过校验：只登记一份内容', async () => {
  const { repo, release } = await createRepoWithDraft(a, { name: 'Twin' });
  const bytes = weights(81, 2500);
  const one = await uploadBytes(a, release.id, 'one.gguf', bytes);
  const two = await uploadBytes(a, release.id, 'two.gguf', bytes);
  const results = await Promise.all([verifyAsWorker(ctx, one.session.id, bytes), verifyAsWorker(ctx, two.session.id, bytes)]);
  assert.deepEqual([...results].sort(), ['deduplicated', 'ready']);
  assert.equal((await ctx.db.selectFrom('blobs').select('id').where('repo_id', '=', repo.id).execute()).length, 1);
  const quota = await quotaOf(a);
  assert.deepEqual([quota.usedBytes, quota.reservedBytes], [bytes.length, 0]);
});

test('被冻结的账号不能新建版本或发布，但可以删除自己的内容', async () => {
  const { repo, release } = await createRepoWithDraft(a, { name: 'Frozen' });
  await addReadyFile(ctx, a, release.id, 'model.gguf', weights(91));
  const draft = await a.expect<ReleaseDetail>(200, 'GET', `/releases/${release.id}`);
  await a.expect(200, 'PATCH', `/releases/${release.id}`, { body: { card: COMPLETE_CARD }, ifMatch: draft.revision });
  await ctx.db.updateTable('users').set({ account_state: 'frozen', frozen_reason: '多次发布侵权内容' }).where('id', '=', alice.id).execute();

  const me = await a.expect(200, 'GET', '/me');
  assert.equal(me.accountState, 'frozen');
  assert.equal(me.frozenReason, '多次发布侵权内容');
  for (const [method, path, body] of [
    ['POST', `/releases/${release.id}/publish`, {}],
    ['POST', '/repos', { name: 'another', summary: 'x', task: 'chat' }],
    ['PATCH', `/releases/${release.id}`, { license: 'mit' }],
  ] as const) {
    const response = await a.request(method, path, { body, ifMatch: 99 });
    assert.equal(response.status, 403, `${method} ${path}`);
    assert.equal(response.body.error.code, 'account_frozen');
  }
  await a.expect(204, 'DELETE', `/releases/${release.id}`);
  await a.expect(204, 'DELETE', `/repos/${repo.id}`);
});
