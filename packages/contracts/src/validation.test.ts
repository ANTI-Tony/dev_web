import assert from 'node:assert/strict';
import { test } from 'node:test';
import { GIB, MIB, RESERVED_HANDLES } from './constants';
import {
  detectFileFormat,
  findMissingShards,
  formatBytes,
  normalizeFilePath,
  parseShardName,
  partCountFor,
  partSizeFor,
  repoSlug,
  resolveSiblingPath,
  suggestHandle,
  validateHandle,
  validateRepoName,
  validateVersion,
  versionKey,
} from './validation';

test('用户名：小写字母、数字和不连续的连字符，1–39 位', () => {
  for (const ok of ['a', 'tiny-models', 'a1', 'x'.repeat(39), '0day']) {
    assert.equal(validateHandle(ok).ok, true, ok);
  }
  for (const bad of ['', 'Abc', '-abc', 'abc-', 'a--b', 'a_b', 'a.b', 'x'.repeat(40), '中文', 'a b']) {
    const result = validateHandle(bad);
    assert.equal(result.ok, false, bad);
    assert.equal(!result.ok && result.code, 'invalid_handle', bad);
  }
});

test('用户名：与系统路由或官方名称冲突的不能注册', () => {
  for (const reserved of ['explore', 'new', 'admin', 'api', 'settings', 'damox', 'login', 'u', 'stars']) {
    const result = validateHandle(reserved);
    assert.equal(!result.ok && result.code, 'reserved_handle', reserved);
  }
  assert.equal(new Set(RESERVED_HANDLES).size, RESERVED_HANDLES.length, '保留名不应重复');
  assert.ok(
    RESERVED_HANDLES.every((name) => name === name.toLowerCase()),
    '保留名一律小写',
  );
});

test('由登录方的名字推出用户名建议；推不出合法的就返回空串', () => {
  assert.equal(suggestHandle('Tiny Models'), 'tiny-models');
  assert.equal(suggestHandle('  __Hello__World__  '), 'hello-world');
  assert.equal(suggestHandle('模型'), '');
  assert.equal(suggestHandle('admin'), '');
  assert.equal(suggestHandle('a'.repeat(60)).length, 39);
  assert.equal(validateHandle(suggestHandle('Émile Zola')).ok, true);
});

test('仓库名：字母数字开头结尾，允许点、下划线和连字符', () => {
  for (const ok of ['a', 'Qwen-Tiny', 'model_v1.2', 'A1', 'x'.repeat(100)]) {
    assert.equal(validateRepoName(ok).ok, true, ok);
  }
  for (const bad of ['', '-a', 'a-', '.a', 'a..b', 'a b', 'a/b', 'x'.repeat(101), 'model.git', 'Model.GIT', '模型']) {
    assert.equal(validateRepoName(bad).ok, false, bad);
  }
  assert.equal(repoSlug('Qwen-Tiny'), 'qwen-tiny');
});

test('版本号：格式与保留字', () => {
  for (const ok of ['v1', 'v1.0.0', '2026-12-08', '1.0.0-rc.1', 'a', 'x'.repeat(64)]) {
    assert.equal(validateVersion(ok).ok, true, ok);
  }
  for (const bad of ['', '.1', '1.', 'v1..0', 'v 1', 'v1/0', 'x'.repeat(65), 'v1+build']) {
    const result = validateVersion(bad);
    assert.equal(!result.ok && result.code, 'invalid_version', bad);
  }
  for (const reserved of ['latest', 'LATEST', 'new', 'draft']) {
    const result = validateVersion(reserved);
    assert.equal(!result.ok && result.code, 'reserved_version', reserved);
  }
  assert.equal(versionKey('V1.0.0-RC1'), 'v1.0.0-rc1');
});

test('文件路径：归一化为 NFC，判重键不区分大小写', () => {
  const decomposed = 'modéle.gguf';
  const result = normalizeFilePath(`dir/${decomposed}`);
  assert.equal(result.ok, true);
  assert.equal(result.ok && result.path, 'dir/modéle.gguf');
  assert.equal(result.ok && result.baseName, 'modéle.gguf');
  const upper = normalizeFilePath('ONNX/Model.onnx');
  assert.equal(upper.ok && upper.key, 'onnx/model.onnx');
  assert.equal(upper.ok && upper.path, 'ONNX/Model.onnx');
});

test('文件路径：拒绝绝对路径、越级、反斜杠、控制字符和保留字符', () => {
  const bad = [
    '',
    '/etc/passwd',
    '../up.gguf',
    'a/../b.gguf',
    './a.gguf',
    'a//b.gguf',
    'a/',
    'a\\b.gguf',
    'a\u0000b.gguf',
    'a\nb.gguf',
    'a:b.gguf',
    'a*.gguf',
    'a?.gguf',
    'a<b>.gguf',
    'a|b.gguf',
    'a".gguf',
    ' a.gguf',
    'a.gguf ',
    'dir /a.gguf',
    'a.gguf.',
    'dir./a.gguf',
    `${'d/'.repeat(16)}a.gguf`,
    `${'x'.repeat(256)}.gguf`,
    `${'x'.repeat(200)}/`.repeat(6) + 'a.gguf',
  ];
  for (const path of bad) {
    const result = normalizeFilePath(path);
    assert.equal(result.ok, false, JSON.stringify(path));
    assert.equal(!result.ok && result.code, 'invalid_path');
  }
  assert.equal(normalizeFilePath(`${'d/'.repeat(15)}a.gguf`).ok, true, '16 层以内可以');
  assert.equal(normalizeFilePath('中文 目录/模型 v1.gguf').ok, true, '中间的空格与中文可以');
});

test('按文件名识别格式', () => {
  const cases: Array<[string, string | null]> = [
    ['model.gguf', 'gguf'],
    ['dir/Model.GGUF', 'gguf'],
    ['model.safetensors', 'safetensors'],
    ['model.onnx', 'onnx'],
    ['model.tflite', 'tflite'],
    ['model.onnx_data', 'onnx-data'],
    ['model.onnx.data', 'onnx-data'],
    ['config.json', 'json'],
    ['notes.txt', 'text'],
    ['README.md', 'text'],
    ['LICENSE', 'text'],
    ['sub/NOTICE', 'text'],
    ['readme', 'text'],
    ['model.bin', null],
    ['model.pt', null],
    ['model.pkl', null],
    ['archive.zip', null],
    ['run.sh', null],
    ['model.gguf.exe', null],
    ['page.html', null],
    ['gguf', null],
  ];
  for (const [path, expected] of cases) assert.equal(detectFileFormat(path), expected, path);
});

test('分片文件名与缺片检查', () => {
  assert.deepEqual(parseShardName('m-00001-of-00003.gguf'), { group: 'm.gguf', index: 1, count: 3 });
  assert.deepEqual(parseShardName('Dir/Model-00002-of-00002.safetensors'), {
    group: 'dir/model.safetensors',
    index: 2,
    count: 2,
  });
  assert.equal(parseShardName('m-00004-of-00003.gguf'), null, '序号超过总数');
  assert.equal(parseShardName('m-00000-of-00003.gguf'), null, '序号从 1 开始');
  assert.equal(parseShardName('m-1-of-3.gguf'), null, '必须是五位数字');
  assert.equal(parseShardName('model.gguf'), null);

  assert.deepEqual(findMissingShards(['m-00001-of-00003.gguf', 'm-00003-of-00003.gguf', 'config.json']), [
    { group: 'm.gguf', count: 3, missing: [2], example: 'm-00001-of-00003.gguf' },
  ]);
  assert.deepEqual(findMissingShards(['m-00001-of-00002.gguf', 'm-00002-of-00002.gguf']), []);
  // 同一组里声明的总数不一致时按最大的算。
  assert.deepEqual(findMissingShards(['m-00001-of-00002.gguf', 'm-00002-of-00003.gguf'])[0]?.missing, [3]);
  // 不同目录、不同扩展名是不同的组。
  assert.equal(findMissingShards(['a/m-00001-of-00002.gguf', 'b/m-00002-of-00002.gguf']).length, 2);
});

test('解析同目录下的相对引用，不允许越出仓库根目录', () => {
  assert.equal(resolveSiblingPath('onnx/model.onnx', 'model.onnx_data'), 'onnx/model.onnx_data');
  assert.equal(resolveSiblingPath('onnx/model.onnx', './data/weights.bin'), 'onnx/data/weights.bin');
  assert.equal(resolveSiblingPath('onnx/model.onnx', '../shared.onnx_data'), 'shared.onnx_data');
  assert.equal(resolveSiblingPath('model.onnx', '../outside'), null);
  assert.equal(resolveSiblingPath('a/model.onnx', '../../outside'), null);
  assert.equal(resolveSiblingPath('model.onnx', '/etc/passwd'), null);
  assert.equal(resolveSiblingPath('model.onnx', 'dir\\file'), null);
  assert.equal(resolveSiblingPath('model.onnx', '.'), null);
});

test('分片数与每片的大小', () => {
  const part = 64 * MIB;
  assert.equal(partCountFor(1, part), 1);
  assert.equal(partCountFor(part, part), 1);
  assert.equal(partCountFor(part + 1, part), 2);
  assert.equal(partCountFor(GIB, part), 16);
  assert.equal(partSizeFor(part + 1, part, 1), part);
  assert.equal(partSizeFor(part + 1, part, 2), 1);
  assert.equal(partSizeFor(part * 2, part, 2), part);
  assert.equal(partSizeFor(part, part, 2), 0, '超出范围的片号');
  assert.equal(partSizeFor(part, part, 0), 0);
  // 各片大小之和等于文件大小。
  for (const size of [1, part - 1, part, part + 1, 5 * part + 123, 8 * GIB]) {
    const count = partCountFor(size, part);
    let sum = 0;
    for (let n = 1; n <= count; n += 1) sum += partSizeFor(size, part, n);
    assert.equal(sum, size, `大小 ${size}`);
  }
});

test('容量显示使用二进制单位', () => {
  assert.equal(formatBytes(0), '0 B');
  assert.equal(formatBytes(1023), '1023 B');
  assert.equal(formatBytes(1024), '1 KiB');
  assert.equal(formatBytes(1536), '1.5 KiB');
  assert.equal(formatBytes(64 * MIB), '64 MiB');
  assert.equal(formatBytes(1.25 * GIB), '1.25 GiB');
  assert.equal(formatBytes(50 * GIB), '50 GiB');
  assert.equal(formatBytes(123.456 * GIB), '123 GiB');
  assert.equal(formatBytes(-1), '—');
  assert.equal(formatBytes(Number.NaN), '—');
});

test('文件大小：二进制单位，四舍五入到 1024 时进到下一个单位', () => {
  assert.equal(formatBytes(0), '0 B');
  assert.equal(formatBytes(1023), '1023 B');
  assert.equal(formatBytes(1024), '1 KiB');
  assert.equal(formatBytes(1536), '1.5 KiB');
  assert.equal(formatBytes(1024 * 1024 - 1), '1 MiB');
  assert.equal(formatBytes(1024 * 1024), '1 MiB');
  assert.equal(formatBytes(500 * 1024 * 1024), '500 MiB');
  assert.equal(formatBytes(1024 * 1024 * 1024 - 1), '1 GiB');
  assert.equal(formatBytes(1_076_887_744), '1 GiB');
  assert.equal(formatBytes(8 * 1024 * 1024 * 1024), '8 GiB');
  assert.equal(formatBytes(5000 * 1024 * 1024 * 1024), '5000 GiB');
  assert.equal(formatBytes(-1), '—');
  assert.equal(formatBytes(Number.NaN), '—');
});
