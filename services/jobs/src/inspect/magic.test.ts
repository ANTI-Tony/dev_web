import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sniffMagic } from './index';
import { DISGUISES, buildGguf, buildOnnx, buildSafetensors, buildTflite, utf8 } from './testing';

test('sniffMagic 认得每一种要拦的文件类型', () => {
  for (const sample of DISGUISES) {
    const label = sniffMagic(sample.bytes);
    assert.ok(label !== null, `${sample.name} 没有被认出来`);
    assert.match(label, sample.label, sample.name);
    // 给用户看的说明是简短的中文。
    assert.ok(label.length <= 40 && /[\u4e00-\u9fff]/.test(label), `${sample.name}: ${label}`);
  }
});

test('sniffMagic 只需要开头的几个字节', () => {
  assert.match(sniffMagic(Uint8Array.of(0x50, 0x4b, 0x03, 0x04)) ?? '', /ZIP/);
  assert.match(sniffMagic(Uint8Array.of(0x1f, 0x8b)) ?? '', /gzip/);
  assert.match(sniffMagic(Uint8Array.of(0x80, 0x02)) ?? '', /pickle/);
  assert.match(sniffMagic(Uint8Array.of(0x4d, 0x5a)) ?? '', /Windows/);
  assert.match(sniffMagic(utf8('#!')) ?? '', /脚本/);
});

test('sniffMagic 对不够长或不匹配的内容返回 null', () => {
  assert.equal(sniffMagic(new Uint8Array(0)), null);
  assert.equal(sniffMagic(Uint8Array.of(0x50)), null);
  assert.equal(sniffMagic(Uint8Array.of(0x50, 0x4b, 0x03)), null);
  assert.equal(sniffMagic(Uint8Array.of(0x50, 0x4b, 0x01, 0x02)), null); // 中央目录项，不会出现在文件开头
  assert.equal(sniffMagic(Uint8Array.of(0x80, 0x01)), null); // pickle 协议 0/1 没有 PROTO 头
  assert.equal(sniffMagic(Uint8Array.of(0x80, 0x06)), null);
  assert.equal(sniffMagic(utf8('BZ')), null);
  assert.equal(sniffMagic(utf8('# 标题\n\n正文')), null);
  assert.equal(sniffMagic(utf8('{"a": 1}')), null);
  assert.equal(sniffMagic(new Uint8Array(1024)), null);
});

test('tar 的标识在偏移 257，位置不对或内容不够长都不算', () => {
  const tar = new Uint8Array(512);
  tar.set(utf8('ustar'), 257);
  assert.match(sniffMagic(tar) ?? '', /tar/);
  assert.match(sniffMagic(tar.subarray(0, 262)) ?? '', /tar/);
  assert.equal(sniffMagic(tar.subarray(0, 261)), null);

  const shifted = new Uint8Array(512);
  shifted.set(utf8('ustar'), 256);
  assert.equal(sniffMagic(shifted), null);
});

test('四种权重格式的有效文件，开头都不像别的东西', () => {
  assert.equal(sniffMagic(buildGguf()), null);
  assert.equal(sniffMagic(buildSafetensors([{ name: 'w', dtype: 'F32', shape: [2, 2] }])), null);
  assert.equal(sniffMagic(buildOnnx()), null);
  assert.equal(sniffMagic(buildTflite(64)), null);
});
