import assert from 'node:assert/strict';
import { test } from 'node:test';
import { headerSearch, headerSearchFromUrl } from './header-search';

test('探索页上：带着搜索词，以及换搜索词时要保留的筛选与排序', () => {
  assert.deepEqual(headerSearchFromUrl('/explore?q=tiny%20chat&task=chat&format=gguf&license=mit&sort=stars&cursor=abc&limit=5'), {
    q: 'tiny chat',
    kept: [
      { name: 'task', value: 'chat' },
      { name: 'format', value: 'gguf' },
      { name: 'license', value: 'mit' },
      { name: 'sort', value: 'stars' },
    ],
  });
  // 翻页的游标不保留：换了搜索词要从第一页开始。
  assert.deepEqual(headerSearchFromUrl('/explore?cursor=abc'), { q: '', kept: [] });
  assert.deepEqual(headerSearchFromUrl('/explore'), { q: '', kept: [] });
  assert.deepEqual(headerSearchFromUrl('/explore?q=%E4%B8%AD%E6%96%87&sort='), { q: '中文', kept: [] });
});

test('别的页面上：搜索框是空的，也不带那一页的参数', () => {
  for (const url of ['/', '/licenses?q=x&task=chat', '/alice/tiny?q=x', '/explore/more?q=x', '/explorer?q=x']) {
    assert.deepEqual(headerSearchFromUrl(url), { q: '', kept: [] }, url);
  }
});

test('请求头缺失或者不是站内地址：当作不在探索页上', () => {
  for (const url of [null, undefined, '', 'explore?q=x', 'https://evil.example/explore?q=x', 'javascript:alert(1)']) {
    assert.deepEqual(headerSearchFromUrl(url), { q: '', kept: [] }, String(url));
  }
  // 以两个斜杠开头的会被解析成别的主机，但这里只看路径和查询串，结果仍然只是站内的状态。
  assert.deepEqual(headerSearchFromUrl('//evil.example/explore?q=x'), { q: 'x', kept: [] });
});

test('浏览器里用同一套规则', () => {
  const params = new URLSearchParams('q=abc&task=chat');
  assert.deepEqual(headerSearch('/explore', params), { q: 'abc', kept: [{ name: 'task', value: 'chat' }] });
  assert.deepEqual(headerSearch('/stars', params), { q: '', kept: [] });
});
