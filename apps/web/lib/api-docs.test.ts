import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { S, detectFileFormat, normalizeFilePath, routes, type RouteDef } from '@damox/contracts';
import { openapiDocument } from '@damox/contracts/openapi';
import { MAX_FIELD_DEPTH, buildApiDocs, operationAnchor, schemaAnchor, shapeOf, tagAnchor, type DocOperation, type TypePart } from './api-docs';
import {
  EXAMPLE,
  EXAMPLE_DOWNLOAD_GRANT,
  EXAMPLE_ERROR,
  EXAMPLE_MANIFEST,
  EXAMPLE_RATE_LIMIT_ERROR,
  EXAMPLE_REPO_DETAIL,
  EXAMPLE_REPO_PAGE,
  EXAMPLE_VALIDATION_ERROR,
  downloadLatestScript,
  quickstartCommands,
} from './api-docs-examples';

const docs = buildApiDocs(openapiDocument);
const operations = docs.tags.flatMap((tag) => tag.operations);
const operation = (id: string): DocOperation => {
  const found = operations.find((item) => item.id === id);
  assert.ok(found, `文档里没有接口 ${id}`);
  return found;
};
const typeText = (parts: readonly TypePart[]): string => parts.map((part) => part.text).join('');

test('文档页列出了契约里的每一个接口，不多也不少', () => {
  const expected = (Object.values(routes) as RouteDef[]).map((route) => `${route.method.toUpperCase()} ${route.path}`).sort();
  assert.deepEqual(operations.map((item) => `${item.method} ${item.path}`).sort(), expected);
  assert.equal(docs.operationCount, expected.length);
  assert.deepEqual(operations.map((item) => item.id).sort(), Object.keys(routes).sort());
  for (const item of operations) assert.ok(item.summary.length > 0, `${item.id} 没有摘要`);
});

test('分组沿用契约里的顺序，每组都有锚点和说明', () => {
  const declared = (openapiDocument.tags as Array<{ name: string }>).map((tag) => tag.name);
  assert.deepEqual(docs.tags.map((tag) => tag.name), declared);
  const slugs = docs.tags.map((tag) => tag.slug);
  assert.equal(new Set(slugs).size, slugs.length, '分组的锚点不能重复');
  for (const tag of docs.tags) {
    assert.match(tag.slug, /^[a-z0-9-]+$/, `${tag.name} 的锚点应当是英文小写`);
    assert.ok(tag.description.length > 0, `${tag.name} 没有说明`);
    assert.ok(tag.operations.length > 0);
  }
});

test('页面内的锚点互不相同', () => {
  const anchors = [
    ...docs.tags.map((tag) => tagAnchor(tag.slug)),
    ...operations.map((item) => operationAnchor(item.id)),
    ...docs.schemas.map((schema) => schemaAnchor(schema.name)),
  ];
  assert.equal(new Set(anchors).size, anchors.length);
});

test('身份要求与路由表一致', () => {
  for (const route of Object.values(routes) as RouteDef[]) {
    assert.equal(operation(route.id).auth, route.auth, route.id);
  }
});

test('类型里的每个链接都指向存在的数据结构', () => {
  const names = new Set(docs.schemas.map((schema) => schema.name));
  const check = (parts: readonly TypePart[] | null | undefined, where: string) => {
    for (const part of parts ?? []) if (part.ref) assert.ok(names.has(part.ref), `${where} 引用了不存在的 ${part.ref}`);
  };
  for (const item of operations) {
    for (const param of [...item.pathParams, ...item.queryParams, ...item.headerParams]) check(param.type, `${item.id}.${param.name}`);
    check(item.body?.type, `${item.id} 的请求体`);
    for (const field of item.body?.fields ?? []) check(field.type, `${item.id}.${field.path}`);
    for (const response of item.success) check(response.body, `${item.id} 的响应`);
  }
  for (const schema of docs.schemas) for (const field of schema.fields) check(field.type, `${schema.name}.${field.path}`);
});

test('每个参数、字段和数据结构都有说明', () => {
  const missing: string[] = [];
  for (const item of operations) {
    for (const param of [...item.pathParams, ...item.queryParams, ...item.headerParams]) {
      if (!param.description) missing.push(`${item.id} 的参数 ${param.name}`);
    }
    for (const field of item.body?.fields ?? []) if (!field.description) missing.push(`${item.id} 请求体的 ${field.path}`);
  }
  for (const schema of docs.schemas) {
    if (!schema.description) missing.push(schema.name);
    for (const field of schema.fields) if (!field.description) missing.push(`${schema.name}.${field.path}`);
  }
  assert.deepEqual(missing, []);
});

test('参数按位置分开：路径、查询、请求头', () => {
  const list = operation('listRepos');
  assert.deepEqual(list.pathParams, []);
  assert.deepEqual(list.queryParams.map((param) => param.name), ['q', 'task', 'format', 'license', 'owner', 'sort', 'cursor', 'limit']);
  assert.ok(list.queryParams.every((param) => !param.required), '搜索的条件都是可选的');
  const sort = list.queryParams.find((param) => param.name === 'sort')!;
  assert.deepEqual(sort.notes, [
    { label: '可选值', codes: ['updated', 'stars'] },
    { label: '默认', codes: ['updated'] },
  ]);
  const task = list.queryParams.find((param) => param.name === 'task')!;
  assert.deepEqual(task.type, [{ text: 'TaskId', ref: 'TaskId' }]);

  const repo = operation('getRepo');
  assert.deepEqual(repo.pathParams.map((param) => [param.name, param.required]), [['owner', true], ['slug', true]]);

  assert.deepEqual(operation('createRepo').headerParams.map((param) => [param.name, param.required]), [['Idempotency-Key', false]]);
  assert.deepEqual(operation('updateRepo').headerParams.map((param) => [param.name, param.required]), [['If-Match', true]]);
  assert.deepEqual(operation('getMeta').headerParams, []);

  // 路径里的 {id} 说清楚是哪一种资源的 ID。
  assert.equal(operation('getRelease').pathParams[0]!.description, '版本 ID。');
  assert.equal(operation('abortUpload').pathParams[0]!.description, '上传会话 ID。');
  assert.equal(operation('adminFreezeUser').pathParams[0]!.description, '用户 ID。');
});

test('请求体列出字段、是否必填和取值约束', () => {
  const body = operation('createUpload').body;
  assert.ok(body);
  assert.deepEqual(body.type, [{ text: 'CreateUploadRequest', ref: 'CreateUploadRequest' }]);
  assert.deepEqual(
    body.fields.map((field) => [field.path, typeText(field.type), field.required]),
    [
      ['path', 'string', true],
      ['sizeBytes', 'integer', true],
      ['sha256', 'string', false],
    ],
  );
  assert.deepEqual(body.fields[0]!.notes, [{ text: '1–1024 个字符' }]);
  assert.deepEqual(body.fields[1]!.notes, [{ text: '不小于 1' }]);
  assert.deepEqual(body.fields[2]!.notes, [{ label: '格式', codes: ['^[0-9a-f]{64}$'] }]);
  assert.equal(operation('getRepo').body, null);
  // 数组：项数和每一项的范围都写出来。
  const sign = operation('signUploadParts').body!.fields[0]!;
  assert.equal(typeText(sign.type), 'integer[]');
  assert.deepEqual(sign.notes, [{ text: '1–32 项' }, { text: '每项 1–10000' }]);
});

test('响应分成成功和出错两部分，状态码按大小排列', () => {
  const upload = operation('createUpload');
  assert.deepEqual(upload.success.map((item) => [item.status, typeText(item.body ?? [])]), [
    ['200', 'CreateUploadResponse'],
    ['201', 'CreateUploadResponse'],
  ]);
  assert.deepEqual(upload.errors.map((item) => item.status), ['400', '401', '403', '404', '409', '413', '422', '429', '500', '503']);

  const download = operation('downloadFile');
  assert.deepEqual(download.success, [{ status: '302', description: '跳转', body: null }]);
  assert.equal(operation('deleteRepo').success[0]!.body, null);
  assert.equal(operation('completeUpload').success[0]!.status, '202');
});

test('内层的字段带上完整的名字和层级', () => {
  const detail = docs.schemas.find((schema) => schema.name === 'RepoDetail')!;
  const viewer = detail.fields.filter((field) => field.path.startsWith('viewer'));
  assert.deepEqual(
    viewer.map((field) => [field.path, field.depth, typeText(field.type)]),
    [
      ['viewer', 0, 'object'],
      ['viewer.starred', 1, 'boolean'],
      ['viewer.isOwner', 1, 'boolean'],
      ['viewer.canEdit', 1, 'boolean'],
    ],
  );
  // 可以为 null 的内联对象同样展开。
  const moderation = detail.fields.filter((field) => field.path.startsWith('moderation'));
  assert.deepEqual(moderation.map((field) => [field.path, typeText(field.type)]), [
    ['moderation', 'object | null'],
    ['moderation.takenDownAt', 'string <date-time>'],
    ['moderation.reason', 'string'],
  ]);
  // 数组里的内联对象用 [] 标出。
  const error = docs.schemas.find((schema) => schema.name === 'Error')!;
  assert.deepEqual(
    error.fields.map((field) => [field.path, field.depth, field.required]),
    [
      ['error', 0, true],
      ['error.code', 1, true],
      ['error.message', 1, true],
      ['error.requestId', 1, true],
      ['error.details', 1, false],
      ['error.issues', 1, false],
      ['error.issues[].path', 2, true],
      ['error.issues[].code', 2, true],
      ['error.issues[].message', 2, true],
      ['error.retryAfterSeconds', 1, false],
    ],
  );
  assert.equal(typeText(error.fields.find((field) => field.path === 'error.issues')!.type), 'object[]');
  // 字段自己没有写说明时，用它引用的数据结构的说明；写了就用自己的。
  const owner = detail.fields.find((field) => field.path === 'owner')!;
  assert.deepEqual(owner.type, [{ text: 'UserRef', ref: 'UserRef' }]);
  assert.equal(owner.description, '发布者。');
});

test('字段的层级不超过样式表里写了缩进的层数', () => {
  const deepest = Math.max(
    ...docs.schemas.flatMap((schema) => schema.fields.map((field) => field.depth)),
    ...operations.flatMap((item) => (item.body?.fields ?? []).map((field) => field.depth)),
  );
  assert.ok(deepest >= 2, '至少有两层的内联结构（例如 error.issues[].path）');
  assert.ok(deepest <= MAX_FIELD_DEPTH, `出现了第 ${deepest} 层的字段：样式表和 MAX_FIELD_DEPTH 要一起加`);
  const css = readFileSync(fileURLToPath(new URL('../app/globals.css', import.meta.url)), 'utf8');
  for (let depth = 1; depth <= MAX_FIELD_DEPTH; depth += 1) {
    assert.ok(css.includes(`.doc-table tbody th[data-depth='${depth}']`), `样式表里缺第 ${depth} 层的缩进`);
  }
});

test('类型写法', () => {
  const text = (schema: Record<string, unknown>) => typeText(shapeOf(schema).type);
  assert.equal(text({ type: 'string', format: 'uuid' }), 'string <uuid>');
  assert.equal(text({ type: ['string', 'null'] }), 'string | null');
  assert.equal(text({ anyOf: [{ $ref: '#/components/schemas/LicenseId' }, { type: 'null' }] }), 'LicenseId | null');
  assert.equal(text({ anyOf: [{ type: 'string', format: 'uuid' }, { type: 'null' }] }), 'string <uuid> | null');
  assert.equal(text({ type: 'array', items: { $ref: '#/components/schemas/RepoSummary' } }), 'RepoSummary[]');
  assert.equal(text({ type: 'array', items: { type: ['string', 'null'] } }), '(string | null)[]');
  assert.equal(text({ type: 'object', propertyNames: { type: 'string' }, additionalProperties: {} }), 'object');
  assert.deepEqual(shapeOf({ type: 'object', additionalProperties: {} }).notes, [{ text: '键和值不固定' }]);
  assert.equal(text({}), 'any');

  assert.deepEqual(shapeOf({ type: 'string', const: 'v1' }).notes, [{ label: '固定为', codes: ['v1'] }]);
  assert.deepEqual(shapeOf({ type: 'boolean', const: true }).notes, [{ label: '固定为', codes: ['true'] }]);
  assert.deepEqual(shapeOf({ type: 'integer', default: 20, minimum: 1, maximum: 50 }).notes, [{ label: '默认', codes: ['20'] }, { text: '1–50' }]);
  assert.deepEqual(shapeOf({ type: 'integer', minimum: 0 }).notes, [], '不小于 0 对数量和大小来说不言自明，不写');
  assert.deepEqual(shapeOf({ type: 'integer', maximum: 64 }).notes, [{ text: '不超过 64' }]);
  assert.deepEqual(shapeOf({ type: 'string', maxLength: 200 }).notes, [{ text: '最多 200 个字符' }]);
  assert.deepEqual(shapeOf({ type: 'string', minLength: 10 }).notes, [{ text: '至少 10 个字符' }]);
  assert.deepEqual(shapeOf({ type: 'array', items: { type: 'string' }, maxItems: 10 }).notes, [{ text: '最多 10 项' }]);
});

test('枚举类型列出可选值，并且有逐个解释的说明', () => {
  const state = docs.schemas.find((schema) => schema.name === 'ReleaseState')!;
  assert.deepEqual(state.fields, []);
  assert.deepEqual(state.notes, [{ label: '可选值', codes: ['draft', 'published', 'removed', 'taken_down'] }]);
  for (const schema of docs.schemas) {
    const values = schema.notes.find((note) => note.label === '可选值')?.codes ?? [];
    // 值本身就是名字的（任务标签、格式、许可证）不用逐个解释；状态类的每个值都要在说明里出现。
    if (!/State$|Status|Action$|Category$|Role$/.test(schema.name)) continue;
    for (const value of values) assert.ok(schema.description.includes(value), `${schema.name} 的说明里没有解释 ${value}`);
  }
});

test('数据结构标出被哪些接口直接使用', () => {
  const usage = (name: string) => docs.schemas.find((schema) => schema.name === name)!.usedBy;
  assert.deepEqual(usage('CreateRepoRequest'), [{ operationId: 'createRepo', label: 'POST /repos', role: 'request' }]);
  assert.ok(usage('RepoDetail').some((item) => item.operationId === 'getRepo' && item.role === 'response'));
  assert.deepEqual(usage('UserRef'), [], '只被别的结构引用的不算');
  for (const schema of docs.schemas) for (const item of schema.usedBy) operation(item.operationId);
});

test('概览里的数字取自契约', () => {
  assert.equal(docs.version, (openapiDocument.info as { version: string }).version);
  assert.equal(docs.openapi, '3.1.0');
  assert.equal(docs.sessionCookie, '__Host-damox_session');
  assert.deepEqual(docs.pageSize, { min: 1, max: 50, default: 20 });
  assert.deepEqual(docs.errorStatuses.map((item) => item.status), ['400', '401', '403', '404', '409', '410', '413', '422', '429', '500', '503']);
  for (const item of docs.errorStatuses) assert.ok(item.description.length > 0);
});

test('快速上手里的示例响应符合契约', () => {
  // 解析之后和原样完全相同：既没有缺字段，也没有契约里不存在的字段。
  assert.deepEqual(S.RepoPage.parse(EXAMPLE_REPO_PAGE), EXAMPLE_REPO_PAGE);
  assert.deepEqual(S.RepoDetail.parse(EXAMPLE_REPO_DETAIL), EXAMPLE_REPO_DETAIL);
  assert.deepEqual(S.Manifest.parse(EXAMPLE_MANIFEST), EXAMPLE_MANIFEST);
  assert.deepEqual(S.DownloadGrant.parse(EXAMPLE_DOWNLOAD_GRANT), EXAMPLE_DOWNLOAD_GRANT);
  for (const example of [EXAMPLE_ERROR, EXAMPLE_VALIDATION_ERROR, EXAMPLE_RATE_LIMIT_ERROR]) {
    assert.deepEqual(S.ErrorBody.parse(example), example);
  }
  // 几个例子讲的是同一个仓库、同一个版本、同一个文件。
  assert.equal(EXAMPLE_REPO_DETAIL.latestReleaseId, EXAMPLE_MANIFEST.releaseId);
  assert.equal(EXAMPLE_REPO_DETAIL.latestVersion, EXAMPLE_MANIFEST.version);
  assert.equal(EXAMPLE_REPO_DETAIL.slug, EXAMPLE_MANIFEST.repo);
  assert.equal(EXAMPLE_REPO_DETAIL.owner.handle, EXAMPLE_MANIFEST.owner);
  assert.equal(EXAMPLE_MANIFEST.files[0]!.id, EXAMPLE.fileId);
  assert.equal(EXAMPLE_MANIFEST.files[0]!.sha256, EXAMPLE_DOWNLOAD_GRANT.sha256);
  assert.equal(EXAMPLE_MANIFEST.totalSizeBytes, EXAMPLE_MANIFEST.files.reduce((sum, file) => sum + file.sizeBytes, 0));
});

// ---------------------------------------------------------------------------
// 文档里给人复制的命令
// ---------------------------------------------------------------------------

const DOC_BASE = 'https://damox.test/api/v1';
const steps = quickstartCommands(DOC_BASE);
const wholeScript = downloadLatestScript(DOC_BASE);
/** 页面上每一段可以复制的命令。 */
const snippets: Record<string, string> = { ...steps, script: wholeScript };

test('文档里的命令只用到存在的、不需要登录的读取接口', () => {
  const templates = (Object.values(routes) as RouteDef[])
    .filter((route) => route.method === 'get')
    .map((route) => ({ route, pattern: new RegExp(`^${route.path.replace(/\{[^}]+\}/g, '[^/]+')}$`) }));
  const used = new Set<string>();
  for (const [name, snippet] of Object.entries(snippets)) {
    for (const match of snippet.matchAll(/"\$BASE(\/[^"]*)"/g)) {
      const path = match[1]!.replace(/\?.*$/, '').replace(/\$[A-Za-z]+/g, 'x');
      const found = templates.filter((item) => item.pattern.test(path));
      assert.equal(found.length, 1, `${name} 里的 ${match[1]} 应当恰好对上一个 GET 接口`);
      const { route } = found[0]!;
      assert.ok(route.auth === 'public' || route.auth === 'optional', `${route.id} 需要登录，不能写进给脚本用的例子`);
      used.add(route.id);
    }
    assert.ok(!/-X\s|--request|--data|\s-d\s/.test(snippet), `${name} 不应当发出会修改数据的请求`);
  }
  assert.deepEqual([...used].sort(), ['createDownloadGrant', 'downloadFile', 'getManifest', 'getRepo', 'listRepos']);
});

test('文档里的命令可以直接粘贴到终端：没有注释、没有 exit、不占用 zsh 的特殊变量', () => {
  // zsh 里有特殊含义的变量名：给它们赋值会改掉 shell 自己的状态（path 就是 PATH）。
  const zshSpecial = new Set(
    'path cdpath fpath manpath mailpath module_path fignore psvar status prompt argv pipestatus signals watch histchars options aliases functions commands parameters dirstack history jobdirs jobtexts jobstates nameddirs userdirs modules builtins reswords widgets keymaps langinfo terminfo termcap errnos sysparams funcstack functrace match mbegin mend reply'.split(
      ' ',
    ),
  );
  const reserved = new Set('PATH HOME USER SHELL PWD OLDPWD IFS LANG TERM UID EUID GID HOST HOSTNAME RANDOM SECONDS LINENO REPLY PROMPT PS1 PS2 TMPDIR EDITOR PAGER MAIL'.split(' '));
  for (const [name, snippet] of Object.entries(snippets)) {
    const syntax = spawnSync('/bin/sh', ['-n'], { input: snippet, encoding: 'utf8' });
    assert.equal(syntax.status, 0, `${name}：${syntax.stderr}`);
    // 交互式的 zsh 默认不把 # 当注释：带注释的赋值不会生效。
    assert.ok(!snippet.includes('#'), `${name} 里不能有 #`);
    assert.ok(!/\bexit\b/.test(snippet), `${name} 里不能有 exit：粘贴到终端里会把终端关掉`);
    // 交互式的 bash 和 zsh 里，感叹号会触发历史展开，放在双引号里也一样。
    assert.ok(!snippet.includes('!'), `${name} 里不能有感叹号`);
    const assigned = [
      ...[...snippet.matchAll(/^\s*([A-Za-z_][A-Za-z0-9_]*)=/gm)].map((match) => match[1]!),
      ...[...snippet.matchAll(/\bread -r ([a-z_ ]+);/g)].flatMap((match) => match[1]!.trim().split(/\s+/)),
    ];
    for (const variable of assigned) {
      assert.ok(!zshSpecial.has(variable.toLowerCase()) || variable !== variable.toLowerCase(), `${name} 用了 zsh 的特殊变量 ${variable}`);
      assert.ok(!reserved.has(variable), `${name} 改写了环境变量 ${variable}`);
    }
  }
  assert.ok(wholeScript.includes('read -r id sha name;'), '下面几条检查假定循环变量叫 name');
  // 文件路径来自发布者：凡是用到它的地方，都在引号里并且带 ./ 前缀（或者只是交给 dirname、printf 当参数）。
  const rest = wholeScript
    .replaceAll('read -r id sha name;', '')
    .replaceAll('"./$name"', '')
    .replaceAll('"./$(dirname "$name")"', '')
    .replaceAll(`printf '%s  ./%s\\n' "$sha" "$name"`, '');
  assert.ok(!rest.includes('$name'), '脚本里有没加保护就使用文件路径的地方');
});

/** 这台机器上能用的 shell。最后一种模拟的是「把命令粘贴进 macOS 默认的终端」：交互式的 zsh，从标准输入读命令。 */
const hasTool = (name: string): boolean => spawnSync('/bin/sh', ['-c', `command -v ${name}`], { encoding: 'utf8' }).status === 0;
const SHELLS: Array<{ label: string; command: string; args: string[]; paste: boolean }> = [
  { label: 'sh', command: '/bin/sh', args: ['-c'], paste: false },
  ...(hasTool('bash') ? [{ label: 'bash', command: 'bash', args: ['-c'], paste: false }] : []),
  ...(hasTool('zsh')
    ? [
        { label: 'zsh', command: 'zsh', args: ['-f', '-c'], paste: false },
        { label: '粘贴到交互式的 zsh', command: 'zsh', args: ['-f', '-i'], paste: true },
      ]
    : []),
];
const missingTools = ['curl', 'jq', 'shasum'].filter((tool) => !hasTool(tool)).join('、');

function runShell(shell: (typeof SHELLS)[number], script: string, cwd: string): Promise<{ status: number | null; stdout: string; output: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(shell.command, shell.paste ? shell.args : [...shell.args, script], { cwd, env: { ...process.env, LC_ALL: 'C' } });
    // 收齐了再解码：输出里有中文，按块解码会在块的边界上把一个字拆坏。
    const stdout: Buffer[] = [];
    const output: Buffer[] = [];
    child.stdout.on('data', (chunk: Buffer) => {
      stdout.push(chunk);
      output.push(chunk);
    });
    child.stderr.on('data', (chunk: Buffer) => {
      output.push(chunk);
    });
    child.on('error', reject);
    child.on('close', (status) => resolve({ status, stdout: Buffer.concat(stdout).toString('utf8'), output: Buffer.concat(output).toString('utf8') }));
    child.stdin.end(shell.paste ? `${script}\n` : '');
  });
}

interface FakeFile {
  id: string;
  path: string;
  content: string;
}

const sha256 = (data: string): string => createHash('sha256').update(data).digest('hex');

/** 服务端接受的文件名里，对 shell 最不友好的几种。 */
const CONFIG_FILE_ID = '0193a6c4-2a77-7c15-a3d2-6e1f9b8c4d58';
const FAKE_FILES: FakeFile[] = [
  { id: EXAMPLE.fileId, path: EXAMPLE.fileName, content: 'GGUF-weights-0123456789' },
  { id: CONFIG_FILE_ID, path: 'tokenizer/config.json', content: '{"a":1}' },
  { id: '0193a6c4-2a77-7c15-a3d2-6e1f9b8c4d59', path: '-dash name.txt', content: 'leading dash and a space' },
  {
    id: '0193a6c4-2a77-7c15-a3d2-6e1f9b8c4d5a',
    path: "sub dir/it's $(touch pwned) `touch pwned2` $HOME ~ & ; (1) 模型.safetensors",
    content: 'tensor-bytes',
  },
];

/** 一个还没有发布过任何版本的仓库：详情读得到，但没有最新版本。 */
const UNRELEASED_REPO = 'still-a-draft';
const UNRELEASED_REPO_DETAIL: typeof EXAMPLE_REPO_DETAIL = { ...EXAMPLE_REPO_DETAIL, slug: UNRELEASED_REPO, latestVersion: null, latestReleaseId: null };

/** 和真实接口形状一致的假服务：读仓库、读清单、跳转下载（支持断点续传）、下载授权。 */
async function startFakeApi() {
  const hits: string[] = [];
  const state = { corrupt: null as string | null };
  const manifest = {
    ...EXAMPLE_MANIFEST,
    files: FAKE_FILES.map((file) => ({
      id: file.id,
      path: file.path,
      sizeBytes: Buffer.byteLength(file.content),
      sha256: sha256(file.content),
      format: detectFileFormat(file.path)!,
    })),
    totalSizeBytes: FAKE_FILES.reduce((sum, file) => sum + Buffer.byteLength(file.content), 0),
  };
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    hits.push(`${url.pathname}${url.search}`);
    const send = (status: number, body: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(body));
    };
    const origin = `http://${req.headers.host}`;
    if (url.pathname === '/api/v1/repos') {
      return url.search === '?q=chat&limit=5' ? send(200, EXAMPLE_REPO_PAGE) : send(400, EXAMPLE_VALIDATION_ERROR);
    }
    if (url.pathname === `/api/v1/repos/${EXAMPLE.owner}/${EXAMPLE.repo}`) return send(200, EXAMPLE_REPO_DETAIL);
    if (url.pathname === `/api/v1/repos/${EXAMPLE.owner}/${UNRELEASED_REPO}`) return send(200, UNRELEASED_REPO_DETAIL);
    if (url.pathname === `/api/v1/releases/${EXAMPLE.releaseId}/manifest`) return send(200, manifest);
    const entry = /^\/api\/v1\/releases\/([^/]+)\/files\/([^/]+)\/(content|download)$/.exec(url.pathname);
    const file = entry && entry[1] === EXAMPLE.releaseId ? FAKE_FILES.find((item) => item.id === entry[2]) : undefined;
    if (entry && file && entry[3] === 'content') {
      // 和真实的接口一样：跳转到另一个地址，由那里给出文件。
      res.writeHead(302, { location: `/blob/${file.id}` });
      return res.end();
    }
    if (entry && file) {
      return send(200, {
        ...EXAMPLE_DOWNLOAD_GRANT,
        url: `${origin}/blob/${file.id}`,
        sizeBytes: Buffer.byteLength(file.content),
        sha256: sha256(file.content),
        path: file.path,
        fileName: file.path.split('/').pop()!,
      });
    }
    const blob = /^\/blob\/([^/]+)$/.exec(url.pathname);
    const stored = blob ? FAKE_FILES.find((item) => item.id === blob[1]) : undefined;
    if (stored) {
      const data = Buffer.from(state.corrupt === stored.id ? 'tampered' : stored.content);
      const range = /^bytes=(\d+)-$/.exec(req.headers.range ?? '');
      const start = range ? Number(range[1]) : 0;
      if (range && start >= data.length) {
        res.writeHead(416, { 'content-range': `bytes */${data.length}` });
        return res.end();
      }
      res.writeHead(range ? 206 : 200, {
        'content-type': 'application/octet-stream',
        'content-length': data.length - start,
        'accept-ranges': 'bytes',
        ...(range ? { 'content-range': `bytes ${start}-${data.length - 1}/${data.length}` } : {}),
      });
      return res.end(data.subarray(start));
    }
    return send(404, EXAMPLE_ERROR);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    base: `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`,
    hits,
    state,
    manifest,
    blobHits: () => hits.filter((path) => path.startsWith('/blob/')),
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

test('测试用的假服务和真实接口对得上', async () => {
  const api = await startFakeApi();
  try {
    assert.deepEqual(S.Manifest.parse(api.manifest), api.manifest);
    assert.deepEqual(S.RepoDetail.parse(UNRELEASED_REPO_DETAIL), UNRELEASED_REPO_DETAIL);
    // 这些文件名都是服务端会接受的：脚本必须能原样处理。
    for (const file of FAKE_FILES) {
      const normalized = normalizeFilePath(file.path);
      assert.ok(normalized.ok && normalized.path === file.path, file.path);
    }
    const grant = (await (await fetch(`${api.base}/releases/${EXAMPLE.releaseId}/files/${EXAMPLE.fileId}/download`)).json()) as unknown;
    assert.deepEqual(S.DownloadGrant.parse(grant), grant);
  } finally {
    await api.close();
  }
});

for (const shell of SHELLS) {
  test(`快速上手的命令按顺序运行（${shell.label}）`, { skip: missingTools ? `缺少 ${missingTools}` : false }, async () => {
    const api = await startFakeApi();
    const work = mkdtempSync(join(tmpdir(), 'damox-docs-steps-'));
    try {
      const commands = quickstartCommands(api.base);
      const isAssignment = (line: string) => /^[A-Z]+=/.test(line);
      // 每一步都带上前面几步设过的变量，和在同一个终端里一步一步运行是一回事。
      const assignments = Object.values(commands).flatMap((step) => step.split('\n').filter(isAssignment));
      const run = async (step: string) => {
        api.hits.length = 0;
        const body = step.split('\n').filter((line) => !isAssignment(line));
        const result = await runShell(shell, [...assignments, ...body].join('\n'), work);
        assert.equal(result.status, 0, result.output);
        return result;
      };
      // 交互式的 shell 会把提示符也写到输出里，那种情况只核对发出的请求。
      const parsed = (result: { stdout: string }) => (shell.paste ? null : (JSON.parse(result.stdout) as unknown));

      const search = parsed(await run(commands.search));
      assert.deepEqual(api.hits, ['/api/v1/repos?q=chat&limit=5'], '查询参数要原样送到');
      if (search) assert.deepEqual(search, EXAMPLE_REPO_PAGE);

      const repo = parsed(await run(commands.repo));
      assert.deepEqual(api.hits, [`/api/v1/repos/${EXAMPLE.owner}/${EXAMPLE.repo}`]);
      if (repo) assert.deepEqual(repo, EXAMPLE_REPO_DETAIL);

      const manifest = parsed(await run(commands.manifest));
      assert.deepEqual(api.hits, [`/api/v1/releases/${EXAMPLE.releaseId}/manifest`]);
      if (manifest) assert.deepEqual(manifest, api.manifest);

      const download = await run(commands.download);
      assert.deepEqual(api.hits, [`/api/v1/releases/${EXAMPLE.releaseId}/files/${EXAMPLE.fileId}/content`, `/blob/${EXAMPLE.fileId}`]);
      assert.equal(readFileSync(join(work, EXAMPLE.fileName), 'utf8'), FAKE_FILES[0]!.content);
      // shasum 算出来的值就是清单里的那个。
      assert.ok(download.stdout.includes(`${api.manifest.files[0]!.sha256}  ${EXAMPLE.fileName}`), download.output);
      // 同一条命令再运行一遍：文件已经完整，不会重新下载，也不报错。
      await run(commands.download);
      assert.equal(readFileSync(join(work, EXAMPLE.fileName), 'utf8'), FAKE_FILES[0]!.content);

      const grant = parsed(await run(commands.grant));
      assert.deepEqual(api.hits, [`/api/v1/releases/${EXAMPLE.releaseId}/files/${EXAMPLE.fileId}/download`]);
      if (grant) assert.deepEqual(S.DownloadGrant.parse(grant), grant);
    } finally {
      rmSync(work, { recursive: true, force: true });
      await api.close();
    }
  });

  test(`下载整个版本的脚本：下载、核对、续传、重复运行（${shell.label}）`, { skip: missingTools ? `缺少 ${missingTools}` : false }, async () => {
    const api = await startFakeApi();
    const work = mkdtempSync(join(tmpdir(), 'damox-docs-script-'));
    try {
      const script = downloadLatestScript(api.base);
      const run = () => {
        api.hits.length = 0;
        return runShell(shell, script, work);
      };

      const first = await run();
      assert.equal(first.status, 0, first.output);
      for (const file of FAKE_FILES) assert.equal(readFileSync(join(work, file.path), 'utf8'), file.content, file.path);
      assert.equal(api.blobHits().length, FAKE_FILES.length);
      assert.equal(first.output.match(/: OK$/gm)?.length, FAKE_FILES.length, first.output);
      // 文件名里像命令的部分没有被执行；除了清单里的文件，什么也没多出来。
      assert.deepEqual(readdirSync(work).sort(), ['-dash name.txt', EXAMPLE.fileName, 'sub dir', 'tokenizer'].sort());
      assert.equal(existsSync(join(work, 'pwned')) || existsSync(join(work, 'pwned2')), false);

      // 再运行一遍：已经下完并核对无误的不再下载。
      const second = await run();
      assert.equal(second.status, 0, second.output);
      assert.deepEqual(api.blobHits(), []);

      // 中断过的文件从断点接着传，结果仍然通过核对。
      const partial = FAKE_FILES[0]!;
      writeFileSync(join(work, partial.path), partial.content.slice(0, 5));
      const resumed = await run();
      assert.equal(resumed.status, 0, resumed.output);
      assert.equal(readFileSync(join(work, partial.path), 'utf8'), partial.content);
      assert.deepEqual(api.blobHits(), [`/blob/${partial.id}`]);

      // 拿到的内容和清单对不上：最后的核对指出是哪个文件，整段脚本以非零状态结束。
      rmSync(join(work, 'tokenizer'), { recursive: true });
      api.state.corrupt = CONFIG_FILE_ID;
      const tampered = await run();
      assert.notEqual(tampered.status, 0, tampered.output);
      assert.match(tampered.output, /tokenizer\/config\.json: FAILED/);
      assert.equal(tampered.output.match(/: OK$/gm)?.length, FAKE_FILES.length - 1, tampered.output);

      // 坏文件留在原地时，再运行也不会自己变好（续传只会接在后面）；按文档说的删掉它再运行就恢复了。
      api.state.corrupt = null;
      const stuck = await run();
      assert.notEqual(stuck.status, 0, stuck.output);
      assert.match(stuck.output, /tokenizer\/config\.json: FAILED/);
      rmSync(join(work, 'tokenizer/config.json'));
      const recovered = await run();
      assert.equal(recovered.status, 0, recovered.output);
      assert.equal(readFileSync(join(work, 'tokenizer/config.json'), 'utf8'), '{"a":1}');
    } finally {
      rmSync(work, { recursive: true, force: true });
      await api.close();
    }
  });

  test(`下载整个版本的脚本：读不到已发布的版本时说明原因，什么也不下载（${shell.label}）`, { skip: missingTools ? `缺少 ${missingTools}` : false }, async () => {
    const api = await startFakeApi();
    try {
      // 两种情形：名字写错（仓库不存在，接口返回 404）；仓库存在但还没有发布过版本（latestReleaseId 是 null）。
      for (const repo of ['no-such-repo', UNRELEASED_REPO]) {
        const work = mkdtempSync(join(tmpdir(), 'damox-docs-missing-'));
        try {
          api.hits.length = 0;
          const script = downloadLatestScript(api.base).replace(/^REPO=.*$/m, `REPO=${repo}`);
          assert.ok(script.includes(`\nREPO=${repo}\n`));
          const result = await runShell(shell, script, work);
          assert.notEqual(result.status, 0, result.output);
          assert.ok(result.output.includes(`没有读到 ${EXAMPLE.owner}/${repo} 的已发布版本`), result.output);
          // 只读了一次仓库：没有拿着空的版本 ID 再去请求清单或者文件。
          assert.deepEqual(api.hits, [`/api/v1/repos/${EXAMPLE.owner}/${repo}`], result.output);
          assert.ok(!/parse error|null/.test(result.output), result.output);
          assert.deepEqual(readdirSync(work), []);
        } finally {
          rmSync(work, { recursive: true, force: true });
        }
      }
    } finally {
      await api.close();
    }
  });
}
