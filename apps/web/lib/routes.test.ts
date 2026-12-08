/**
 * 防回归：网页的固定路由不能被用户起的名字顶掉。
 *
 * 用户名占据网址的第一段（/:owner/:repo），所以 app/ 下每个固定的顶层路由都必须是注册不了的用户名；
 * 同样，任何与动态段并列的固定路由，都必须是那个动态段取不到的名字。
 * 新增路由后这里报错，说明要把名字加进契约里的保留名单（packages/contracts/src/constants.ts）。
 */
import assert from 'node:assert/strict';
import { existsSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { HANDLE_PATTERN, RESERVED_HANDLES, RESERVED_VERSIONS, validateHandle, validateRepoName, validateVersion } from '@damox/contracts';

const WEB_ROOT = fileURLToPath(new URL('..', import.meta.url));
const APP_DIR = join(WEB_ROOT, 'app');
const PUBLIC_DIR = join(WEB_ROOT, 'public');

const CODE_FILE = /\.(?:ts|tsx|js|jsx|mjs)$/;

interface Level {
  /** 相对 app/ 的目录，只用于报错时指出位置。 */
  where: string;
  /** 这一层的固定路径段（目录名，以及约定文件生成的地址）。 */
  statics: string[];
  /** 这一层的动态段，例如 [owner]；值是参数名。 */
  dynamics: Array<{ param: string; dir: string }>;
  /** 需要继续往下看的子目录。 */
  children: string[];
}

/**
 * 约定文件在网址里对应的名字；不是这类文件时返回 null。
 * 例：robots.ts → robots.txt，opengraph-image.tsx → opengraph-image，icon.svg → icon.svg。
 */
function metadataRoute(file: string): string | null {
  const dot = file.indexOf('.');
  const base = dot === -1 ? file : file.slice(0, dot);
  const generated = CODE_FILE.test(file);
  if (base === 'robots') return 'robots.txt';
  if (base === 'sitemap') return 'sitemap.xml';
  if (base === 'manifest') return generated ? 'manifest.webmanifest' : file;
  if (base === 'favicon') return file;
  if (['icon', 'apple-icon', 'opengraph-image', 'twitter-image'].includes(base)) {
    if (file.endsWith('.alt.txt')) return null;
    // 由代码生成的图片没有扩展名（/opengraph-image），静态文件保留扩展名（/icon.svg）。
    return generated ? base : file;
  }
  return null;
}

/** 读出一个目录这一层的路由；(分组) 和 @插槽 不占路径段，它们的内容并入当前这一层。 */
function readLevel(dir: string, level: Level = { where: relative(APP_DIR, dir) || '.', statics: [], dynamics: [], children: [] }): Level {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (!entry.isDirectory()) {
      const route = metadataRoute(entry.name);
      if (route) level.statics.push(route);
      continue;
    }
    // 下划线开头的是不参与路由的私有目录。
    if (entry.name.startsWith('_')) continue;
    if (entry.name.startsWith('@') || /^\([^.)][^)]*\)$/.test(entry.name)) {
      readLevel(full, level);
      continue;
    }
    const dynamic = /^\[{1,2}(?:\.\.\.)?([^\]]+)\]{1,2}$/.exec(entry.name);
    if (dynamic) {
      level.dynamics.push({ param: dynamic[1]!, dir: full });
      level.children.push(full);
      continue;
    }
    // (.)name 这类拦截路由和 %5Fname 这种转义写法，占用的路径段是去掉前缀、解码之后的名字。
    const segment = decodeURIComponent(entry.name.replace(/^\((?:\.{1,3})\)+/, ''));
    level.statics.push(segment);
    level.children.push(full);
  }
  return level;
}

function allLevels(dir: string = APP_DIR): Level[] {
  const level = readLevel(dir);
  return [level, ...level.children.flatMap((child) => allLevels(child))];
}

/** 每种动态段的取值规则：返回 true 表示这个名字有人能取到，会和固定路由撞上。 */
const NAMESPACES: Record<string, (name: string) => boolean> = {
  owner: (name) => validateHandle(name).ok,
  handle: (name) => validateHandle(name).ok,
  repo: (name) => validateRepoName(name).ok,
  version: (name) => validateVersion(name).ok,
};

const root = readLevel(APP_DIR);
const publicEntries = existsSync(PUBLIC_DIR) ? readdirSync(PUBLIC_DIR) : [];

test('读到了 app/ 的顶层路由（防止下面的检查因为什么都没读到而通过）', () => {
  assert.deepEqual(
    root.dynamics.map((item) => item.param),
    ['owner'],
    '网址第一段的动态部分应当只有用户名',
  );
  for (const known of ['explore', 'new', 'u', 'stars', 'settings', 'admin', 'login', 'welcome', 'terms', 'privacy', 'licenses', 'report', 'api', 'healthz']) {
    assert.ok(root.statics.includes(known), `应当读到顶层路由 /${known}，实际读到：${root.statics.join('、')}`);
  }
  assert.ok(root.statics.includes('robots.txt') && root.statics.includes('sitemap.xml'), '约定文件生成的地址也算在内');
  assert.ok(root.statics.includes('opengraph-image'), '由代码生成的分享图没有扩展名，会和用户名处在同一层');
});

test('每个顶层路由都是注册不了的用户名', () => {
  const taken = [...new Set([...root.statics, ...publicEntries, '_next', 'favicon.ico'])];
  const registrable = taken.filter((name) => validateHandle(name.toLowerCase()).ok);
  assert.deepEqual(
    registrable,
    [],
    `这些顶层路由可以被注册成用户名，/${registrable[0]}/… 会被用户主页的路由抢走或反过来把页面顶掉；请把它们加进 RESERVED_HANDLES：${registrable.join('、')}`,
  );
  // 符合用户名格式的那些，靠的是保留名单（而不是碰巧被别的规则挡住）。
  const missing = taken.filter((name) => HANDLE_PATTERN.test(name.toLowerCase()) && !RESERVED_HANDLES.includes(name.toLowerCase()));
  assert.deepEqual(missing, [], `不在 RESERVED_HANDLES 里的顶层路由：${missing.join('、')}`);
});

test('保留名单里的名字确实注册不了，大小写不同也一样', () => {
  for (const name of RESERVED_HANDLES) {
    assert.equal(validateHandle(name).ok, false, name);
    assert.equal(name, name.toLowerCase(), `保留名单按小写比较，名单里的写法也应当是小写：${name}`);
  }
  // 用户名只有小写，但判断是否保留时不区分大小写，换个大小写绕不过去。
  for (const name of ['Explore', 'ADMIN', 'Api', 'Settings']) assert.equal(validateHandle(name).ok, false, name);
  assert.equal(new Set(RESERVED_HANDLES).size, RESERVED_HANDLES.length, '保留名单没有重复项');
});

test('与动态段并列的固定路由，都是那个动态段取不到的名字', () => {
  const levels = allLevels();
  assert.ok(levels.length > 5, `应当遍历到多层路由，实际 ${levels.length} 层`);
  const checked: string[] = [];
  for (const level of levels) {
    for (const { param } of level.dynamics) {
      if (level.statics.length === 0) continue;
      const canBeTaken = NAMESPACES[param];
      assert.ok(
        canBeTaken,
        `app/${level.where} 下的动态段 [${param}] 旁边有固定路由（${level.statics.join('、')}），但测试不知道 ${param} 的取值规则；请在 NAMESPACES 里补上。`,
      );
      for (const name of level.statics) {
        assert.equal(
          canBeTaken(name) || canBeTaken(name.toLowerCase()),
          false,
          `app/${level.where}：有人可以把 [${param}] 取名为「${name}」，和同一层的固定路由撞上；需要在契约里把它列为保留名。`,
        );
        checked.push(`${level.where}/[${param}] ↔ ${name}`);
      }
    }
  }
  assert.ok(checked.length >= root.statics.length, '至少检查了顶层的全部固定路由');
});

test('版本号的保留字覆盖了接口里与版本号并列的固定路径', () => {
  // 接口有 /repos/{owner}/{repo}/releases/latest 这样的固定路径；网页的版本页是 /:owner/:repo/releases/:version。
  for (const name of RESERVED_VERSIONS) assert.equal(validateVersion(name).ok, false, name);
  for (const name of ['latest', 'Latest', 'NEW', 'draft']) assert.equal(validateVersion(name).ok, false, name);
});
