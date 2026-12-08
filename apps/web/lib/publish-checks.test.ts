import assert from 'node:assert/strict';
import { test } from 'node:test';
import { publishChecks, publishable, type PublishInput } from './publish-checks';

const card = {
  description: '说明',
  examples: [],
  provenance: { weightsSource: '自行训练', baseModel: '无', redistribution: '本人是作者', redistributionConfirmed: true },
  intendedUse: '',
  limitations: '',
  devices: [],
};

function input(overrides: Partial<PublishInput> = {}): PublishInput {
  return {
    summary: '一句话用途',
    version: 'v1.0.0',
    license: 'apache-2.0',
    licenseName: '',
    card,
    files: [{ path: 'model.gguf', format: 'gguf', state: 'ready' }],
    unfinishedUploads: 0,
    ...overrides,
  };
}

function failing(overrides: Partial<PublishInput>): Array<{ id: string; detail: string | undefined }> {
  return publishChecks(input(overrides))
    .filter((check) => !check.ok)
    .map((check) => ({ id: check.id, detail: check.detail }));
}

test('内容齐全时全部通过', () => {
  const checks = publishChecks(input());
  assert.equal(publishable(checks), true);
  assert.deepEqual(
    checks.map((check) => check.id),
    ['version', 'license', 'summary', 'provenance', 'confirmed', 'weights', 'files', 'shards'],
  );
  for (const check of checks) assert.equal(check.detail, undefined, `${check.id} 通过时不带说明`);
});

test('版本号：必填，格式不对时给出原因', () => {
  assert.deepEqual(failing({ version: '  ' }), [{ id: 'version', detail: '请填写版本号，例如 v1.0.0。' }]);
  const bad = failing({ version: 'v1/2' });
  assert.equal(bad.length, 1);
  assert.equal(bad[0]!.id, 'version');
  assert.ok(bad[0]!.detail && bad[0]!.detail.length > 0, '格式不对时有说明');
});

test('许可证：没有选不能发布；选「其他」要写名称', () => {
  assert.deepEqual(failing({ license: '' }), [{ id: 'license', detail: '请选择许可证。没有许可证的内容不能发布。' }]);
  assert.deepEqual(failing({ license: 'other', licenseName: ' ' }), [{ id: 'license', detail: '选择「其他许可证」时需要填写许可证名称。' }]);
  assert.deepEqual(failing({ license: 'other', licenseName: 'Example License 1.0' }), []);
});

test('一句话用途、来源声明、分发权确认都是必需的', () => {
  assert.deepEqual(
    failing({ summary: ' ' }).map((check) => check.id),
    ['summary'],
  );
  for (const field of ['weightsSource', 'baseModel', 'redistribution'] as const) {
    assert.deepEqual(
      failing({ card: { ...card, provenance: { ...card.provenance, [field]: '  ' } } }).map((check) => check.id),
      ['provenance'],
      `${field} 为空`,
    );
  }
  assert.deepEqual(
    failing({ card: { ...card, provenance: { ...card.provenance, redistributionConfirmed: false } } }).map((check) => check.id),
    ['confirmed'],
  );
});

test('至少要有一个通过校验的权重文件：配套文件和没通过的权重不算', () => {
  assert.deepEqual(
    failing({ files: [{ path: 'README.md', format: 'text', state: 'ready' }] }).map((check) => check.id),
    ['weights'],
  );
  assert.deepEqual(
    failing({ files: [{ path: 'model.gguf', format: 'gguf', state: 'verifying' }] }).map((check) => check.id),
    ['weights', 'files'],
  );
  assert.deepEqual(failing({ files: [] }), [
    { id: 'weights', detail: '至少需要一个通过校验的权重文件（GGUF、SafeTensors、ONNX 或 TFLite）。' },
    { id: 'files', detail: '还没有添加文件。' },
  ]);
});

test('文件状态的说明区分：还在传、已经失败、等待校验', () => {
  const detail = (overrides: Partial<PublishInput>) => failing(overrides).find((check) => check.id === 'files')?.detail;
  assert.equal(detail({ unfinishedUploads: 2 }), '还有 2 个文件没有传完。');
  assert.equal(detail({ unfinishedUploads: 3, failedUploads: 1 }), '还有 2 个文件没有传完，另有 1 个没有成功。');
  assert.equal(detail({ unfinishedUploads: 1, failedUploads: 1 }), '有 1 个文件没有成功（上传失败或没有通过校验）。移除它们，或者重新上传。');
  // 失败数不会超过未结束的总数。
  assert.equal(detail({ unfinishedUploads: 1, failedUploads: 5 }), '有 1 个文件没有成功（上传失败或没有通过校验）。移除它们，或者重新上传。');
  assert.equal(
    detail({
      files: [
        { path: 'model.gguf', format: 'gguf', state: 'ready' },
        { path: 'bad.gguf', format: 'gguf', state: 'failed' },
        { path: 'zip.safetensors', format: 'safetensors', state: 'quarantined' },
      ],
    }),
    '还有 2 个文件没有通过校验。等待校验完成，或者移除失败的文件。',
  );
});

test('多分片模型缺片时指出缺哪几片', () => {
  const missing = failing({
    files: [
      { path: 'big-00001-of-00003.gguf', format: 'gguf', state: 'ready' },
      { path: 'big-00003-of-00003.gguf', format: 'gguf', state: 'ready' },
    ],
  });
  assert.deepEqual(missing, [{ id: 'shards', detail: 'big-00001-of-00003.gguf 所在的一组共 3 片，缺第 2 片' }]);
  assert.deepEqual(
    failing({
      files: [1, 2, 3].map((no) => ({ path: `big-0000${no}-of-00003.gguf`, format: 'gguf' as const, state: 'ready' as const })),
    }),
    [],
  );
});
