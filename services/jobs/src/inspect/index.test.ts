import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { FileFormat } from '@damox/contracts';
import { createInspector, sniffMagic, sniffStrongMagic } from './index';
import {
  DISGUISES,
  buildGguf,
  buildOnnx,
  buildSafetensors,
  buildTfliteModel,
  chunked,
  concatBytes,
  inspectAll,
  inspectConsistently,
  patternBytes,
  prng,
  retainedBytes,
  utf8,
} from './testing';

const WEIGHT_FORMATS: Array<{ format: FileFormat; path: string; label: string; valid: Uint8Array }> = [
  { format: 'gguf', path: 'model.gguf', label: 'GGUF', valid: buildGguf({ split: { no: 0, count: 2 } }) },
  { format: 'safetensors', path: 'model.safetensors', label: 'SafeTensors', valid: buildSafetensors([{ name: 'w', dtype: 'F32', shape: [2, 2] }]) },
  { format: 'onnx', path: 'model.onnx', label: 'ONNX', valid: buildOnnx({ initializers: [{ name: 'w', external: { location: 'model.onnx_data', length: 8 } }] }) },
  { format: 'tflite', path: 'model.tflite', label: 'TFLite', valid: buildTfliteModel() },
];

const ALL_FORMATS: Array<{ format: FileFormat; path: string; valid: Uint8Array }> = [
  ...WEIGHT_FORMATS,
  { format: 'onnx-data', path: 'model.onnx_data', valid: patternBytes(100) },
  { format: 'json', path: 'config.json', valid: utf8('{"a": [1, 2, 3]}') },
  { format: 'text', path: 'README.md', valid: utf8('# 说明\n\n正文\n') },
];

test('createInspector 按格式分发，并拒绝不合法的大小和未知的格式', () => {
  for (const { format, path, valid } of ALL_FORMATS) {
    const inspector = createInspector(format, { path, sizeBytes: valid.length });
    assert.equal(typeof inspector.write, 'function');
    assert.equal(typeof inspector.end, 'function');
    inspector.write(valid);
    assert.equal(inspector.end().ok, true, format);
  }
  for (const sizeBytes of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, 2 ** 53]) {
    assert.throws(() => createInspector('gguf', { path: 'model.gguf', sizeBytes }), RangeError);
  }
  assert.throws(() => createInspector('pickle' as FileFormat, { path: 'model.bin', sizeBytes: 1 }), /unsupported format/);
  assert.equal(typeof sniffMagic, 'function');
});

test('每种格式的有效文件：四种分块方式结论相同，结果可以直接序列化', () => {
  for (const { format, path, valid } of ALL_FORMATS) {
    const result = inspectConsistently(format, path, valid);
    assert.equal(result.ok, true, format);
    assert.equal(result.code, undefined);
    assert.equal(result.message, undefined);
    assert.equal(result.suspicious, undefined);
    assert.ok(Array.isArray(result.references));
    assert.deepEqual(JSON.parse(JSON.stringify(result)), result);
    assert.ok(Buffer.byteLength(JSON.stringify(result.details)) < 1024, format);
    for (const value of Object.values(result.details)) {
      assert.ok(value === null || ['string', 'number', 'boolean'].includes(typeof value));
    }
  }
  assert.deepEqual(inspectAll('gguf', 'model.gguf', WEIGHT_FORMATS[0]!.valid).shard, { index: 1, count: 2 });
  assert.deepEqual(inspectAll('onnx', 'model.onnx', WEIGHT_FORMATS[2]!.valid).references, [{ path: 'model.onnx_data', minSizeBytes: 8 }]);
});

test('每种格式：内容比声明的少报 truncated，比声明的多报 invalid_structure', () => {
  for (const { format, path, valid } of ALL_FORMATS) {
    for (const cut of [0, 1, Math.floor(valid.length / 2), valid.length - 1]) {
      const short = inspectConsistently(format, path, valid.subarray(0, cut), valid.length);
      assert.equal(short.ok, false, `${format} ${cut}`);
      assert.equal(short.code, 'truncated', `${format} ${cut}`);
      assert.match(short.message ?? '', new RegExp(`声明 ${valid.length} 字节，实际只收到 ${cut} 字节`));
    }
    for (const extra of [1, 7, 5000]) {
      const long = inspectConsistently(format, path, concatBytes(valid, patternBytes(extra)), valid.length);
      assert.equal(long.ok, false, `${format} +${extra}`);
      assert.equal(long.code, 'invalid_structure', `${format} +${extra}`);
      assert.match(long.message ?? '', new RegExp(`声明 ${valid.length} 字节，实际收到 ${valid.length + extra} 字节`));
    }
    // 没写完就调用 end，和少给了内容是一回事。
    const early = createInspector(format, { path, sizeBytes: valid.length });
    early.write(valid.subarray(0, 3));
    assert.equal(early.end().code, 'truncated');
  }
});

test('空文件：各格式都能给出结论', () => {
  const expected: Record<FileFormat, string | null> = {
    gguf: 'truncated',
    safetensors: 'truncated',
    onnx: 'invalid_structure',
    tflite: 'truncated',
    'onnx-data': null,
    json: 'invalid_structure',
    text: null,
  };
  for (const { format, path } of ALL_FORMATS) {
    const result = inspectConsistently(format, path, new Uint8Array(0));
    assert.equal(result.ok ? null : result.code, expected[format], format);
  }
});

test('空的分块、end 之后的写入都不影响结论，write 不保留传入的缓冲', () => {
  for (const { format, path, valid } of ALL_FORMATS) {
    const expected = inspectAll(format, path, valid);
    const inspector = createInspector(format, { path, sizeBytes: valid.length });
    const scratch = new Uint8Array(13);
    inspector.write(new Uint8Array(0));
    for (const chunk of chunked(valid, 13)) {
      scratch.set(chunk);
      inspector.write(scratch.subarray(0, chunk.length));
      scratch.fill(0xee); // 调用方会复用这块缓冲
      inspector.write(new Uint8Array(0));
    }
    const result = inspector.end();
    assert.deepEqual(result, expected, format);
    inspector.write(valid);
    assert.equal(inspector.end(), result);
  }
});

test('伪装成权重的可执行文件、压缩包和 pickle 一律判为可疑内容', () => {
  for (const { format, path, label } of WEIGHT_FORMATS) {
    for (const sample of DISGUISES) {
      const result = inspectConsistently(format, path, sample.bytes);
      assert.equal(result.ok, false, `${format} ${sample.name}`);
      assert.equal(result.code, 'suspicious_content', `${format} ${sample.name}: ${result.message}`);
      assert.equal(result.suspicious, true);
      assert.deepEqual(result.details, {});
      assert.deepEqual(result.references, []);
      assert.match(result.message ?? '', sample.label);
      assert.ok(result.message?.includes(`不是有效的 ${label} 文件`), result.message);
    }
  }
});

test('只有开头几个字节的伪装文件也认得出来', () => {
  const heads: Array<[string, Uint8Array]> = [
    ['zip', Uint8Array.of(0x50, 0x4b, 0x03, 0x04)],
    ['gzip', Uint8Array.of(0x1f, 0x8b)],
    ['pickle', Uint8Array.of(0x80, 0x04, 0x95)],
    ['elf', Uint8Array.of(0x7f, 0x45, 0x4c, 0x46)],
    ['pe', utf8('MZ')],
    ['macho', Uint8Array.of(0xcf, 0xfa, 0xed, 0xfe)],
    ['shebang', utf8('#!/usr/bin/env python3\nimport os\n')],
  ];
  for (const { format, path } of WEIGHT_FORMATS) {
    for (const [name, bytes] of heads) {
      const result = inspectConsistently(format, path, bytes);
      assert.equal(result.code, 'suspicious_content', `${format} ${name}: ${result.message}`);
      assert.equal(result.suspicious, true);
    }
  }
});

test('声明的大小和内容对不上时，伪装文件照样判为可疑内容', () => {
  const zip = DISGUISES[0]!.bytes;
  for (const { format, path } of WEIGHT_FORMATS) {
    // 流比声明的长：格式检查先失败。
    const long = inspectConsistently(format, path, zip, 100);
    assert.equal(long.code, 'suspicious_content', format);
    // 流比声明的短：GGUF 和 TFLite 看开头就知道不对；另外两种要读到出错的位置。
    const short = inspectConsistently(format, path, zip, 100_000);
    assert.ok(short.code === 'suspicious_content' || short.code === 'truncated', `${format}: ${short.code}`);
  }
  assert.equal(inspectAll('gguf', 'model.gguf', zip, 7, 100_000).code, 'suspicious_content');
  assert.equal(inspectAll('tflite', 'model.tflite', zip, 7, 100_000).code, 'suspicious_content');
});

test('有效的权重文件从不判为可疑；损坏但确实是该格式的文件按损坏处理', () => {
  for (const { format, path, valid } of WEIGHT_FORMATS) {
    assert.equal(inspectConsistently(format, path, valid).suspicious, undefined);
  }
  // 随机改动有效文件：结果要么通过、要么是普通的失败；改动没有碰到开头时不应变成可疑内容。
  const random = prng(2026);
  for (const { format, path, valid } of WEIGHT_FORMATS) {
    for (let i = 0; i < 300; i += 1) {
      const mutated = valid.slice();
      mutated[16 + Math.floor(random() * (mutated.length - 16))] = Math.floor(random() * 256);
      const result = inspectAll(format, path, mutated);
      assert.equal(result.suspicious, undefined, `${format} #${i}: ${result.message}`);
      assert.notEqual(result.code, 'suspicious_content');
    }
  }
});

/** 只有两三个字节的特征：原始张量数据碰巧以它们开头并不稀奇，不能据此判定。 */
const WEAK_DISGUISES = new Set(['pickle-2', 'pickle-3', 'pickle-4', 'pickle-5', 'pe']);

test('ONNX 外部数据不检查结构，只核对大小', () => {
  const samples = [new Uint8Array(0), new Uint8Array(1000), patternBytes(5000), utf8('#! not a script'), Uint8Array.of(0x4d, 0x5a), Uint8Array.of(0x1f, 0x8b, 0x07, 0x00)];
  for (const data of samples) {
    assert.deepEqual(inspectConsistently('onnx-data', 'model.onnx_data', data), { ok: true, details: {}, references: [] });
  }
  const inspector = createInspector('onnx-data', { path: 'model.onnx_data', sizeBytes: 3_000_000 });
  const chunk = new Uint8Array(64 * 1024);
  for (let sent = 0; sent < 3_000_000; sent += chunk.length) {
    inspector.write(chunk.subarray(0, Math.min(chunk.length, 3_000_000 - sent)));
    assert.ok(retainedBytes(inspector) <= 512, '只留存开头的几百个字节');
  }
  assert.equal(inspector.end().ok, true);
});

test('ONNX 外部数据：开头带压缩包、可执行文件等长特征的按可疑内容隔离', () => {
  for (const sample of DISGUISES) {
    const result = inspectConsistently('onnx-data', 'model.onnx_data', sample.bytes);
    if (WEAK_DISGUISES.has(sample.name)) {
      assert.equal(result.ok, true, `${sample.name} 的特征太短，不应据此判定`);
      continue;
    }
    assert.equal(result.ok, false, sample.name);
    assert.equal(result.code, 'suspicious_content', sample.name);
    assert.equal(result.suspicious, true, sample.name);
    assert.match(result.message ?? '', sample.label, sample.name);
    assert.match(result.message ?? '', /不能发布/, sample.name);
  }
});

test('sniffStrongMagic：短特征要加上格式自身的约束才算', () => {
  // 完整的 PE：DOS 头的 e_lfanew 指向 PE\0\0。
  const pe = new Uint8Array(256);
  pe.set([0x4d, 0x5a, 0x90, 0x00]);
  pe[0x3c] = 0x80;
  pe.set([0x50, 0x45, 0x00, 0x00], 0x80);
  assert.match(sniffStrongMagic(pe) ?? '', /Windows/);
  pe[0x80] = 0x51;
  assert.equal(sniffStrongMagic(pe), null);
  // e_lfanew 指到了留存的字节之外：不判定，也不越界。
  const far = new Uint8Array(256);
  far.set([0x4d, 0x5a]);
  far.set([0xff, 0xff, 0xff, 0x7f], 0x3c);
  assert.equal(sniffStrongMagic(far), null);

  // pickle 协议 4：PROTO、FRAME、8 字节帧长度。
  const pickle = Uint8Array.of(0x80, 0x04, 0x95, 0x2a, 0, 0, 0, 0, 0, 0, 0, 0x8c);
  assert.match(sniffStrongMagic(pickle) ?? '', /pickle/);
  assert.equal(sniffStrongMagic(pickle.subarray(0, 10)), null);
  assert.equal(sniffStrongMagic(Uint8Array.of(0x80, 0x04, 0x95, 0x2a, 0, 0, 0, 0, 0, 0, 0x01, 0x8c)), null);
  assert.equal(sniffStrongMagic(Uint8Array.of(0x80, 0x02, 0x8a, 0x0a, 0, 0, 0, 0, 0, 0, 0, 0)), null);

  // gzip 要求压缩方法为 08 且保留标志位为 0；bzip2 要求有块标识。
  assert.match(sniffStrongMagic(Uint8Array.of(0x1f, 0x8b, 0x08, 0x08)) ?? '', /gzip/);
  assert.equal(sniffStrongMagic(Uint8Array.of(0x1f, 0x8b, 0x08, 0x80)), null);
  assert.equal(sniffStrongMagic(Uint8Array.of(0x1f, 0x8b, 0x08)), null);
  assert.equal(sniffStrongMagic(utf8('BZh9 not bzip2')), null);
  assert.match(sniffStrongMagic(utf8('BZh11AY&SY')) ?? '', /bzip2/);

  // 脚本要求是 #!/bin/ 或 #!/usr/ 开头。
  assert.match(sniffStrongMagic(utf8('#!/usr/bin/env python3\n')) ?? '', /脚本/);
  assert.equal(sniffStrongMagic(utf8('#!python')), null);

  assert.equal(sniffStrongMagic(new Uint8Array(0)), null);
  assert.equal(sniffStrongMagic(new Uint8Array(600)), null);
  assert.equal(sniffStrongMagic(patternBytes(600)), null);
});

test('失败的结果都带中文说明，details 和 references 为空', () => {
  const failures = [
    inspectAll('gguf', 'model.gguf', utf8('GGUFxxxx')),
    inspectAll('safetensors', 'model.safetensors', new Uint8Array(16).fill(0xff)),
    inspectAll('onnx', 'model.onnx', Uint8Array.of(0x0b, 0x0c)),
    inspectAll('tflite', 'model.tflite', new Uint8Array(32)),
    inspectAll('json', 'config.json', utf8('{')),
    inspectAll('text', 'README.md', Uint8Array.of(0x00)),
    inspectAll('onnx-data', 'model.onnx_data', new Uint8Array(3), undefined, 4),
  ];
  for (const result of failures) {
    assert.equal(result.ok, false);
    assert.ok(result.code !== undefined);
    assert.ok(result.message !== undefined && /[\u4e00-\u9fff]/.test(result.message) && result.message.endsWith('。'), result.message);
    assert.deepEqual(result.details, {});
    assert.deepEqual(result.references, []);
    assert.equal(result.shard, undefined);
    assert.deepEqual(JSON.parse(JSON.stringify(result)), result);
  }
});
