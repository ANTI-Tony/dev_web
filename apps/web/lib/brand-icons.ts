/**
 * 站点图标的画法：一块白色的底板，站标居中。scripts/make-icons.ts 用它生成 app/icon.svg、
 * app/favicon.ico 和 app/apple-icon.png；lib/brand.test.ts 用它核对生成的文件没有过期。
 *
 * 为什么是白底方块而不是透明底：浏览器的标签栏有深有浅（深色模式、无痕窗口），黑色的图形放在深色的
 * 标签栏上看不见；带着自己的底色，在哪里都认得出来，也和定稿的站标（白底黑图）是同一个样子。
 */
import { BRAND_INK, BRAND_MARK_PATH, BRAND_MARK_SIZE } from './brand';

export interface IconShape {
  /** 站标四周的留白，占边长的比例。 */
  padding: number;
  /** 底板的圆角，占边长的比例；0 是直角。 */
  radius: number;
}

/** 标签栏里的小图标：留白少一些，站标尽量大。 */
export const TAB_ICON: IconShape = { padding: 0.08, radius: 0.22 };
/** 主屏幕图标：系统会再裁一圈圆角，所以自己不带圆角，留白多一些。 */
export const HOME_ICON: IconShape = { padding: 0.14, radius: 0 };

/** 底板的边长（画布坐标）。 */
const TILE = 640;

const number = (value: number): string => String(Math.round(value * 1000) / 1000);

export function brandIconSvg({ padding, radius }: IconShape): string {
  const scale = (TILE * (1 - 2 * padding)) / BRAND_MARK_SIZE;
  const offset = TILE * padding;
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${TILE} ${TILE}">`,
    `  <rect width="${TILE}" height="${TILE}"${radius > 0 ? ` rx="${number(TILE * radius)}"` : ''} fill="#fff"/>`,
    `  <path transform="translate(${number(offset)} ${number(offset)}) scale(${number(scale)})" fill="${BRAND_INK}" d="${BRAND_MARK_PATH}"/>`,
    '</svg>',
    '',
  ].join('\n');
}
