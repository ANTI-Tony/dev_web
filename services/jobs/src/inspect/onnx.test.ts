import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createInspector } from './index';
import {
  buildOnnx,
  chunked,
  concatBytes,
  feed,
  inspectAll,
  inspectConsistently,
  onnxTensor,
  pb,
  prng,
  randomChunks,
  retainedBytes,
  utf8,
} from './testing';
import type { InspectionResult } from './types';

const PATH = 'model.onnx';
const IR = pb.int(1, 8);

/** ir_version、给定内容的计算图，以及后面附加的顶层字段。 */
function model(graph: Uint8Array | readonly number[], ...more: Array<Uint8Array | readonly number[]>): Uint8Array {
  return concatBytes(IR, pb.bytes(7, concatBytes(graph)), ...more);
}

/** 带 external_data 条目的 TensorProto；dataLocation 为 null 时不写 data_location。 */
function externalTensor(entries: Array<[string, string | Uint8Array] | [string]>, dataLocation: number | null = 1): Uint8Array {
  return concatBytes(
    pb.bytes(8, 't'),
    ...entries.map(([key, value]) =>
      pb.bytes(13, value === undefined ? pb.bytes(1, key) : concatBytes(pb.bytes(1, key), pb.bytes(2, value))),
    ),
    dataLocation === null ? [] : pb.int(14, dataLocation),
  );
}

function inspectExternal(entries: Array<[string, string | Uint8Array] | [string]>, dataLocation: number | null = 1): InspectionResult {
  return inspectConsistently('onnx', PATH, model(pb.bytes(5, externalTensor(entries, dataLocation))));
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

function expectInvalid(data: Uint8Array, message?: RegExp): void {
  expectFailure(inspectConsistently('onnx', PATH, data), 'invalid_structure', message);
}

function expectTruncated(data: Uint8Array, message?: RegExp): void {
  expectFailure(inspectConsistently('onnx', PATH, data), 'truncated', message);
}

/** 顶层各字段结束处的偏移（含 0）：在这些位置截断，剩下的仍是一串完整的字段。 */
function topLevelBoundaries(data: Uint8Array): Set<number> {
  const boundaries = new Set<number>([0]);
  let pos = 0;
  const varint = (): number => {
    let value = 0;
    let shift = 1;
    for (;;) {
      const byte = data[pos]!;
      pos += 1;
      value += (byte & 0x7f) * shift;
      shift *= 128;
      if (byte < 0x80) return value;
    }
  };
  while (pos < data.length) {
    const wire = varint() & 7;
    if (wire === 0) {
      varint();
    } else if (wire === 2) {
      const length = varint(); // 先读完长度，再跳过内容
      pos += length;
    } else {
      pos += wire === 1 ? 8 : 4;
    }
    boundaries.add(pos);
  }
  assert.equal(pos, data.length);
  return boundaries;
}

test('有效的 ONNX：给出版本、生产者、opset 和计算图的规模，结论与分块方式无关', () => {
  const data = buildOnnx({
    irVersion: 9,
    producerName: 'pytorch',
    opset: 18,
    graphName: 'torch_jit',
    nodes: 3,
    initializers: [{ name: 'w', rawBytes: 16 }, { name: 'b' }],
  });
  assert.deepEqual(inspectConsistently('onnx', PATH, data), {
    ok: true,
    details: {
      irVersion: 9,
      producerName: 'pytorch',
      producerVersion: '1.0',
      opset: 18,
      graphName: 'torch_jit',
      nodeCount: 3,
      initializerCount: 2,
      externalDataFiles: 0,
    },
    references: [],
  });

  // 只有 ir_version 和一个空的计算图：最小的有效模型。
  assert.deepEqual(inspectConsistently('onnx', PATH, model([])), {
    ok: true,
    details: { irVersion: 8, nodeCount: 0, initializerCount: 0, externalDataFiles: 0 },
    references: [],
  });
});

test('外部数据：每个文件上报一次，最小大小取 offset + length 的最大值', () => {
  const data = buildOnnx({
    initializers: [
      { name: 'a', external: { location: 'model.onnx_data', offset: 0, length: 64 } },
      { name: 'b', external: { location: 'model.onnx_data', offset: 4096, length: 1000 } },
      { name: 'c', external: { location: 'model.onnx_data', offset: 128, length: 32 } },
      { name: 'd', external: { location: 'weights/extra.bin' } },
      { name: 'e', rawBytes: 8 },
    ],
    // 藏在 If 节点属性的子图里的权重也要找到。
    subgraphInitializers: [
      { name: 's', external: { location: 'branch.bin', length: 8 } },
      { name: 't', external: { location: 'model.onnx_data', offset: 8192, length: 16 } },
    ],
  });
  const result = inspectConsistently('onnx', PATH, data);
  assert.equal(result.ok, true);
  assert.deepEqual(result.references, [
    { path: 'branch.bin', minSizeBytes: 8 },
    { path: 'model.onnx_data', minSizeBytes: 8208 },
    { path: 'weights/extra.bin' },
  ]);
  assert.equal(result.details.externalDataFiles, 3);
  // 统计只算顶层计算图：5 个权重，1 个普通节点加 1 个 If 节点。
  assert.equal(result.details.initializerCount, 5);
  assert.equal(result.details.nodeCount, 2);

  // 同一个文件有的张量写了 length、有的没写：按写了的算。
  const mixed = inspectConsistently(
    'onnx',
    PATH,
    buildOnnx({
      initializers: [
        { name: 'a', external: { location: 'd.bin' } },
        { name: 'b', external: { location: 'd.bin', offset: 10, length: 5 } },
        { name: 'c', external: { location: 'd.bin', offset: 100 } },
      ],
    }),
  );
  assert.deepEqual(mixed.references, [{ path: 'd.bin', minSizeBytes: 15 }]);
});

test('外部数据可能出现的各个位置都会被找到', () => {
  const ext = (location: string): Uint8Array => externalTensor([['location', location], ['length', '4']]);
  const graphWith = (location: string): Uint8Array => pb.bytes(5, ext(location));
  const attribute = (...fields: Uint8Array[]): Uint8Array => pb.bytes(1, pb.bytes(5, concatBytes(pb.bytes(1, 'attr'), ...fields)));
  const sparse = (values: string, indices: string): Uint8Array => concatBytes(pb.bytes(1, ext(values)), pb.bytes(2, ext(indices)), pb.int(3, 4));

  const data = concatBytes(
    IR,
    pb.bytes(
      7,
      concatBytes(
        pb.bytes(5, ext('initializer.bin')),
        pb.bytes(15, sparse('sparse_values.bin', 'sparse_indices.bin')),
        attribute(pb.bytes(5, ext('attr_t.bin'))),
        attribute(pb.bytes(10, ext('attr_tensors_1.bin')), pb.bytes(10, ext('attr_tensors_2.bin'))),
        attribute(pb.bytes(6, graphWith('attr_g.bin'))),
        attribute(pb.bytes(11, graphWith('attr_graphs.bin'))),
        attribute(pb.bytes(22, sparse('attr_sparse_values.bin', 'attr_sparse_indices.bin'))),
        attribute(pb.bytes(23, sparse('attr_sparses_values.bin', 'attr_sparses_indices.bin'))),
      ),
    ),
    // 训练信息里的两个计算图。
    pb.bytes(20, concatBytes(pb.bytes(1, graphWith('train_init.bin')), pb.bytes(2, graphWith('train_algo.bin')))),
    // 模型自带的函数：节点属性里的张量，以及带默认值的函数属性。
    pb.bytes(
      25,
      concatBytes(
        pb.bytes(1, 'MyFunction'),
        pb.bytes(7, pb.bytes(5, pb.bytes(5, ext('function_node.bin')))),
        pb.bytes(11, pb.bytes(5, ext('function_attr.bin'))),
      ),
    ),
  );
  const result = inspectConsistently('onnx', PATH, data);
  assert.equal(result.ok, true, result.message);
  assert.deepEqual(
    result.references.map((reference) => reference.path),
    [
      'attr_g.bin',
      'attr_graphs.bin',
      'attr_sparse_indices.bin',
      'attr_sparse_values.bin',
      'attr_sparses_indices.bin',
      'attr_sparses_values.bin',
      'attr_t.bin',
      'attr_tensors_1.bin',
      'attr_tensors_2.bin',
      'function_attr.bin',
      'function_node.bin',
      'initializer.bin',
      'sparse_indices.bin',
      'sparse_values.bin',
      'train_algo.bin',
      'train_init.bin',
    ],
  );
  assert.ok(result.references.every((reference) => reference.minSizeBytes === 4));
  assert.equal(result.details.initializerCount, 1);
  assert.equal(result.details.nodeCount, 6);
});

test('只有 data_location 为 EXTERNAL 的张量才算引用外部数据', () => {
  // 有 external_data 条目但没有标记 EXTERNAL：官方工具同样不会去读那个文件。
  for (const location of [null, 0, 2]) {
    const result = inspectExternal([['location', '/etc/passwd']], location);
    assert.equal(result.ok, true);
    assert.deepEqual(result.references, []);
  }
  // 路径原样上报，子目录和 ./ 开头的写法都可以；不认识的键忽略。
  const result = inspectExternal([
    ['location', './data/权重.bin'],
    ['checksum', 'abc'],
    ['offset', '0'],
    ['length', '12'],
  ]);
  assert.deepEqual(result.references, [{ path: './data/权重.bin', minSizeBytes: 12 }]);
});

test('外部数据的文件名只能是版本内的相对路径', () => {
  expectFailure(inspectExternal([]), 'invalid_structure', /没有写明数据文件/);
  expectFailure(inspectExternal([['offset', '0']]), 'invalid_structure', /没有写明数据文件/);
  expectFailure(inspectExternal([['location', '']]), 'invalid_structure', /是空的/);
  expectFailure(inspectExternal([['location']]), 'invalid_structure', /是空的/);
  for (const location of ['/abs/data.bin', 'C:/data.bin', 'c:data.bin']) {
    expectFailure(inspectExternal([['location', location]]), 'invalid_structure', /是绝对路径/);
  }
  for (const location of ['..', '../up.bin', 'a/../../b.bin', 'a/..']) {
    expectFailure(inspectExternal([['location', location]]), 'invalid_structure', /上级目录/);
  }
  for (const location of ['dir\\data.bin', '..\\up.bin', 'C:\\data.bin']) {
    const result = inspectExternal([['location', location]]);
    expectFailure(result, 'invalid_structure');
    assert.match(result.message ?? '', /反斜杠|绝对路径/);
  }
  for (const location of ['a\u0000b.bin', 'a\nb.bin', '\u007f.bin']) {
    expectFailure(inspectExternal([['location', location]]), 'invalid_structure', /控制字符/);
  }
  expectFailure(inspectExternal([['location', `${'a'.repeat(1025)}`]]), 'invalid_structure', /超过了 1024 字节/);
  assert.equal(inspectExternal([['location', 'a'.repeat(1024)]]).ok, true);
  expectFailure(inspectExternal([['location', 'a'.repeat(5000)]]), 'invalid_structure', /超过了 4096 字节/);
  // 名字里带 .. 但不是单独一段的不算。
  assert.equal(inspectExternal([['location', 'model..v2/data..bin']]).ok, true);

  expectFailure(inspectExternal([['location', Uint8Array.of(0x61, 0xff, 0x62)]]), 'invalid_encoding', /UTF-8/);
});

test('外部数据的 offset 和 length 必须是十进制整数', () => {
  for (const bad of ['0x10', '-1', '1.5', '', ' 8', '8 ', '1e3', '99999999999999999', '１２']) {
    expectFailure(inspectExternal([['location', 'd.bin'], ['offset', bad]]), 'invalid_structure', /offset 或 length/);
    expectFailure(inspectExternal([['location', 'd.bin'], ['length', bad]]), 'invalid_structure', /offset 或 length/);
  }
  expectFailure(
    inspectExternal([['location', 'd.bin'], ['offset', '9007199254740991'], ['length', '1']]),
    'invalid_structure',
    /之和/,
  );
  const large = inspectExternal([['location', 'd.bin'], ['offset', '8589934592'], ['length', '4294967296']]);
  assert.deepEqual(large.references, [{ path: 'd.bin', minSizeBytes: 12884901888 }]);
});

test('嵌套消息的长度超出上一层时结构无效；顶层字段超出文件末尾是文件不完整', () => {
  // 节点声明 100 字节，但计算图里只剩 3 字节。
  const graph = concatBytes(pb.tag(1, 2), pb.varint(100), [1, 2, 3]);
  expectInvalid(concatBytes(model(graph), new Uint8Array(200)), /超出了它所在消息的范围/);
  // 张量里的 external_data 条目超出张量。
  const tensor = concatBytes(pb.bytes(8, 't'), pb.tag(13, 2), pb.varint(9), [0x0a]);
  expectInvalid(concatBytes(model(pb.bytes(5, tensor)), new Uint8Array(32)), /超出了它所在消息的范围/);
  // 嵌套消息里的定长字段、被截断的 varint。
  expectInvalid(model(concatBytes(pb.tag(99, 1), [1, 2, 3])), /超出了它所在消息的范围/);
  expectInvalid(model(concatBytes(pb.tag(99, 5), [1, 2, 3])), /超出了它所在消息的范围/);
  expectInvalid(model(concatBytes(pb.tag(99, 0), [0x80, 0x80])), /超出了它所在消息的范围/);
  expectInvalid(model([0x80]), /超出了它所在消息的范围/);

  // 顶层：计算图声明 50 字节，文件只剩 10 字节。
  expectTruncated(concatBytes(IR, pb.tag(7, 2), pb.varint(50), new Uint8Array(10)), /偏移 4 处的字段超出了文件末尾/);
  expectTruncated(concatBytes(model([]), pb.tag(99, 1), [1, 2, 3]), /超出了文件末尾/);
  expectTruncated(concatBytes(model([]), pb.tag(99, 5), [1, 2, 3]), /超出了文件末尾/);
  expectTruncated(concatBytes(model([]), pb.tag(99, 0), [0x80, 0x80]), /超出了文件末尾/);
  expectTruncated(concatBytes(model([]), [0x80]), /超出了文件末尾/);
  // 只有标签、没有值。
  expectTruncated(concatBytes(model([]), [0x08]), /字段中间结束/);
  expectTruncated(concatBytes(model([]), pb.tag(2, 2)), /字段中间结束/);
  // 很大的权重只收到一部分：顶层的计算图伸出了文件末尾。
  const big = buildOnnx({ initializers: [{ name: 'w', rawBytes: 200_000 }] });
  for (const cut of [100, 4096, 100_000, big.length - 1]) {
    const result = inspectAll('onnx', PATH, big.subarray(0, cut), 4096);
    expectFailure(result, 'truncated', /超出了文件末尾/);
    assert.match(result.message ?? '', /没有上传完整/);
  }
});

test('不支持的 wire type、编号为 0 的字段和过长的 varint 无效', () => {
  for (const wire of [3, 4, 6, 7]) {
    expectInvalid(concatBytes(model([]), pb.tag(9, wire), new Uint8Array(8)), new RegExp(`wire type ${wire}`));
    expectInvalid(concatBytes(IR, pb.bytes(7, concatBytes(pb.tag(9, wire), new Uint8Array(8)))), new RegExp(`wire type ${wire}`));
  }
  expectInvalid(concatBytes(model([]), [0x00, 0x00]), /字段编号为 0/);
  expectInvalid(concatBytes(model([]), [0x02, 0x00]), /字段编号为 0/);
  expectInvalid(concatBytes(model([]), pb.varint(2n ** 35n), [0x00]), /字段标签超出了范围/);

  const ones = new Array<number>(9).fill(0xff);
  expectInvalid(concatBytes(model([]), pb.tag(50, 0), ones, [0x7f]), /varint 超过了 64 位/);
  expectInvalid(concatBytes(model([]), pb.tag(50, 0), ones, [0xff, 0x01]), /varint 超过了 64 位/);
  // 10 个字节的 varint 本身是合法的：负数就是这样编码的。
  assert.equal(inspectConsistently('onnx', PATH, concatBytes(model([]), pb.int(50, -1n))).ok, true);
  assert.equal(inspectConsistently('onnx', PATH, concatBytes(model([]), pb.tag(50, 0), ones, [0x01])).ok, true);
  // 不是最短写法的 varint 也合法。
  assert.equal(inspectConsistently('onnx', PATH, concatBytes(model([]), pb.tag(50, 0), [0x80, 0x80, 0x00])).ok, true);
});

test('必须有合理的 ir_version 和计算图', () => {
  const graph = pb.bytes(7, pb.bytes(2, 'g'));
  expectInvalid(new Uint8Array(0), /没有 ir_version/);
  expectInvalid(graph, /没有 ir_version/);
  expectInvalid(concatBytes(pb.bytes(1, 'x'), graph), /没有 ir_version/);
  expectInvalid(concatBytes(pb.int(1, 0), graph), /ir_version 不在合理范围/);
  expectInvalid(concatBytes(pb.int(1, 1001), graph), /ir_version 不在合理范围/);
  expectInvalid(concatBytes(pb.int(1, 2n ** 60n), graph), /ir_version 不在合理范围/);
  expectInvalid(concatBytes(pb.int(1, -1n), graph), /ir_version 不在合理范围/);
  expectInvalid(IR, /没有计算图/);
  expectInvalid(concatBytes(IR, pb.int(7, 5)), /没有计算图/);
  expectInvalid(concatBytes(IR, pb.bytes(2, 'producer'), pb.bytes(8, pb.int(2, 17))), /没有计算图/);

  for (const version of [1, 3, 10, 1000]) {
    assert.equal(inspectConsistently('onnx', PATH, concatBytes(pb.int(1, version), graph)).details.irVersion, version);
  }
  // 字段顺序不限，重复的 ir_version 以最后一个为准（protobuf 的规则）。
  const reordered = concatBytes(graph, pb.int(1, 0), pb.int(1, 7));
  assert.equal(inspectConsistently('onnx', PATH, reordered).details.irVersion, 7);
});

test('opset 取默认域的第一条', () => {
  const opset = (domain: string | null, version: number): Uint8Array =>
    pb.bytes(8, concatBytes(domain === null ? [] : pb.bytes(1, domain), pb.int(2, version)));
  const opsetOf = (...entries: Uint8Array[]): unknown => inspectConsistently('onnx', PATH, model([], ...entries)).details.opset;

  assert.equal(opsetOf(opset('ai.onnx.ml', 3), opset('', 13), opset('com.microsoft', 1)), 13);
  assert.equal(opsetOf(opset('ai.onnx', 21)), 21);
  assert.equal(opsetOf(opset(null, 11), opset(null, 17)), 11);
  assert.equal(opsetOf(opset('com.microsoft', 1)), undefined);
  assert.equal(opsetOf(), undefined);
  // 没写版本号的条目不算。
  assert.equal(opsetOf(pb.bytes(8, pb.bytes(1, '')), opset('', 9)), 9);
});

test('不关心的字段原样跳过，长度为 0 的字段也没问题', () => {
  const unknown = concatBytes(pb.fixed32(100, 7), pb.fixed64(101, 9n), pb.int(102, 300), pb.bytes(103, 'whatever'), pb.bytes(104, ''));
  const tensor = concatBytes(pb.bytes(8, 'w'), pb.bytes(9, ''), unknown, pb.bytes(4, new Uint8Array(40)));
  const node = concatBytes(pb.bytes(1, ''), unknown, pb.bytes(5, concatBytes(pb.bytes(1, 'a'), unknown)));
  const data = concatBytes(
    unknown,
    IR,
    pb.bytes(2, ''),
    pb.bytes(7, concatBytes(unknown, pb.bytes(1, node), pb.bytes(1, ''), pb.bytes(2, ''), pb.bytes(5, tensor), pb.bytes(5, ''))),
    pb.bytes(14, concatBytes(pb.bytes(1, 'k'), pb.bytes(2, 'v'))),
    pb.bytes(8, ''),
    unknown,
  );
  assert.deepEqual(inspectConsistently('onnx', PATH, data), {
    ok: true,
    details: { irVersion: 8, nodeCount: 2, initializerCount: 2, externalDataFiles: 0 },
    references: [],
  });
});

test('展示用的字符串会清理和截断，太长的不读进内存', () => {
  const data = concatBytes(
    IR,
    pb.bytes(2, `py\u0000torch\u202e ${'𝄞'.repeat(400)}`),
    pb.bytes(3, 'x'.repeat(5000)),
    pb.bytes(7, pb.bytes(2, concatBytes(utf8('图 '), [0xff], utf8(' 名\n')))),
  );
  const result = inspectConsistently('onnx', PATH, data);
  assert.equal(result.ok, true);
  const producer = String(result.details.producerName);
  assert.ok(producer.startsWith('pytorch 𝄞'), producer);
  assert.equal(Array.from(producer).length, 121);
  assert.equal('producerVersion' in result.details, false);
  assert.equal(result.details.graphName, '图 \ufffd 名');
  assert.ok(Buffer.byteLength(JSON.stringify(result.details)) < 2048);
});

test('嵌套不超过 100 层', () => {
  const nested = (levels: number): Uint8Array => {
    let graph: Uint8Array = new Uint8Array(0);
    // 每一层子图是：节点 → 属性 → 计算图。
    for (let i = 0; i < levels; i += 1) graph = pb.bytes(1, pb.bytes(5, pb.bytes(6, graph)));
    return model(graph);
  };
  assert.equal(inspectConsistently('onnx', PATH, nested(33)).ok, true);
  expectInvalid(nested(34), /嵌套超过了 100 层/);
});

test('任何位置被截断的文件都不通过（恰好停在计算图之后的除外），截在字段中间的报 truncated', () => {
  const data = buildOnnx({
    nodes: 2,
    initializers: [{ name: 'w', rawBytes: 20 }, { name: 'e', external: { location: 'model.onnx_data', offset: 0, length: 64 } }],
    subgraphInitializers: [{ name: 's', rawBytes: 4 }],
  });
  // 最后一个顶层字段是 opset_import；去掉它之后仍然是一个完整的模型，只是没有 opset。
  const withoutOpset = data.length - pb.bytes(8, pb.int(2, 17)).length;
  const boundaries = topLevelBoundaries(data);
  assert.equal(boundaries.size, 6);
  assert.ok(boundaries.has(withoutOpset));
  for (let cut = 0; cut < data.length; cut += 1) {
    const result = inspectConsistently('onnx', PATH, data.subarray(0, cut));
    if (cut === withoutOpset) {
      assert.equal(result.ok, true);
      assert.equal('opset' in result.details, false);
    } else if (boundaries.has(cut)) {
      // 正好截在计算图之前的某个字段后面：剩下的字段是完整的，但缺了必须有的内容。
      expectFailure(result, 'invalid_structure', /没有 ir_version|没有计算图/);
    } else {
      expectFailure(result, 'truncated', /文件不完整/);
    }
    // 声明的是完整大小、内容没给够。
    assert.equal(inspectAll('onnx', PATH, data.subarray(0, cut), 5, data.length).code, 'truncated');
  }
  // 多出来的字节。
  const long = inspectConsistently('onnx', PATH, concatBytes(data, [0x08, 0x01]), data.length);
  expectFailure(long, 'invalid_structure', /比声明的大小长/);
  // 大小对得上、但末尾多了不成字段的字节。
  expectInvalid(concatBytes(data, [0x00]), /字段编号为 0/);
});

test('很大的权重按字节数跳过，不占内存', () => {
  const data = buildOnnx({
    initializers: [
      { name: 'big', rawBytes: 3_000_000 },
      { name: 'ext', external: { location: 'model.onnx_data', offset: 0, length: 1024 } },
    ],
  });
  assert.ok(data.length > 3_000_000);
  const inspector = createInspector('onnx', { path: PATH, sizeBytes: data.length });
  let peak = 0;
  for (const chunk of chunked(data, 64 * 1024)) {
    feed(inspector, [chunk]);
    peak = Math.max(peak, retainedBytes(inspector));
  }
  assert.ok(peak <= 8192, `retained up to ${peak} bytes`);
  const result = inspector.end();
  assert.equal(result.ok, true);
  assert.deepEqual(result.references, [{ path: 'model.onnx_data', minSizeBytes: 1024 }]);
});

test('随机分块不影响结论，write 对任何输入都不抛出', () => {
  const random = prng(99);
  const valid = buildOnnx({
    nodes: 2,
    initializers: [{ name: 'w', rawBytes: 12 }, { name: 'e', external: { location: 'data.bin', offset: 4, length: 8 } }],
    subgraphInitializers: [{ name: 's', external: { location: 'sub.bin', length: 2 } }],
  });
  const cases: Uint8Array[] = [valid];
  for (let i = 0; i < 500; i += 1) {
    const mutated = valid.slice(0, random() < 0.15 ? Math.floor(random() * valid.length) : valid.length);
    const edits = 1 + Math.floor(random() * 2);
    for (let e = 0; e < edits && mutated.length > 0; e += 1) {
      mutated[Math.floor(random() * mutated.length)] = Math.floor(random() * 256);
    }
    cases.push(mutated);
  }
  let failures = 0;
  for (const data of cases) {
    const whole = inspectAll('onnx', PATH, data);
    for (let round = 0; round < 3; round += 1) {
      const inspector = createInspector('onnx', { path: PATH, sizeBytes: data.length });
      feed(inspector, randomChunks(data, random, 24));
      assert.deepEqual(inspector.end(), whole);
    }
    if (!whole.ok) {
      failures += 1;
      assert.ok(whole.code !== undefined && whole.message !== undefined && whole.message.length > 0);
      assert.deepEqual(whole.details, {});
      assert.deepEqual(whole.references, []);
    }
  }
  assert.ok(failures > 100 && failures < cases.length, `failures=${failures}`);
});
