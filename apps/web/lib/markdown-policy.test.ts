import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildCsp, parseImageHosts } from './csp';
import { imageAllowed, safeLink } from './markdown-policy';

test('链接：http、https、mailto 和页内锚点可以点，返回解析后的规范地址', () => {
  const accepted: Array<[string, string]> = [
    ['https://example.com', 'https://example.com/'],
    ['HTTPS://Example.COM/Path?q=1#frag', 'https://example.com/Path?q=1#frag'],
    ['http://example.com/a b', 'http://example.com/a%20b'],
    ['https://例子.com/路径', 'https://xn--fsqu00a.com/%E8%B7%AF%E5%BE%84'],
    ['mailto:someone@example.com', 'mailto:someone@example.com'],
    ['MAILTO:someone@example.com?subject=hi', 'mailto:someone@example.com?subject=hi'],
    ['#安装', '#安装'],
    ['#', '#'],
    ['#user-content-fn-1', '#user-content-fn-1'],
  ];
  for (const [href, expected] of accepted) assert.equal(safeLink(href), expected, href);
});

test('链接：写法含糊的地址按浏览器的理解规范化，页面上写出来的就是实际会去的地方', () => {
  // 反斜杠在浏览器里等同于斜杠：主机是 example.com，不是 evil.example。
  assert.equal(safeLink('https://example.com\\@evil.example/'), 'https://example.com/@evil.example/');
  // 省略双斜杠的写法也是一个完整的外部地址。
  assert.equal(safeLink('https:evil.example'), 'https://evil.example/');
  // @ 之前的是账号，真正的主机在后面。
  assert.equal(new URL(safeLink('https://example.com@evil.example/')!).hostname, 'evil.example');
});

test('链接：javascript:、data:、vbscript: 等可执行或本地的协议一律不作为链接', () => {
  const rejected = [
    'javascript:alert(1)',
    'JaVaScRiPt:alert(1)',
    ' javascript:alert(1)',
    '\tjavascript:alert(1)',
    '\njavascript:alert(1)',
    'java\tscript:alert(1)',
    'java\nscript:alert(1)',
    'java\rscript:alert(1)',
    '\u0000javascript:alert(1)',
    '\u0001javascript:alert(1)',
    ' javascript:alert(1)',
    'javascript://example.com/%0Aalert(1)',
    'javascript:void(0)',
    'data:text/html,<script>alert(1)</script>',
    'DATA:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==',
    'data:image/svg+xml,<svg onload=alert(1)>',
    'vbscript:msgbox(1)',
    'VBScript:msgbox(1)',
    'file:///etc/passwd',
    'blob:https://example.com/0193a1b2-0000-7000-8000-000000000001',
    'ftp://example.com/model.gguf',
    'ws://example.com/',
    'tel:+8613800000000',
    'sms:10086',
    'intent://scan/#Intent;scheme=zxing;end',
    'chrome://settings',
    'about:blank',
    'view-source:https://example.com',
  ];
  for (const href of rejected) assert.equal(safeLink(href), null, JSON.stringify(href));
});

test('链接：相对路径和省略协议的写法不作为链接（说明文字没有可靠的基准地址）', () => {
  const rejected: Array<string | undefined> = [
    undefined,
    '',
    '//evil.example/x',
    '/explore',
    '/\\evil.example',
    './config.json',
    '../other-repo',
    'config.json',
    '?q=1',
    'example.com',
    'www.example.com/path',
    // 没有被 Markdown 解析器还原的实体写法：不是协议，只是一段相对路径。
    'javascript&colon;alert(1)',
    'java&#x09;script:alert(1)',
  ];
  for (const href of rejected) assert.equal(safeLink(href), null, JSON.stringify(href));
});

const HOSTS = ['img.example.com', '*.cdn.example.net'];

test('图片：只有来源在名单里的 HTTPS 图片可以加载', () => {
  const accepted = [
    'https://img.example.com/a.png',
    'HTTPS://IMG.EXAMPLE.COM/a.png',
    'https://img.example.com/dir/a.png?size=2x#frag',
    'https://img.example.com:443/a.png',
    'https://a.cdn.example.net/x.png',
    'https://a.b.cdn.example.net/x.png',
  ];
  for (const src of accepted) assert.equal(imageAllowed(src, HOSTS), true, src);
});

test('图片：名单之外、不是 HTTPS、带端口或账号的地址都不加载', () => {
  const rejected: Array<string | undefined> = [
    undefined,
    '',
    'http://img.example.com/a.png',
    'https://img.example.com:8443/a.png',
    'https://user:secret@img.example.com/a.png',
    'https://user@img.example.com/a.png',
    'https://evil.example/a.png',
    // 精确匹配的主机不包含它的子域名；通配写法不包含主域名本身。
    'https://sub.img.example.com/a.png',
    'https://cdn.example.net/x.png',
    // 形似的主机名。
    'https://evilcdn.example.net/x.png',
    'https://notimg.example.com/a.png',
    'https://img.example.com.evil.example/a.png',
    'https://a.cdn.example.net.evil.example/x.png',
    'https://img.example.com./a.png',
    // 名单里的主机名只出现在账号、路径、查询串或锚点里。
    'https://img.example.com@evil.example/a.png',
    'https://evil.example\\@img.example.com/a.png',
    'https://evil.example/img.example.com/a.png',
    'https://evil.example/?https://img.example.com/a.png',
    'https://evil.example/#img.example.com',
    // 省略协议的写法和相对路径。
    '//img.example.com/a.png',
    '/images/a.png',
    'images/a.png',
    './a.png',
    'img.example.com/a.png',
    // 其他协议。
    'data:image/png;base64,iVBORw0KGgo=',
    'data:image/svg+xml,<svg onload=alert(1)>',
    'blob:https://img.example.com/0193a1b2-0000-7000-8000-000000000001',
    'javascript:alert(1)',
    'file:///tmp/a.png',
    'ftp://img.example.com/a.png',
  ];
  for (const src of rejected) assert.equal(imageAllowed(src, HOSTS), false, JSON.stringify(src));
});

test('图片：没有配置名单时任何外链图片都不加载', () => {
  for (const src of ['https://img.example.com/a.png', 'https://a.cdn.example.net/x.png', 'https://example.com/a.png']) {
    assert.equal(imageAllowed(src, []), false, src);
  }
});

test('图片：通配写法只匹配子域名，不匹配主域名和形似的域名', () => {
  const hosts = ['*.example.com'];
  assert.equal(imageAllowed('https://a.example.com/x.png', hosts), true);
  assert.equal(imageAllowed('https://a.b.example.com/x.png', hosts), true);
  assert.equal(imageAllowed('https://example.com/x.png', hosts), false);
  assert.equal(imageAllowed('https://badexample.com/x.png', hosts), false);
  assert.equal(imageAllowed('https://example.com.evil.net/x.png', hosts), false);
  assert.equal(imageAllowed('https://xexample.com/x.png', hosts), false);
});

test('图片：名单用环境变量的写法（大小写、空白随意）也能匹配上', () => {
  const hosts = parseImageHosts(' IMG.Example.com , *.CDN.example.net ');
  assert.equal(imageAllowed('https://img.example.com/a.png', hosts), true);
  assert.equal(imageAllowed('https://Img.Example.Com/a.png', hosts), true);
  assert.equal(imageAllowed('https://x.cdn.example.net/a.png', hosts), true);
  // 国际化域名在名单里要写成 punycode。
  assert.equal(imageAllowed('https://图片.例子.com/a.png', parseImageHosts('xn--wcsw84d.xn--fsqu00a.com')), true);
});

/** 用内容安全策略的匹配规则判断一张图片会不会被浏览器放行（只实现 img-src 里会出现的两种来源写法）。 */
function cspAllowsImage(csp: string, src: string): boolean {
  let url: URL;
  try {
    url = new URL(src);
  } catch {
    return false;
  }
  const directive = csp
    .split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith('img-src '));
  assert.ok(directive, '策略里应当有 img-src');
  return directive
    .split(/\s+/)
    .slice(1)
    .some((source) => {
      if (!source.startsWith('https://')) return false;
      // 没写端口的来源只匹配协议的默认端口。
      if (url.protocol !== 'https:' || url.port !== '') return false;
      const pattern = source.slice('https://'.length);
      return pattern.startsWith('*.') ? url.hostname.endsWith(pattern.slice(1)) : url.hostname === pattern;
    });
}

test('图片：页面决定加载的图片，内容安全策略也都放行（两处规则一致，不会留下裂开的图标）', () => {
  const csp = buildCsp({ nonce: 'bm9uY2U=', dev: false, secure: true, storageOrigins: [], imageHosts: HOSTS });
  const candidates = [
    'https://img.example.com/a.png',
    'https://img.example.com:443/a.png',
    'https://img.example.com:8443/a.png',
    'http://img.example.com/a.png',
    'https://a.cdn.example.net/x.png',
    'https://a.b.cdn.example.net/x.png',
    'https://cdn.example.net/x.png',
    'https://a.cdn.example.net:444/x.png',
    'https://evil.example/a.png',
    'https://img.example.com.evil.example/a.png',
    'https://img.example.com./a.png',
    '//img.example.com/a.png',
    'data:image/png;base64,iVBORw0KGgo=',
  ];
  for (const src of candidates) {
    assert.equal(imageAllowed(src, HOSTS), cspAllowsImage(csp, src), src);
  }
  // 发布者写的 data: 图片不加载——策略里的 data: 是留给站内自己的图标用的。
  assert.equal(imageAllowed('data:image/png;base64,iVBORw0KGgo=', HOSTS), false);
});
