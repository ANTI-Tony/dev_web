/**
 * 下载授权、举报与处置：下架、恢复、加急清除、冻结、配额调整、审计，以及账号删除。
 */
import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import type { ReleaseDetail } from '@damox/contracts';
import type { AppContext } from '../src/context';
import { FLAG_BACKUP_STATE, setFlag } from '../src/domain/flags';
import {
  addReadyFile,
  createRepoWithDraft,
  createTestContext,
  createUser,
  deterministicBytes,
  fillCardAndPublish,
  resetDatabase,
  sha256Of,
  testClient,
  type TestClient,
  type TestUser,
} from '../src/testing/index';

let ctx: AppContext;
let api: TestClient;
let alice: TestUser;
let bob: TestUser;
let root: TestUser;
let a: TestClient;
let b: TestClient;
let admin: TestClient;

interface Published {
  repoId: string;
  release: ReleaseDetail;
  bytes: Uint8Array;
  fileId: string;
}

let seed = 500;
async function publish(client: TestClient, name: string, version = 'v1', context = ctx): Promise<Published> {
  const { repo, release } = await createRepoWithDraft(client, { name, version });
  seed += 1;
  const bytes = deterministicBytes(6000, seed);
  const file = await addReadyFile(context, client, release.id, 'model.gguf', bytes);
  return { repoId: repo.id, release: await fillCardAndPublish(client, release.id), bytes, fileId: file.fileId };
}

const quotaOf = async (client: TestClient) => (await client.expect(200, 'GET', '/me')).quota;
const searchNames = async (q: string) => (await api.expect(200, 'GET', '/repos', { query: { q } })).items.map((item: any) => item.name);

before(async () => {
  ctx = await createTestContext();
  api = testClient(ctx);
});
beforeEach(async () => {
  await resetDatabase(ctx.db);
  alice = await createUser(ctx, 'alice');
  bob = await createUser(ctx, 'bob');
  root = await createUser(ctx, 'root', { role: 'admin' });
  a = api.as(alice.cookie);
  b = api.as(bob.cookie);
  admin = api.as(root.cookie);
});
after(async () => {
  await ctx.close();
});

test('下载授权：短期有效、不可缓存、支持断点续传，统计按独立下载会话计', async () => {
  const item = await publish(a, 'Downloads');
  const path = `/releases/${item.release.id}/files/${item.fileId}/download`;

  const first = await api.request('GET', path);
  assert.equal(first.status, 200);
  assert.equal(first.headers.get('cache-control'), 'no-store');
  const grant = first.body;
  assert.equal(grant.sizeBytes, item.bytes.length);
  assert.equal(grant.sha256, sha256Of(item.bytes));
  assert.equal(grant.path, 'model.gguf');
  assert.equal(grant.fileName, 'model.gguf');
  const url = new URL(grant.url);
  assert.equal(url.searchParams.get('X-Amz-Expires'), '300');
  const ttlMs = Date.parse(grant.expiresAt) - Date.now();
  assert.ok(ttlMs > 290_000 && ttlMs <= 300_000, `有效期应为 5 分钟，实际 ${ttlMs} ms`);

  // 整个文件。
  const whole = await fetch(grant.url);
  assert.equal(whole.status, 200);
  assert.match(whole.headers.get('content-disposition') ?? '', /attachment; filename="model\.gguf"/);
  assert.equal(sha256Of(new Uint8Array(await whole.arrayBuffer())), grant.sha256);
  // 续传：Range 请求返回 206 和正确的 Content-Range。
  const ranged = await fetch(grant.url, { headers: { range: 'bytes=4000-' } });
  assert.equal(ranged.status, 206);
  assert.equal(ranged.headers.get('content-range'), `bytes 4000-5999/${item.bytes.length}`);
  assert.deepEqual(new Uint8Array(await ranged.arrayBuffer()), item.bytes.subarray(4000));
  // 授权地址只能读这一个对象。
  assert.equal((await fetch(grant.url, { method: 'PUT', body: 'x' })).status, 403);
  assert.equal((await fetch(grant.url.replace(/X-Amz-Signature=[0-9a-f]{8}/, 'X-Amz-Signature=00000000'))).status, 403);

  const count = async () => (await api.expect(200, 'GET', '/repos/alice/downloads')).downloadCount;
  assert.equal(await count(), 1);
  // 同一访客重新取授权（签名过期、续传）：仍是同一次下载。
  const again = await api.expect(200, 'GET', path);
  assert.equal(again.sessionId, grant.sessionId);
  assert.equal(await count(), 1);
  // 带着会话 ID 续传，即使网络环境变了（另一个访客指纹）也不重复计数。
  const roaming = api.withUserAgent('damox-test/roaming');
  assert.equal((await roaming.expect(200, 'GET', path, { query: { session: grant.sessionId } })).sessionId, grant.sessionId);
  assert.equal(await count(), 1);
  // 另一个访客：新的下载。
  const other = await api.withUserAgent('another-browser/2.0').expect(200, 'GET', path);
  assert.notEqual(other.sessionId, grant.sessionId);
  assert.equal(await count(), 2);
  // 伪造的会话 ID 不会被接受，按新的下载处理。
  const forged = await api.withUserAgent('third/3.0').expect(200, 'GET', path, { query: { session: '00000000-0000-7000-8000-000000000000' } });
  assert.notEqual(forged.sessionId, '00000000-0000-7000-8000-000000000000');
  assert.equal(await count(), 3);

  // 命令行用的直接下载接口：同样的核对与计数口径，只是以跳转的方式给出地址。
  const contentPath = `/releases/${item.release.id}/files/${item.fileId}/content`;
  const direct = await api.raw('GET', contentPath);
  assert.equal(direct.status, 302);
  assert.equal(direct.headers.get('cache-control'), 'no-store');
  const location = direct.headers.get('location')!;
  assert.match(location, /X-Amz-Signature=/);
  assert.deepEqual(new Uint8Array(await (await fetch(location)).arrayBuffer()), item.bytes);
  // 断点续传：Range 请求由对象存储处理。
  const resumed = await fetch(location, { headers: { range: 'bytes=5000-' } });
  assert.equal(resumed.status, 206);
  assert.deepEqual(new Uint8Array(await resumed.arrayBuffer()), item.bytes.subarray(5000));
  assert.equal(await count(), 3, '同一访客一小时内再取，不重复计数');
  assert.equal((await api.withUserAgent('curl/8.7.1').raw('GET', contentPath)).status, 302);
  assert.equal(await count(), 4, '另一个访客用命令行下载：新的一次');
  // 不存在的文件按统一的错误结构返回，不跳转。
  const missingFile = await api.request('GET', `/releases/${item.release.id}/files/00000000-0000-7000-8000-000000000000/content`);
  assert.equal(missingFile.status, 404);
  assert.equal(missingFile.body.error.code, 'not_found');

  // 完成事件：只接受发起者的上报，重复上报没有副作用。
  await api.expect(204, 'POST', `/downloads/${grant.sessionId}/complete`);
  await api.expect(204, 'POST', `/downloads/${grant.sessionId}/complete`);
  await api.withUserAgent('another-browser/2.0').expect(404, 'POST', `/downloads/${grant.sessionId}/complete`);
  await api.expect(404, 'POST', '/downloads/00000000-0000-7000-8000-000000000000/complete');
  const sessions = await ctx.db.selectFrom('download_sessions').select(['grant_count', 'completed_at']).where('id', '=', grant.sessionId).executeTakeFirstOrThrow();
  assert.equal(sessions.grant_count, 4);
  assert.ok(sessions.completed_at);

  // 不存在的文件、别的版本的文件。
  await api.expect(404, 'GET', `/releases/${item.release.id}/files/00000000-0000-7000-8000-000000000000/download`);
  const second = await publish(a, 'Downloads-2');
  await api.expect(404, 'GET', `/releases/${second.release.id}/files/${item.fileId}/download`);
});

test('草稿里的文件没有下载授权；别人连草稿是否存在都不知道', async () => {
  const { release } = await createRepoWithDraft(a, { name: 'Draft-Only' });
  const file = await addReadyFile(ctx, a, release.id, 'model.gguf', deterministicBytes(100, 1));
  const own = await a.expect(409, 'GET', `/releases/${release.id}/files/${file.fileId}/download`);
  assert.equal(own.error.code, 'not_published');
  await b.expect(404, 'GET', `/releases/${release.id}/files/${file.fileId}/download`);
  await api.expect(404, 'GET', `/releases/${release.id}/files/${file.fileId}/download`);
  assert.equal((await ctx.db.selectFrom('download_sessions').select('id').execute()).length, 0);
});

test('下载授权有频率限制', async () => {
  const limited = await createTestContext({ RATE_DOWNLOAD_GRANTS_PER_HOUR: '2' });
  try {
    const user = await createUser(limited, 'erin');
    const client = testClient(limited);
    const item = await publish(client.as(user.cookie), 'Limited', 'v1', limited);
    const path = `/releases/${item.release.id}/files/${item.fileId}/download`;
    await client.expect(200, 'GET', path);
    await client.expect(200, 'GET', path);
    const blocked = await client.request('GET', path);
    assert.equal(blocked.status, 429);
    assert.equal(blocked.body.error.code, 'rate_limited');
    assert.ok(Number(blocked.headers.get('retry-after')) >= 1);
    assert.equal(blocked.body.error.retryAfterSeconds, Number(blocked.headers.get('retry-after')));
    // 别的访客不受影响。
    await client.withUserAgent('someone-else/1.0').expect(200, 'GET', path);
  } finally {
    await limited.close();
  }
});

test('管理接口只对管理员开放', async () => {
  const item = await publish(a, 'Guarded');
  const calls: Array<[string, string, unknown?]> = [
    ['GET', '/admin/reports'],
    ['GET', '/admin/repos'],
    ['GET', '/admin/users'],
    ['GET', '/admin/audit'],
    ['GET', '/admin/stats'],
    ['POST', `/admin/repos/${item.repoId}/takedown`, { reason: '测试理由' }],
    ['POST', `/admin/repos/${item.repoId}/restore`, { reason: '测试理由' }],
    ['POST', `/admin/releases/${item.release.id}/takedown`, { reason: '测试理由' }],
    ['POST', `/admin/releases/${item.release.id}/restore`, { reason: '测试理由' }],
    ['POST', `/admin/users/${bob.id}/freeze`, { reason: '测试理由' }],
    ['POST', `/admin/users/${bob.id}/unfreeze`, { reason: '测试理由' }],
    ['PUT', `/admin/users/${bob.id}/quota`, { reason: '测试理由', storageLimitBytes: 1 }],
    ['POST', '/admin/reports/00000000-0000-7000-8000-000000000000/decision', { action: 'dismiss', reason: '测试理由' }],
  ];
  for (const [method, path, body] of calls) {
    assert.equal((await api.request(method, path, { body })).status, 401, `匿名 ${method} ${path}`);
    const denied = await b.request(method, path, { body });
    assert.equal(denied.status, 403, `普通用户 ${method} ${path}`);
    assert.equal(denied.body.error.code, 'admin_required');
  }
  // 什么都没有发生。
  assert.equal((await api.expect(200, 'GET', '/repos/alice/guarded')).state, 'active');
  assert.equal((await b.expect(200, 'GET', '/me')).accountState, 'active');
  // 处置必须写理由。
  await admin.expect(422, 'POST', `/admin/repos/${item.repoId}/takedown`, { body: {} });
  await admin.expect(422, 'POST', `/admin/repos/${item.repoId}/takedown`, { body: { reason: ' ' } });
});

test('下架仓库：立即退出搜索并停止新授权；恢复后回到原状', async () => {
  const item = await publish(a, 'Takedown-Me');
  await b.expect(200, 'PUT', `/repos/${item.repoId}/star`);
  const path = `/releases/${item.release.id}/files/${item.fileId}/download`;
  const before = await api.expect(200, 'GET', path);
  const { release: draft } = { release: await a.expect<ReleaseDetail>(201, 'POST', `/repos/${item.repoId}/releases`, { body: { version: 'v2' } }) };
  const pending = await a.expect(201, 'POST', `/releases/${draft.id}/uploads`, { body: { path: 'next.gguf', sizeBytes: 500 } });

  const taken = await admin.expect(200, 'POST', `/admin/repos/${item.repoId}/takedown`, { body: { reason: '权利人投诉，待核实' } });
  assert.equal(taken.state, 'taken_down');
  assert.equal(taken.moderation.reason, '权利人投诉，待核实');

  // 搜索、列表、个人主页、收藏里都没有了。
  assert.deepEqual(await searchNames('takedown'), []);
  assert.equal((await api.expect(200, 'GET', '/users/alice')).publicRepoCount, 0);
  assert.deepEqual((await b.expect(200, 'GET', '/me/stars')).items, []);
  // 其他人：410，并且不透露处置理由。
  for (const client of [api, b]) {
    const gone = await client.expect(410, 'GET', '/repos/alice/takedown-me');
    assert.equal(gone.error.code, 'repo_taken_down');
    assert.ok(!JSON.stringify(gone).includes('权利人投诉'));
    assert.equal((await client.expect(410, 'GET', path)).error.code, 'repo_taken_down');
    await client.expect(410, 'GET', `/releases/${item.release.id}`);
    await client.expect(410, 'GET', `/releases/${item.release.id}/manifest`);
    await client.expect(410, 'GET', '/repos/alice/takedown-me/releases');
    await client.expect(410, 'GET', '/repos/alice/takedown-me/releases/v1');
  }
  // 发布者本人能看到状态和理由，但同样拿不到下载授权，也不能继续发布。
  const own = await a.expect(200, 'GET', '/repos/alice/takedown-me');
  assert.equal(own.state, 'taken_down');
  assert.equal(own.moderation.reason, '权利人投诉，待核实');
  assert.equal(own.viewer.canEdit, false);
  assert.equal((await a.expect(410, 'GET', path)).error.code, 'repo_taken_down');
  assert.equal((await a.expect(200, 'GET', `/uploads/${pending.upload.id}`)).status, 'aborted');
  assert.equal((await a.expect(409, 'POST', `/releases/${draft.id}/uploads`, { body: { path: 'x.gguf', sizeBytes: 5 } })).error.code, 'repo_taken_down');
  assert.equal((await a.expect(409, 'POST', `/releases/${draft.id}/publish`, { body: {} })).error.code, 'repo_taken_down');
  assert.equal((await a.expect(409, 'PATCH', `/repos/${item.repoId}`, { body: { summary: 'x' }, ifMatch: own.revision })).error.code, 'repo_taken_down');
  // 不能点星。
  await b.expect(410, 'PUT', `/repos/${item.repoId}/star`);

  // 已经签出的地址在它自己的有效期内仍然可用（存量链接的残留时间上限就是签名有效期）。
  assert.equal((await fetch(before.url)).status, 200);
  assert.equal(new URL(before.url).searchParams.get('X-Amz-Expires'), '300');

  assert.equal((await admin.expect(409, 'POST', `/admin/repos/${item.repoId}/takedown`, { body: { reason: '重复操作' } })).error.code, 'already_taken_down');
  const restored = await admin.expect(200, 'POST', `/admin/repos/${item.repoId}/restore`, { body: { reason: '核实后投诉不成立' } });
  assert.equal(restored.state, 'active');
  assert.equal(restored.moderation, null);
  assert.equal((await admin.expect(409, 'POST', `/admin/repos/${item.repoId}/restore`, { body: { reason: '重复操作' } })).error.code, 'not_taken_down');
  assert.deepEqual(await searchNames('takedown'), ['Takedown-Me']);
  assert.equal((await api.expect(200, 'GET', '/repos/alice/takedown-me')).starCount, 1);
  assert.deepEqual((await b.expect(200, 'GET', '/me/stars')).items.map((repo: any) => repo.name), ['Takedown-Me']);
  const after = await api.expect(200, 'GET', path);
  assert.equal(sha256Of(new Uint8Array(await (await fetch(after.url)).arrayBuffer())), sha256Of(item.bytes));

  // 审计：两次处置各一条，带操作者、对象、理由和时间。
  const trail = await admin.expect(200, 'GET', '/admin/audit', { query: { objectType: 'repo', objectId: item.repoId } });
  const moderation = trail.items.filter((event: any) => event.action.startsWith('admin.'));
  assert.deepEqual(moderation.map((event: any) => [event.action, event.reason, event.actor.handle, event.actor.kind]), [
    ['admin.repo.restore', '核实后投诉不成立', 'root', 'admin'],
    ['admin.repo.takedown', '权利人投诉，待核实', 'root', 'admin'],
  ]);
  assert.ok(moderation.every((event: any) => Date.parse(event.createdAt) > 0 && event.requestId.startsWith('req_')));
});

test('已签出的下载地址最长残留到签名有效期结束', async () => {
  const short = await createTestContext({ DOWNLOAD_URL_TTL_SECONDS: '2' });
  try {
    const owner = await createUser(short, 'frank');
    const boss = await createUser(short, 'boss', { role: 'admin' });
    const client = testClient(short);
    const item = await publish(client.as(owner.cookie), 'Short-Lived', 'v1', short);
    const path = `/releases/${item.release.id}/files/${item.fileId}/download`;
    const grant = await client.expect(200, 'GET', path);
    await client.as(boss.cookie).expect(200, 'POST', `/admin/repos/${item.repoId}/takedown`, { body: { reason: '残留时间测试' } });
    // 下架后立刻：新授权已经拿不到，旧地址还在有效期内。
    await client.expect(410, 'GET', path);
    assert.equal((await fetch(grant.url)).status, 200);
    // 过了有效期：旧地址失效。
    await sleep(3200);
    const expired = await fetch(grant.url);
    assert.equal(expired.status, 403);
    assert.match(await expired.text(), /expired|Expired/);
  } finally {
    await short.close();
  }
});

test('下架单个版本：latest 退回上一版；恢复后重新成为最新', async () => {
  const first = await publish(a, 'Two-Versions', 'v1');
  const draft = await a.expect<ReleaseDetail>(201, 'POST', `/repos/${first.repoId}/releases`, { body: { version: 'v2', license: 'mit' } });
  const bytes = deterministicBytes(7000, 777);
  const file = await addReadyFile(ctx, a, draft.id, 'model.onnx', bytes);
  await fillCardAndPublish(a, draft.id);
  const used = (await quotaOf(a)).usedBytes;

  const taken = await admin.expect(200, 'POST', `/admin/releases/${draft.id}/takedown`, { body: { reason: 'v2 许可证有争议' } });
  assert.equal(taken.state, 'taken_down');
  assert.equal(taken.isLatest, false);
  const repo = await api.expect(200, 'GET', '/repos/alice/two-versions');
  assert.equal(repo.latestVersion, 'v1');
  assert.deepEqual(repo.formats, ['gguf']);
  const gone = await api.expect(410, 'GET', '/repos/alice/two-versions/releases/v2');
  assert.equal(gone.error.code, 'release_taken_down');
  assert.equal((await api.expect(410, 'GET', `/releases/${draft.id}/files/${file.fileId}/download`)).error.code, 'release_taken_down');
  // v1 不受影响。
  await api.expect(200, 'GET', `/releases/${first.release.id}/files/${first.fileId}/download`);
  // 发布者能看到理由；文件保留着（可恢复），配额也还占着。
  const own = await a.expect<ReleaseDetail>(200, 'GET', `/releases/${draft.id}`);
  assert.deepEqual([own.state, own.removal?.by, own.removal?.reason], ['taken_down', 'admin', 'v2 许可证有争议']);
  assert.equal(own.files.length, 1);
  assert.equal((await a.expect(410, 'GET', `/releases/${draft.id}/files/${file.fileId}/download`)).error.code, 'release_unavailable');
  assert.equal((await quotaOf(a)).usedBytes, used);
  assert.equal((await admin.expect(409, 'POST', `/admin/releases/${draft.id}/takedown`, { body: { reason: '重复操作' } })).error.code, 'already_taken_down');

  const restored = await admin.expect(200, 'POST', `/admin/releases/${draft.id}/restore`, { body: { reason: '争议已解决' } });
  assert.deepEqual([restored.state, restored.isLatest], ['published', true]);
  assert.equal((await api.expect(200, 'GET', '/repos/alice/two-versions')).latestVersion, 'v2');
  const grant = await api.expect(200, 'GET', `/releases/${draft.id}/files/${file.fileId}/download`);
  assert.equal(grant.sha256, sha256Of(bytes));
  assert.equal((await admin.expect(409, 'POST', `/admin/releases/${draft.id}/restore`, { body: { reason: '重复操作' } })).error.code, 'not_taken_down');
  // 草稿不能被下架（它本来就不公开）。
  const next = await a.expect<ReleaseDetail>(201, 'POST', `/repos/${first.repoId}/releases`, { body: {} });
  await admin.expect(404, 'POST', `/admin/releases/${next.id}/takedown`, { body: { reason: '草稿不公开' } });
});

test('加急处置：立即清除文件引用并安排删除对象，之后不能恢复', async () => {
  const item = await publish(a, 'Purge-Me');
  const blob = await ctx.db.selectFrom('blobs').select(['id', 'object_key']).where('repo_id', '=', item.repoId).executeTakeFirstOrThrow();
  assert.equal((await quotaOf(a)).usedBytes, item.bytes.length);

  const taken = await admin.expect(200, 'POST', `/admin/releases/${item.release.id}/takedown`, { body: { reason: '确认侵权，按加急流程清除', purge: true } });
  assert.equal(taken.state, 'taken_down');
  // 引用归零：配额立即归还，内容标记为立即回收，并有一条加急清除的事件等待后台执行。
  assert.equal((await quotaOf(a)).usedBytes, 0);
  const marked = await ctx.db
    .selectFrom('blobs')
    .select(['orphaned_at', 'purge_after', 'deleted_at', 'purge_expedited'])
    .where('id', '=', blob.id)
    .executeTakeFirstOrThrow();
  assert.ok(marked.orphaned_at && marked.purge_after && marked.purge_after <= new Date());
  assert.equal(marked.purge_expedited, true, '记为加急：备份里的副本也不等保留期');
  const purge = await ctx.db.selectFrom('outbox').select('payload').where('topic', '=', 'blob.purge').execute();
  assert.deepEqual(purge.map((row) => (row.payload as { blobIds: string[] }).blobIds), [[blob.id]]);

  assert.equal((await admin.expect(409, 'POST', `/admin/releases/${item.release.id}/restore`, { body: { reason: '想恢复' } })).error.code, 'release_purged');
  assert.equal((await api.expect(410, 'GET', '/repos/alice/purge-me')).error.code, 'repo_no_public_release');
  const own = await a.expect<ReleaseDetail>(200, 'GET', `/releases/${item.release.id}`);
  assert.deepEqual(own.files, []);
  // 清单作为处置记录保留，但没有任何下载途径。
  assert.equal((await a.expect(200, 'GET', `/releases/${item.release.id}/manifest`)).files.length, 1);
  assert.equal((await a.expect(410, 'GET', `/releases/${item.release.id}/files/${item.fileId}/download`)).error.code, 'release_unavailable');

  // 先普通下架，之后再升级为加急清除。
  const second = await publish(a, 'Purge-Later');
  await admin.expect(200, 'POST', `/admin/repos/${second.repoId}/takedown`, { body: { reason: '先下架' } });
  assert.equal((await quotaOf(a)).usedBytes, second.bytes.length);
  const untouched = await ctx.db.selectFrom('blobs').select('purge_expedited').where('repo_id', '=', second.repoId).execute();
  assert.deepEqual(untouched.map((row) => row.purge_expedited), [false], '普通下架不算加急');
  const purged = await admin.expect(200, 'POST', `/admin/repos/${second.repoId}/takedown`, { body: { reason: '确认后清除', purge: true } });
  assert.equal(purged.state, 'taken_down');
  assert.equal((await quotaOf(a)).usedBytes, 0);
  const expedited = await ctx.db.selectFrom('blobs').select('purge_expedited').where('repo_id', '=', second.repoId).execute();
  assert.deepEqual(expedited.map((row) => row.purge_expedited), [true]);
  // 仓库可以解除下架，但被清除的版本回不来：仓库里没有公开版本。
  await admin.expect(200, 'POST', `/admin/repos/${second.repoId}/restore`, { body: { reason: '解除仓库限制' } });
  assert.equal((await api.expect(410, 'GET', '/repos/alice/purge-later')).error.code, 'repo_no_public_release');
  assert.equal((await admin.expect(409, 'POST', `/admin/releases/${second.release.id}/restore`, { body: { reason: '想恢复' } })).error.code, 'release_purged');
  // 发布者可以重新发布新版本；被清除的版本号不能复用。
  assert.equal((await a.expect(409, 'POST', `/repos/${second.repoId}/releases`, { body: { version: 'v1' } })).error.code, 'version_taken');
  await a.expect(201, 'POST', `/repos/${second.repoId}/releases`, { body: { version: 'v2' } });
});

test('举报：提交、查询进度、处置并留下可追踪的记录', async () => {
  const item = await publish(a, 'Reported');
  const { release: hiddenDraft } = await createRepoWithDraft(a, { name: 'Hidden' });

  // 未登录需要留邮箱；内容要写清楚。
  const noContact = await api.expect(422, 'POST', '/reports', {
    body: { targetType: 'repo', targetId: item.repoId, category: 'copyright', details: '这个模型的权重来自我们的私有项目。' },
  });
  assert.equal(noContact.error.code, 'contact_required');
  assert.equal(noContact.error.issues[0].path, 'contactEmail');
  await api.expect(422, 'POST', '/reports', { body: { targetType: 'repo', targetId: item.repoId, category: 'copyright', details: '太短', contactEmail: 'x@example.com' } });
  await api.expect(422, 'POST', '/reports', { body: { targetType: 'repo', targetId: item.repoId, category: 'copyright', details: '这个模型的权重来自我们的私有项目。', contactEmail: 'not-an-email' } });
  // 看不到的内容不能举报（也不泄露它是否存在）。
  await b.expect(404, 'POST', '/reports', { body: { targetType: 'release', targetId: hiddenDraft.id, category: 'spam', details: '举报一个看不到的草稿。。。' } });
  await b.expect(404, 'POST', '/reports', { body: { targetType: 'repo', targetId: '00000000-0000-7000-8000-000000000000', category: 'spam', details: '举报一个不存在的仓库。' } });

  const body = {
    targetType: 'release',
    targetId: item.release.id,
    category: 'copyright',
    details: '这个版本的权重来自我们的私有项目，未经授权。',
    contactEmail: 'legal@example.com',
    rightsHolder: true,
  };
  const receipt = await api.request('POST', '/reports', { body, key: 'report-key-0001' });
  assert.equal(receipt.status, 201);
  assert.equal(receipt.body.status, 'open');
  assert.ok(receipt.body.trackingCode.length >= 20);
  const replay = await api.request('POST', '/reports', { body, key: 'report-key-0001' });
  assert.equal(replay.body.id, receipt.body.id);
  assert.equal(replay.body.trackingCode, receipt.body.trackingCode);
  const second = await b.expect(201, 'POST', '/reports', { body: { targetType: 'repo', targetId: item.repoId, category: 'license', details: '许可证与上游模型的要求不一致。' } });

  // 凭查询凭证看进度；凭证不对与不存在给出同样的回答。
  const status = await api.expect(200, 'GET', `/reports/${receipt.body.id}`, { query: { code: receipt.body.trackingCode } });
  assert.deepEqual([status.status, status.category, status.action, status.reason, status.decidedAt], ['open', 'copyright', null, null, null]);
  const wrongCode = await api.expect(404, 'GET', `/reports/${receipt.body.id}`, { query: { code: 'x'.repeat(24) } });
  const missing = await api.expect(404, 'GET', '/reports/00000000-0000-7000-8000-000000000000', { query: { code: receipt.body.trackingCode } });
  assert.equal(wrongCode.error.message, missing.error.message);
  // 库里不保存凭证原文。
  const stored = await ctx.db.selectFrom('reports').select('tracking_hash').where('id', '=', receipt.body.id).executeTakeFirstOrThrow();
  assert.notEqual(stored.tracking_hash, receipt.body.trackingCode);
  assert.ok(!stored.tracking_hash.includes(receipt.body.trackingCode));

  // 队列：待处理的按先来后到。
  const queue = await admin.expect(200, 'GET', '/admin/reports', { query: { status: 'open' } });
  assert.deepEqual(queue.items.map((report: any) => report.id), [receipt.body.id, second.id]);
  assert.deepEqual(
    [queue.items[0].target.owner, queue.items[0].target.slug, queue.items[0].target.version, queue.items[0].reporter.contactEmail, queue.items[0].reporter.rightsHolder],
    ['alice', 'reported', 'v1', 'legal@example.com', true],
  );
  assert.equal(queue.items[1].reporter.handle, 'bob');
  const paged = await admin.expect(200, 'GET', '/admin/reports', { query: { status: 'open', limit: 1 } });
  assert.ok(paged.nextCursor);
  assert.deepEqual((await admin.expect(200, 'GET', '/admin/reports', { query: { status: 'open', limit: 1, cursor: paged.nextCursor } })).items.map((report: any) => report.id), [second.id]);

  // 处置第一条：下架这个版本。
  const decided = await admin.expect(200, 'POST', `/admin/reports/${receipt.body.id}/decision`, { body: { action: 'takedown_release', reason: '核实属实，下架该版本' } });
  assert.equal(decided.status, 'actioned');
  assert.deepEqual([decided.decision.action, decided.decision.reason, decided.decision.decidedBy], ['takedown_release', '核实属实，下架该版本', 'root']);
  assert.equal(decided.target.releaseState, 'taken_down');
  assert.equal((await api.expect(410, 'GET', `/releases/${item.release.id}`)).error.code, 'repo_no_public_release');
  const tracked = await api.expect(200, 'GET', `/reports/${receipt.body.id}`, { query: { code: receipt.body.trackingCode } });
  assert.deepEqual([tracked.status, tracked.action, tracked.reason], ['actioned', 'takedown_release', '核实属实，下架该版本']);
  assert.ok(tracked.decidedAt);
  assert.equal((await admin.expect(409, 'POST', `/admin/reports/${receipt.body.id}/decision`, { body: { action: 'dismiss', reason: '改主意了' } })).error.code, 'already_decided');

  // 第二条是针对整个仓库的：不能按版本处置；驳回它。
  assert.equal((await admin.expect(422, 'POST', `/admin/reports/${second.id}/decision`, { body: { action: 'takedown_release', reason: '按版本下架' } })).error.code, 'release_target_required');
  const dismissed = await admin.expect(200, 'POST', `/admin/reports/${second.id}/decision`, { body: { action: 'dismiss', reason: '许可证核对无误' } });
  assert.equal(dismissed.status, 'dismissed');
  assert.deepEqual((await admin.expect(200, 'GET', '/admin/reports', { query: { status: 'open' } })).items, []);
  assert.deepEqual((await admin.expect(200, 'GET', '/admin/reports')).items.map((report: any) => report.status), ['dismissed', 'actioned']);

  // 处置记录可追踪：举报、处置决定、对版本执行的动作各有审计。
  const trail = await admin.expect(200, 'GET', '/admin/audit', { query: { objectType: 'report', objectId: receipt.body.id } });
  assert.deepEqual(trail.items.map((event: any) => event.action), ['admin.report.decide', 'report.create']);
  const release = await admin.expect(200, 'GET', '/admin/audit', { query: { action: 'admin.release.takedown' } });
  assert.equal(release.items.length, 1);
  assert.match(release.items[0].reason, new RegExp(receipt.body.id));
  // 事件：新举报会通知负责人。
  assert.equal((await ctx.db.selectFrom('outbox').select('id').where('topic', '=', 'report.created').execute()).length, 2);
});

test('举报处置：冻结发布者、下架仓库', async () => {
  const item = await publish(a, 'Bad-Actor');
  const report = async () =>
    (await b.expect(201, 'POST', '/reports', { body: { targetType: 'repo', targetId: item.repoId, category: 'malware', details: '文件里夹带了可执行内容。' } })).id as string;

  const freeze = await admin.expect(200, 'POST', `/admin/reports/${await report()}/decision`, { body: { action: 'freeze_owner', reason: '多次违规' } });
  assert.equal(freeze.status, 'actioned');
  const me = await a.expect(200, 'GET', '/me');
  assert.equal(me.accountState, 'frozen');
  assert.match(me.frozenReason, /多次违规/);
  assert.equal((await a.expect(403, 'POST', '/repos', { body: { name: 'more', summary: 'x', task: 'chat' } })).error.code, 'account_frozen');
  // 冻结不影响已发布内容的可见性和别人的下载。
  await api.expect(200, 'GET', `/releases/${item.release.id}/files/${item.fileId}/download`);

  const takedown = await admin.expect(200, 'POST', `/admin/reports/${await report()}/decision`, { body: { action: 'takedown_repo', reason: '确认恶意内容', purge: true } });
  assert.equal(takedown.target.repoState, 'taken_down');
  assert.equal((await api.expect(410, 'GET', '/repos/alice/bad-actor')).error.code, 'repo_taken_down');
  assert.equal((await quotaOf(a)).usedBytes, 0);

  // 管理端的用户列表与解冻。
  const users = await admin.expect(200, 'GET', '/admin/users', { query: { q: 'ALI' } });
  assert.deepEqual(users.items.map((user: any) => [user.handle, user.accountState, user.repoCount]), [['alice', 'frozen', 1]]);
  assert.equal((await admin.expect(409, 'POST', `/admin/users/${alice.id}/freeze`, { body: { reason: '重复冻结' } })).error.code, 'already_frozen');
  const unfrozen = await admin.expect(200, 'POST', `/admin/users/${alice.id}/unfreeze`, { body: { reason: '申诉通过' } });
  assert.equal(unfrozen.accountState, 'active');
  assert.equal(unfrozen.frozenReason, null);
  assert.equal((await admin.expect(409, 'POST', `/admin/users/${alice.id}/unfreeze`, { body: { reason: '重复解冻' } })).error.code, 'not_frozen');
  assert.equal((await admin.expect(409, 'POST', `/admin/users/${root.id}/freeze`, { body: { reason: '冻结管理员' } })).error.code, 'cannot_freeze_admin');
  await admin.expect(404, 'POST', '/admin/users/00000000-0000-7000-8000-000000000000/freeze', { body: { reason: '不存在的用户' } });
  await a.expect(201, 'POST', '/repos', { body: { name: 'more', summary: 'x', task: 'chat' } });

  const paged = await admin.expect(200, 'GET', '/admin/users', { query: { limit: 2 } });
  assert.equal(paged.items.length, 2);
  assert.ok(paged.nextCursor);
  assert.equal((await admin.expect(200, 'GET', '/admin/users', { query: { limit: 2, cursor: paged.nextCursor } })).items.length, 1);
  const repos = await admin.expect(200, 'GET', '/admin/repos', { query: { state: 'taken_down' } });
  assert.deepEqual(repos.items.map((repo: any) => repo.name), ['Bad-Actor']);
  assert.deepEqual((await admin.expect(200, 'GET', '/admin/repos', { query: { q: 'more' } })).items.map((repo: any) => repo.name), ['more']);
});

test('调整配额：立即生效，并留下前后值与理由', async () => {
  const { release } = await createRepoWithDraft(a, { name: 'Quota' });
  const updated = await admin.expect(200, 'PUT', `/admin/users/${alice.id}/quota`, {
    body: { storageLimitBytes: 4096, maxConcurrentUploads: 1, reason: '测试账号，收紧额度' },
  });
  assert.equal(updated.quota.storageLimitBytes, 4096);
  assert.equal(updated.quota.maxConcurrentUploads, 1);
  assert.equal((await quotaOf(a)).storageLimitBytes, 4096);

  assert.equal((await a.expect(413, 'POST', `/releases/${release.id}/uploads`, { body: { path: 'big.gguf', sizeBytes: 5000 } })).error.code, 'quota_exceeded');
  await a.expect(201, 'POST', `/releases/${release.id}/uploads`, { body: { path: 'one.gguf', sizeBytes: 1000 } });
  assert.equal((await a.request('POST', `/releases/${release.id}/uploads`, { body: { path: 'two.gguf', sizeBytes: 1000 } })).body.error.code, 'too_many_uploads');
  // 把并发调成 0 相当于禁止上传。
  await admin.expect(200, 'PUT', `/admin/users/${alice.id}/quota`, { body: { maxConcurrentUploads: 0, reason: '暂停该账号上传' } });
  await admin.expect(422, 'PUT', `/admin/users/${alice.id}/quota`, { body: { storageLimitBytes: -1, reason: '非法的值' } });
  await admin.expect(422, 'PUT', `/admin/users/${alice.id}/quota`, { body: { storageLimitBytes: 1 } });
  await admin.expect(404, 'PUT', '/admin/users/00000000-0000-7000-8000-000000000000/quota', { body: { storageLimitBytes: 1, reason: '不存在的用户' } });

  const trail = await admin.expect(200, 'GET', '/admin/audit', { query: { action: 'admin.quota.update' } });
  assert.equal(trail.items.length, 2);
  const firstChange = trail.items[1];
  assert.equal(firstChange.reason, '测试账号，收紧额度');
  assert.equal(firstChange.objectId, alice.id);
  assert.equal(firstChange.metadata.after.storageLimitBytes, 4096);
  assert.equal(firstChange.metadata.before.maxConcurrentUploads, 2);
  // 审计分页。
  const page = await admin.expect(200, 'GET', '/admin/audit', { query: { limit: 1 } });
  assert.ok(page.nextCursor);
  const next = await admin.expect(200, 'GET', '/admin/audit', { query: { limit: 1, cursor: page.nextCursor } });
  assert.ok(Number(next.items[0].id) < Number(page.items[0].id));
});

test('运行指标', async () => {
  const item = await publish(a, 'Stats');
  await api.expect(200, 'GET', `/releases/${item.release.id}/files/${item.fileId}/download`);
  const { release } = await createRepoWithDraft(b, { name: 'Pending' });
  await b.expect(201, 'POST', `/releases/${release.id}/uploads`, { body: { path: 'm.gguf', sizeBytes: 1234 } });
  const stats = await admin.expect(200, 'GET', '/admin/stats');
  assert.deepEqual(stats.users, { total: 3, frozen: 0 });
  assert.deepEqual(stats.repos, { total: 2, published: 1, takenDown: 0 });
  assert.equal(stats.storage.liveBytes, item.bytes.length);
  assert.equal(stats.storage.reservedBytes, 1234);
  assert.equal(stats.storage.pendingGcBytes, 0);
  assert.equal(stats.storage.uploadsPaused, false);
  // 对象备份没有运行过：一份已验证的内容等着备份；备份过之后清零。
  assert.deepEqual(
    { ...stats.storage.backup, oldestPendingSeconds: typeof stats.storage.backup.oldestPendingSeconds },
    { lastRunAt: null, pendingObjects: 1, pendingBytes: item.bytes.length, oldestPendingSeconds: 'number' },
  );
  await ctx.db.updateTable('blobs').set({ backed_up_at: new Date() }).execute();
  const ranAt = new Date().toISOString();
  await setFlag(ctx.db, FLAG_BACKUP_STATE, { at: ranAt, copied: 1, copiedBytes: 1, pruned: 0, failed: 0, damaged: 0, pending: 0, stoppedEarly: false }, new Date());
  assert.deepEqual((await admin.expect(200, 'GET', '/admin/stats')).storage.backup, {
    lastRunAt: ranAt,
    pendingObjects: 0,
    pendingBytes: 0,
    oldestPendingSeconds: null,
  });
});

test('删除账号：内容下线，收藏和登录身份清除，用户名不会被别人冒用', async () => {
  const mine = await publish(a, 'Leaving');
  const theirs = await publish(b, 'Staying');
  await a.expect(200, 'PUT', `/repos/${theirs.repoId}/star`);
  await b.expect(200, 'PUT', `/repos/${mine.repoId}/star`);
  assert.equal((await api.expect(200, 'GET', '/repos/bob/staying')).starCount, 1);

  const wrong = await a.expect(422, 'POST', '/me/deletion', { body: { confirmHandle: 'bob' } });
  assert.equal(wrong.error.code, 'confirmation_mismatch');
  const done = await a.request('POST', '/me/deletion', { body: { confirmHandle: 'Alice' } });
  assert.equal(done.status, 204);
  assert.match(done.headers.getSetCookie().join('\n'), /damox_session=;/);

  // 会话立即失效。
  assert.equal((await a.expect(200, 'GET', '/session')).state, 'anonymous');
  await a.expect(401, 'GET', '/me');
  // 发布过的内容显示为已删除；个人主页不存在；给别人的星标收回。
  assert.equal((await api.expect(410, 'GET', '/repos/alice/leaving')).error.code, 'repo_removed');
  await api.expect(404, 'GET', '/users/alice');
  assert.equal((await api.expect(200, 'GET', '/repos/bob/staying')).starCount, 0);
  assert.deepEqual((await b.expect(200, 'GET', '/me/stars')).items, []);
  await api.expect(410, 'GET', `/releases/${mine.release.id}/files/${mine.fileId}/download`);
  // 个人资料清空，登录身份删除，文件进入回收期。
  const row = await ctx.db.selectFrom('users').selectAll().where('id', '=', alice.id).executeTakeFirstOrThrow();
  assert.deepEqual([row.account_state, row.display_name, row.bio, row.handle], ['deleted', '', '', 'alice']);
  assert.equal((await ctx.db.selectFrom('identities').select('id').where('user_id', '=', alice.id).execute()).length, 0);
  const blobs = await ctx.db.selectFrom('blobs').select('orphaned_at').where('owner_id', '=', alice.id).execute();
  assert.ok(blobs.length === 1 && blobs[0]!.orphaned_at);
  // 管理员仍能在审计里看到这次删除。
  const trail = await admin.expect(200, 'GET', '/admin/audit', { query: { action: 'user.delete_account' } });
  assert.equal(trail.items[0].objectId, alice.id);
});
