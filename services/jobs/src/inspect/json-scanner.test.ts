import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Failure } from './base';
import { JsonDocument, unescapeJsonString, type JsonHandler } from './json-scanner';
import { chunked, concatBytes, prng, randomChunks, utf8 } from './testing';

/** 用扫描器的事件搭出和 JSON.parse 一样的值，用来逐例对照。 */
class TreeBuilder implements JsonHandler {
  root: unknown;
  /** 有数字的原文超过了保留上限，值无从比较。 */
  lossy = false;
  private readonly stack: Array<{ container: unknown[] | Record<string, unknown>; key: string }> = [];

  capture(): number {
    return 1 << 20;
  }

  startObject(): void {
    const object: Record<string, unknown> = {};
    this.add(object);
    this.stack.push({ container: object, key: '' });
  }

  endObject(): void {
    this.stack.pop();
  }

  startArray(): void {
    const array: unknown[] = [];
    this.add(array);
    this.stack.push({ container: array, key: '' });
  }

  endArray(): void {
    this.stack.pop();
  }

  key(raw: Uint8Array | null): void {
    assert.ok(raw !== null);
    this.stack[this.stack.length - 1]!.key = unescapeJsonString(raw);
  }

  string(raw: Uint8Array | null): void {
    assert.ok(raw !== null);
    this.add(unescapeJsonString(raw));
  }

  number(text: string | null): void {
    if (text === null) this.lossy = true;
    this.add(text === null ? null : Number(text));
  }

  literal(value: boolean | null): void {
    this.add(value);
  }

  private add(value: unknown): void {
    const top = this.stack[this.stack.length - 1];
    if (top === undefined) {
      this.root = value;
    } else if (Array.isArray(top.container)) {
      top.container.push(value);
    } else {
      // 和 JSON.parse 一样建自有属性：同名键后者覆盖前者，`__proto__` 也只是普通的键。
      Object.defineProperty(top.container, top.key, { value, enumerable: true, writable: true, configurable: true });
    }
  }
}

type Outcome = { ok: true; value: unknown; lossy: boolean } | { ok: false; code: string; message: string };

function scan(chunks: Iterable<Uint8Array>, allowBom = true): Outcome {
  const builder = new TreeBuilder();
  const document = new JsonDocument(builder, '文件', allowBom);
  try {
    for (const chunk of chunks) document.write(chunk);
    document.end();
  } catch (error) {
    if (!(error instanceof Failure)) throw error;
    return { ok: false, code: error.code, message: error.message };
  }
  return { ok: true, value: builder.root, lossy: builder.lossy };
}

/** 任务书里的做法：整体严格解码为 UTF-8，再交给 JSON.parse。 */
function reference(bytes: Uint8Array): { ok: true; value: unknown } | { ok: false; code: string } {
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return { ok: false, code: 'invalid_encoding' };
  }
  try {
    return { ok: true, value: JSON.parse(text) as unknown };
  } catch {
    return { ok: false, code: 'invalid_structure' };
  }
}

function show(bytes: Uint8Array): string {
  return JSON.stringify(Buffer.from(bytes).toString('latin1'));
}

/** 断言扫描器与 JSON.parse 的结论一致，并且不随分块方式变化。 */
function assertSameAsJsonParse(bytes: Uint8Array, chunks: Uint8Array[]): void {
  const expected = reference(bytes);
  const whole = scan([bytes]);
  const split = scan(chunks);
  assert.deepEqual(split, whole, `分块后结论不同：${show(bytes)}`);
  assert.equal(whole.ok, expected.ok, `是否接受与 JSON.parse 不一致：${show(bytes)}`);
  if (whole.ok && expected.ok) {
    if (!whole.lossy) assert.deepStrictEqual(whole.value, expected.value, `解析出的值不同：${show(bytes)}`);
  } else if (!whole.ok && !expected.ok) {
    assert.equal(whole.code, expected.code, `错误类别不同：${show(bytes)}`);
  }
}

const VALID = [
  '{}', '[]', '""', '0', '-0', 'true', 'false', 'null', ' \t\r\n1 \t\r\n',
  '{"a":1}', '{"a":1,"b":[true,false,null],"c":{"d":"e"}}', '[1,2,3]', '[[[[]]]]', '[{}]', '{"a":{}}',
  '123', '-123', '0.5', '-0.5', '1e5', '1E5', '1e+5', '1e-5', '0e0', '1.25e+10', '123456789012345678901234567890',
  '1e999', '-1e999', '4.9e-324', '0.1e1', '1.0', '[0,-0,0.0]',
  '"a"', '"\\""', '"\\\\"', '"\\/"', '"\\b\\f\\n\\r\\t"', '"\\u0041"', '"\\u00e9"', '"\\uD834\\uDD1E"', '"\\uD800"',
  '"\\udc00"', '"\\u0000"', '"\u007f"', '"é中𝄞"', '"\u2028\u2029"', '"/"', '" "', '"\ufeff"',
  '{"":0}', '{"a":1,"a":2}', '{"__proto__":{"x":1}}', '{"a\\u0062":1}', '{ "a" : 1 , "b" : 2 }', '[ 1 , 2 ]',
  '{"toString":1,"constructor":2}', '{"0":1,"1":2,"-1":3}', '[1,"a",null,true,{"b":[]}]',
];

const INVALID = [
  '', ' ', '\n', '{', '}', '[', ']', '"', ',', ':', '{"a"', '{"a":', '{"a":1', '{"a":1,', '{"a":1,}', '[1,]', '[,1]',
  '[1 2]', '{"a" 1}', '{"a":1 "b":2}', '{a:1}', "{'a':1}", '{"a":1}}', '[1]]', '[1}', '{"a":1]', '{,}', '[,]',
  '{"a"::1}', '{"a":,}', '{1:2}', '{"a":1,,"b":2}', '[1,,2]', '1 2', '{} {}', '[] []', '"a" "b"', 'nulll', 'truefalse',
  '01', '-01', '00', '1.', '.5', '-.5', '1.e5', '1e', '1e+', '1e-', '-', '+1', '--1', '1.2.3', '1e5.5', '0x10', '1_000',
  'Infinity', '-Infinity', 'NaN', 'undefined', 'True', 'NULL', 'tru', 'fals', 'nul', 't', 'f', 'n', 'nulx', 'trux',
  '"abc', '"a\nb"', '"a\tb"', '"\u0000"', '"\u001f"', '"\\x41"', '"\\a"', '"\\u12"', '"\\u12G4"', '"\\u"', '"\\"',
  '"\\u+123"', '\\u0041', "'a'", '`a`', '/* c */ 1', '// c\n1', '1 // c', '[1] x', '\u00a01', '1\u00a0', '\u20281',
  '\ufeff\ufeff1', '[\ufeff]', '\u000b1', '\u000c1', '{"a":1}\u0000', '\u00001', 'é', '[é]', '{"a":é}',
];

test('手写用例：接受与拒绝都和 JSON.parse 一致，逐字节分块也一样', () => {
  for (const text of [...VALID, ...INVALID]) {
    const bytes = utf8(text);
    assertSameAsJsonParse(bytes, chunked(bytes, 1));
  }
  for (const text of VALID) assert.equal(scan([utf8(text)]).ok, true, text);
  for (const text of INVALID) assert.equal(scan([utf8(text)]).ok, false, JSON.stringify(text));
});

test('开头的 BOM：允许时跳过一个，不允许时算语法错误', () => {
  const bom = [0xef, 0xbb, 0xbf];
  for (const text of ['{"a":1}', '[]', '1', ' null ', '', '{', '\ufeff1']) {
    const bytes = concatBytes(bom, utf8(text));
    assertSameAsJsonParse(bytes, chunked(bytes, 1));
    assert.equal(scan([bytes], false).ok, false, text);
  }
  assert.equal(scan([concatBytes(bom, utf8('{"a":1}'))]).ok, true);
  // 只有 BOM 的一部分：既不是合法的 UTF-8，也不是 JSON。
  assert.deepEqual(scan([Uint8Array.of(0xef, 0xbb)]), scan(chunked(Uint8Array.of(0xef, 0xbb), 1)));
  assert.equal((scan([Uint8Array.of(0xef, 0xbb)]) as { code: string }).code, 'invalid_encoding');
});

test('编码错误优先于语法错误，与两者出现的先后和分块方式无关', () => {
  const cases: Uint8Array[] = [
    concatBytes(utf8('{"a":"'), [0xff], utf8('"}')),
    concatBytes(utf8('{"a":1,} '), [0xff]), // 语法错误在前，非法字节在后
    concatBytes([0xff], utf8('{"a":1,}')),
    concatBytes(utf8('["'), [0xc3]), // 结尾是不完整的多字节序列
    concatBytes(utf8('["'), [0xc3, 0x28], utf8('"]')),
    concatBytes(utf8('"'), [0xed, 0xa0, 0x80], utf8('"')), // 代理项
    concatBytes(utf8('"'), [0xc0, 0x80], utf8('"')), // 过长编码
    concatBytes(utf8('"'), [0xf4, 0x90, 0x80, 0x80], utf8('"')), // 超过 U+10FFFF
    concatBytes(utf8('[1,2'), [0x80], utf8(']')),
  ];
  for (const bytes of cases) {
    assertSameAsJsonParse(bytes, chunked(bytes, 1));
    assertSameAsJsonParse(bytes, chunked(bytes, 2));
    assert.equal((scan([bytes]) as { code: string }).code, 'invalid_encoding');
  }
});

// 随机生成：先造一个值，再用随机的空白和转义写法序列化。
function randomValue(random: () => number, depth: number): unknown {
  const roll = random();
  if (depth > 0 && roll < 0.2) {
    return Array.from({ length: Math.floor(random() * 4) }, () => randomValue(random, depth - 1));
  }
  if (depth > 0 && roll < 0.4) {
    const object: Record<string, unknown> = {};
    const count = Math.floor(random() * 4);
    for (let i = 0; i < count; i += 1) object[randomString(random)] = randomValue(random, depth - 1);
    return object;
  }
  if (roll < 0.55) return randomString(random);
  if (roll < 0.8) return randomNumber(random);
  return [true, false, null][Math.floor(random() * 3)];
}

const STRING_ATOMS = ['a', 'b', 'key', ' ', '"', '\\', '/', '\n', '\t', '\u0001', 'é', '中', '𝄞', '\ud800', '0', '{', ']', ','];

function randomString(random: () => number): string {
  let out = '';
  const length = Math.floor(random() * 5);
  for (let i = 0; i < length; i += 1) out += STRING_ATOMS[Math.floor(random() * STRING_ATOMS.length)];
  return out;
}

function randomNumber(random: () => number): number {
  const kind = Math.floor(random() * 5);
  if (kind === 0) return Math.floor(random() * 10);
  if (kind === 1) return -Math.floor(random() * 100000);
  if (kind === 2) return random() * 1000;
  if (kind === 3) return (random() - 0.5) * 1e30;
  return random() * 1e-10;
}

function randomSpace(random: () => number): string {
  return random() < 0.7 ? '' : [' ', '\n', '\t', '\r', '  '][Math.floor(random() * 5)]!;
}

function writeString(text: string, random: () => number): string {
  let out = '"';
  for (const unit of text.split('')) {
    const code = unit.charCodeAt(0);
    const mustEscape = code < 0x20 || unit === '"' || unit === '\\' || (code >= 0xd800 && code <= 0xdfff);
    if (mustEscape || random() < 0.1) {
      const short = { '"': '\\"', '\\': '\\\\', '/': '\\/', '\n': '\\n', '\t': '\\t' }[unit];
      const hex = code.toString(16).padStart(4, '0');
      out += short !== undefined && random() < 0.6 ? short : `\\u${random() < 0.5 ? hex : hex.toUpperCase()}`;
    } else {
      out += unit;
    }
  }
  return `${out}"`;
}

function writeValue(value: unknown, random: () => number): string {
  const space = (): string => randomSpace(random);
  if (typeof value === 'string') return writeString(value, random);
  if (Array.isArray(value)) {
    return `[${space()}${value.map((item) => `${writeValue(item, random)}${space()}`).join(`,${space()}`)}]`;
  }
  if (value !== null && typeof value === 'object') {
    const members = Object.entries(value).map(
      ([key, item]) => `${writeString(key, random)}${space()}:${space()}${writeValue(item, random)}${space()}`,
    );
    return `{${space()}${members.join(`,${space()}`)}}`;
  }
  return JSON.stringify(value);
}

test('随机生成的合法文档：解析出的值与 JSON.parse 相同', () => {
  const random = prng(20261208);
  for (let i = 0; i < 3000; i += 1) {
    const value = randomValue(random, 4);
    const text = `${randomSpace(random)}${writeValue(value, random)}${randomSpace(random)}`;
    // 字符串里可能有未配对的代理项，它们只以 \u 转义的形式出现，所以文本本身可以正常编码。
    const bytes = utf8(text);
    assert.equal(reference(bytes).ok, true, text);
    assertSameAsJsonParse(bytes, randomChunks(bytes, random, 9));
  }
});

test('随机变异的文档：是否接受、错误类别都与 JSON.parse 相同', () => {
  const random = prng(977);
  const alphabet = utf8('{}[]",:\\/ \t\n-+.eE0123456789tfnaulrsu');
  const mutate = (bytes: Uint8Array): Uint8Array => {
    const out = Array.from(bytes);
    const edits = 1 + Math.floor(random() * 3);
    for (let i = 0; i < edits; i += 1) {
      const at = Math.floor(random() * (out.length + 1));
      const byte = random() < 0.85 ? alphabet[Math.floor(random() * alphabet.length)]! : Math.floor(random() * 256);
      const kind = random();
      if (kind < 0.4) out.splice(at, 1, byte);
      else if (kind < 0.7) out.splice(at, 0, byte);
      else out.splice(at, 1);
    }
    return Uint8Array.from(out);
  };

  let accepted = 0;
  let rejected = 0;
  for (let i = 0; i < 8000; i += 1) {
    const base = utf8(writeValue(randomValue(random, 3), random));
    const bytes = mutate(base);
    assertSameAsJsonParse(bytes, randomChunks(bytes, random, 7));
    if (reference(bytes).ok) accepted += 1;
    else rejected += 1;
  }
  // 两种结果都要有足够的样本，否则对照没有意义。
  assert.ok(accepted > 500 && rejected > 2000, `accepted=${accepted} rejected=${rejected}`);
});

test('保留上限：超过的键和字符串给 null，没超过的给原文', () => {
  const seen: Array<[string, string | null]> = [];
  const handler: JsonHandler = {
    capture: (isKey) => (isKey ? 4 : 6),
    startObject: () => undefined,
    endObject: () => undefined,
    startArray: () => undefined,
    endArray: () => undefined,
    key: (raw) => seen.push(['key', raw === null ? null : unescapeJsonString(raw)]),
    string: (raw) => seen.push(['string', raw === null ? null : unescapeJsonString(raw)]),
    number: (text) => seen.push(['number', text]),
    literal: (value) => seen.push(['literal', String(value)]),
  };
  const text = '{"abcd":"123456","abcde":"1234567","k":"\\u0041","n":12345678901234567890123456789012,"m":123456789012345678901234567890123,"t":true}';
  for (const size of [1, 3, text.length]) {
    seen.length = 0;
    const document = new JsonDocument(handler, '文件', false);
    for (const chunk of chunked(utf8(text), size)) document.write(chunk);
    document.end();
    assert.deepEqual(seen, [
      ['key', 'abcd'], ['string', '123456'],
      ['key', null], ['string', null],
      ['key', 'k'], ['string', 'A'], // 上限按原文算：A 占 6 字节
      ['key', 'n'], ['number', '12345678901234567890123456789012'],
      ['key', 'm'], ['number', null],
      ['key', 't'], ['literal', 'true'],
    ]);
  }
});

test('深层嵌套只占每层 1 位的内存', () => {
  const depth = 400_000;
  const builder: JsonHandler = {
    capture: () => 0,
    startObject: () => undefined,
    endObject: () => undefined,
    startArray: () => undefined,
    endArray: () => undefined,
    key: () => undefined,
    string: () => undefined,
    number: () => undefined,
    literal: () => undefined,
  };
  const document = new JsonDocument(builder, '文件', false);
  const open = new Uint8Array(65536).fill(0x5b);
  const close = new Uint8Array(65536).fill(0x5d);
  for (let left = depth; left > 0; left -= open.length) document.write(open.subarray(0, Math.min(left, open.length)));
  assert.ok(document.retained() <= depth / 8 + 65536, `retained ${document.retained()}`);
  assert.ok(document.retained() >= depth / 8);
  for (let left = depth; left > 0; left -= close.length) document.write(close.subarray(0, Math.min(left, close.length)));
  document.end();
});

test('报错的位置按整份内容计，与分块方式无关', () => {
  const bytes = utf8('{"a": [1, 2, x]}');
  const whole = scan([bytes]);
  assert.equal(whole.ok, false);
  assert.match((whole as { message: string }).message, /第 14 个字节/);
  for (const size of [1, 2, 5]) assert.deepEqual(scan(chunked(bytes, size)), whole);
});
