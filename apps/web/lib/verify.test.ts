import assert from 'node:assert/strict';
import { test } from 'node:test';
import { matchManifestFile, stripDuplicateSuffix } from './verify';

const files = [
  { path: 'model.gguf', sizeBytes: 100, sha256: 'a'.repeat(64) },
  { path: 'onnx/model.onnx', sizeBytes: 200, sha256: 'b'.repeat(64) },
  { path: 'int8/model.onnx', sizeBytes: 200, sha256: 'c'.repeat(64) },
  { path: 'fp16/model.onnx', sizeBytes: 300, sha256: 'd'.repeat(64) },
  { path: 'LICENSE', sizeBytes: 10, sha256: 'e'.repeat(64) },
];

test('按文件名和大小找到清单里的条目', () => {
  const match = matchManifestFile(files, 'model.gguf', 100);
  assert.equal(match.kind, 'candidates');
  assert.equal(match.kind === 'candidates' && match.file.path, 'model.gguf');
});

test('不同目录下的同名文件：大小相同的都是候选', () => {
  const match = matchManifestFile(files, 'model.onnx', 200);
  assert.equal(match.kind, 'candidates');
  assert.deepEqual(match.kind === 'candidates' && match.candidates.map((file) => file.path), ['onnx/model.onnx', 'int8/model.onnx']);
});

test('同名但大小不符', () => {
  const match = matchManifestFile(files, 'model.gguf', 99);
  assert.equal(match.kind, 'size_mismatch');
  assert.equal(match.kind === 'size_mismatch' && match.file.sizeBytes, 100);
});

test('清单里没有的文件', () => {
  assert.deepEqual(matchManifestFile(files, 'other.bin', 100), { kind: 'unknown' });
});

test('浏览器给重名下载加的序号不影响匹配；大小写不敏感', () => {
  assert.equal(stripDuplicateSuffix('model (1).gguf'), 'model.gguf');
  assert.equal(stripDuplicateSuffix('model.tar (12).gz'), 'model.tar.gz');
  assert.equal(stripDuplicateSuffix('LICENSE (2)'), 'LICENSE');
  assert.equal(stripDuplicateSuffix('model.gguf'), 'model.gguf');
  assert.equal(stripDuplicateSuffix('notes (draft).md'), 'notes (draft).md');
  assert.equal(matchManifestFile(files, 'model (1).gguf', 100).kind, 'candidates');
  assert.equal(matchManifestFile(files, 'MODEL.GGUF', 100).kind, 'candidates');
  assert.equal(matchManifestFile(files, 'LICENSE (3)', 10).kind, 'candidates');
});
