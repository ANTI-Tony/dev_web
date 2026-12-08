import assert from 'node:assert/strict';
import { test } from 'node:test';
import { batchProblems, cleanPrefix, precheckFile } from './precheck';

const GIB = 1024 ** 3;

test('合法的权重文件通过检查，路径归一化', () => {
  const result = precheckFile({ name: 'Model-Q4.GGUF', sizeBytes: 10 });
  assert.deepEqual(result, { ok: true, path: 'Model-Q4.GGUF', key: 'model-q4.gguf', sizeBytes: 10 });
});

test('子目录前缀会拼到路径前面，首尾的斜杠被去掉', () => {
  assert.equal(cleanPrefix(' /onnx/int8/ '), 'onnx/int8');
  const result = precheckFile({ name: 'model.onnx', sizeBytes: 10 }, { prefix: '/onnx/' });
  assert.equal(result.ok && result.path, 'onnx/model.onnx');
});

test('不支持的格式、空文件、超过单文件上限、非法路径都被拦下并说明原因', () => {
  const format = precheckFile({ name: 'model.bin', sizeBytes: 10 });
  assert.equal(format.ok, false);
  assert.match(format.ok ? '' : format.reason, /不支持这种文件/);

  const empty = precheckFile({ name: 'model.gguf', sizeBytes: 0 });
  assert.match(empty.ok ? '' : empty.reason, /空文件/);

  const large = precheckFile({ name: 'model.gguf', sizeBytes: 3 * GIB }, { maxFileBytes: 2 * GIB });
  assert.match(large.ok ? '' : large.reason, /不能超过 2 GiB/);

  const path = precheckFile({ name: 'model.gguf', sizeBytes: 10 }, { prefix: '../up' });
  assert.equal(path.ok, false);
  assert.match(path.ok ? '' : path.reason, /\.\./);
});

test('整批检查：剩余空间、单版本上限与文件数', () => {
  const limits = { remainingBytes: 5 * GIB, maxReleaseBytes: 4 * GIB, maxFiles: 3 };
  assert.deepEqual(batchProblems([GIB, GIB], limits), []);
  assert.equal(batchProblems([3 * GIB, 3 * GIB], limits).length, 2, '同时超过剩余空间与单版本上限');
  assert.match(batchProblems([GIB], limits, { bytes: 3.5 * GIB, files: 1 })[0]!, /单个版本的上限/);
  assert.match(batchProblems([1, 1], limits, { bytes: 0, files: 2 })[0]!, /最多 3 个文件/);
});
