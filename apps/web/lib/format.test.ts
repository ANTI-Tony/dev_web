import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FILE_FORMATS, GIB, KIB, LICENSES, LICENSE_IDS, MIB, TASK_IDS } from '@damox/contracts';
import {
  formatBytes,
  formatCount,
  formatDate,
  formatDateTime,
  formatDuration,
  formatLabel,
  formatPercent,
  formatRate,
  licenseLabel,
  relativeTime,
  shortDigest,
  taskLabel,
} from './format';

test('formatBytes：按二进制单位显示，恰好在边界上的值进到更大的单位', () => {
  assert.equal(formatBytes(0), '0 B');
  assert.equal(formatBytes(1), '1 B');
  assert.equal(formatBytes(KIB - 1), '1023 B');
  assert.equal(formatBytes(KIB), '1 KiB');
  assert.equal(formatBytes(MIB), '1 MiB');
  assert.equal(formatBytes(GIB), '1 GiB');
  assert.equal(formatBytes(5 * MIB), '5 MiB');
  assert.equal(formatBytes(64 * MIB), '64 MiB');
  assert.equal(formatBytes(1.5 * GIB), '1.5 GiB');
  // 业务限额的默认值：单文件 8 GiB、单版本 20 GiB、每账号 50 GiB。
  assert.equal(formatBytes(8 * GIB), '8 GiB');
  assert.equal(formatBytes(20 * GIB), '20 GiB');
  assert.equal(formatBytes(50 * GIB), '50 GiB');
  // 没有 TiB 这一级，再大也用 GiB。
  assert.equal(formatBytes(1536 * GIB), '1536 GiB');
});

test('formatBytes：十进制的整数不会被当成二进制单位的整数', () => {
  assert.equal(formatBytes(1000), '1000 B');
  assert.equal(formatBytes(1_000_000), '977 KiB');
  assert.equal(formatBytes(1_000_000_000), '954 MiB');
  assert.equal(formatBytes(8_000_000_000), '7.45 GiB');
});

test('formatBytes：数值越大保留的小数越少', () => {
  assert.equal(formatBytes(1.234 * GIB), '1.23 GiB');
  assert.equal(formatBytes(12.34 * GIB), '12.3 GiB');
  assert.equal(formatBytes(123.4 * GIB), '123 GiB');
  assert.equal(formatBytes(2.5 * KIB), '2.5 KiB');
  // 末尾的 0 不显示。
  assert.equal(formatBytes(2 * MIB + 1), '2 MiB');
});

test('formatBytes：负数和不是数的值显示占位符', () => {
  for (const value of [-1, -GIB, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
    assert.equal(formatBytes(value), '—', String(value));
  }
});

test('formatCount：一万以内写全，以上用「万」「亿」', () => {
  assert.equal(formatCount(0), '0');
  assert.equal(formatCount(7), '7');
  assert.equal(formatCount(999), '999');
  assert.equal(formatCount(1000), '1,000');
  assert.equal(formatCount(9999), '9,999');
  assert.equal(formatCount(10_000), '1万');
  assert.equal(formatCount(12_345), '1.2万');
  assert.equal(formatCount(1_234_567), '123.5万');
  assert.equal(formatCount(100_000_000), '1亿');
});

test('formatDate、formatDateTime：直接取接口返回的 UTC 时间，不随浏览器时区变化', () => {
  assert.equal(formatDate('2026-12-08T04:34:03.000Z'), '2026-12-08');
  assert.equal(formatDateTime('2026-12-08T04:34:03.000Z'), '2026-12-08 04:34 UTC');
  assert.equal(formatDateTime('2026-01-01T00:00:00Z'), '2026-01-01 00:00 UTC');
  assert.equal(formatDateTime('2026-12-31T23:59:59.999Z'), '2026-12-31 23:59 UTC');
});

test('relativeTime：从「刚刚」到分钟、小时、天、月，一年以上显示日期', () => {
  const now = new Date('2026-12-08T12:00:00.000Z');
  const ago = (seconds: number) => new Date(now.getTime() - seconds * 1000).toISOString();
  const cases: Array<[number, string]> = [
    [0, '刚刚'],
    [44, '刚刚'],
    [45, '1 分钟前'],
    [89, '1 分钟前'],
    [90, '2 分钟前'],
    [59 * 60, '59 分钟前'],
    [59.5 * 60, '1 小时前'],
    [60 * 60, '1 小时前'],
    [23 * 3600, '23 小时前'],
    [23.5 * 3600, '1 天前'],
    [24 * 3600, '1 天前'],
    [29 * 86_400, '29 天前'],
    [30 * 86_400, '1 个月前'],
    [330 * 86_400, '11 个月前'],
  ];
  for (const [seconds, expected] of cases) assert.equal(relativeTime(ago(seconds), now), expected, `${seconds} 秒前`);
  // 不出现「60 分钟前」「24 小时前」「12 个月前」这样的写法。
  for (let seconds = 0; seconds <= 400 * 86_400; seconds += 1_733) {
    const text = relativeTime(ago(seconds), now);
    assert.doesNotMatch(text, /^(60 分钟|24 小时|30 天|12 个月)前$/, `${seconds} 秒前显示成了「${text}」`);
  }
  assert.equal(relativeTime(ago(345 * 86_400), now), formatDate(ago(345 * 86_400)));
  assert.equal(relativeTime('2024-02-29T08:00:00.000Z', now), '2024-02-29');
});

test('relativeTime：将来的时间（两端时钟略有偏差）显示「刚刚」，无法解析的时间显示为空', () => {
  const now = new Date('2026-12-08T12:00:00.000Z');
  assert.equal(relativeTime('2026-12-08T12:00:30.000Z', now), '刚刚');
  assert.equal(relativeTime('2026-12-08T12:05:00.000Z', now), '刚刚');
  assert.equal(relativeTime('', now), '');
  assert.equal(relativeTime('not a date', now), '');
});

test('formatDuration：剩余时间，秒、分钟、小时', () => {
  const cases: Array<[number, string]> = [
    [0, '1 秒'],
    [0.4, '1 秒'],
    [1, '1 秒'],
    [30, '30 秒'],
    [59, '59 秒'],
    [60, '1 分钟'],
    [89, '1 分钟'],
    [90, '2 分钟'],
    [59 * 60, '59 分钟'],
    [59.5 * 60, '1 小时'],
    [3600, '1 小时'],
    [5400, '1 小时 30 分钟'],
    [7200, '2 小时'],
    [90_000, '25 小时'],
  ];
  for (const [seconds, expected] of cases) assert.equal(formatDuration(seconds), expected, `${seconds} 秒`);
  for (const value of [-1, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
    assert.equal(formatDuration(value), '', String(value));
  }
});

test('formatRate：比例写成百分数，保留一位小数；没有数据时不显示成 0%', () => {
  assert.equal(formatRate(null), '—');
  assert.equal(formatRate(Number.NaN), '—');
  assert.equal(formatRate(0), '0%');
  assert.equal(formatRate(0.0004), '0%');
  assert.equal(formatRate(0.0005), '0.1%');
  assert.equal(formatRate(0.05), '5%');
  assert.equal(formatRate(0.1111), '11.1%');
  assert.equal(formatRate(1), '100%');
  assert.equal(formatRate(1.5), '100%');
  assert.equal(formatRate(-0.2), '0%');
});

test('formatPercent：向下取整，没有完成之前不显示 100%', () => {
  assert.equal(formatPercent(0, 100), '0%');
  assert.equal(formatPercent(1, 100), '1%');
  assert.equal(formatPercent(1, 3), '33%');
  assert.equal(formatPercent(2, 3), '66%');
  assert.equal(formatPercent(999, 1000), '99%');
  assert.equal(formatPercent(8 * GIB - 1, 8 * GIB), '99%');
  assert.equal(formatPercent(100, 100), '100%');
  assert.equal(formatPercent(8 * GIB, 8 * GIB), '100%');
  // 超出范围的值收到 0–100 之内。
  assert.equal(formatPercent(150, 100), '100%');
  assert.equal(formatPercent(-5, 100), '0%');
});

test('formatPercent：总量未知或数值不正常时显示 0%，不出现 NaN', () => {
  for (const [done, total] of [
    [5, 0],
    [0, 0],
    [5, -1],
    [Number.NaN, 100],
    [5, Number.NaN],
    [Number.NaN, Number.NaN],
    [Number.POSITIVE_INFINITY, 100],
    [5, Number.POSITIVE_INFINITY],
  ] as Array<[number, number]>) {
    assert.equal(formatPercent(done, total), '0%', `${done} / ${total}`);
  }
});

test('taskLabel、formatLabel：契约里的每个取值都有中文名，不认识的原样显示', () => {
  assert.equal(taskLabel('chat'), '对话');
  assert.equal(taskLabel('other'), '其他');
  for (const task of TASK_IDS) {
    assert.ok(taskLabel(task).length > 0 && taskLabel(task) !== task, `任务 ${task} 应当有中文名`);
  }
  assert.equal(taskLabel('not-a-task'), 'not-a-task');
  // 对象原型上的名字不会被当成标签。
  assert.equal(taskLabel('constructor'), 'constructor');
  assert.equal(taskLabel('toString'), 'toString');

  assert.equal(formatLabel('gguf'), 'GGUF');
  assert.equal(formatLabel('safetensors'), 'SafeTensors');
  assert.equal(formatLabel('onnx-data'), 'ONNX 外部数据');
  for (const format of FILE_FORMATS) {
    assert.ok(formatLabel(format).length > 0 && formatLabel(format) !== format, `格式 ${format} 应当有显示名`);
  }
  assert.equal(formatLabel('zip'), 'zip');
  assert.equal(formatLabel('constructor'), 'constructor');
});

test('licenseLabel：常见许可证显示 SPDX 标识，「其他」显示发布者填写的名称', () => {
  assert.equal(licenseLabel(null), '未选择');
  assert.equal(licenseLabel(''), '未选择');
  assert.equal(licenseLabel('apache-2.0'), 'Apache-2.0');
  assert.equal(licenseLabel('mit'), 'MIT');
  assert.equal(licenseLabel('cc-by-nc-4.0'), 'CC-BY-NC-4.0');
  for (const id of LICENSE_IDS) {
    if (id === 'other') continue;
    assert.equal(licenseLabel(id), LICENSES[id].spdx ?? LICENSES[id].name, id);
    assert.ok(licenseLabel(id).length > 0, `许可证 ${id} 应当有显示名`);
  }
  assert.equal(licenseLabel('other', '  Damox 社区许可证 1.0  '), 'Damox 社区许可证 1.0');
  assert.equal(licenseLabel('other', ''), '其他许可证');
  assert.equal(licenseLabel('other', '   '), '其他许可证');
  assert.equal(licenseLabel('other', null), '其他许可证');
  assert.equal(licenseLabel('other'), '其他许可证');
  // 已选了常见许可证时，自定义名称不生效。
  assert.equal(licenseLabel('mit', '别的名字'), 'MIT');
  assert.equal(licenseLabel('not-a-license'), 'not-a-license');
  // 对象原型上的名字不会被当成许可证。
  for (const name of ['constructor', 'toString', '__proto__', 'hasOwnProperty']) {
    assert.equal(licenseLabel(name), name);
    assert.equal(formatLabel(name), name);
    assert.equal(taskLabel(name), name);
  }
});

test('shortDigest：保留开头 12 位和末尾 6 位', () => {
  const digest = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
  assert.equal(shortDigest(digest), '0123456789ab…abcdef');
  assert.equal(shortDigest(digest).length, 19);
});
