#!/usr/bin/env node
/**
 * 运行单元测试与集成测试。
 *
 * 用法（在各个包的目录里）：node ../../scripts/run-tests.mjs [--serial] <目录或文件>…
 *
 * 为什么不用 `node --test "src/**\/*.test.ts"`：Node 21 起 `--test` 才会自己展开通配符，
 * 在 Node 20 上带引号的通配符会被当成文件名而找不到；不带引号又依赖 shell 是否支持 `**`。
 * 这里自己找出测试文件再交给 Node，各个版本和各种 shell 下行为一致。
 *
 * --serial：测试文件一个接一个地运行。共用同一个测试数据库的测试需要它。
 * 其余以 -- 开头的参数原样传给 Node（例如 --test-name-pattern=…）。
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const args = process.argv.slice(2);
const serial = args.includes('--serial');
const passthrough = args.filter((arg) => arg.startsWith('--') && arg !== '--serial');
const roots = args.filter((arg) => !arg.startsWith('--'));
const SKIP = new Set(['node_modules', '.next', 'dist', 'coverage', '.turbo']);
const TEST_FILE = /\.test\.(?:ts|tsx|mts)$/;

function collect(path, found) {
  const stat = statSync(path);
  if (stat.isFile()) {
    if (TEST_FILE.test(path)) found.push(path);
    return;
  }
  for (const entry of readdirSync(path, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (!SKIP.has(entry.name)) collect(join(path, entry.name), found);
    } else if (TEST_FILE.test(entry.name)) {
      found.push(join(path, entry.name));
    }
  }
}

if (roots.length === 0) {
  console.error('用法：node scripts/run-tests.mjs [--serial] <目录或文件>…');
  process.exit(2);
}

const files = [];
for (const root of roots) {
  // 某个目录不存在不算错（不是每个包都同时有 src 和 test）。
  if (existsSync(root)) collect(root, files);
}
files.sort();

if (files.length === 0) {
  console.error(`没有找到测试文件：${roots.join('、')}`);
  process.exit(1);
}

const nodeArgs = ['--import', 'tsx', '--test', ...(serial ? ['--test-concurrency=1'] : []), ...passthrough, ...files];
const result = spawnSync(process.execPath, nodeArgs, { stdio: 'inherit' });
if (result.error) {
  console.error(result.error.message);
  process.exit(1);
}
process.exit(result.status ?? 1);
