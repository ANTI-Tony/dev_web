import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createInspector } from './index';
import {
  ByteWriter,
  GGUF_TYPE,
  buildGguf,
  chunked,
  concatBytes,
  feed,
  ggufString,
  inspectAll,
  inspectConsistently,
  prng,
  randomChunks,
  retainedBytes,
  u32le,
  u64le,
  utf8,
} from './testing';

const PATH = 'model.gguf';

/** 手工拼一个 GGUF：头部、给定的元数据条目和张量信息，后面接原样的数据。 */
function rawGguf(kvs: Uint8Array[], tensorInfos: Uint8Array[] = [], data: Uint8Array = new Uint8Array(0)): Uint8Array {
  return concatBytes(utf8('GGUF'), u32le(3), u64le(tensorInfos.length), u64le(kvs.length), ...kvs, ...tensorInfos, data);
}

function kv(key: string, type: number, value: Uint8Array | readonly number[]): Uint8Array {
  return concatBytes(ggufString(key), u32le(type), value);
}

function array(type: number, count: number | bigint, items: Uint8Array | readonly number[] = []): Uint8Array {
  return concatBytes(u32le(type), u64le(count), items);
}

function tensorInfo(name: string, dims: Array<number | bigint>, type: number, offset: number | bigint): Uint8Array {
  const out = new ByteWriter().bytes(ggufString(name)).u32(dims.length);
  for (const dim of dims) out.u64(dim);
  return out.u32(type).u64(offset).finish();
}

function expectFailure(data: Uint8Array, code: string, message?: RegExp): void {
  const result = inspectConsistently('gguf', PATH, data);
  assert.equal(result.ok, false);
  assert.equal(result.code, code, result.message);
  assert.equal(result.suspicious, undefined);
  assert.deepEqual(result.details, {});
  assert.deepEqual(result.references, []);
  assert.ok(typeof result.message === 'string' && /[\u4e00-\u9fff]/.test(result.message));
  if (message) assert.match(result.message, message);
}

test('有效的 GGUF：给出版本、数量和常用元数据，结论与分块方式无关', () => {
  const data = buildGguf({
    architecture: 'qwen2',
    name: 'Qwen2.5 7B Instruct',
    metadata: {
      'general.file_type': 15,
      'general.quantization_version': 2,
      'general.size_label': '7B',
      'llama.context_length': 1, // 别的架构的键，不该被拿来用
      'qwen2.context_length': 32768,
      'qwen2.block_count': 28,
      'general.alignment': 32,
      'tokenizer.ggml.add_bos_token': false,
      'qwen2.rope.scale': 0.5,
    },
    tensors: [
      { name: 'token_embd.weight', dims: [8, 4] },
      { name: 'blk.0.attn_q.weight', dims: [4, 4], type: 1 },
      // Q4_K：每 256 个元素一块，每块 144 字节。
      { name: 'blk.0.ffn_up.weight', dims: [256, 2], type: 12, dataBytes: 288 },
      // Q4_0：32 个元素 18 字节。
      { name: 'blk.0.ffn_down.weight', dims: [32], type: 2, dataBytes: 18 },
    ],
  });
  assert.equal(data.length % 32, 0);
  assert.deepEqual(inspectConsistently('gguf', PATH, data), {
    ok: true,
    details: {
      version: 3,
      tensorCount: 4,
      metadataCount: 11,
      architecture: 'qwen2',
      name: 'Qwen2.5 7B Instruct',
      fileType: 15,
      quantizationVersion: 2,
      sizeLabel: '7B',
      contextLength: 32768,
    },
    references: [],
  });
});

test('默认构造的最小文件、没有元数据也没有张量的文件都有效', () => {
  assert.deepEqual(inspectConsistently('gguf', PATH, buildGguf()).details, {
    version: 3,
    tensorCount: 1,
    metadataCount: 2,
    architecture: 'llama',
    name: 'Tiny Test Model',
  });
  const empty = rawGguf([]);
  assert.equal(empty.length, 24);
  assert.deepEqual(inspectConsistently('gguf', PATH, empty), {
    ok: true,
    details: { version: 3, tensorCount: 0, metadataCount: 0 },
    references: [],
  });
});

test('版本 2 和 3 可以，其他版本和大端序文件报 unsupported_version', () => {
  assert.equal(inspectConsistently('gguf', PATH, buildGguf({ version: 2 })).details.version, 2);
  for (const version of [0, 1, 4, 100, 0xffffffff]) {
    const data = buildGguf();
    data.set(u32le(version), 4);
    expectFailure(data, 'unsupported_version', new RegExp(`版本 ${version}`));
  }
  // 大端序：版本号 3 写成 00 00 00 03，按小端读是一个很大的数。
  const bigEndian = buildGguf();
  bigEndian.set([0, 0, 0, 3], 4);
  expectFailure(bigEndian, 'unsupported_version', /大端序/);
});

test('开头不是 GGUF 报 bad_magic', () => {
  for (const magic of ['GGML', 'gguf', 'GGJT', 'FUGG', '\u0000\u0000\u0000\u0000']) {
    const data = buildGguf();
    data.set(utf8(magic), 0);
    expectFailure(data, 'bad_magic');
  }
});

test('元数据里的各种类型都能跳过，包括很长的字符串数组和嵌套数组', () => {
  const tokens = Array.from({ length: 5000 }, (_, i) => (i % 7 === 0 ? '' : `▁词_${i}`));
  const tokenItems = concatBytes(...tokens.map((token) => ggufString(token)));
  const data = rawGguf([
    kv('general.architecture', GGUF_TYPE.STRING, ggufString('llama')),
    kv('tokenizer.ggml.tokens', GGUF_TYPE.ARRAY, array(GGUF_TYPE.STRING, tokens.length, tokenItems)),
    kv('tokenizer.ggml.scores', GGUF_TYPE.ARRAY, array(GGUF_TYPE.FLOAT32, 5000, new Uint8Array(20000))),
    kv('tokenizer.ggml.token_type', GGUF_TYPE.ARRAY, array(GGUF_TYPE.INT32, 5000, new Uint8Array(20000))),
    kv('test.empty_strings', GGUF_TYPE.ARRAY, array(GGUF_TYPE.STRING, 0)),
    kv('test.empty_arrays', GGUF_TYPE.ARRAY, array(GGUF_TYPE.ARRAY, 0)),
    kv('test.flags', GGUF_TYPE.ARRAY, array(GGUF_TYPE.BOOL, 3, [1, 0, 1])),
    kv('test.wide', GGUF_TYPE.ARRAY, array(GGUF_TYPE.FLOAT64, 2, new Uint8Array(16))),
    kv(
      'test.nested',
      GGUF_TYPE.ARRAY,
      array(
        GGUF_TYPE.ARRAY,
        3,
        concatBytes(
          array(GGUF_TYPE.UINT8, 3, [1, 2, 3]),
          array(GGUF_TYPE.STRING, 2, concatBytes(ggufString('a'), ggufString(''))),
          array(GGUF_TYPE.ARRAY, 1, array(GGUF_TYPE.UINT16, 2, [1, 0, 2, 0])),
        ),
      ),
    ),
    kv('test.u8', GGUF_TYPE.UINT8, [255]),
    kv('test.i8', GGUF_TYPE.INT8, [0x80]),
    kv('test.u16', GGUF_TYPE.UINT16, [1, 2]),
    kv('test.i16', GGUF_TYPE.INT16, [1, 2]),
    kv('test.f64', GGUF_TYPE.FLOAT64, new Uint8Array(8)),
    kv('test.i64', GGUF_TYPE.INT64, new Uint8Array(8).fill(0xff)),
    kv('test.long_string', GGUF_TYPE.STRING, ggufString('长'.repeat(3000))),
    kv('k'.repeat(300), GGUF_TYPE.STRING, ggufString('键比较长，值照样跳过')),
    // 放在最后：前面只要有一处跳错了字节数，这里就读不对。
    kv('llama.context_length', GGUF_TYPE.UINT32, u32le(4096)),
  ]);
  assert.deepEqual(inspectConsistently('gguf', PATH, data), {
    ok: true,
    details: { version: 3, tensorCount: 0, metadataCount: 18, architecture: 'llama', contextLength: 4096 },
    references: [],
  });
});

test('3 MB 的文件按 64 KiB 分块写入时，检查器只留很少的内存', () => {
  const tokens = Array.from({ length: 150_000 }, (_, i) => `▁token_${i}`);
  const data = buildGguf({
    metadata: {
      'tokenizer.ggml.tokens': tokens,
      // 排在词表之后：能读到它，说明词表是被正确跳过的，而不是整个放弃了。
      'llama.context_length': 8192,
      'general.file_type': 7,
    },
    tensors: [{ name: 'token_embd.weight', dims: [64, 32] }],
  });
  assert.ok(data.length > 3_000_000, `fixture is only ${data.length} bytes`);

  const inspector = createInspector('gguf', { path: PATH, sizeBytes: data.length });
  let peak = 0;
  for (const chunk of chunked(data, 64 * 1024)) {
    feed(inspector, [chunk]);
    peak = Math.max(peak, retainedBytes(inspector));
  }
  assert.ok(peak <= 4096, `retained up to ${peak} bytes`);
  assert.deepEqual(inspector.end().details, {
    version: 3,
    tensorCount: 1,
    metadataCount: 5,
    architecture: 'llama',
    name: 'Tiny Test Model',
    fileType: 7,
    contextLength: 8192,
  });
});

test('split.* 元数据给出分片信息，序号从 1 开始', () => {
  const second = inspectConsistently('gguf', 'model-00002-of-00003.gguf', buildGguf({ split: { no: 1, count: 3 } }));
  assert.equal(second.ok, true);
  assert.deepEqual(second.shard, { index: 2, count: 3 });
  assert.equal(second.details.splitCount, 3);
  assert.equal(second.details.metadataCount, 5);

  const first = inspectConsistently('gguf', PATH, buildGguf({ split: { no: 0, count: 3 } }));
  assert.deepEqual(first.shard, { index: 1, count: 3 });

  // 只有 split.count、没有 split.no：当作第一片。
  const countOnly = inspectConsistently('gguf', PATH, buildGguf({ metadata: { 'split.count': 4 } }));
  assert.deepEqual(countOnly.shard, { index: 1, count: 4 });
  assert.equal(countOnly.details.splitCount, 4);
});

test('split.count 为 0 或缺失时不算分片；编号对不上总数时无效', () => {
  for (const data of [buildGguf(), buildGguf({ split: { no: 0, count: 0 } }), buildGguf({ metadata: { 'split.no': 2 } })]) {
    const result = inspectConsistently('gguf', PATH, data);
    assert.equal(result.ok, true);
    assert.equal(result.shard, undefined);
    assert.equal('splitCount' in result.details, false);
  }
  // split.count 不是整数类型：当作没有。
  const text = inspectConsistently('gguf', PATH, buildGguf({ metadata: { 'split.count': '3' } }));
  assert.equal(text.ok, true);
  assert.equal(text.shard, undefined);

  expectFailure(buildGguf({ split: { no: 3, count: 3 } }), 'invalid_structure', /split\.no/);
  expectFailure(buildGguf({ split: { no: 9, count: 2 } }), 'invalid_structure', /split\.no/);
  expectFailure(buildGguf({ metadata: { 'split.count': 70000 } }), 'invalid_structure', /split\.count/);
  expectFailure(buildGguf({ metadata: { 'split.no': -1, 'split.count': 2 } }), 'invalid_structure', /split\.no/);
});

test('头部任何位置被截断的文件都不通过', () => {
  const data = buildGguf({
    metadata: { 'tokenizer.ggml.tokens': ['<s>', '</s>', 'a', 'bc'], 'general.file_type': 1 },
    tensors: [
      { name: 'a.weight', dims: [4, 2] },
      { name: 'b.weight', dims: [3] },
    ],
  });
  // 两个张量的数据各占 32 字节（含补齐），前面是按 32 字节对齐的头部。
  const dataStart = data.length - 64;
  assert.equal(inspectConsistently('gguf', PATH, data).ok, true);

  const codes = new Set<string>();
  for (let cut = 0; cut <= dataStart; cut += 1) {
    const result = inspectConsistently('gguf', PATH, data.subarray(0, cut));
    assert.equal(result.ok, false, `截到 ${cut} 字节时不应通过`);
    assert.ok(result.code === 'truncated' || result.code === 'invalid_structure', `${cut}: ${result.code}`);
    codes.add(result.code);
  }
  assert.deepEqual([...codes].sort(), ['invalid_structure', 'truncated']);

  // 截在一个定长字段中间：头部没读完。
  for (const cut of [0, 2, 4, 6, 8, 16, 23]) {
    assert.equal(inspectAll('gguf', PATH, data.subarray(0, cut)).code, 'truncated', `cut ${cut}`);
  }
});

test('张量数据区被截断的文件报 truncated', () => {
  const data = buildGguf({
    tensors: [
      { name: 'a.weight', dims: [4, 2] },
      { name: 'b.weight', dims: [3] },
    ],
  });
  // 两个张量的数据各占 32 字节（含补齐）；第二个张量有 12 字节数据，从数据区的第 32 字节开始。
  const dataStart = data.length - 64;
  const needed = dataStart + 32 + 12;
  for (let cut = dataStart; cut <= data.length; cut += 1) {
    const result = inspectConsistently('gguf', PATH, data.subarray(0, cut));
    if (cut < needed) {
      assert.equal(result.code, 'truncated', `cut ${cut - dataStart}`);
      assert.match(result.message ?? '', /张量数据不完整/);
      assert.equal(result.suspicious, undefined);
    } else {
      // 张量的数据都在，只少了最后一个张量后面的补齐：不是所有写文件的程序都写这段补齐。
      assert.equal(result.ok, true, `cut ${cut - dataStart}`);
    }
  }

  // 只有一个 16 字节的张量：数据区从头部之后第一个 32 的倍数开始，少一个字节都不行。
  const headerOnly = rawGguf([], [tensorInfo('w', [2, 2], 0, 0)]);
  expectFailure(headerOnly, 'truncated', /张量数据不完整/);
  const missing = Math.ceil(headerOnly.length / 32) * 32 + 16 - headerOnly.length;
  assert.ok(missing > 16);
  expectFailure(concatBytes(headerOnly, new Uint8Array(missing - 1)), 'truncated', /张量数据不完整/);
  assert.equal(inspectConsistently('gguf', PATH, concatBytes(headerOnly, new Uint8Array(missing))).ok, true);

  // 没有维度的张量是一个标量：这里是 8 字节的 F64。
  const scalar = rawGguf([], [tensorInfo('s', [], 28, 0)]);
  const scalarMissing = Math.ceil(scalar.length / 32) * 32 + 8 - scalar.length;
  expectFailure(concatBytes(scalar, new Uint8Array(scalarMissing - 1)), 'truncated');
  assert.equal(inspectConsistently('gguf', PATH, concatBytes(scalar, new Uint8Array(scalarMissing))).ok, true);

  // 元素个数为 0 的张量不占数据，偏移可以正好在文件末尾。
  assert.equal(inspectConsistently('gguf', PATH, rawGguf([], [tensorInfo('empty', [0, 4], 0, 0)])).ok, true);
  expectFailure(rawGguf([], [tensorInfo('empty', [0], 0, 64)]), 'truncated');

  // 张量在头部里的顺序和数据的顺序不必一致：按「偏移 + 大小」最大的那个算。
  const shuffled = rawGguf(
    [],
    [tensorInfo('late', [4], 0, 32), tensorInfo('early', [2], 0, 0)],
    new Uint8Array(0),
  );
  const shuffledMissing = Math.ceil(shuffled.length / 32) * 32 + 48 - shuffled.length;
  expectFailure(concatBytes(shuffled, new Uint8Array(shuffledMissing - 1)), 'truncated');
  assert.equal(inspectConsistently('gguf', PATH, concatBytes(shuffled, new Uint8Array(shuffledMissing))).ok, true);
});

test('文件截在最后一个张量的数据中间：6 MB 的文件只收到前 1 MB', () => {
  const data = buildGguf({ tensors: [{ name: 'blk.0.attn_q.weight', dims: [1024, 1536] }] });
  assert.ok(data.length > 6_000_000 && data.length < 7_000_000, `fixture is ${data.length} bytes`);
  const whole = inspectAll('gguf', PATH, data);
  assert.equal(whole.ok, true);
  assert.deepEqual(inspectAll('gguf', PATH, data, 64 * 1024), whole);

  // 上传只完成了一部分：收到的字节数和声明的大小一致，只能靠头部里的张量信息发现。
  const partial = inspectConsistently('gguf', PATH, data.subarray(0, 1_000_000));
  assert.equal(partial.ok, false);
  assert.equal(partial.code, 'truncated');
  assert.match(partial.message ?? '', /张量数据不完整/);
  assert.equal(partial.suspicious, undefined);
  assert.deepEqual(partial.details, {});

  // 只差最后一个字节也是不完整。
  for (const cut of [3_000_000, data.length - 4096, data.length - 1]) {
    assert.equal(inspectAll('gguf', PATH, data.subarray(0, cut), 64 * 1024).code, 'truncated', `cut ${cut}`);
  }
});

test('按块量化的类型：核对过块大小的精确核对，其余类型只要求数据的开头在文件里', () => {
  // Q3_K、Q4_K、Q5_K、Q6_K：每 256 个元素一块，每块 110、144、176、210 字节（用真实文件核对过）。
  const verified: Array<[number, number]> = [
    [11, 110],
    [12, 144],
    [13, 176],
    [14, 210],
  ];
  for (const [type, blockBytes] of verified) {
    const bytes = 3 * blockBytes;
    const data = buildGguf({
      tensors: [
        { name: 'output_norm.weight', dims: [4] },
        { name: 'blk.0.ffn_up.weight', dims: [256, 3], type, dataBytes: bytes },
      ],
    });
    // 最后一个张量的数据结束的位置；它后面是补齐到 32 字节的填充。
    const end = data.length - (Math.ceil(bytes / 32) * 32 - bytes);
    assert.equal(inspectConsistently('gguf', PATH, data).ok, true, `type ${type}`);
    assert.equal(inspectConsistently('gguf', PATH, data.subarray(0, end)).ok, true, `type ${type}`);
    for (const cut of [end - 1, end - bytes + 1, end - bytes]) {
      expectFailure(data.subarray(0, cut), 'truncated', /张量数据不完整/);
    }
  }

  // 第一维不是整块的张量（ggml 不接受这种写法）、没有核对过的类型（Q4_0、Q8_0、Q2_K、IQ4_XS）
  // 和不认识的类型编号：不算大小，数据区里有它的第一个字节就行。
  const loose: Array<{ dims: number[]; type: number }> = [
    { dims: [100, 3], type: 12 },
    { dims: [3, 256], type: 14 },
    { dims: [64, 4], type: 2 },
    { dims: [64, 4], type: 8 },
    { dims: [256, 4], type: 10 },
    { dims: [256, 4], type: 23 },
    { dims: [64, 4], type: 999 },
  ];
  for (const { dims, type } of loose) {
    const data = buildGguf({ tensors: [{ name: 'w', dims, type, dataBytes: 300 }] });
    const start = data.length - 320;
    assert.equal(inspectConsistently('gguf', PATH, data).ok, true, `type ${type}`);
    assert.equal(inspectConsistently('gguf', PATH, data.subarray(0, start + 1)).ok, true, `type ${type}`);
    expectFailure(data.subarray(0, start), 'truncated', /张量数据不完整/);
  }
});

test('张量的大小超出可表示的范围时无效；算得出来但超出文件的是数据不完整', () => {
  const data = new Uint8Array(64);
  const oversized: Array<[Array<number | bigint>, number]> = [
    [[2n ** 52n, 2n], 0], // 元素个数是 2^53
    [[2n ** 51n], 28], // F64：2^51 个元素，2^54 字节
    [[2n ** 52n - 1n, 1n, 1n, 1n], 0], // 元素个数还在范围内，乘以 4 字节就不在了
    [[2n ** 31n, 2n ** 31n, 2n ** 31n, 2n ** 31n], 1],
    [[2n ** 40n, 2n ** 40n], 12], // Q4_K，第一维是整块
  ];
  for (const [dims, type] of oversized) {
    const file = rawGguf([], [tensorInfo('w', dims, type, 0)], data);
    expectFailure(file, 'invalid_structure', /第 1 个张量的大小超出了可表示的范围/);
  }
  // 说明里写的是第几个张量。
  const second = rawGguf([], [tensorInfo('a', [2], 0, 0), tensorInfo('b', [2n ** 53n - 1n, 2n], 30, 32)], data);
  expectFailure(second, 'invalid_structure', /第 2 个张量/);

  // 大小算得出来、只是比文件大得多：按数据不完整处理。
  expectFailure(rawGguf([], [tensorInfo('w', [2n ** 40n], 0, 0)], data), 'truncated', /张量数据不完整/);
  expectFailure(rawGguf([], [tensorInfo('w', [2n ** 50n], 24, 0)], data), 'truncated');
  expectFailure(rawGguf([], [tensorInfo('w', [1], 0, 2n ** 53n - 1n)], data), 'truncated');
  expectFailure(rawGguf([], [tensorInfo('w', [2n ** 50n], 0, 2n ** 52n)], data), 'truncated');

  // 有一维是 0 的张量没有数据，其他维再大也不要紧。
  const empty = rawGguf([], [tensorInfo('w', [2n ** 52n, 0n, 2n ** 52n], 0, 0)], data);
  assert.equal(inspectConsistently('gguf', PATH, empty).ok, true);
  // 没核对过的类型不算大小，元素个数再大也只要求数据的第一个字节。
  const unverified = rawGguf([], [tensorInfo('w', [2n ** 52n, 2n ** 52n], 8, 0)], data);
  assert.equal(inspectConsistently('gguf', PATH, unverified).ok, true);
});

test('general.alignment 决定数据区从哪里开始；写得不像样时不算补齐', () => {
  const ALIGNMENT = 'general.alignment';
  // 按 64 字节对齐的文件。
  const aligned = buildGguf({
    metadata: { [ALIGNMENT]: 64 },
    tensors: [
      { name: 'a.weight', dims: [5] },
      { name: 'b.weight', dims: [3] },
    ],
  });
  assert.equal(aligned.length % 64, 0);
  const end = aligned.length - 64 + 12;
  assert.equal(inspectConsistently('gguf', PATH, aligned).ok, true);
  assert.equal(inspectConsistently('gguf', PATH, aligned.subarray(0, end)).ok, true);
  expectFailure(aligned.subarray(0, end - 1), 'truncated', /张量数据不完整/);

  // 数据紧跟在头部后面、中间没有补齐：只有声明对齐是 1 的文件才是这样排的。
  const infos = [tensorInfo('w', [2], 0, 0)];
  const packed = (...kvs: Uint8Array[]): Uint8Array => rawGguf(kvs, infos, new Uint8Array(8));
  const one = packed(kv(ALIGNMENT, GGUF_TYPE.UINT32, u32le(1)));
  assert.notEqual((one.length - 8) % 32, 0);
  assert.equal(inspectConsistently('gguf', PATH, one).ok, true);
  expectFailure(one.subarray(0, one.length - 1), 'truncated', /张量数据不完整/);
  // 没有声明对齐（缺省 32）或声明了别的对齐：数据区要从它的倍数开始，这 8 字节就不够了。
  expectFailure(packed(), 'truncated', /张量数据不完整/);
  expectFailure(packed(kv(ALIGNMENT, GGUF_TYPE.UINT32, u32le(32))), 'truncated', /张量数据不完整/);
  expectFailure(packed(kv(ALIGNMENT, GGUF_TYPE.UINT64, u64le(16))), 'truncated', /张量数据不完整/);

  // 0、不是 2 的幂、负数、大得离谱、不是整数类型：不知道实际按什么对齐，就不算补齐（宁可放过）。
  const unclear = [
    kv(ALIGNMENT, GGUF_TYPE.UINT32, u32le(0)),
    kv(ALIGNMENT, GGUF_TYPE.UINT32, u32le(48)),
    kv(ALIGNMENT, GGUF_TYPE.INT32, u32le(0xffffffff)),
    kv(ALIGNMENT, GGUF_TYPE.UINT32, u32le(0x80000000)),
    kv(ALIGNMENT, GGUF_TYPE.UINT64, u64le(2n ** 60n)),
    kv(ALIGNMENT, GGUF_TYPE.FLOAT32, u32le(0x42000000)),
    kv(ALIGNMENT, GGUF_TYPE.BOOL, [1]),
    kv(ALIGNMENT, GGUF_TYPE.STRING, ggufString('32')),
    kv(ALIGNMENT, GGUF_TYPE.ARRAY, array(GGUF_TYPE.UINT32, 1, u32le(32))),
  ];
  for (const [index, entry] of unclear.entries()) {
    const file = packed(entry);
    assert.equal(inspectConsistently('gguf', PATH, file).ok, true, `case ${index}`);
    expectFailure(file.subarray(0, file.length - 1), 'truncated', /张量数据不完整/);
  }
});

test('收到的字节数和声明的大小不一致', () => {
  const data = buildGguf();
  const short = inspectConsistently('gguf', PATH, data.subarray(0, data.length - 1), data.length);
  assert.equal(short.code, 'truncated');
  assert.match(short.message ?? '', new RegExp(`声明 ${data.length} 字节，实际只收到 ${data.length - 1} 字节`));

  for (const cut of [0, 3, 10, 40, 100]) {
    assert.equal(inspectConsistently('gguf', PATH, data.subarray(0, cut), data.length).code, 'truncated');
  }

  const long = inspectConsistently('gguf', PATH, concatBytes(data, [0]), data.length);
  assert.equal(long.ok, false);
  assert.equal(long.code, 'invalid_structure');
  assert.match(long.message ?? '', new RegExp(`声明 ${data.length} 字节，实际收到 ${data.length + 1} 字节`));

  const muchLonger = inspectConsistently('gguf', PATH, concatBytes(data, new Uint8Array(5000)), data.length);
  assert.equal(muchLonger.code, 'invalid_structure');
});

test('键长度、条目数量和张量数量超出限制时无效', () => {
  expectFailure(rawGguf([kv('', GGUF_TYPE.UINT8, [1])]), 'invalid_structure', /键长度/);

  const longKey = concatBytes(u64le(65536), new Uint8Array(65536).fill(0x61), u32le(GGUF_TYPE.UINT8), [1]);
  expectFailure(rawGguf([longKey]), 'invalid_structure', /键长度/);
  const maxKey = concatBytes(u64le(65535), new Uint8Array(65535).fill(0x61), u32le(GGUF_TYPE.UINT8), [1]);
  assert.equal(inspectConsistently('gguf', PATH, rawGguf([maxKey])).ok, true);

  const header = (tensors: number | bigint, kvs: number | bigint): Uint8Array =>
    concatBytes(utf8('GGUF'), u32le(3), u64le(tensors), u64le(kvs), new Uint8Array(64));
  expectFailure(header(0, 1_000_001), 'invalid_structure', /元数据条数/);
  expectFailure(header(10_000_001, 0), 'invalid_structure', /张量数量/);
  expectFailure(header(0, 2n ** 53n), 'invalid_structure', /元数据条数/);
  expectFailure(header(2n ** 64n - 1n, 0), 'invalid_structure', /张量数量/);

  // 数量在限制以内、但文件到这里就结束了：头部没读完。
  expectFailure(concatBytes(utf8('GGUF'), u32le(3), u64le(0), u64le(1_000_000)), 'truncated', /头部不完整/);
  expectFailure(concatBytes(utf8('GGUF'), u32le(3), u64le(10_000_000), u64le(0)), 'truncated', /头部不完整/);
});

test('长度或个数超出文件剩余大小时无效', () => {
  // 字符串值声明 1000 字节，后面只有 10 字节。
  const value = concatBytes(u64le(1000), new Uint8Array(10));
  expectFailure(rawGguf([kv('general.name', GGUF_TYPE.STRING, value)]), 'invalid_structure', /字符串/);
  expectFailure(rawGguf([kv('other.key', GGUF_TYPE.STRING, concatBytes(u64le(2n ** 60n), [1, 2]))]), 'invalid_structure');

  // 键声明的长度超出文件。
  expectFailure(rawGguf([concatBytes(u64le(200), utf8('short'))]), 'invalid_structure', /键/);

  // 数组里的字符串、数组的元素个数。
  const badItem = array(GGUF_TYPE.STRING, 2, concatBytes(ggufString('ok'), u64le(500), utf8('x')));
  expectFailure(rawGguf([kv('tokens', GGUF_TYPE.ARRAY, badItem)]), 'invalid_structure', /数组里的字符串/);
  for (const type of [GGUF_TYPE.STRING, GGUF_TYPE.UINT8, GGUF_TYPE.FLOAT64, GGUF_TYPE.ARRAY]) {
    const data = rawGguf([kv('big', GGUF_TYPE.ARRAY, array(type, 1_000_000_000, new Uint8Array(64)))]);
    expectFailure(data, 'invalid_structure', /元素个数/);
  }
  expectFailure(rawGguf([kv('big', GGUF_TYPE.ARRAY, array(GGUF_TYPE.UINT8, 2n ** 63n))]), 'invalid_structure');

  // 张量名。
  const badTensor = concatBytes(u64le(99), utf8('w'));
  expectFailure(rawGguf([], [badTensor]), 'invalid_structure', /张量名/);
});

test('未知的值类型、过多的维数和过深的数组嵌套无效', () => {
  expectFailure(rawGguf([kv('k', 13, [0, 0, 0, 0])]), 'invalid_structure', /值类型 13/);
  expectFailure(rawGguf([kv('k', GGUF_TYPE.ARRAY, array(99, 1, [0]))]), 'invalid_structure', /元素类型 99/);

  const data = new Uint8Array(64);
  expectFailure(rawGguf([], [tensorInfo('w', [1, 1, 1, 1, 1], 0, 0)], data), 'invalid_structure', /维数是 5/);
  assert.equal(inspectConsistently('gguf', PATH, rawGguf([], [tensorInfo('w', [1, 1, 1, 1], 0, 0)], data)).ok, true);
  expectFailure(rawGguf([], [tensorInfo('w', [2n ** 53n], 0, 0)], data), 'invalid_structure', /维度大小/);
  expectFailure(rawGguf([], [tensorInfo('w', [1], 0, 2n ** 53n)], data), 'invalid_structure', /数据偏移/);

  const nested = (levels: number): Uint8Array => {
    let inner = array(GGUF_TYPE.STRING, 1, ggufString('leaf'));
    for (let i = 1; i < levels; i += 1) inner = array(GGUF_TYPE.ARRAY, 1, inner);
    return rawGguf([kv('deep', GGUF_TYPE.ARRAY, inner), kv('after', GGUF_TYPE.UINT8, [1])]);
  };
  assert.equal(inspectConsistently('gguf', PATH, nested(8)).ok, true);
  expectFailure(nested(9), 'invalid_structure', /嵌套/);
});

test('要上报的键：重复时取第一个，类型不对或太长时不上报', () => {
  const data = rawGguf([
    kv('general.name', GGUF_TYPE.STRING, ggufString('第一个名字')),
    kv('general.name', GGUF_TYPE.STRING, ggufString('第二个名字')),
    kv('general.file_type', GGUF_TYPE.UINT32, u32le(7)),
    kv('general.file_type', GGUF_TYPE.UINT32, u32le(8)),
    kv('general.quantization_version', GGUF_TYPE.FLOAT32, u32le(0x40000000)),
    kv('general.size_label', GGUF_TYPE.UINT32, u32le(7)),
    kv('general.architecture', GGUF_TYPE.STRING, ggufString('a'.repeat(1025))),
  ]);
  assert.deepEqual(inspectConsistently('gguf', PATH, data).details, {
    version: 3,
    tensorCount: 0,
    metadataCount: 7,
    name: '第一个名字',
    fileType: 7,
  });

  // 恰好 1 KiB 的值还会保留（展示时再截短）。
  const kept = inspectConsistently('gguf', PATH, buildGguf({ architecture: 'b'.repeat(1024) }));
  assert.equal(kept.details.architecture, `${'b'.repeat(120)}…`);
});

test('各种整数类型的上下文长度都能读出来，读不准的大数不上报', () => {
  const withContext = (type: number, value: Uint8Array | readonly number[]): unknown =>
    inspectConsistently(
      'gguf',
      PATH,
      rawGguf([kv('general.architecture', GGUF_TYPE.STRING, ggufString('llama')), kv('llama.context_length', type, value)]),
    ).details.contextLength;

  assert.equal(withContext(GGUF_TYPE.UINT8, [200]), 200);
  assert.equal(withContext(GGUF_TYPE.INT8, [0xff]), -1);
  assert.equal(withContext(GGUF_TYPE.UINT16, [0x00, 0x80]), 32768);
  assert.equal(withContext(GGUF_TYPE.INT16, [0x00, 0x80]), -32768);
  assert.equal(withContext(GGUF_TYPE.UINT32, u32le(0xffffffff)), 4294967295);
  assert.equal(withContext(GGUF_TYPE.INT32, u32le(0xffffffff)), -1);
  assert.equal(withContext(GGUF_TYPE.UINT64, u64le(2 ** 40)), 2 ** 40);
  assert.equal(withContext(GGUF_TYPE.UINT64, u64le(2n ** 53n - 1n)), Number.MAX_SAFE_INTEGER);
  assert.equal(withContext(GGUF_TYPE.INT64, u64le(131072)), 131072);
  assert.equal(withContext(GGUF_TYPE.INT64, u64le(-5n)), -5);
  // 超出 2^53 的值不做有损转换，直接不上报。
  assert.equal(withContext(GGUF_TYPE.UINT64, u64le(2n ** 53n)), undefined);
  assert.equal(withContext(GGUF_TYPE.INT64, u64le(-(2n ** 60n))), undefined);
  assert.equal(withContext(GGUF_TYPE.FLOAT32, u32le(0x45000000)), undefined);
  assert.equal(withContext(GGUF_TYPE.BOOL, [1]), undefined);
});

test('展示用的字符串会去掉控制字符和改变文字方向的字符，并限制长度', () => {
  const evil = `\u202eEvil\u0000 Model\u0007\n\u2066 name\ufeff ${'很长'.repeat(150)}`;
  const result = inspectConsistently('gguf', PATH, buildGguf({ name: evil, architecture: '  llama\t' }));
  assert.equal(result.ok, true);
  const name = String(result.details.name);
  assert.ok(name.startsWith('Evil Model name 很长很长'), name);
  assert.equal(Array.from(name).length, 121);
  assert.ok(name.endsWith('…'));
  // eslint-disable-next-line no-control-regex
  assert.doesNotMatch(name, /[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069\ufeff]/);
  assert.equal(result.details.architecture, 'llama');

  // 不是合法 UTF-8 的名字照样能展示，不合法的字节换成替换字符。
  const broken = rawGguf([kv('general.name', GGUF_TYPE.STRING, concatBytes(u64le(4), [0x41, 0xff, 0xfe, 0x42]))]);
  assert.equal(inspectConsistently('gguf', PATH, broken).details.name, 'A��B');

  // 清理之后什么都不剩的值不上报。
  const blank = inspectConsistently('gguf', PATH, buildGguf({ name: ' \u0000\n\t ' }));
  assert.equal('name' in blank.details, false);
});

test('最坏情况下摘要也远小于 4 KB', () => {
  const wide = '𝄞'.repeat(1024 / 4); // 每个字符 4 字节，正好 1 KiB
  const architecture = '𝄞'.repeat(60); // 再长的话 `<架构>.context_length` 这个键就超过保留的长度了
  const data = buildGguf({
    architecture,
    name: wide,
    metadata: {
      'general.size_label': wide,
      'general.file_type': 0xffffffff,
      'general.quantization_version': 0xffffffff,
      [`${architecture}.context_length`]: 2 ** 52,
    },
    split: { no: 65534, count: 65535 },
  });
  const result = inspectConsistently('gguf', PATH, data);
  assert.equal(result.ok, true);
  assert.equal(result.details.contextLength, 2 ** 52);
  const bytes = Buffer.byteLength(JSON.stringify(result.details));
  assert.ok(bytes < 2048, `details take ${bytes} bytes`);
});

test('随机分块不影响结论，write 对任何输入都不抛出', () => {
  const random = prng(42);
  const valid = buildGguf({
    metadata: { 'tokenizer.ggml.tokens': ['a', 'bb', 'ccc'], 'llama.context_length': 2048, 'general.file_type': 2 },
    tensors: [{ name: 'w', dims: [2, 2] }],
    split: { no: 0, count: 2 },
  });
  const cases: Uint8Array[] = [valid];
  // 随机改动 1–3 个字节、截短或加长。
  for (let i = 0; i < 400; i += 1) {
    const mutated = valid.slice(0, random() < 0.2 ? Math.floor(random() * valid.length) : valid.length);
    const edits = 1 + Math.floor(random() * 3);
    for (let e = 0; e < edits && mutated.length > 0; e += 1) {
      mutated[Math.floor(random() * Math.min(mutated.length, 200))] = Math.floor(random() * 256);
    }
    cases.push(mutated);
  }
  let failures = 0;
  for (const data of cases) {
    const whole = inspectAll('gguf', PATH, data);
    for (let round = 0; round < 3; round += 1) {
      const inspector = createInspector('gguf', { path: PATH, sizeBytes: data.length });
      feed(inspector, randomChunks(data, random, 40));
      assert.deepEqual(inspector.end(), whole);
    }
    if (!whole.ok) {
      failures += 1;
      assert.ok(whole.code !== undefined && whole.message !== undefined && whole.message.length > 0);
      assert.deepEqual(whole.details, {});
      assert.deepEqual(whole.references, []);
      assert.equal(whole.shard, undefined);
    }
  }
  assert.ok(failures > 100 && failures < cases.length, `failures=${failures}`);
});

test('失败之后的写入被忽略，end 可以重复调用', () => {
  const inspector = createInspector('gguf', { path: PATH, sizeBytes: 10_000_000 });
  inspector.write(utf8('NOPE'));
  const before = retainedBytes(inspector);
  const chunk = new Uint8Array(64 * 1024).fill(0x47);
  for (let i = 0; i < 100; i += 1) inspector.write(chunk);
  inspector.write(new Uint8Array(0));
  assert.equal(retainedBytes(inspector), before);

  const result = inspector.end();
  assert.equal(result.code, 'bad_magic');
  assert.equal(inspector.end(), result);
  inspector.write(chunk); // end 之后再写也不出错
  assert.equal(inspector.end(), result);
});

test('开头是 GGUF 的损坏文件按损坏处理，不算可疑内容', () => {
  // 偏移 257 处有 tar 的标识，但文件确实以 GGUF 开头。
  const data = new Uint8Array(600);
  data.set(utf8('GGUF'));
  data.set(u32le(9), 4);
  data.set(utf8('ustar'), 257);
  const result = inspectConsistently('gguf', PATH, data);
  assert.equal(result.code, 'unsupported_version');
  assert.equal(result.suspicious, undefined);
});
