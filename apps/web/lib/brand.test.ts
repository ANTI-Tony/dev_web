import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { BRAND_INK, BRAND_MARK_PATH, BRAND_MARK_SIZE, BRAND_MARK_VIEWBOX } from './brand';
import { HOME_ICON, TAB_ICON, brandIconSvg } from './brand-icons';

const appFile = (name: string): Buffer => readFileSync(fileURLToPath(new URL(`../app/${name}`, import.meta.url)));
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** PNG 开头的 IHDR 里写着宽、高和颜色类型。 */
function pngInfo(png: Buffer): { width: number; height: number; colorType: number } {
  assert.deepEqual(png.subarray(0, 8), PNG_SIGNATURE, '不是 PNG');
  assert.equal(png.subarray(12, 16).toString('latin1'), 'IHDR');
  return { width: png.readUInt32BE(16), height: png.readUInt32BE(20), colorType: png.readUInt8(25) };
}

test('站标的路径：三片封闭的图形，只用直线和曲线，都落在方框里', () => {
  assert.equal(BRAND_MARK_VIEWBOX, `0 0 ${BRAND_MARK_SIZE} ${BRAND_MARK_SIZE}`);
  // 只有 M、L、C、Z 四种命令和数字；没有会让属性提前结束的字符。
  assert.match(BRAND_MARK_PATH, /^[MLCZ0-9. ]+$/);
  const shapes = BRAND_MARK_PATH.split('Z').filter(Boolean);
  assert.equal(shapes.length, 3, '三片刃');
  for (const shape of shapes) assert.match(shape, /^M[0-9. ]+[CL]/, '每一片从 M 开始');
  assert.ok(BRAND_MARK_PATH.endsWith('Z'));

  const numbers = BRAND_MARK_PATH.match(/[0-9]+(?:\.[0-9]+)?/g)!.map(Number);
  assert.equal(numbers.length % 2, 0, '坐标成对出现');
  const xs = numbers.filter((_, index) => index % 2 === 0);
  const ys = numbers.filter((_, index) => index % 2 === 1);
  for (const value of numbers) assert.ok(value >= 0 && value <= BRAND_MARK_SIZE, `坐标 ${value} 超出了方框`);
  // 图形撑满方框的高度，左右居中（控制点会比轮廓略微靠外，所以留一点余量）。
  assert.ok(Math.min(...ys) < 8 && Math.max(...ys) > BRAND_MARK_SIZE - 8, '上下应当撑满');
  const center = (Math.min(...xs) + Math.max(...xs)) / 2;
  assert.ok(Math.abs(center - BRAND_MARK_SIZE / 2) < 6, `左右没有居中：${center}`);
});

test('站点图标是由站标生成的那一份，没有过期', () => {
  // 改了站标的路径或者图标的画法之后要执行 npx tsx scripts/make-icons.ts。
  assert.equal(appFile('icon.svg').toString('utf8'), brandIconSvg(TAB_ICON), 'app/icon.svg 过期了：请执行 npx tsx scripts/make-icons.ts');
  const svg = brandIconSvg(TAB_ICON);
  assert.ok(svg.includes(`d="${BRAND_MARK_PATH}"`) && svg.includes(`fill="${BRAND_INK}"`));
  // 白色的底板：深色的标签栏上也看得见。
  assert.match(svg, /<rect width="640" height="640" rx="140\.8" fill="#fff"\/>/);
  // 站标留在底板里面，四周的留白相等。
  const transform = /translate\(([0-9.]+) ([0-9.]+)\) scale\(([0-9.]+)\)/.exec(svg)!;
  const [offsetX, offsetY, scale] = transform.slice(1).map(Number) as [number, number, number];
  assert.equal(offsetX, offsetY);
  assert.ok(Math.abs(offsetX * 2 + BRAND_MARK_SIZE * scale - 640) < 0.01, '站标加两边的留白应当正好是底板的边长');
  // 主屏幕图标：不带圆角（系统自己裁），留白更多。
  const home = brandIconSvg(HOME_ICON);
  assert.ok(!home.includes(' rx='));
  assert.ok(HOME_ICON.padding > TAB_ICON.padding);
});

test('favicon.ico 里是 16、32、48 三个尺寸的 PNG；apple-icon.png 是 180 像素、不透明', () => {
  const ico = appFile('favicon.ico');
  assert.deepEqual([ico.readUInt16LE(0), ico.readUInt16LE(2), ico.readUInt16LE(4)], [0, 1, 3]);
  const sizes: number[] = [];
  for (let index = 0; index < 3; index += 1) {
    const entry = ico.subarray(6 + index * 16, 22 + index * 16);
    const length = entry.readUInt32LE(8);
    const offset = entry.readUInt32LE(12);
    const info = pngInfo(ico.subarray(offset, offset + length));
    assert.equal(info.width, entry.readUInt8(0));
    assert.equal(info.height, info.width);
    // 带透明通道：圆角外面是透明的。
    assert.equal(info.colorType, 6);
    sizes.push(info.width);
  }
  assert.deepEqual(sizes, [16, 32, 48]);

  const apple = pngInfo(appFile('apple-icon.png'));
  assert.deepEqual([apple.width, apple.height], [180, 180]);
  // 主屏幕图标不能有透明：透明的地方在有些系统上会被填成黑色。
  assert.equal(apple.colorType, 2, 'apple-icon.png 应当是不带透明通道的 RGB');
});
