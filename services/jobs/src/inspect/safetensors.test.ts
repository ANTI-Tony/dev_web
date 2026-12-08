import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createInspector } from './index';
import {
  buildSafetensors,
  chunked,
  concatBytes,
  feed,
  inspectAll,
  inspectConsistently,
  packSafetensors,
  patternBytes,
  prng,
  randomChunks,
  retainedBytes,
  u64le,
  utf8,
} from './testing';
import type { InspectionResult } from './types';

const PATH = 'model.safetensors';

/** 一条张量条目的 JSON 文本。 */
function entry(dtype: string, shape: string, begin: number | string, end: number | string, extra = ''): string {
  return `{"dtype":"${dtype}","shape":${shape},"data_offsets":[${begin},${end}]${extra}}`;
}

function inspectHeader(header: string, dataBytes: number): InspectionResult {
  return inspectConsistently('safetensors', PATH, packSafetensors(header, patternBytes(dataBytes)));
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

function headerLength(data: Uint8Array): number {
  return Number(new DataView(data.buffer, data.byteOffset, 8).getBigUint64(0, true));
}

test('有效的 SafeTensors：给出张量数、参数量、头部大小和 dtype，结论与分块方式无关', () => {
  const data = buildSafetensors(
    [
      { name: 'embed.weight', dtype: 'F32', shape: [2, 3] },
      { name: 'step', dtype: 'I64', shape: [] },
      { name: 'empty', dtype: 'U8', shape: [0] },
      { name: 'mask', dtype: 'BOOL', shape: [5] },
      { name: 'half', dtype: 'F16', shape: [2, 2] },
      { name: 'brain', dtype: 'BF16', shape: [1] },
    ],
    { format: 'pt', note: '备注' },
  );
  assert.deepEqual(inspectConsistently('safetensors', PATH, data), {
    ok: true,
    details: {
      tensorCount: 6,
      parameterCount: 17,
      headerBytes: headerLength(data),
      dtypes: 'BF16,BOOL,F16,F32,I64,U8',
      format: 'pt',
    },
    references: [],
  });
  assert.equal(headerLength(data) % 8, 0);
});

test('没有张量的文件也有效；没有 format 时不上报', () => {
  assert.deepEqual(inspectHeader('{}', 0).details, { tensorCount: 0, parameterCount: 0, headerBytes: 8, dtypes: '' });
  assert.deepEqual(inspectHeader('{"__metadata__":{"k":"v"}}', 0).details, {
    tensorCount: 0,
    parameterCount: 0,
    headerBytes: 32,
    dtypes: '',
  });
  // 头部不补齐（长度不是 8 的倍数）也可以。
  const tight = concatBytes(u64le(2), utf8('{}'));
  assert.equal(inspectConsistently('safetensors', PATH, tight).ok, true);
});

test('已知 dtype 的数据长度必须等于元素个数乘以元素大小', () => {
  const sizes: Record<string, number> = {
    BOOL: 1, U8: 1, I8: 1, I16: 2, U16: 2, F16: 2, BF16: 2, I32: 4, U32: 4, F32: 4, I64: 8, U64: 8, F64: 8,
  };
  for (const [dtype, width] of Object.entries(sizes)) {
    const bytes = 6 * width;
    assert.equal(inspectHeader(`{"t":${entry(dtype, '[2,3]', 0, bytes)}}`, bytes).ok, true, dtype);
    expectFailure(inspectHeader(`{"t":${entry(dtype, '[2,3]', 0, bytes - 1)}}`, bytes - 1), 'invalid_structure', /数据长度/);
    expectFailure(inspectHeader(`{"t":${entry(dtype, '[2,3]', 0, bytes + 1)}}`, bytes + 1), 'invalid_structure', /数据长度/);
  }
  // 标量有 1 个元素；含 0 的 shape 没有元素。
  assert.equal(inspectHeader(`{"t":${entry('F32', '[]', 0, 4)}}`, 4).details.parameterCount, 1);
  assert.equal(inspectHeader(`{"t":${entry('F32', '[3,0,2]', 0, 0)}}`, 0).details.parameterCount, 0);
  expectFailure(inspectHeader(`{"t":${entry('F32', '[3,0,2]', 0, 4)}}`, 4), 'invalid_structure', /数据长度/);
});

test('不认识的 dtype 放行但不核对长度，写法不像类型名的无效', () => {
  const result = inspectHeader(`{"a":${entry('F8_E4M3', '[4]', 0, 4)},"b":${entry('C64', '[1]', 4, 12)}}`, 12);
  assert.equal(result.ok, true);
  assert.equal(result.details.dtypes, 'C64,F8_E4M3');
  assert.equal(result.details.parameterCount, 5);

  for (const dtype of ['', 'F 32', '1F', 'F32;', 'x'.repeat(40), '浮点']) {
    expectFailure(inspectHeader(`{"a":${entry(dtype, '[4]', 0, 4)}}`, 4), 'invalid_structure', /dtype/);
  }
  expectFailure(inspectHeader('{"a":{"dtype":7,"shape":[4],"data_offsets":[0,4]}}', 4), 'invalid_structure', /dtype/);
});

test('数据区间可以乱序，但必须从头到尾恰好铺满数据区', () => {
  // 头部里的顺序与偏移顺序不同；空张量可以和别的张量共用偏移。
  const header = `{"b":${entry('U8', '[4]', 4, 8)},"z1":${entry('F32', '[0]', 0, 0)},"a":${entry('U8', '[4]', 0, 4)},"z2":${entry('F32', '[2,0]', 4, 4)},"z3":${entry('I8', '[0]', 8, 8)}}`;
  assert.equal(inspectHeader(header, 8).details.tensorCount, 5);

  const two = (aBegin: number, aEnd: number, bBegin: number, bEnd: number): string =>
    `{"a":${entry('U8', `[${aEnd - aBegin}]`, aBegin, aEnd)},"b":${entry('U8', `[${bEnd - bBegin}]`, bBegin, bEnd)}}`;
  expectFailure(inspectHeader(two(0, 4, 2, 6), 6), 'invalid_structure', /重叠/);
  expectFailure(inspectHeader(two(0, 4, 0, 4), 4), 'invalid_structure', /重叠/);
  expectFailure(inspectHeader(two(2, 6, 0, 4), 6), 'invalid_structure', /重叠/);
  expectFailure(inspectHeader(two(0, 4, 6, 10), 10), 'invalid_structure', /空洞/);
  expectFailure(inspectHeader(two(2, 4, 4, 8), 8), 'invalid_structure', /空洞/);
  expectFailure(inspectHeader(two(0, 4, 4, 8), 12), 'invalid_structure', /多出 4 字节/);
  expectFailure(inspectHeader('{}', 4), 'invalid_structure', /多出 4 字节/);
  // 空张量落在别的张量中间，也算重叠（官方实现同样拒绝）。
  expectFailure(inspectHeader(`{"a":${entry('U8', '[4]', 0, 4)},"z":${entry('U8', '[0]', 2, 2)}}`, 4), 'invalid_structure', /重叠/);
});

test('数据区间的写法不对或超出数据区', () => {
  expectFailure(inspectHeader(`{"a":${entry('U8', '[0]', 4, 0)}}`, 4), 'invalid_structure', /起点大于终点/);
  expectFailure(inspectHeader(`{"a":${entry('U8', '[4]', -4, 0)}}`, 4), 'invalid_structure', /data_offsets/);
  expectFailure(inspectHeader(`{"a":${entry('U8', '[4]', 0, '4.0')}}`, 4), 'invalid_structure', /data_offsets/);
  expectFailure(inspectHeader(`{"a":${entry('U8', '[4]', 0, '4e0')}}`, 4), 'invalid_structure', /data_offsets/);
  expectFailure(inspectHeader(`{"a":${entry('U8', '[4]', 0, '"4"')}}`, 4), 'invalid_structure', /data_offsets/);
  expectFailure(inspectHeader(`{"a":${entry('U8', '[4]', 0, '9007199254740992')}}`, 4), 'invalid_structure', /data_offsets/);
  expectFailure(inspectHeader('{"a":{"dtype":"U8","shape":[4],"data_offsets":[0,4,4]}}', 4), 'invalid_structure', /两个整数/);
  expectFailure(inspectHeader('{"a":{"dtype":"U8","shape":[4],"data_offsets":[0]}}', 4), 'invalid_structure', /两个整数/);
  expectFailure(inspectHeader('{"a":{"dtype":"U8","shape":[4],"data_offsets":{"0":4}}}', 4), 'invalid_structure', /data_offsets/);

  // 头部完整、数据不够：文件在数据区被截断了。
  expectFailure(inspectHeader(`{"a":${entry('U8', '[4]', 0, 4)}}`, 2), 'truncated', /文件不完整/);
});

test('shape 只能是非负整数的数组', () => {
  for (const shape of ['[-1]', '[4.0]', '[4e0]', '["4"]', '[[4]]', '[null]', '[true]', '"4"', '4', 'null', '{}']) {
    expectFailure(inspectHeader(`{"a":${entry('U8', shape, 0, 4)}}`, 4), 'invalid_structure', /shape/);
  }
  // 元素个数超出 64 位：和官方实现一样按顺序连乘，乘到 0 之前就溢出也不行。
  const huge = '4294967296';
  expectFailure(inspectHeader(`{"a":${entry('U8', `[${huge},${huge},${huge}]`, 0, 4)}}`, 4), 'invalid_structure', /元素个数/);
  expectFailure(inspectHeader(`{"a":${entry('U8', `[${huge},${huge},0]`, 0, 0)}}`, 0), 'invalid_structure', /元素个数/);
  assert.equal(inspectHeader(`{"a":${entry('U8', `[0,${huge},${huge}]`, 0, 0)}}`, 0).ok, true);
  // 超过 2^53 但没到 2^64：长度必然对不上。
  expectFailure(inspectHeader(`{"a":${entry('U8', `[${huge},2097152]`, 0, 4)}}`, 4), 'invalid_structure', /数据长度/);
});

test('条目必须是带 dtype、shape、data_offsets 的对象，同名的键不允许重复', () => {
  expectFailure(inspectHeader('{"a":{"dtype":"U8","data_offsets":[0,4]}}', 4), 'invalid_structure', /缺少/);
  expectFailure(inspectHeader('{"a":{"shape":[4],"data_offsets":[0,4]}}', 4), 'invalid_structure', /缺少/);
  expectFailure(inspectHeader('{"a":{"dtype":"U8","shape":[4]}}', 4), 'invalid_structure', /缺少/);
  expectFailure(inspectHeader('{"a":{}}', 0), 'invalid_structure', /缺少/);
  for (const value of ['[1,2]', '5', '"x"', 'null', 'true']) {
    expectFailure(inspectHeader(`{"a":${value}}`, 0), 'invalid_structure', /条目必须是一个对象/);
  }

  const one = entry('U8', '[4]', 0, 4);
  expectFailure(inspectHeader(`{"a":${one},"a":${one}}`, 4), 'invalid_structure', /张量「a」出现了不止一次/);
  expectFailure(inspectHeader(`{"a":${one},"\\u0061":${entry('U8', '[4]', 4, 8)}}`, 8), 'invalid_structure', /不止一次/);
  expectFailure(
    inspectHeader('{"a":{"dtype":"F32","dtype":"U8","shape":[4],"data_offsets":[0,4]}}', 4),
    'invalid_structure',
    /dtype 出现了不止一次/,
  );
  expectFailure(
    inspectHeader('{"a":{"dtype":"U8","shape":[1],"shape":[4],"data_offsets":[0,4]}}', 4),
    'invalid_structure',
    /shape 出现了不止一次/,
  );

  // 条目里多出来的键不管它的值是什么；键名写成转义也认得。
  const extra = entry('U8', '[4]', 0, 4, ',"note":{"x":[1,{"y":null}],"z":"s"},"flag":true,"n":1.5e3,"s":"t","l":[[]]');
  assert.equal(inspectHeader(`{"a":${extra}}`, 4).ok, true);
  assert.equal(inspectHeader('{"a":{"\\u0064type":"U8","shape":[4],"data_offsets":[0,4]}}', 4).ok, true);
  // 空名字、带各种字符的名字都可以。
  assert.equal(inspectHeader(`{"":${one}}`, 4).ok, true);
  assert.equal(inspectHeader(`{"层.0/权重 \\"w\\" \\ud83d\\ude00":${one}}`, 4).ok, true);
});

test('__metadata__ 必须是字符串到字符串的对象', () => {
  const one = `"a":${entry('U8', '[4]', 0, 4)}`;
  assert.equal(inspectHeader(`{"__metadata__":{"format":"pt","x":""},${one}}`, 4).details.format, 'pt');
  assert.equal(inspectHeader(`{${one},"__metadata__":{"format":"mlx"}}`, 4).details.format, 'mlx');
  assert.equal(inspectHeader(`{"__metadata__":null,${one}}`, 4).ok, true);
  assert.equal(inspectHeader(`{"__metadata__":{},${one}}`, 4).ok, true);
  // __metadata__ 不算张量。
  assert.equal(inspectHeader(`{"__metadata__":{"a":"b"},${one}}`, 4).details.tensorCount, 1);

  expectFailure(inspectHeader(`{"__metadata__":{"n":1},${one}}`, 4), 'invalid_structure', /每个值都必须是字符串/);
  expectFailure(inspectHeader(`{"__metadata__":{"n":{"x":"y"}},${one}}`, 4), 'invalid_structure', /每个值都必须是字符串/);
  expectFailure(inspectHeader(`{"__metadata__":{"n":null},${one}}`, 4), 'invalid_structure', /每个值都必须是字符串/);
  expectFailure(inspectHeader(`{"__metadata__":["x"],${one}}`, 4), 'invalid_structure', /__metadata__ 必须是一个对象/);
  expectFailure(inspectHeader(`{"__metadata__":"x",${one}}`, 4), 'invalid_structure', /__metadata__ 必须是一个对象/);
  expectFailure(
    inspectHeader(`{"__metadata__":{"a":"1"},"__metadata__":{"b":"2"},${one}}`, 4),
    'invalid_structure',
    /__metadata__ 出现了不止一次/,
  );

  // format 是给人看的：去掉控制字符和不成对的代理项，限制长度。
  const odd = inspectHeader(`{"__metadata__":{"format":"p\\u0000t\\ud800 ${'长'.repeat(300)}"},${one}}`, 4);
  assert.equal(odd.ok, true);
  const format = String(odd.details.format);
  assert.ok(format.startsWith('pt� 长'), format);
  assert.equal(Array.from(format).length, 121);
  assert.ok(Buffer.byteLength(JSON.stringify(odd.details)) < 1024);
});

test('头部必须是以 { 开头的合法 JSON 对象', () => {
  const one = `"a":${entry('U8', '[4]', 0, 4)}`;
  // 结尾可以用空白补齐。
  assert.equal(inspectHeader(`{${one}}\n\t  \r\n`, 4).ok, true);

  expectFailure(inspectHeader(` {${one}}`, 4), 'invalid_structure', /以 \{ 开头/);
  expectFailure(inspectHeader('[]', 0), 'invalid_structure', /以 \{ 开头/);
  expectFailure(inspectHeader('"{}"', 0), 'invalid_structure', /以 \{ 开头/);
  expectFailure(inspectHeader(`{${one},}`, 4), 'invalid_structure', /不是合法的 JSON/);
  expectFailure(inspectHeader(`{${one}} x`, 4), 'invalid_structure', /不是合法的 JSON/);
  expectFailure(inspectHeader(`{${one}`, 4), 'invalid_structure', /不是完整的 JSON/);
  expectFailure(inspectHeader(`{${one}}{}`, 4), 'invalid_structure', /不是合法的 JSON/);
  expectFailure(inspectHeader(`{'a':1}`, 0), 'invalid_structure', /不是合法的 JSON/);

  // 用 NUL 补齐（有的旧工具这样做）不是合法的 JSON。
  const nulPadded = concatBytes(u64le(8), utf8('{}'), new Uint8Array(6));
  expectFailure(inspectConsistently('safetensors', PATH, nulPadded), 'invalid_structure', /不是合法的 JSON/);
  // BOM 在 { 之前。
  const bom = concatBytes(u64le(8), [0xef, 0xbb, 0xbf], utf8('{}   '));
  expectFailure(inspectConsistently('safetensors', PATH, bom), 'invalid_structure', /以 \{ 开头/);
});

test('头部不是合法的 UTF-8 时报 invalid_encoding', () => {
  const tail = `":${entry('U8', '[4]', 0, 4)}}`;
  for (const bad of [[0xff], [0xc3], [0xed, 0xa0, 0x80], [0xc0, 0x80], [0xf4, 0x90, 0x80, 0x80]]) {
    const header = concatBytes(utf8('{"名字'), bad, utf8(tail));
    const data = concatBytes(u64le(header.length), header, patternBytes(4));
    expectFailure(inspectConsistently('safetensors', PATH, data), 'invalid_encoding', /UTF-8/);
  }
  // 编码错误出现在语法错误之后，也报编码错误：结论不取决于先扫到哪一个。
  const both = concatBytes(utf8('{"a":1,} '), [0xff, 0x20]);
  expectFailure(
    inspectConsistently('safetensors', PATH, concatBytes(u64le(both.length), both)),
    'invalid_encoding',
  );
});

test('头部长度不合理时无效', () => {
  const withLength = (length: number | bigint, rest: Uint8Array): InspectionResult =>
    inspectConsistently('safetensors', PATH, concatBytes(u64le(length), rest));

  expectFailure(withLength(0, new Uint8Array(0)), 'invalid_structure', /头部长度过小/);
  expectFailure(withLength(1, utf8('{')), 'invalid_structure', /头部长度过小/);
  expectFailure(withLength(100 * 1024 * 1024 + 1, utf8('{}')), 'invalid_structure', /上限（100 MiB）/);
  expectFailure(withLength(2n ** 53n, utf8('{}')), 'invalid_structure', /上限/);
  expectFailure(withLength(2n ** 64n - 1n, utf8('{}')), 'invalid_structure', /上限/);
  expectFailure(withLength(64, utf8('{}')), 'invalid_structure', /超出了文件大小/);
  // 正好 100 MiB 的长度本身可以，这里只是文件没那么大。
  expectFailure(withLength(100 * 1024 * 1024, utf8('{}')), 'invalid_structure', /超出了文件大小/);
});

test('任何位置被截断的文件都不通过', () => {
  const data = buildSafetensors(
    [
      { name: 'a', dtype: 'F32', shape: [4] },
      { name: 'b', dtype: 'U8', shape: [10] },
    ],
    { format: 'pt' },
  );
  const dataStart = 8 + headerLength(data);
  assert.equal(data.length, dataStart + 26);
  for (let cut = 0; cut < data.length; cut += 1) {
    const result = inspectConsistently('safetensors', PATH, data.subarray(0, cut));
    // 不足 8 字节读不到长度；截在头部里是头部超出文件；截在数据区是数据不够。
    const expected = cut < 8 || cut >= dataStart ? 'truncated' : 'invalid_structure';
    expectFailure(result, expected);
  }
});

test('收到的字节数和声明的大小不一致', () => {
  const data = buildSafetensors([{ name: 'w', dtype: 'F32', shape: [8] }]);
  for (const cut of [0, 5, 8, 20, data.length - 1]) {
    // 声明的是完整大小，所以头部和偏移都对得上，只是内容没给够。
    const result = inspectConsistently('safetensors', PATH, data.subarray(0, cut), data.length);
    expectFailure(result, 'truncated', new RegExp(`声明 ${data.length} 字节，实际只收到 ${cut} 字节`));
  }
  const long = inspectConsistently('safetensors', PATH, concatBytes(data, [1, 2, 3]), data.length);
  expectFailure(long, 'invalid_structure', new RegExp(`声明 ${data.length} 字节，实际收到 ${data.length + 3} 字节`));
});

test('有效文件的开头碰巧像别的格式时，不算可疑内容', () => {
  // 头部长度按小端写在最前面：640 是 80 02（像 pickle），35615 是 1F 8B（像 gzip），
  // 23117 是 MZ，8483 是 #!，6838850 是 BZh。
  for (const length of [640, 896, 1152, 1408, 35615, 23117, 8483, 6838850]) {
    const json = `{"w":${entry('F32', '[2]', 0, 8)}}`;
    const data = concatBytes(u64le(length), utf8(json.padEnd(length, ' ')), patternBytes(8));
    const result = inspectAll('safetensors', PATH, data, 65536);
    assert.equal(result.ok, true, `头部长度 ${length}`);
    assert.equal(result.suspicious, undefined);
    assert.equal(result.details.headerBytes, length);

    // 同样的开头，头部是合法 JSON 但偏移不对：是损坏的 SafeTensors，不是伪装。
    const wrong = `{"w":${entry('F32', '[2]', 0, 4)}}`;
    const corrupt = concatBytes(u64le(length), utf8(wrong.padEnd(length, ' ')), patternBytes(8));
    expectFailure(inspectAll('safetensors', PATH, corrupt, 65536), 'invalid_structure', /数据长度/);
  }
});

test('数据区很大时不占内存；头部的张量再多，留下的也只是名字和区间', () => {
  // 3 MB 的数据区。
  const big = buildSafetensors([
    { name: 'a', dtype: 'F32', shape: [512, 1024] },
    { name: 'b', dtype: 'U8', shape: [1_000_000] },
  ]);
  assert.ok(big.length > 3_000_000);
  const inspector = createInspector('safetensors', { path: PATH, sizeBytes: big.length });
  let peak = 0;
  for (const chunk of chunked(big, 64 * 1024)) {
    feed(inspector, [chunk]);
    peak = Math.max(peak, retainedBytes(inspector));
  }
  assert.ok(peak <= 4096, `retained up to ${peak} bytes`);
  assert.equal(inspector.end().details.parameterCount, 512 * 1024 + 1_000_000);

  // 两万个张量、约 1.7 MB 的头部：查重和核对是否铺满要用到名字和区间（每个张量 16 字节），其余都不留。
  const tensors = Array.from({ length: 20_000 }, (_, i) => ({ name: `model.layers.${i}.weight`, dtype: 'U8', shape: [1] }));
  const many = buildSafetensors(tensors);
  const header = headerLength(many);
  assert.ok(header > 1_500_000);
  const nameChars = tensors.reduce((sum, tensor) => sum + tensor.name.length, 0);
  const second = createInspector('safetensors', { path: PATH, sizeBytes: many.length });
  peak = 0;
  for (const chunk of chunked(many, 4096)) {
    feed(second, [chunk]);
    peak = Math.max(peak, retainedBytes(second));
  }
  assert.ok(peak <= nameChars + 16 * tensors.length + 4096, `retained up to ${peak} of ${header} header bytes`);
  const result = second.end();
  assert.equal(result.details.tensorCount, 20_000);
  assert.equal(result.details.parameterCount, 20_000);
  // 头部读完之后这些也不再留着。
  assert.ok(retainedBytes(second) <= 1024);
});

test('随机分块不影响结论，write 对任何输入都不抛出', () => {
  const random = prng(7);
  const valid = buildSafetensors(
    [
      { name: 'a.weight', dtype: 'F32', shape: [2, 2] },
      { name: 'a.bias', dtype: 'I16', shape: [3] },
    ],
    { format: 'pt' },
  );
  const alphabet = utf8('{}[]",:\\0123456789 abtdF');
  const cases: Uint8Array[] = [valid];
  for (let i = 0; i < 400; i += 1) {
    const mutated = valid.slice(0, random() < 0.15 ? Math.floor(random() * valid.length) : valid.length);
    const edits = 1 + Math.floor(random() * 2);
    for (let e = 0; e < edits && mutated.length > 0; e += 1) {
      const at = Math.floor(random() * mutated.length);
      mutated[at] = random() < 0.7 ? alphabet[Math.floor(random() * alphabet.length)]! : Math.floor(random() * 256);
    }
    cases.push(mutated);
  }
  let failures = 0;
  for (const data of cases) {
    const whole = inspectAll('safetensors', PATH, data);
    for (let round = 0; round < 3; round += 1) {
      const inspector = createInspector('safetensors', { path: PATH, sizeBytes: data.length });
      feed(inspector, randomChunks(data, random, 24));
      assert.deepEqual(inspector.end(), whole);
    }
    if (!whole.ok) {
      failures += 1;
      assert.ok(whole.code !== undefined && whole.message !== undefined && whole.message.length > 0);
      assert.deepEqual(whole.details, {});
    }
  }
  assert.ok(failures > 100 && failures < cases.length, `failures=${failures}`);
});
