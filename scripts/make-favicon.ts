/**
 * 由 apps/web/app/icon.svg 生成 apps/web/app/favicon.ico。
 *
 * 用法：npx tsx scripts/make-favicon.ts
 *
 * 为什么需要它：页面的图标是 SVG，但浏览器在几种情况下不看页面里声明的图标，
 * 直接去取 /favicon.ico——Safari 的收藏夹和历史记录、站内跳转时页头被替换的那一瞬间、
 * 直接打开一个 JSON 或文件地址。没有这个文件时，每次都是一个 404，还要白白渲染一遍「页面不存在」。
 *
 * 做法：用系统里的 Chrome 把 SVG 按 16、32、48 像素各画一张透明底的 PNG，
 * 再按 ICO 的格式装在一起（ICO 里可以直接放 PNG，现在的浏览器都认）。图标改了之后重新执行一遍。
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const SIZES = [16, 32, 48];
const root = fileURLToPath(new URL('..', import.meta.url));
const source = resolve(root, 'apps/web/app/icon.svg');
const target = resolve(root, 'apps/web/app/favicon.ico');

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
  const svg = readFileSync(source, 'utf8');
  const browser = await chromium.launch({ channel: process.env.E2E_BROWSER_CHANNEL ?? 'chrome' });
  try {
    const images: Array<{ size: number; png: Buffer }> = [];
    for (const size of SIZES) {
      const page = await browser.newPage({ viewport: { width: size, height: size }, deviceScaleFactor: 1 });
      await page.setContent(
        `<!doctype html><style>html,body{margin:0;background:transparent}svg{display:block;width:${size}px;height:${size}px}</style>${svg}`,
      );
      images.push({ size, png: await page.screenshot({ omitBackground: true, clip: { x: 0, y: 0, width: size, height: size } }) });
      await page.close();
    }
    writeFileSync(target, packIco(images));
    process.stdout.write(`已生成 ${target}：${images.map((image) => `${image.size}px ${image.png.length} 字节`).join('，')}\n`);
  } finally {
    await browser.close();
  }
}

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`);
  process.exitCode = 1;
});
