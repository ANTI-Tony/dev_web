import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createInspector } from './index';
import {
  TFLITE_UNGUARDED_TAIL,
  buildTflite,
  buildTfliteModel,
  chunked,
  concatBytes,
  feed,
  inspectAll,
  inspectConsistently,
  prng,
  randomChunks,
  retainedBytes,
  u32le,
  utf8,
} from './testing';
import type { InspectionResult } from './types';

const PATH = 'model.tflite';
const OK: InspectionResult = { ok: true, details: { identifier: 'TFL3' }, references: [] };
const CJK = /[\u4e00-\u9fff]/;

/** 只有文件头的 TFLite：给定根表偏移和总大小，其余字节都是 0（这样的根表没有可以往下核对的内容）。 */
function withRoot(root: number, size: number): Uint8Array {
  const data = new Uint8Array(size);
  data.set(utf8('TFL3'), 4);
  data.set(u32le(root), 0);
  return data;
}

/**
 * 手工拼一个根表在第 28 字节的文件：vtable 在第 8 字节，声明 `fields` 里的字段，
 * 字段的值（到目标的距离）由调用方给出；其余字节是 0。
 */
function handMade(size: number, fields: Array<{ id: number; distance: number }>): Uint8Array {
  const data = withRoot(28, size);
  const view = new DataView(data.buffer);
  view.setUint16(8, 20, true); // vtable 的长度：8 个字段
  view.setUint16(10, 36, true); // 表的长度
  view.setInt32(28, 20, true); // 根表：vtable 在它前面 20 字节
  for (const { id, distance } of fields) {
    view.setUint16(12 + 2 * id, 4 + 4 * id, true);
    view.setUint32(28 + 4 + 4 * id, distance, true);
  }
  return data;
}

function expectFailure(result: InspectionResult, code: string, message?: RegExp): void {
  assert.equal(result.ok, false);
  assert.equal(result.code, code, result.message);
  assert.equal(result.suspicious, undefined);
  assert.deepEqual(result.details, {});
  assert.deepEqual(result.references, []);
  assert.ok(typeof result.message === 'string' && CJK.test(result.message));
  if (message) assert.match(result.message, message);
}

function expectTruncated(data: Uint8Array): void {
  expectFailure(inspectConsistently('tflite', PATH, data), 'truncated', /引用的内容超出了文件末尾/);
}

test('有效的 TFLite：核对文件标识、根表偏移和顶层的引用，结论与分块方式无关', () => {
  assert.equal(buildTflite().length, 16);
  assert.deepEqual(inspectConsistently('tflite', PATH, buildTflite()), OK);
  assert.deepEqual(inspectConsistently('tflite', PATH, buildTflite(5000)), OK);

  // 和转换工具写出来的排法一样的完整模型。
  const models = [
    buildTfliteModel(),
    buildTfliteModel({ buffers: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9000], operatorCodes: 40, subgraphs: 2, metadata: 3, signatureDefs: 1 }),
    buildTfliteModel({ buffers: [], operatorCodes: 0, subgraphs: 0, description: null }),
    buildTfliteModel({ buffers: [0], operatorCodes: 1, description: '', metadataBuffer: [] }),
    buildTfliteModel({ buffers: [0, 300], metadataBuffer: [7, 8, 9], description: '描述 '.repeat(200) }),
    buildTfliteModel({ trailingBytes: 777 }),
  ];
  for (const [index, model] of models.entries()) {
    assert.deepEqual(inspectConsistently('tflite', PATH, model), OK, `model ${index}`);
  }
  // 根表可以在文件里的任何位置。
  assert.deepEqual(inspectConsistently('tflite', PATH, withRoot(8, 64)), OK);
  assert.deepEqual(inspectConsistently('tflite', PATH, withRoot(60, 64)), OK);
});

test('第 5–8 字节不是 TFL3 报 bad_magic', () => {
  for (const identifier of ['TFL2', 'tfl3', 'TFL\x00', 'TOCO', '\x00\x00\x00\x00', '3LFT']) {
    const data = buildTfliteModel();
    data.set(utf8(identifier), 4);
    expectFailure(inspectConsistently('tflite', PATH, data), 'bad_magic', /TFL3/);
  }
  // 标识写在了最前面。
  expectFailure(inspectConsistently('tflite', PATH, concatBytes(utf8('TFL3'), new Uint8Array(28))), 'bad_magic');
  // 没有标识的 FlatBuffers（开头直接是 vtable）：TFLite 自己也不读这样的文件。
  const noIdentifier = Uint8Array.of(0x2c, 0, 0, 0, 0x28, 0, 0x30, 0, 4, 0, 8, 0, 12, 0, 16, 0, 20, 0, 24, 0);
  expectFailure(inspectConsistently('tflite', PATH, concatBytes(noIdentifier, new Uint8Array(200))), 'bad_magic');
});

test('根表偏移必须在标识之后、文件末尾之前', () => {
  for (const root of [0, 4, 7]) {
    expectFailure(inspectConsistently('tflite', PATH, withRoot(root, 64)), 'invalid_structure', /根表的偏移（\d+）落在文件头里/);
  }
  // 根表至少要有 4 字节在文件里；指到文件之外说明文件不完整。
  for (const root of [61, 63, 64, 65, 1_000_000, 0xffffffff]) {
    expectFailure(inspectConsistently('tflite', PATH, withRoot(root, 64)), 'truncated', /根表的偏移（\d+）超出了文件末尾/);
  }
});

test('太短的文件报 truncated', () => {
  const data = buildTflite();
  for (let cut = 0; cut < 8; cut += 1) {
    expectFailure(inspectConsistently('tflite', PATH, data.subarray(0, cut)), 'truncated', /不足 8 字节/);
  }
  for (let cut = 8; cut < 16; cut += 1) {
    expectFailure(inspectConsistently('tflite', PATH, data.subarray(0, cut)), 'truncated', /不足 16 字节/);
  }
});

test('被截断的模型：除了最后一张表的后 8 个字节，截在哪里都能发现', () => {
  const shapes = [
    {},
    { buffers: [0, 5, 0, 1000, 33], operatorCodes: 7, subgraphs: 2, metadata: 2, signatureDefs: 1, metadataBuffer: [1, 2] },
    { buffers: [0], operatorCodes: 1, description: null },
  ];
  for (const shape of shapes) {
    const data = buildTfliteModel(shape);
    const guarded = data.length - TFLITE_UNGUARDED_TAIL;
    for (let cut = 0; cut <= data.length; cut += 1) {
      const result = inspectConsistently('tflite', PATH, data.subarray(0, cut));
      if (cut < guarded) {
        assert.equal(result.code, 'truncated', `截到 ${cut} 字节（共 ${data.length}）：${result.message}`);
        assert.equal(result.suspicious, undefined);
      } else {
        // 第一张算子表的位置在文件里，只是它的后几个字节没了：只看位置发现不了。
        assert.deepEqual(result, OK, `截到 ${cut} 字节（共 ${data.length}）`);
      }
    }
  }

  // 3 MB 的模型只收到前 1 MB：收到的字节数和声明的大小一致，只能靠模型里的引用发现。
  const large = buildTfliteModel({ buffers: [0, 1_000_000, 2_000_000] });
  assert.deepEqual(inspectAll('tflite', PATH, large, 64 * 1024), OK);
  for (const cut of [100, 1_000_000, large.length - 9]) {
    expectFailure(inspectAll('tflite', PATH, large.subarray(0, cut), 64 * 1024), 'truncated', /引用的内容超出了文件末尾/);
  }

  // 声明的大小和收到的不一致时，报的是大小对不上。
  const data = buildTfliteModel();
  for (const cut of [0, 3, 8, 40, data.length - 1]) {
    const result = inspectConsistently('tflite', PATH, data.subarray(0, cut), data.length);
    expectFailure(result, 'truncated', new RegExp(`声明 ${data.length} 字节，实际只收到 ${cut} 字节`));
  }
  const long = inspectConsistently('tflite', PATH, concatBytes(data, [0]), data.length);
  expectFailure(long, 'invalid_structure', /比声明的大小长/);
});

test('附在模型后面的内容不属于 FlatBuffers：多了少了都不影响结论', () => {
  // 带元数据的模型会把标签文件打成 zip 接在后面。
  const plain = buildTfliteModel();
  const packed = buildTfliteModel({ trailingBytes: 500 });
  assert.equal(packed.length, plain.length + 500);
  for (const cut of [packed.length, packed.length - 1, plain.length + 1, plain.length, plain.length - TFLITE_UNGUARDED_TAIL]) {
    assert.deepEqual(inspectConsistently('tflite', PATH, packed.subarray(0, cut)), OK, `cut ${cut}`);
  }
  expectTruncated(packed.subarray(0, plain.length - TFLITE_UNGUARDED_TAIL - 1));
});

test('顶层数组和它引用的表：指到文件之外的判为不完整', () => {
  const size = 200;
  // 数组的位置：字段在第 32 + 4×编号 字节，距离从字段自己的位置算起。
  const at = (id: number, target: number): { id: number; distance: number } => ({ id, distance: target - (28 + 4 + 4 * id) });
  const vector = (data: Uint8Array, position: number, values: number[]): void => {
    const view = new DataView(data.buffer);
    values.forEach((value, index) => view.setUint32(position + 4 * index, value, true));
  };

  // 数组的开头（4 字节的长度）必须在文件里。
  for (const id of [1, 2, 3, 4, 5, 6, 7]) {
    assert.deepEqual(inspectConsistently('tflite', PATH, handMade(size, [at(id, size - 4)])), OK, `field ${id}`);
    expectTruncated(handMade(size, [at(id, size - 3)]));
    expectTruncated(handMade(size, [at(id, size + 1000)]));
  }

  // 表的数组：长度 × 4 字节都要在文件里，每个元素指向的表至少有 4 字节在文件里。
  for (const id of [1, 2, 4, 6, 7]) {
    const fits = handMade(size, [at(id, 100)]);
    vector(fits, 100, [24]); // 24 个元素正好到文件末尾，元素都是 0（指向自己）
    assert.deepEqual(inspectConsistently('tflite', PATH, fits), OK, `field ${id}`);
    const tooMany = handMade(size, [at(id, 100)]);
    vector(tooMany, 100, [25]);
    expectTruncated(tooMany);
    const huge = handMade(size, [at(id, 100)]);
    vector(huge, 100, [0xffffffff]);
    expectTruncated(huge);

    const inside = handMade(size, [at(id, 100)]);
    vector(inside, 100, [3, 8, 4, size - 4 - 112]); // 第三个元素在第 112 字节，指向最后 4 个字节
    assert.deepEqual(inspectConsistently('tflite', PATH, inside), OK, `field ${id}`);
    const outside = handMade(size, [at(id, 100)]);
    vector(outside, 100, [3, 8, 4, size - 3 - 112]);
    expectTruncated(outside);
    const far = handMade(size, [at(id, 100)]);
    vector(far, 100, [3, 8, 0xfffffff0, 4]);
    expectTruncated(far);
  }

  // 字符串和整数数组：只核对整个数组在文件里，元素的值不当作引用。
  const text = handMade(size, [at(3, 100)]);
  vector(text, 100, [96, 0xffffffff]);
  assert.deepEqual(inspectConsistently('tflite', PATH, text), OK);
  vector(text, 100, [97]);
  expectTruncated(text);
  const ints = handMade(size, [at(5, 100)]);
  vector(ints, 100, [24, 0xffffffff, 0xffffffff]);
  assert.deepEqual(inspectConsistently('tflite', PATH, ints), OK);
  vector(ints, 100, [25]);
  expectTruncated(ints);

  // 几个数组同时出问题、或者互相重叠，结论都一样。
  const several = handMade(size, [at(1, 100), at(2, 100), at(4, 120), at(7, 196)]);
  vector(several, 100, [2, 4, 4]);
  vector(several, 120, [1, 500]);
  expectTruncated(several);
});

test('看不懂的结构不往下核对，也不算错', () => {
  const size = 200;
  const view = (data: Uint8Array): DataView => new DataView(data.buffer);

  // 没有登记字段（偏移是 0）、字段的值是 0、vtable 里的偏移小于 4：跳过。
  const zeroDistance = handMade(size, [{ id: 4, distance: 0 }]);
  assert.deepEqual(inspectConsistently('tflite', PATH, zeroDistance), OK);
  const oddEntry = handMade(size, [{ id: 4, distance: 5000 }]);
  view(oddEntry).setUint16(12 + 2 * 4, 3, true);
  assert.deepEqual(inspectConsistently('tflite', PATH, oddEntry), OK);
  // version（0 号字段）是一个数，不是引用。
  const version = handMade(size, [{ id: 0, distance: 0xffffffff }]);
  assert.deepEqual(inspectConsistently('tflite', PATH, version), OK);
  // 第 8 个以后的字段是以后才会有的，不认识就不看。
  const future = withRoot(40, size);
  view(future).setUint16(8, 24, true); // vtable 里有 10 个字段，占到第 32 字节
  view(future).setUint16(10, 48, true);
  view(future).setUint16(12 + 2 * 8, 40, true); // 第 8 个字段
  view(future).setInt32(40, 32, true); // 根表在第 40 字节，vtable 在它前面 32 字节
  view(future).setUint32(40 + 40, 0xfffffff0, true);
  assert.deepEqual(inspectConsistently('tflite', PATH, future), OK);
  // 同样的排法，换成认识的字段（第 7 个）就会被发现。
  view(future).setUint16(12 + 2 * 7, 40, true);
  expectTruncated(future);

  // vtable 算出来在文件开头之前、或者长度不到 4：这不是正常的表，不去猜。
  const before = handMade(size, [{ id: 4, distance: 5000 }]);
  view(before).setInt32(28, 29, true);
  assert.deepEqual(inspectConsistently('tflite', PATH, before), OK);
  const tiny = handMade(size, [{ id: 4, distance: 5000 }]);
  view(tiny).setUint16(8, 2, true);
  assert.deepEqual(inspectConsistently('tflite', PATH, tiny), OK);

  // vtable 在表的后面也可以；但指到文件之外、或者伸出文件末尾就是不完整。
  const forward = handMade(size, [{ id: 4, distance: 5000 }]);
  view(forward).setInt32(28, -72, true); // vtable 在第 100 字节，那里全是 0
  assert.deepEqual(inspectConsistently('tflite', PATH, forward), OK);
  view(forward).setInt32(28, -(size - 3 - 28), true);
  expectTruncated(forward);
  view(forward).setInt32(28, -100_000, true);
  expectTruncated(forward);
  const longVtable = handMade(size, []);
  view(longVtable).setUint16(8, 500, true);
  expectTruncated(longVtable);

  // 字段落在文件末尾之外。
  const slotOutside = handMade(60, []);
  view(slotOutside).setUint16(12 + 2 * 7, 4 + 4 * 7, true); // 第 7 个字段在第 60–63 字节
  expectTruncated(slotOutside);
});

test('数组跨在开头 256 字节的边界上、位置没有按 4 字节对齐也照常核对', () => {
  const size = 600;
  for (let start = 244; start <= 260; start += 1) {
    for (const id of [1, 4]) {
      const build = (last: number): Uint8Array => {
        const data = handMade(size, [{ id, distance: start - (28 + 4 + 4 * id) }]);
        const view = new DataView(data.buffer);
        view.setUint32(start, 3, true);
        view.setUint32(start + 4, 40, true);
        view.setUint32(start + 8, 4, true);
        view.setUint32(start + 12, last, true);
        return data;
      };
      // 第三个元素在 start + 12，指向的表要有 4 字节在文件里。
      const farthest = size - 4 - (start + 12);
      assert.deepEqual(inspectConsistently('tflite', PATH, build(farthest)), OK, `start ${start}`);
      expectTruncated(build(farthest + 1));
      expectTruncated(build(0xffffff00));
      // 分块正好切在边界前后。
      for (const first of [start, start + 1, start + 5, 255, 256, 257]) {
        const data = build(farthest + 1);
        const inspector = createInspector('tflite', { path: PATH, sizeBytes: size });
        feed(inspector, [data.subarray(0, first), data.subarray(first)]);
        assert.equal(inspector.end().code, 'truncated', `start ${start} first ${first}`);
      }
    }
  }
});

test('vtable 排在根表后面的文件照常核对', () => {
  // 根表在第 12 字节，它的 vtable 在第 48 字节；算子表的数组在第 80 字节，里面的一张表在第 100 字节。
  const build = (size: number): Uint8Array => {
    const data = withRoot(12, Math.max(size, 104));
    const view = new DataView(data.buffer);
    view.setInt32(12, 12 - 48, true);
    view.setUint16(48, 20, true);
    view.setUint16(50, 36, true);
    view.setUint16(52 + 2 * 1, 8, true); // 1 号字段在表里的第 8 字节
    view.setUint32(20, 80 - 20, true);
    view.setUint32(80, 1, true);
    view.setUint32(84, 100 - 84, true);
    return data.slice(0, size);
  };
  assert.deepEqual(inspectConsistently('tflite', PATH, build(104)), OK);
  assert.deepEqual(inspectConsistently('tflite', PATH, build(300)), OK);
  expectTruncated(build(103));
  expectTruncated(build(90));
  expectTruncated(build(82));
  expectTruncated(build(60));
});

test('根表不在开头 256 字节以内的文件只核对文件头', () => {
  // 在文件头和模型之间塞 300 个字节：模型里的引用都是相对位置，所以仍然是同一个模型。
  const model = buildTfliteModel();
  const shifted = concatBytes(u32le(28 + 300), utf8('TFL3'), new Uint8Array(300), model.subarray(8));
  assert.deepEqual(inspectConsistently('tflite', PATH, shifted), OK);
  // 这种排法下被截断的文件发现不了（真实的写入库不会这样排）。
  assert.deepEqual(inspectConsistently('tflite', PATH, shifted.subarray(0, shifted.length - 40)), OK);
  // 根表本身在文件之外还是能发现的。
  expectFailure(inspectConsistently('tflite', PATH, shifted.subarray(0, 320)), 'truncated', /根表的偏移/);

  // 塞 100 个字节：根表还在开头 256 字节以内，照常核对。
  const near = concatBytes(u32le(28 + 100), utf8('TFL3'), new Uint8Array(100), model.subarray(8));
  assert.deepEqual(inspectConsistently('tflite', PATH, near), OK);
  expectTruncated(near.subarray(0, near.length - 40));
});

test('有效文件的根表偏移碰巧像别的格式时，不算可疑内容', () => {
  // 偏移按小端写在最前面：640 是 80 02（像 pickle），35615 是 1F 8B（像 gzip），23117 是 MZ，8483 是 #!。
  for (const root of [640, 896, 1152, 1408, 35615, 23117, 8483, 6838850]) {
    const result = inspectAll('tflite', PATH, withRoot(root, root + 64), 65536);
    assert.deepEqual(result, OK, `根表偏移 ${root}`);
    // 同样的开头、偏移超出文件：是不完整的 TFLite，不是伪装。
    expectFailure(inspectAll('tflite', PATH, withRoot(root, 600), 97), 'truncated', /根表的偏移/);
  }
});

test('文件再大也只留开头的少量字节', () => {
  const data = buildTfliteModel({ buffers: [0, 3_000_000, 100], operatorCodes: 20 });
  assert.ok(data.length > 3_000_000);
  const inspector = createInspector('tflite', { path: PATH, sizeBytes: data.length });
  let peak = 0;
  for (const chunk of chunked(data, 64 * 1024)) {
    feed(inspector, [chunk]);
    peak = Math.max(peak, retainedBytes(inspector));
  }
  assert.ok(peak <= 1024, `retained up to ${peak} bytes`);
  assert.deepEqual(inspector.end(), OK);

  // 缓冲区很多的模型：数组是边读边核对的，不存下来。
  const many = buildTfliteModel({ buffers: Array.from({ length: 20_000 }, (_, i) => i % 5) });
  const second = createInspector('tflite', { path: PATH, sizeBytes: many.length });
  peak = 0;
  for (const chunk of chunked(many, 4096)) {
    feed(second, [chunk]);
    peak = Math.max(peak, retainedBytes(second));
  }
  assert.ok(peak <= 1024, `retained up to ${peak} bytes`);
  assert.deepEqual(second.end(), OK);
  expectFailure(inspectAll('tflite', PATH, many.subarray(0, many.length - 100), 4096), 'truncated');
});

test('随机分块不影响结论，write 对任何输入都不抛出', () => {
  const random = prng(5);
  const valid = buildTfliteModel({ buffers: [0, 40, 12], operatorCodes: 4, metadata: 1, metadataBuffer: [3] });
  let failures = 0;
  let passes = 0;
  for (let i = 0; i < 600; i += 1) {
    const data = valid.slice(0, random() < 0.3 ? Math.floor(random() * valid.length) : valid.length);
    // 改动一两个字节：大多落在文件头、根表和各个数组上。
    const edits = i === 0 ? 0 : 1 + Math.floor(random() * 2);
    for (let e = 0; e < edits && data.length > 0; e += 1) {
      data[Math.floor(random() * data.length)] = Math.floor(random() * 256);
    }
    const whole = inspectAll('tflite', PATH, data);
    for (let round = 0; round < 3; round += 1) {
      const inspector = createInspector('tflite', { path: PATH, sizeBytes: data.length });
      feed(inspector, randomChunks(data, random, 6));
      assert.deepEqual(inspector.end(), whole);
    }
    assert.deepEqual(inspectAll('tflite', PATH, data, 1), whole);
    if (whole.ok) passes += 1;
    else failures += 1;
    assert.ok(whole.ok || (whole.code !== undefined && (whole.message ?? '').length > 0));
    assert.equal(whole.suspicious, undefined);
  }
  assert.ok(failures > 100 && passes > 100, `failures=${failures} passes=${passes}`);
});
