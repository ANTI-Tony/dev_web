import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LICENSE_IDS, TASK_IDS, WEIGHT_FORMATS, validateRepoName, validateVersion } from '@damox/contracts';
import { exploreHref, loginPath, parseExploreQuery, releasePath, repoPath, safeReturnTo, userPath, withCursor } from './urls';

const BASE = 'https://damox.test';

/** 按浏览器的方式解析一个站内地址，返回逐段解码后的路径。 */
function segments(path: string): string[] {
  const url = new URL(path, BASE);
  assert.equal(url.origin, BASE, `${path} 应当留在站内`);
  assert.equal(url.search, '', `${path} 不应带出查询串`);
  assert.equal(url.hash, '', `${path} 不应带出锚点`);
  return url.pathname.split('/').slice(1).map(decodeURIComponent);
}

/** 把探索页地址解析回查询对象，模拟「点开链接 → 页面读取参数」。 */
function reparse(href: string) {
  const url = new URL(href, BASE);
  assert.equal(url.pathname, '/explore');
  return parseExploreQuery(Object.fromEntries(url.searchParams));
}

test('仓库、版本和个人主页的地址：合规的名字原样拼接', () => {
  assert.equal(repoPath('alice', 'tiny-model'), '/alice/tiny-model');
  assert.equal(releasePath('alice', 'tiny-model', 'v1.0.0'), '/alice/tiny-model/releases/v1.0.0');
  assert.equal(userPath('alice'), '/u/alice');
  // 命名规则允许的点、下划线和连字符不需要编码，地址保持可读。
  assert.equal(repoPath('a-1', 'qwen2.5_0.5b-gguf'), '/a-1/qwen2.5_0.5b-gguf');
  assert.equal(releasePath('a-1', 'm', '2026-12-08_rc.1'), '/a-1/m/releases/2026-12-08_rc.1');
});

test('特殊字符逐段编码：不会多出路径段、查询串或锚点，解析回来与原值一致', () => {
  const awkward = [
    '中文 模型',
    'a b',
    'a#b',
    'a?b=c',
    '100%',
    '50%25',
    '%2F',
    'a/b',
    'a\\b',
    '.hidden',
    '..a',
    'a..',
    'v1.0+build.5',
    'a&b=c',
    "it's",
    'a;b',
    'a:b@c',
    'é',
    '😀',
    ' ',
    'a\tb',
    '<script>',
    '"quoted"',
  ];
  for (const value of awkward) {
    assert.deepEqual(segments(repoPath(value, value)), [value, value], `repoPath：${value}`);
    assert.deepEqual(segments(releasePath('alice', 'model', value)), ['alice', 'model', 'releases', value], `releasePath：${value}`);
    assert.deepEqual(segments(userPath(value)), ['u', value], `userPath：${value}`);
    for (const path of [repoPath(value, value), releasePath('alice', 'model', value), userPath(value)]) {
      assert.match(path, /^\/[A-Za-z0-9\-._~!'()*%/]*$/, `${path} 里只有不需要再编码的字符`);
    }
  }
});

test('「.」和「..」在网址里表示不了（浏览器会把它们折叠掉），由命名规则拒绝', () => {
  assert.equal(new URL(releasePath('alice', 'model', '..'), BASE).pathname, '/alice/model/');
  assert.equal(new URL(repoPath('alice', '.'), BASE).pathname, '/alice/');
  for (const name of ['.', '..', '.hidden', 'a..b', 'trailing.']) {
    assert.equal(validateRepoName(name).ok, false, `仓库名 ${name} 应当被拒绝`);
    assert.equal(validateVersion(name).ok, false, `版本号 ${name} 应当被拒绝`);
  }
});

test('safeReturnTo：站内路径原样返回', () => {
  const accepted = [
    '/explore',
    '/explore?q=%E4%B8%AD%E6%96%87&sort=stars',
    '/explore?q=中文 模型&format=gguf',
    '/alice/tiny-model/releases/v1.0.0',
    '/settings#tokens',
    '/report?repo=alice%2Ftiny-model&version=v1',
    '/a/b?next=//elsewhere.example',
    '/@handle',
    '/a:b',
    '/x'.repeat(256),
  ];
  for (const value of accepted) {
    assert.equal(safeReturnTo(value), value, value);
    const resolved = new URL(value, BASE);
    assert.equal(resolved.origin, BASE, `${value} 解析后仍在站内`);
    assert.ok(!resolved.pathname.startsWith('//'), `${value} 解析后的路径不以 // 开头`);
  }
  assert.equal(safeReturnTo('/'), '/');
});

test('safeReturnTo：会把人带到站外的写法一律退回首页', () => {
  const rejected: Array<string | null | undefined> = [
    null,
    undefined,
    '',
    'explore',
    'https://evil.example',
    'http://evil.example/',
    'javascript:alert(1)',
    '//evil.example',
    '///evil.example',
    '/\\evil.example',
    '\\\\evil.example',
    ' /explore',
    // 浏览器解析前会删掉制表符和换行，下面这些实际都是 //evil.example。
    '/\t/evil.example',
    '/\n/evil.example',
    '/\r/evil.example',
    '/\r\n/evil.example',
    '/\t\\evil.example',
    '/explore\n',
    '/x\u0000y',
    '/x\u007fy',
    // 规范化之后以 // 开头。
    '/.//evil.example',
    '/x/..//evil.example',
    // 超过登录接口接受的长度：带上它登录请求会被直接拒绝。
    `/${'x'.repeat(512)}`,
  ];
  for (const value of rejected) assert.equal(safeReturnTo(value), '/', JSON.stringify(value));
});

test('safeReturnTo：无论输入是什么，结果解析后都在站内', () => {
  const prefixes = ['', '/', '//', '/\\', '\\', '/\t', '/\n', '/\r', '/ ', '/.', '/..', '/%2F', '/%09', '/\u000b', '/ ', '/ ', '/@', '/:', '/;', '/?', '/#'];
  const suffixes = ['evil.example', '/evil.example', '\\evil.example', '\t/evil.example', '@evil.example', ':80', '//evil.example/%2F..'];
  for (const prefix of prefixes) {
    for (const suffix of suffixes) {
      const value = `${prefix}${suffix}`;
      const result = safeReturnTo(value);
      assert.ok(result === '/' || result === value, `要么原样返回，要么退回首页：${JSON.stringify(value)}`);
      const resolved = new URL(result, BASE);
      assert.equal(resolved.origin, BASE, JSON.stringify(value));
      assert.ok(!resolved.pathname.startsWith('//'), JSON.stringify(value));
    }
  }
});

test('loginPath：带上登录后要回到的站内地址，解析回来与原值一致', () => {
  assert.equal(loginPath(), '/login');
  assert.equal(loginPath(null), '/login');
  assert.equal(loginPath('/'), '/login');
  assert.equal(loginPath('/stars'), '/login?returnTo=%2Fstars');
  assert.equal(loginPath('//evil.example'), '/login');
  assert.equal(loginPath('/\t/evil.example'), '/login');
  for (const target of ['/explore?q=中文 模型&sort=stars#top', '/alice/tiny-model/releases/v1.0.0', '/report?repo=alice%2Ftiny-model']) {
    const url = new URL(loginPath(target), BASE);
    assert.equal(url.pathname, '/login');
    assert.equal(url.searchParams.get('returnTo'), target);
    assert.deepEqual([...url.searchParams.keys()], ['returnTo'], '回跳地址里的 & 不会变成额外的参数');
  }
});

test('parseExploreQuery：取第一个值并去掉空白，不认识的取值忽略', () => {
  assert.deepEqual(parseExploreQuery({}), { q: undefined, task: undefined, format: undefined, license: undefined, sort: undefined, cursor: undefined });
  assert.deepEqual(parseExploreQuery({ q: '  tiny  ', task: 'chat', format: 'gguf', license: 'apache-2.0', sort: 'stars', cursor: ' abc ' }), {
    q: 'tiny',
    task: 'chat',
    format: 'gguf',
    license: 'apache-2.0',
    sort: 'stars',
    cursor: 'abc',
  });
  assert.deepEqual(parseExploreQuery({ q: ['first', 'second'], task: ['chat', 'code'] }), {
    q: 'first',
    task: 'chat',
    format: undefined,
    license: undefined,
    sort: undefined,
    cursor: undefined,
  });
  // 旧链接和手改的网址：不认识的过滤值当作没有，页面照常打开。
  assert.deepEqual(parseExploreQuery({ q: '   ', task: 'nonsense', format: 'zip', license: 'proprietary', sort: 'updated', cursor: '' }), {
    q: undefined,
    task: undefined,
    format: undefined,
    license: undefined,
    sort: undefined,
    cursor: undefined,
  });
  assert.equal(parseExploreQuery({ sort: 'STARS' }).sort, undefined);
  // 过滤值区分大小写，与接口一致。
  assert.equal(parseExploreQuery({ format: 'GGUF' }).format, undefined);
  // 契约里的每个取值都认识。
  for (const task of TASK_IDS) assert.equal(parseExploreQuery({ task }).task, task);
  for (const format of WEIGHT_FORMATS) assert.equal(parseExploreQuery({ format }).format, format);
  for (const license of LICENSE_IDS) assert.equal(parseExploreQuery({ license }).license, license);
  // 配套文件的格式不是可筛选的权重格式。
  assert.equal(parseExploreQuery({ format: 'json' }).format, undefined);
});

test('parseExploreQuery：过长的搜索词和游标截断到接口接受的长度', () => {
  assert.equal(parseExploreQuery({ q: 'x'.repeat(500) }).q?.length, 200);
  assert.equal(parseExploreQuery({ cursor: 'c'.repeat(2000) }).cursor?.length, 512);
});

test('exploreHref：翻页保留全部筛选条件；改动筛选或排序回到第一页', () => {
  const current = { q: 'tiny', task: 'chat', format: 'gguf', license: 'mit', sort: 'stars' as const, cursor: 'c1' };
  assert.equal(exploreHref({}), '/explore');
  assert.equal(exploreHref(current), '/explore?q=tiny&task=chat&format=gguf&license=mit&sort=stars&cursor=c1');
  // 只翻页：筛选条件一个不少。
  assert.equal(exploreHref(current, { cursor: 'c2' }), '/explore?q=tiny&task=chat&format=gguf&license=mit&sort=stars&cursor=c2');
  // 回到第一页：只去掉游标。
  assert.equal(exploreHref(current, { cursor: null }), '/explore?q=tiny&task=chat&format=gguf&license=mit&sort=stars');
  // 改筛选条件：旧游标对新的结果集没有意义，去掉。
  assert.equal(exploreHref(current, { format: 'onnx' }), '/explore?q=tiny&task=chat&format=onnx&license=mit&sort=stars');
  assert.equal(exploreHref(current, { task: null }), '/explore?q=tiny&format=gguf&license=mit&sort=stars');
  assert.equal(exploreHref(current, { q: '' }), '/explore?task=chat&format=gguf&license=mit&sort=stars');
  // 默认排序不写进网址。
  assert.equal(exploreHref(current, { sort: 'updated' }), '/explore?q=tiny&task=chat&format=gguf&license=mit');
  assert.equal(exploreHref({ q: 'tiny' }, { sort: 'stars' }), '/explore?q=tiny&sort=stars');
  assert.equal(exploreHref({ sort: 'updated' }), '/explore');
  // 参数顺序固定，同一组条件得到同一个地址。
  assert.equal(exploreHref({ sort: 'stars', license: 'mit', q: 'a' }), exploreHref({ q: 'a', license: 'mit', sort: 'stars' }));
});

test('exploreHref：搜索词里的特殊字符编码后能原样读回来', () => {
  for (const q of ['中文 模型', 'a&b=c', 'a#b', '100%', 'a+b', 'q=1&task=chat', '"引号" <tag>', 'tab\there']) {
    const href = exploreHref({ format: 'gguf' }, { q });
    const parsed = reparse(href);
    assert.equal(parsed.q, q, href);
    assert.equal(parsed.format, 'gguf', `搜索词不会冲掉其他筛选条件：${href}`);
    assert.equal(parsed.task, undefined, `搜索词里的 & 不会变成新的筛选条件：${href}`);
  }
  // 翻页链接读回来，筛选条件和游标都在。
  const paged = reparse(exploreHref({ q: '小 模型', task: 'chat', format: 'gguf', license: 'mit', sort: 'stars' }, { cursor: 'WzAsImFiYyJd+/=' }));
  assert.deepEqual(paged, { q: '小 模型', task: 'chat', format: 'gguf', license: 'mit', sort: 'stars', cursor: 'WzAsImFiYyJd+/=' });
});

test('withCursor：给已有地址加上游标，已有的查询参数保留', () => {
  assert.equal(withCursor('/u/alice', null), '/u/alice');
  assert.equal(withCursor('/u/alice', ''), '/u/alice');
  assert.equal(withCursor('/u/alice', 'abc'), '/u/alice?cursor=abc');
  assert.equal(withCursor('/admin?tab=audit', 'abc'), '/admin?tab=audit&cursor=abc');
  const url = new URL(withCursor('/admin?tab=audit&objectId=42', 'a+b/c=&x=1#y'), BASE);
  assert.equal(url.searchParams.get('cursor'), 'a+b/c=&x=1#y');
  assert.equal(url.searchParams.get('tab'), 'audit');
  assert.equal(url.searchParams.get('objectId'), '42');
  assert.equal(url.hash, '');
});
