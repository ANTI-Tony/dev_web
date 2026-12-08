import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createInspector } from './index';
import { DISGUISES, chunked, concatBytes, feed, inspectAll, inspectConsistently, prng, randomChunks, retainedBytes, utf8 } from './testing';
import type { InspectionResult } from './types';

const PATH = 'README.md';

function inspectText(content: string | Uint8Array | readonly number[]): InspectionResult {
  const data = typeof content === 'string' ? utf8(content) : concatBytes(content);
  return inspectConsistently('text', PATH, data);
}

function expectBadEncoding(result: InspectionResult, message: RegExp): void {
  assert.equal(result.ok, false);
  assert.equal(result.code, 'invalid_encoding', result.message);
  assert.equal(result.suspicious, undefined);
  assert.deepEqual(result.details, {});
  assert.deepEqual(result.references, []);
  assert.match(result.message ?? '', message);
}

test('有效的文本：给出行数，多字节字符被分块切开也没关系', () => {
  assert.deepEqual(inspectText('# 标题\n\n正文，带表情 😀 和制表符\t。\r\n最后一行没有换行'), {
    ok: true,
    details: { lines: 4 },
    references: [],
  });
});

test('行数：LF、CR、CRLF 都算一次换行，结尾没有换行的那一行也算', () => {
  const cases: Array<[string, number]> = [
    ['', 0],
    ['a', 1],
    ['a\n', 1],
    ['a\nb', 2],
    ['\n', 1],
    ['\n\n', 2],
    ['a\r\nb\r\n', 2],
    ['a\rb', 2],
    ['a\r\r\nb', 3],
    ['\r\n\r\n', 2],
    ['\n\r', 2],
    [' ', 1],
    ['\t', 1],
    ['一\n二\n三', 3],
  ];
  for (const [text, lines] of cases) {
    assert.deepEqual(inspectText(text).details, { lines }, JSON.stringify(text));
  }
});

test('制表符、换行、回车、换页以外的控制字符不允许', () => {
  assert.equal(inspectText('a\tb\nc\rd\fe').ok, true);
  // DEL 不在 C0 控制字符里；开头的 BOM 也可以。
  assert.equal(inspectText('a\u007fb').ok, true);
  assert.deepEqual(inspectText([0xef, 0xbb, 0xbf, 0x61, 0x0a]).details, { lines: 1 });

  for (const code of [0x00, 0x01, 0x07, 0x08, 0x0b, 0x0e, 0x1a, 0x1b, 0x1f]) {
    const hex = code.toString(16).padStart(2, '0').toUpperCase();
    const result = inspectText(concatBytes(utf8('好的\nok'), [code], utf8('后面')));
    expectBadEncoding(result, new RegExp(`控制字符（0x${hex}，位于第 10 个字节）`));
  }
  expectBadEncoding(inspectText([0x00]), /第 1 个字节/);
});

test('不是合法的 UTF-8 报 invalid_encoding', () => {
  const invalid: Array<readonly number[]> = [
    [0xff],
    [0x61, 0x80],
    [0xc3], // 结尾是不完整的多字节序列
    [0xe4, 0xb8], // 同上
    [0xc3, 0x28],
    [0xc0, 0x80], // 过长编码
    [0xed, 0xa0, 0x80], // 代理项
    [0xf4, 0x90, 0x80, 0x80], // 超过 U+10FFFF
    [0x63, 0x61, 0x66, 0xe9], // Latin-1 的 café
    [0xff, 0xfe, 0x61, 0x00], // UTF-16
  ];
  for (const bytes of invalid) expectBadEncoding(inspectText(bytes), /UTF-8/);
});

test('同时有两种问题时，报文件里先出现的那个，与分块方式无关', () => {
  expectBadEncoding(inspectText([0x61, 0x01, 0xff]), /控制字符/);
  expectBadEncoding(inspectText([0x61, 0xff, 0x01]), /UTF-8/);
  // 多字节序列还没写完就来了控制字符。
  expectBadEncoding(inspectText([0xe4, 0xb8, 0x01, 0xad]), /控制字符|UTF-8/);
});

test('收到的字节数和声明的大小不一致', () => {
  const data = utf8('第一行\n第二行\n');
  const short = inspectConsistently('text', PATH, data.subarray(0, 5), data.length);
  assert.equal(short.code, 'truncated');
  const long = inspectConsistently('text', PATH, concatBytes(data, utf8('x')), data.length);
  assert.equal(long.code, 'invalid_structure');
  assert.match(long.message ?? '', /比声明的大小长/);
  // 声明大小以外的内容不看：即使那里有非法字节，报的也是大小不符。
  const garbage = inspectConsistently('text', PATH, concatBytes(data, [0x00, 0xff]), data.length);
  assert.equal(garbage.code, 'invalid_structure');
});

test('文本文件不做伪装识别：脚本是合法的文本，二进制文件只是编码不对', () => {
  assert.deepEqual(inspectText('#!/bin/sh\necho hi\n'), { ok: true, details: { lines: 2 }, references: [] });
  for (const sample of DISGUISES) {
    const result = inspectConsistently('text', PATH, sample.bytes);
    assert.equal(result.suspicious, undefined, sample.name);
    assert.ok(result.ok || result.code === 'invalid_encoding', `${sample.name}: ${result.code}`);
  }
});

test('文件再大也不占内存', () => {
  const line = utf8('这是一行普通的文本，用来凑够三兆字节。\n');
  const chunk = new Uint8Array(64 * 1024);
  const total = 3 * 1024 * 1024;
  const inspector = createInspector('text', { path: PATH, sizeBytes: total });
  let expectedLines = 0;
  for (let at = 0; at < total; at += chunk.length) {
    // 按文件偏移填内容，多字节字符会被块的边界切开。
    for (let i = 0; i < chunk.length; i += 1) {
      const byte = line[(at + i) % line.length]!;
      chunk[i] = byte;
      if (byte === 0x0a) expectedLines += 1;
    }
    inspector.write(chunk);
    assert.equal(retainedBytes(inspector), 0);
  }
  const result = inspector.end();
  // 3 MiB 不是一行长度的整数倍，所以最后一行不完整：编码错误。
  assert.equal(total % line.length !== 0, true);
  assert.equal(result.code, 'invalid_encoding');
  assert.ok(expectedLines > 50_000);
});

test('随机分块不影响结论', () => {
  const random = prng(11);
  const base = utf8('标题\r\n\r\n正文 😀 text\twith\ttabs\n最后一行');
  for (let i = 0; i < 400; i += 1) {
    const data = base.slice(0, random() < 0.3 ? Math.floor(random() * base.length) : base.length);
    if (i > 0 && data.length > 0) data[Math.floor(random() * data.length)] = Math.floor(random() * 256);
    const whole = inspectAll('text', PATH, data);
    for (let round = 0; round < 3; round += 1) {
      const inspector = createInspector('text', { path: PATH, sizeBytes: data.length });
      feed(inspector, randomChunks(data, random, 5));
      assert.deepEqual(inspector.end(), whole);
    }
    for (const size of [1, 2, 3]) assert.deepEqual(inspectAll('text', PATH, data, size), whole);
  }
  assert.equal(chunked(base, 1).length, base.length);
});
