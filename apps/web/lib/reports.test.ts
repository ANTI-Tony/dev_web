import assert from 'node:assert/strict';
import { test } from 'node:test';
import { S } from '@damox/contracts';
import {
  REPORT_ACTION_LABEL,
  REPORT_CATEGORIES,
  REPORT_STATUS_LABEL,
  parseReportStatusHash,
  reportCategoryLabel,
  reportStatusHash,
} from './reports';

const BASE = 'https://damox.test';
const ID = '0193a1b2-0000-7000-8000-000000000001';
const CODE = 'k3J9-xQ_7Lm2Pz0aVb5TtY8Rw1Ec4Ns6';

test('查询凭证写在 # 之后：打开链接时不会随请求发给服务器', () => {
  const hash = reportStatusHash(ID, CODE);
  assert.equal(hash, `#id=${ID}&code=${CODE}`);
  const url = new URL(`/report${hash}`, BASE);
  assert.equal(url.pathname, '/report');
  assert.equal(url.search, '', '凭证不在查询串里（查询串会进访问日志）');
  assert.ok(!`${url.origin}${url.pathname}${url.search}`.includes(CODE), '发给服务器的部分不含凭证');
  assert.deepEqual(parseReportStatusHash(url.hash), { id: ID, code: CODE });
});

test('凭证里的特殊字符编码后能原样读回来', () => {
  const samples: Array<[string, string]> = [
    [ID, CODE],
    [ID, 'a+b/c=='],
    [ID, 'a&code=forged'],
    [ID, 'a#b'],
    [ID, 'a b'],
    [ID, '100%25'],
    [ID, '中文凭证'],
    ['id&code=x', 'c=1&id=2'],
  ];
  for (const [id, code] of samples) {
    const hash = reportStatusHash(id, code);
    assert.equal(hash.indexOf('#'), 0);
    assert.equal(hash.lastIndexOf('#'), 0, `编码之后只有开头一个 #：${hash}`);
    assert.deepEqual(parseReportStatusHash(hash), { id, code }, hash);
    // 浏览器给的 location.hash 带着开头的 #；不带也能解析。
    assert.deepEqual(parseReportStatusHash(hash.slice(1)), { id, code }, hash);
    // 经过浏览器的地址栏再读回来也一样。
    assert.deepEqual(parseReportStatusHash(new URL(`/report${hash}`, BASE).hash), { id, code }, hash);
  }
});

test('缺少编号或凭证时解析不出结果', () => {
  for (const hash of ['', '#', '#id=', `#id=${ID}`, `#code=${CODE}`, `#id=&code=${CODE}`, `#id=${ID}&code=`, '#id=%20&code=%20', '#whatever', `#ID=${ID}&CODE=${CODE}`]) {
    assert.equal(parseReportStatusHash(hash), null, JSON.stringify(hash));
  }
  // 首尾的空白去掉；多余的参数忽略；重复的参数取第一个。
  assert.deepEqual(parseReportStatusHash(`#id=%20${ID}%20&code=%20${CODE}%20&utm_source=x`), { id: ID, code: CODE });
  assert.deepEqual(parseReportStatusHash(`#id=${ID}&code=${CODE}&code=second`), { id: ID, code: CODE });
});

test('举报类别、处理状态和处置方式：契约里的每个取值都有中文说明，没有多余的', () => {
  assert.deepEqual(REPORT_CATEGORIES.map((item) => item.id).sort(), [...S.ReportCategory.options].sort());
  assert.equal(new Set(REPORT_CATEGORIES.map((item) => item.id)).size, REPORT_CATEGORIES.length, '类别不重复');
  for (const item of REPORT_CATEGORIES) {
    assert.ok(item.label.trim().length > 0, `类别 ${item.id} 应当有名称`);
    assert.ok(item.hint.trim().length > 0, `类别 ${item.id} 应当有说明`);
    assert.equal(reportCategoryLabel(item.id), item.label);
  }
  // 「其他」放在最后，表单里按这个顺序列出。
  assert.equal(REPORT_CATEGORIES[REPORT_CATEGORIES.length - 1]?.id, 'other');
  assert.equal(reportCategoryLabel('not-a-category'), 'not-a-category');

  assert.deepEqual(Object.keys(REPORT_STATUS_LABEL).sort(), [...S.ReportStatusValue.options].sort());
  assert.deepEqual(Object.keys(REPORT_ACTION_LABEL).sort(), [...S.ReportAction.options].sort());
  for (const label of [...Object.values(REPORT_STATUS_LABEL), ...Object.values(REPORT_ACTION_LABEL)]) {
    assert.ok(label.trim().length > 0, '每个取值都有文字');
  }
});
