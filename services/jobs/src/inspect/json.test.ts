import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createInspector } from './index';
import { DISGUISES, chunked, concatBytes, feed, inspectAll, inspectConsistently, prng, randomChunks, retainedBytes, utf8 } from './testing';
import type { InspectionResult } from './types';

const MIB = 1024 * 1024;
const INDEX = 'model.safetensors.index.json';

function inspectJson(content: string | Uint8Array | readonly number[], path = 'config.json'): InspectionResult {
  const data = typeof content === 'string' ? utf8(content) : concatBytes(content);
  return inspectConsistently('json', path, data);
}

function expectFailure(result: InspectionResult, code: string, message?: RegExp): void {
  assert.equal(result.ok, false);
  assert.equal(result.code, code, result.message);
  assert.equal(result.suspicious, undefined);
  assert.deepEqual(result.details, {});
  assert.deepEqual(result.references, []);
  assert.ok(typeof result.message === 'string' && /[\u4e00-\u9fff]/.test(result.message));
  if (message) assert.match(result.message, message);
}

test('有效的 JSON：给出顶层类型，对象再给出键数', () => {
  assert.deepEqual(inspectJson('{"architectures": ["LlamaForCausalLM"], "hidden_size": 4096, "nested": {"a": 1, "b": 2}}'), {
    ok: true,
    details: { topLevel: 'object', keys: 3 },
    references: [],
  });
  assert.deepEqual(inspectJson('{}').details, { topLevel: 'object', keys: 0 });
  assert.deepEqual(inspectJson(' [1, {"a": 2}, "x"] \n').details, { topLevel: 'array' });
  assert.deepEqual(inspectJson('"文本"').details, { topLevel: 'string' });
  assert.deepEqual(inspectJson('-12.5e3').details, { topLevel: 'number' });
  assert.deepEqual(inspectJson('0').details, { topLevel: 'number' });
  assert.deepEqual(inspectJson('true').details, { topLevel: 'boolean' });
  assert.deepEqual(inspectJson('false').details, { topLevel: 'boolean' });
  assert.deepEqual(inspectJson('null').details, { topLevel: 'null' });
  // 开头的 BOM 可以有。
  assert.deepEqual(inspectJson(concatBytes([0xef, 0xbb, 0xbf], utf8('{"a":1}'))).details, { topLevel: 'object', keys: 1 });
  // 键数按成员算：重复的键各算一次（不建对象树，所以不去重）。
  assert.deepEqual(inspectJson('{"a":1,"a":2,"b":{"c":1,"d":2,"e":3}}').details, { topLevel: 'object', keys: 3 });
});

test('不是合法的 JSON 报 invalid_structure', () => {
  const invalid = [
    '', ' \n', '{', '{"a":1,}', '[1,]', "{'a':1}", '{a:1}', 'NaN', 'undefined', '{"a":1}}', '{"a":1} {"b":2}', '[1 2]',
    '"abc', '01', '1.', '+1', '"a\nb"', '// comment\n{}', '{"a":1}\u0000',
  ];
  for (const text of invalid) expectFailure(inspectJson(text), 'invalid_structure', /JSON/);
  // 只有 BOM、没有内容；内容里还有第二个 BOM。
  expectFailure(inspectJson([0xef, 0xbb, 0xbf]), 'invalid_structure');
  expectFailure(inspectJson(concatBytes([0xef, 0xbb, 0xbf, 0xef, 0xbb, 0xbf], utf8('{}'))), 'invalid_structure');
  // 报错里带位置。
  assert.match(inspectJson('{"a": [1, 2, x]}').message ?? '', /第 14 个字节/);
});

test('不是合法的 UTF-8 报 invalid_encoding，即使同时还有语法错误', () => {
  expectFailure(inspectJson(concatBytes(utf8('{"a":"'), [0xff], utf8('"}'))), 'invalid_encoding', /UTF-8/);
  expectFailure(inspectJson(concatBytes(utf8('{"a":"'), [0xe4, 0xb8], utf8('"}'))), 'invalid_encoding');
  expectFailure(inspectJson(concatBytes(utf8('{"a":1,} '), [0xff])), 'invalid_encoding');
  expectFailure(inspectJson(concatBytes([0xff, 0xfe], utf8('{}'))), 'invalid_encoding');
  expectFailure(inspectJson(concatBytes(utf8('["'), [0xc3])), 'invalid_encoding');
  expectFailure(inspectJson([0xef, 0xbb]), 'invalid_encoding');
  // UTF-16 编码的 JSON。
  expectFailure(inspectJson([0xff, 0xfe, 0x7b, 0x00, 0x7d, 0x00]), 'invalid_encoding');
});

test('超过 64 MiB 的 JSON 不检查，恰好 64 MiB 的照常检查', () => {
  const chunk = new Uint8Array(MIB).fill(0x61);

  // 64 MiB + 1 字节：内容是什么都不看。
  const tooLarge = createInspector('json', { path: 'tokenizer.json', sizeBytes: 64 * MIB + 1 });
  for (let i = 0; i < 64; i += 1) tooLarge.write(chunk);
  tooLarge.write(chunk.subarray(0, 1));
  const result = tooLarge.end();
  expectFailure(result, 'too_large_to_inspect', /64 MiB/);
  assert.ok(retainedBytes(tooLarge) < 1024);

  // 太大、而且内容没给够：先报大小对不上。
  const short = createInspector('json', { path: 'tokenizer.json', sizeBytes: 65 * MIB });
  short.write(chunk);
  assert.equal(short.end().code, 'truncated');

  // 恰好 64 MiB：一个很长的字符串。
  const exact = createInspector('json', { path: 'tokenizer.json', sizeBytes: 64 * MIB });
  const first = chunk.slice();
  first[0] = 0x22;
  const last = chunk.slice();
  last[last.length - 1] = 0x22;
  exact.write(first);
  for (let i = 0; i < 62; i += 1) exact.write(chunk);
  exact.write(last);
  assert.deepEqual(exact.end(), { ok: true, details: { topLevel: 'string' }, references: [] });
  assert.ok(retainedBytes(exact) < 1024);
});

test('分片索引文件：上报 weight_map 里用到的文件，每个一次', () => {
  const index = JSON.stringify({
    metadata: { total_size: 123456 },
    weight_map: {
      'model.embed.weight': 'model-00001-of-00003.safetensors',
      'model.layers.0.weight': 'model-00002-of-00003.safetensors',
      'model.layers.1.weight': 'model-00002-of-00003.safetensors',
      'lm_head.weight': 'model-00003-of-00003.safetensors',
      'model.norm.weight': 'model-00001-of-00003.safetensors',
    },
  });
  assert.deepEqual(inspectJson(index, INDEX), {
    ok: true,
    details: { topLevel: 'object', keys: 2 },
    references: [
      { path: 'model-00001-of-00003.safetensors' },
      { path: 'model-00002-of-00003.safetensors' },
      { path: 'model-00003-of-00003.safetensors' },
    ],
  });

  // 文件名的判断不分大小写、只看最后一段；子目录里的路径原样上报。
  for (const path of ['sub/dir/Model.SafeTensors.Index.JSON', 'x.safetensors.index.json', 'a b/.safetensors.index.json']) {
    const result = inspectJson('{"weight_map":{"w":"shards/第一片.safetensors","v":"./b.safetensors"}}', path);
    assert.deepEqual(result.references, [{ path: './b.safetensors' }, { path: 'shards/第一片.safetensors' }], path);
  }
  assert.deepEqual(inspectJson('{"weight_map":{}}', INDEX).references, []);
  // 键写成转义也认得；同名的顶层键以最后一个为准（和 JSON.parse 一样）。
  assert.deepEqual(inspectJson('{"weight\\u005fmap":{"w":"a.safetensors"}}', INDEX).references, [{ path: 'a.safetensors' }]);
  assert.deepEqual(
    inspectJson('{"weight_map":{"w":"/old"},"weight_map":{"w":"new.safetensors"}}', INDEX).references,
    [{ path: 'new.safetensors' }],
  );
  // 嵌在别处的 weight_map 不算。
  expectFailure(inspectJson('{"metadata":{"weight_map":{"w":"a.safetensors"}}}', INDEX), 'invalid_structure', /weight_map/);
});

test('别的 JSON 文件即使有 weight_map 也不当索引处理', () => {
  for (const path of ['index.json', 'config.json', 'model.safetensors.index.json.bak', 'safetensors.index.json', 'model.index.json']) {
    const result = inspectJson('{"weight_map":{"w":"/etc/passwd"}}', path);
    assert.deepEqual(result, { ok: true, details: { topLevel: 'object', keys: 1 }, references: [] }, path);
  }
});

test('分片索引文件的 weight_map 必须是字符串到相对路径的对象', () => {
  expectFailure(inspectJson('[]', INDEX), 'invalid_structure', /weight_map/);
  expectFailure(inspectJson('"weight_map"', INDEX), 'invalid_structure', /weight_map/);
  expectFailure(inspectJson('{"metadata":{}}', INDEX), 'invalid_structure', /weight_map/);
  for (const value of ['[]', '"a.safetensors"', 'null', '1', 'true']) {
    expectFailure(inspectJson(`{"weight_map":${value}}`, INDEX), 'invalid_structure', /weight_map 必须是一个对象/);
  }
  for (const value of ['1', 'null', 'true', '{"a":"b.safetensors"}', '["a.safetensors"]']) {
    expectFailure(inspectJson(`{"weight_map":{"w":${value}}}`, INDEX), 'invalid_structure', /每个值都必须是字符串/);
  }

  const withFile = (file: string): InspectionResult => inspectJson(JSON.stringify({ weight_map: { ok: 'a.safetensors', w: file } }), INDEX);
  expectFailure(withFile(''), 'invalid_structure', /是空的/);
  for (const file of ['/abs/model.safetensors', 'C:/model.safetensors', 'c:model.safetensors']) {
    expectFailure(withFile(file), 'invalid_structure', /是绝对路径/);
  }
  for (const file of ['..', '../model.safetensors', 'a/../../model.safetensors', 'a/..']) {
    expectFailure(withFile(file), 'invalid_structure', /上级目录/);
  }
  expectFailure(withFile('dir\\model.safetensors'), 'invalid_structure', /反斜杠/);
  expectFailure(withFile('a\u0000b.safetensors'), 'invalid_structure', /控制字符/);
  expectFailure(withFile('a\nb.safetensors'), 'invalid_structure', /控制字符/);
  expectFailure(withFile(`${'a'.repeat(1025)}`), 'invalid_structure', /超过了 1024 字节/);
  expectFailure(withFile(`${'a'.repeat(5000)}`), 'invalid_structure', /超过了 4096 字节/);
  assert.equal(withFile('a'.repeat(1024)).ok, true);
  assert.equal(withFile('model..v2/shard..1.safetensors').ok, true);
  // 不成对的代理项只能用转义写出来，这样的名字不可能对应到真实的文件。
  expectFailure(inspectJson('{"weight_map":{"w":"a\\ud800.safetensors"}}', INDEX), 'invalid_structure', /无效的字符/);
  // 报错里的文件名是清理过的。
  const message = withFile('/evil\u202e\u0007name').message ?? '';
  assert.match(message, /「\/evilname」是绝对路径/);
});

test('引用的文件数量有上限', () => {
  const map = (count: number): string =>
    `{"weight_map":{${Array.from({ length: count }, (_, i) => `"t${i}":"shard-${i}.safetensors"`).join(',')}}}`;
  assert.equal(inspectAll('json', INDEX, utf8(map(10_000)), 4096).references.length, 10_000);
  expectFailure(inspectAll('json', INDEX, utf8(map(10_001)), 4096), 'invalid_structure', /超过了 10000 个/);
});

test('JSON 不做伪装识别，二进制文件只会是编码或语法错误', () => {
  for (const sample of DISGUISES) {
    const result = inspectConsistently('json', 'config.json', sample.bytes);
    assert.equal(result.ok, false, sample.name);
    assert.equal(result.suspicious, undefined, sample.name);
    assert.ok(result.code === 'invalid_encoding' || result.code === 'invalid_structure', `${sample.name}: ${result.code}`);
  }
});

test('收到的字节数和声明的大小不一致', () => {
  const data = utf8('{"a": [1, 2, 3]}');
  const short = inspectConsistently('json', 'config.json', data.subarray(0, 8), data.length);
  expectFailure(short, 'truncated', /实际只收到 8 字节/);
  const long = inspectConsistently('json', 'config.json', concatBytes(data, utf8(' ')), data.length);
  expectFailure(long, 'invalid_structure', /比声明的大小长/);
});

test('内存只随嵌套深度增长，不随文件大小增长', () => {
  // 3 MB、三万多个键的对象。
  const entries = Array.from({ length: 35_000 }, (_, i) => `"token_${i}": {"id": ${i}, "content": "${'词'.repeat(20)}", "special": false}`);
  const flat = utf8(`{${entries.join(',\n')}}`);
  assert.ok(flat.length > 3_000_000);
  const inspector = createInspector('json', { path: 'tokenizer.json', sizeBytes: flat.length });
  let peak = 0;
  for (const chunk of chunked(flat, 64 * 1024)) {
    feed(inspector, [chunk]);
    peak = Math.max(peak, retainedBytes(inspector));
  }
  assert.ok(peak <= 1024, `retained up to ${peak} bytes`);
  assert.deepEqual(inspector.end().details, { topLevel: 'object', keys: 35_000 });

  // 一百万层嵌套：JSON.parse 会为它分配几十倍的内存，这里每层只占 1 位。
  const depth = 1_000_000;
  const deep = new Uint8Array(2 * depth);
  deep.fill(0x5b, 0, depth);
  deep.fill(0x5d, depth);
  const nested = createInspector('json', { path: 'deep.json', sizeBytes: deep.length });
  peak = 0;
  for (const chunk of chunked(deep, 64 * 1024)) {
    feed(nested, [chunk]);
    peak = Math.max(peak, retainedBytes(nested));
  }
  assert.ok(peak <= depth / 4, `retained up to ${peak} bytes`);
  assert.deepEqual(nested.end().details, { topLevel: 'array' });
});

test('随机分块不影响结论', () => {
  const random = prng(3);
  const base = utf8('{"weight_map": {"a": "s1.safetensors", "b\\u0062": "dir/s2.safetensors"}, "n": [1, -2.5e3, null, true], "s": "文本"}');
  const alphabet = utf8('{}[]",:\\/. 0123456789abn');
  let failures = 0;
  for (let i = 0; i < 500; i += 1) {
    const data = base.slice(0, random() < 0.1 ? Math.floor(random() * base.length) : base.length);
    if (i > 0 && data.length > 0) {
      data[Math.floor(random() * data.length)] = random() < 0.8 ? alphabet[Math.floor(random() * alphabet.length)]! : Math.floor(random() * 256);
    }
    for (const path of ['config.json', INDEX]) {
      const whole = inspectAll('json', path, data);
      if (!whole.ok) failures += 1;
      for (let round = 0; round < 2; round += 1) {
        const inspector = createInspector('json', { path, sizeBytes: data.length });
        feed(inspector, randomChunks(data, random, 9));
        assert.deepEqual(inspector.end(), whole);
      }
      assert.deepEqual(inspectAll('json', path, data, 1), whole);
    }
  }
  assert.ok(failures > 100, `failures=${failures}`);
});
