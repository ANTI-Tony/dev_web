import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { contactEmail, markdownImageHosts, operatorName, siteIndexable } from './site';

const KEYS = ['SITE_INDEXABLE', 'MARKDOWN_IMAGE_HOSTS', 'CONTACT_EMAIL', 'SITE_OPERATOR'] as const;
const original = Object.fromEntries(KEYS.map((key) => [key, process.env[key]]));

function setEnv(key: (typeof KEYS)[number], value: string | undefined): void {
  if (value === undefined) delete process.env[key];
  else process.env[key] = value;
}

afterEach(() => {
  for (const key of KEYS) setEnv(key, original[key]);
});

test('默认不让搜索引擎收录；只有明确打开 SITE_INDEXABLE 才开放', () => {
  setEnv('SITE_INDEXABLE', undefined);
  assert.equal(siteIndexable(), false, '没有设置时不开放');
  for (const value of ['', ' ', '0', 'false', 'no', 'off', 'False', 'disabled', 'tru', '2', 'null', 'undefined']) {
    setEnv('SITE_INDEXABLE', value);
    assert.equal(siteIndexable(), false, JSON.stringify(value));
  }
  for (const value of ['1', 'true', 'TRUE', ' true ', 'yes', 'on', 'On']) {
    setEnv('SITE_INDEXABLE', value);
    assert.equal(siteIndexable(), true, JSON.stringify(value));
  }
});

test('说明文字里的外链图片默认一个都不放行', () => {
  setEnv('MARKDOWN_IMAGE_HOSTS', undefined);
  assert.deepEqual(markdownImageHosts(), []);
  setEnv('MARKDOWN_IMAGE_HOSTS', '');
  assert.deepEqual(markdownImageHosts(), []);
  setEnv('MARKDOWN_IMAGE_HOSTS', ' IMG.Example.com , *.cdn.example.net , https://bad.example.com , * ');
  assert.deepEqual(markdownImageHosts(), ['img.example.com', '*.cdn.example.net']);
});

test('联系邮箱：格式不对就当作没有设置，页面上只提供站内表单', () => {
  setEnv('CONTACT_EMAIL', undefined);
  assert.equal(contactEmail(), null);
  for (const value of ['', '  ', 'not-an-email', 'abuse@', '@example.com', 'abuse@example', 'abuse @example.com', 'a@b@example.com', 'abuse@example.com, other@example.com']) {
    setEnv('CONTACT_EMAIL', value);
    assert.equal(contactEmail(), null, JSON.stringify(value));
  }
  setEnv('CONTACT_EMAIL', '  abuse@example.test  ');
  assert.equal(contactEmail(), 'abuse@example.test');
});

test('运营主体：没有设置时用中性的称呼，不留空', () => {
  setEnv('SITE_OPERATOR', undefined);
  assert.equal(operatorName(), '本站运营方');
  setEnv('SITE_OPERATOR', '   ');
  assert.equal(operatorName(), '本站运营方');
  setEnv('SITE_OPERATOR', '  示例科技有限公司 ');
  assert.equal(operatorName(), '示例科技有限公司');
});
