import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildCsp, originOf, parseImageHosts, type CspInput } from './csp';

// 与 proxy.ts 生成的形式相同：UUID 的 base64。
const NONCE = Buffer.from('0193a1b2-0000-7000-8000-000000000001').toString('base64');

function input(overrides: Partial<CspInput> = {}): CspInput {
  return { nonce: NONCE, dev: false, secure: true, storageOrigins: [], imageHosts: [], ...overrides };
}

/** 把响应头拆成「指令 → 取值」；同一个指令出现两次算错（浏览器只认第一次，后面的会被悄悄忽略）。 */
function parse(csp: string): Map<string, string[]> {
  const directives = new Map<string, string[]>();
  for (const part of csp.split(';')) {
    const [name, ...values] = part.trim().split(/\s+/);
    if (!name) continue;
    assert.ok(!directives.has(name), `指令 ${name} 重复出现`);
    directives.set(name, values);
  }
  return directives;
}

const tokens = (csp: string): string[] => [...parse(csp).values()].flat();

test('生产环境：指令齐全，脚本只认本次请求的随机数', () => {
  const directives = parse(buildCsp(input()));
  assert.deepEqual(
    [...directives.keys()],
    [
      'default-src',
      'script-src',
      'style-src',
      'img-src',
      'font-src',
      'connect-src',
      'worker-src',
      'manifest-src',
      'media-src',
      'object-src',
      'frame-src',
      'frame-ancestors',
      'base-uri',
      'form-action',
      'upgrade-insecure-requests',
    ],
  );
  assert.deepEqual(directives.get('default-src'), ["'self'"]);
  assert.deepEqual(directives.get('script-src'), ["'self'", `'nonce-${NONCE}'`, "'strict-dynamic'"]);
  assert.deepEqual(directives.get('style-src'), ["'self'", `'nonce-${NONCE}'`]);
  assert.deepEqual(directives.get('img-src'), ["'self'", 'data:', 'blob:']);
  assert.deepEqual(directives.get('font-src'), ["'self'"]);
  assert.deepEqual(directives.get('connect-src'), ["'self'"]);
  assert.deepEqual(directives.get('worker-src'), ["'self'", 'blob:']);
  // 不能嵌入插件和框架，也不能被别的站点嵌入；<base> 和表单提交都只能指向站内。
  for (const name of ['media-src', 'object-src', 'frame-src', 'frame-ancestors']) {
    assert.deepEqual(directives.get(name), ["'none'"], name);
  }
  assert.deepEqual(directives.get('base-uri'), ["'self'"]);
  assert.deepEqual(directives.get('form-action'), ["'self'"]);
  assert.deepEqual(directives.get('upgrade-insecure-requests'), []);
});

test('生产环境不出现 unsafe-inline、unsafe-eval、通配符和整类协议', () => {
  const csp = buildCsp(
    input({
      storageOrigins: ['https://abc123.r2.cloudflarestorage.com'],
      imageHosts: ['img.example.com', '*.cdn.example.net'],
    }),
  );
  const all = tokens(csp);
  for (const forbidden of ["'unsafe-inline'", "'unsafe-eval'", "'unsafe-hashes'", '*', 'http:', 'https:', 'ws:', 'wss:']) {
    assert.ok(!all.includes(forbidden), `生产环境的策略里不应出现 ${forbidden}`);
  }
  // data: 和 blob: 只给图片（以及 blob: 给上传时计算摘要的 worker），脚本和样式里没有。
  const directives = parse(csp);
  for (const name of ['default-src', 'script-src', 'style-src', 'connect-src', 'font-src']) {
    const values = directives.get(name) ?? [];
    assert.ok(!values.includes('data:') && !values.includes('blob:'), `${name} 不应放行 data: 或 blob:`);
  }
});

test('开发模式才放宽：还原错误堆栈要 eval，开发工具要行内样式和热更新连接', () => {
  const directives = parse(buildCsp(input({ dev: true, secure: false })));
  assert.deepEqual(directives.get('script-src'), ["'self'", `'nonce-${NONCE}'`, "'strict-dynamic'", "'unsafe-eval'"]);
  // 带随机数时浏览器会忽略 unsafe-inline，所以开发模式的样式指令不带随机数。
  assert.deepEqual(directives.get('style-src'), ["'self'", "'unsafe-inline'"]);
  assert.deepEqual(directives.get('connect-src'), ["'self'", 'ws:', 'wss:']);
  // 其余限制在开发模式下照旧。
  assert.deepEqual(directives.get('object-src'), ["'none'"]);
  assert.deepEqual(directives.get('frame-ancestors'), ["'none'"]);
  assert.deepEqual(directives.get('base-uri'), ["'self'"]);
});

test('只有 HTTPS 站点才要求升级不安全请求（本地 HTTP 环境加了会连不上本地对象存储）', () => {
  const secure = parse(buildCsp(input({ secure: true })));
  const plain = parse(buildCsp(input({ secure: false })));
  assert.ok(secure.has('upgrade-insecure-requests'), 'HTTPS 下应当带 upgrade-insecure-requests');
  assert.ok(!plain.has('upgrade-insecure-requests'), 'HTTP 下不应带 upgrade-insecure-requests');
  assert.equal(plain.size, secure.size - 1, '除此之外两种情况的指令相同');
});

test('connect-src 只多出配置的对象存储来源，重复的只写一次', () => {
  const directives = parse(
    buildCsp(
      input({
        storageOrigins: ['https://abc123.r2.cloudflarestorage.com', 'https://abc123.r2.cloudflarestorage.com', 'http://127.0.0.1:9100'],
      }),
    ),
  );
  assert.deepEqual(directives.get('connect-src'), ["'self'", 'https://abc123.r2.cloudflarestorage.com', 'http://127.0.0.1:9100']);
  // 存储来源只用于网络请求，不会顺带放行脚本、样式或图片。
  for (const name of ['script-src', 'style-src', 'img-src', 'default-src', 'form-action']) {
    assert.ok(!(directives.get(name) ?? []).some((value) => value.includes('r2.cloudflarestorage.com')), `${name} 不应包含存储来源`);
  }
});

test('图片：默认只有站内；名单里的主机以 https:// 加进 img-src，别的指令不受影响', () => {
  assert.deepEqual(parse(buildCsp(input())).get('img-src'), ["'self'", 'data:', 'blob:']);

  const directives = parse(buildCsp(input({ imageHosts: ['img.example.com', '*.cdn.example.net', 'img.example.com'] })));
  assert.deepEqual(directives.get('img-src'), ["'self'", 'data:', 'blob:', 'https://img.example.com', 'https://*.cdn.example.net']);
  for (const [name, values] of directives) {
    if (name === 'img-src') continue;
    assert.ok(!values.some((value) => value.includes('example')), `${name} 不应包含图片主机`);
  }
});

test('originOf：只取 http(s) 地址的来源部分，路径、账号密码和默认端口都不带', () => {
  const accepted: Array<[string, string]> = [
    ['https://abc123.r2.cloudflarestorage.com', 'https://abc123.r2.cloudflarestorage.com'],
    ['https://abc123.r2.cloudflarestorage.com/bucket/key?x=1#y', 'https://abc123.r2.cloudflarestorage.com'],
    ['http://127.0.0.1:9100', 'http://127.0.0.1:9100'],
    ['HTTP://LOCALHOST:9100/', 'http://localhost:9100'],
    ['  https://s3.example.com  ', 'https://s3.example.com'],
    ['https://s3.example.com:443', 'https://s3.example.com'],
    ['https://user:secret@s3.example.com', 'https://s3.example.com'],
    ['https://例子.com', 'https://xn--fsqu00a.com'],
    // 路径里的分号不会带进来源。
    ['https://s3.example.com/x; script-src *', 'https://s3.example.com'],
  ];
  for (const [value, expected] of accepted) assert.equal(originOf(value), expected, value);
  for (const [value] of accepted) assert.equal(originOf(originOf(value)), originOf(value), `再处理一遍结果不变：${value}`);
});

test('originOf：不是 http(s) 地址、或者主机名里有策略头的特殊字符，一律不要', () => {
  const rejected: Array<string | null | undefined> = [
    undefined,
    null,
    '',
    '   ',
    'not a url',
    's3.example.com',
    '//s3.example.com',
    'ftp://s3.example.com',
    'javascript:alert(1)',
    'data:text/plain,x',
    'file:///etc/passwd',
    'blob:https://s3.example.com/1',
    // 网址解析器接受下面这些主机名，但它们在策略头里有别的含义。
    'https://a.example.com;script-src',
    'https://a.example.com,b.example.com',
    "https://a.example.com'unsafe-inline'",
    'https://a.example.com"',
    'https://*.example.com',
    'https://a_b.example.com',
    'https://[::1]:9000',
  ];
  for (const value of rejected) assert.equal(originOf(value), null, String(value));
});

test('parseImageHosts：逗号分隔，只认 example.com 和 *.example.com 两种写法', () => {
  assert.deepEqual(parseImageHosts(undefined), []);
  assert.deepEqual(parseImageHosts(null), []);
  assert.deepEqual(parseImageHosts(''), []);
  assert.deepEqual(parseImageHosts(' , ,'), []);
  assert.deepEqual(parseImageHosts(' IMG.Example.com , *.cdn.example.net,raw.githubusercontent.com '), [
    'img.example.com',
    '*.cdn.example.net',
    'raw.githubusercontent.com',
  ]);
  const rejected = [
    'https://img.example.com',
    'img.example.com/path',
    'img.example.com:8443',
    'localhost',
    '*',
    '*.com',
    '*.*.example.com',
    'img.*.example.com',
    'img.example.com;script-src',
    "img.example.com 'unsafe-inline'",
    "'self'",
    'data:',
    'img_1.example.com',
    '图片.例子.com',
    '.example.com',
    'example..com',
  ];
  for (const value of rejected) assert.deepEqual(parseImageHosts(value), [], value);
  // 不合规的写法只丢掉它自己，不影响名单里的其他主机。
  assert.deepEqual(parseImageHosts('https://bad.example.com,good.example.com,*'), ['good.example.com']);
});

test('不合规的来源被忽略，不会原样拼进响应头', () => {
  const baseline = buildCsp(input());
  const names = [...parse(baseline).keys()];
  const nastyOrigins = [
    'https://a.example.com;script-src',
    'https://a.example.com,b.example.com',
    "https://a.example.com'unsafe-inline'",
    "https://a.example.com script-src 'unsafe-inline'",
    'https://a.example.com/; script-src *',
    'https://*.example.com',
    "'unsafe-inline'",
    "'self'",
    '*',
    'https:',
    'javascript:alert(1)',
    '',
  ];
  const nastyHosts = [
    'img.example.com;script-src',
    "img.example.com 'unsafe-eval'",
    'https://img.example.com',
    '*',
    "'unsafe-inline'",
    'data:',
    'img.example.com\nX-Injected: 1',
  ];

  // 直接把原始值交给 buildCsp：全部被丢弃，结果与什么都没配置时一样。
  assert.equal(buildCsp(input({ storageOrigins: nastyOrigins, imageHosts: nastyHosts })), baseline);

  // 按 proxy.ts 的用法先过 originOf、parseImageHosts：留下来的只可能是干净的来源。
  const origins = nastyOrigins.map((value) => originOf(value)).filter((origin): origin is string => origin !== null);
  for (const origin of origins) assert.match(origin, /^https?:\/\/[a-z0-9.-]+(?::\d+)?$/);
  const hosts = nastyHosts.flatMap((value) => parseImageHosts(value));
  assert.deepEqual(hosts, []);
  const csp = buildCsp(input({ storageOrigins: origins, imageHosts: hosts }));
  assert.deepEqual([...parse(csp).keys()], names, '没有多出指令');
  assert.ok(!/[,\r\n]/.test(csp), '响应头里没有逗号和换行（逗号会把一条策略拆成两条）');
  const all = tokens(csp);
  for (const forbidden of ["'unsafe-inline'", "'unsafe-eval'", '*', 'https:']) {
    assert.ok(!all.includes(forbidden), `不应出现 ${forbidden}`);
  }
});

test('随机数只出现在脚本和样式两个指令里，换一个随机数别的内容不变', () => {
  const other = Buffer.from('0193a1b2-0000-7000-8000-000000000002').toString('base64');
  const first = buildCsp(input());
  const second = buildCsp(input({ nonce: other }));
  assert.notEqual(first, second);
  assert.equal(first.split(`'nonce-${NONCE}'`).length - 1, 2);
  assert.equal(first.replaceAll(NONCE, other), second);
});
