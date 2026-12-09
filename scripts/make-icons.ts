/**
 * 由站标的路径（apps/web/lib/brand.ts）生成站点图标，画法在 apps/web/lib/brand-icons.ts：
 *
 *   apps/web/app/icon.svg        页面声明的图标：白底圆角方块上的黑色站标
 *   apps/web/app/favicon.ico     同一张图的 16、32、48 像素版本
 *   apps/web/app/apple-icon.png  180 像素、不透明、不带圆角（系统自己会裁成圆角）
 *
 * 用法：npx tsx scripts/make-icons.ts
 *
 * 为什么还要 favicon.ico：页面的图标是 SVG，但浏览器在几种情况下不看页面里声明的图标，
 * 直接去取 /favicon.ico——Safari 的收藏夹和历史记录、站内跳转时页头被替换的那一瞬间、
 * 直接打开一个 JSON 或文件地址。没有这个文件时，每次都是一个 404，还要白白渲染一遍「页面不存在」。
 *
 * 做法：用系统里的 Chrome 把 SVG 按各个尺寸画成 PNG；ICO 里可以直接放 PNG，现在的浏览器都认。
 * 站标改了之后重新执行一遍，apps/web/lib/brand.test.ts 会检查生成的文件和路径是否一致。
 */
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import { HOME_ICON, TAB_ICON, brandIconSvg } from '../apps/web/lib/brand-icons';

const ICO_SIZES = [16, 32, 48];
const APPLE_SIZE = 180;
const root = fileURLToPath(new URL('..', import.meta.url));
const app = resolve(root, 'apps/web/app');

/** ICO 文件：6 字节的头，每张图 16 字节的目录项，后面依次是各张图的数据。 */
function packIco(images: Array<{ size: number; png: Buffer }>): Buffer {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); // 保留
  header.writeUInt16LE(1, 2); // 类型：图标
  header.writeUInt16LE(images.length, 4);
  let offset = header.length + images.length * 16;
  const entries = images.map(({ size, png }) => {
    const entry = Buffer.alloc(16);
    entry.writeUInt8(size >= 256 ? 0 : size, 0); // 宽
    entry.writeUInt8(size >= 256 ? 0 : size, 1); // 高
    entry.writeUInt8(0, 2); // 调色板颜色数：不用调色板
    entry.writeUInt8(0, 3); // 保留
    entry.writeUInt16LE(1, 4); // 色彩平面数
    entry.writeUInt16LE(32, 6); // 每像素位数
    entry.writeUInt32LE(png.length, 8);
    entry.writeUInt32LE(offset, 12);
    offset += png.length;
    return entry;
  });
  return Buffer.concat([header, ...entries, ...images.map((image) => image.png)]);
}

async function main(): Promise<void> {
  const tab = brandIconSvg(TAB_ICON);
  writeFileSync(resolve(app, 'icon.svg'), tab);

  const browser = await chromium.launch({ channel: process.env.E2E_BROWSER_CHANNEL ?? 'chrome' });
  try {
    /** 把一段 SVG 画成指定边长的 PNG。transparent 为真时保留圆角外面的透明。 */
    const render = async (svg: string, size: number, transparent: boolean): Promise<Buffer> => {
      const page = await browser.newPage({ viewport: { width: size, height: size }, deviceScaleFactor: 1 });
      try {
        await page.setContent(
          `<!doctype html><style>html,body{margin:0;background:${transparent ? 'transparent' : '#fff'}}svg{display:block;width:${size}px;height:${size}px}</style>${svg}`,
        );
        return await page.screenshot({ omitBackground: transparent, clip: { x: 0, y: 0, width: size, height: size } });
      } finally {
        await page.close();
      }
    };

    const images: Array<{ size: number; png: Buffer }> = [];
    for (const size of ICO_SIZES) images.push({ size, png: await render(tab, size, true) });
    writeFileSync(resolve(app, 'favicon.ico'), packIco(images));

    const apple = await render(brandIconSvg(HOME_ICON), APPLE_SIZE, false);
    writeFileSync(resolve(app, 'apple-icon.png'), apple);

    process.stdout.write(
      [
        `icon.svg        ${Buffer.byteLength(tab)} 字节`,
        `favicon.ico     ${images.map((image) => `${image.size}px ${image.png.length} 字节`).join('，')}`,
        `apple-icon.png  ${APPLE_SIZE}px ${apple.length} 字节`,
        '',
      ].join('\n'),
    );
  } finally {
    await browser.close();
  }
}

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`);
  process.exitCode = 1;
});
