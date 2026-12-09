/**
 * 接口文档「快速上手」里展示的示例响应。
 *
 * 它们是照着契约写的假数据：类型由生成的定义约束，测试里再用契约的校验规则过一遍，
 * 保证文档里的例子和接口实际返回的结构对得上（见 api-docs.test.ts）。
 */
import type { components } from '@damox/contracts/api-types';
import type { DownloadGrant, Manifest, RepoDetail, RepoPage, RepoSummary } from './types';

export const EXAMPLE = {
  owner: 'example-lab',
  repoName: 'TinyChat-0.5B',
  repo: 'tinychat-0.5b',
  version: 'v1.0.0',
  repoId: '0193a6c2-7b1e-7c3a-9a54-2f1d8e6b4c10',
  releaseId: '0193a6c4-1d2e-7f40-8b61-5a9c3e7d2f08',
  fileId: '0193a6c4-2a77-7c15-a3d2-6e1f9b8c4d57',
  fileName: 'tinychat-0.5b.Q4_K_M.gguf',
  sha256: '3b1f0c6f5a4de1b7a0c9d28e7f6a5b4c3d2e1f0a9b8c7d6e5f4a3b2c1d0e9f87',
  sizeBytes: 397_410_304,
} as const;

const repoSummary: RepoSummary = {
  id: EXAMPLE.repoId,
  owner: { id: '0193a6c1-0f3b-7a22-b6e4-9d0c1a2b3c4d', handle: EXAMPLE.owner, displayName: 'Example Lab' },
  name: EXAMPLE.repoName,
  slug: EXAMPLE.repo,
  summary: '能在笔记本上运行的中文对话小模型',
  task: 'chat',
  visibility: 'public',
  state: 'active',
  published: true,
  license: 'apache-2.0',
  formats: ['gguf'],
  totalSizeBytes: EXAMPLE.sizeBytes,
  starCount: 12,
  downloadCount: 340,
  latestVersion: EXAMPLE.version,
  latestReleaseId: EXAMPLE.releaseId,
  createdAt: '2026-12-01T08:30:00.000Z',
  updatedAt: '2026-12-05T02:14:09.000Z',
};

export const EXAMPLE_REPO_PAGE: RepoPage = { items: [repoSummary], nextCursor: null };

export const EXAMPLE_REPO_DETAIL: RepoDetail = {
  ...repoSummary,
  revision: 3,
  draftReleaseId: null,
  moderation: null,
  viewer: { starred: false, isOwner: false, canEdit: false },
};

export const EXAMPLE_MANIFEST: Manifest = {
  schemaVersion: 1,
  releaseId: EXAMPLE.releaseId,
  owner: EXAMPLE.owner,
  repo: EXAMPLE.repo,
  version: EXAMPLE.version,
  license: 'apache-2.0',
  licenseName: 'Apache License 2.0',
  licenseUrl: 'https://www.apache.org/licenses/LICENSE-2.0',
  card: {
    summary: repoSummary.summary,
    task: 'chat',
    description: '……',
    examples: [],
    provenance: {
      weightsSource: '自行训练后量化为 Q4_K_M',
      baseModel: '无',
      redistribution: '权重为本团队自行训练，以 Apache-2.0 发布',
      redistributionConfirmed: true,
    },
    intendedUse: '……',
    limitations: '……',
    devices: [],
  },
  files: [
    {
      id: EXAMPLE.fileId,
      path: EXAMPLE.fileName,
      sizeBytes: EXAMPLE.sizeBytes,
      sha256: EXAMPLE.sha256,
      format: 'gguf',
    },
  ],
  totalSizeBytes: EXAMPLE.sizeBytes,
  publishedAt: '2026-12-05T02:14:09.000Z',
};

export const EXAMPLE_DOWNLOAD_GRANT: DownloadGrant = {
  url: 'https://<对象存储的地址>/…?X-Amz-Signature=…',
  expiresAt: '2026-12-09T08:35:00.000Z',
  sizeBytes: EXAMPLE.sizeBytes,
  sha256: EXAMPLE.sha256,
  path: EXAMPLE.fileName,
  fileName: EXAMPLE.fileName,
  sessionId: '0193b0a7-5c21-7e09-9f3a-1b2c3d4e5f60',
};

export const EXAMPLE_ERROR: components['schemas']['Error'] = {
  error: {
    code: 'not_found',
    message: '内容不存在，或者你没有查看权限。',
    requestId: 'req_k3J9xQ2mVb7Lp0Za',
  },
};

export const EXAMPLE_VALIDATION_ERROR: components['schemas']['Error'] = {
  error: {
    code: 'invalid_query',
    message: '查询参数无效。',
    requestId: 'req_Zt81WcYq4HnD6sEu',
    issues: [{ path: 'limit', code: 'too_big', message: '数值过大：期望 number <=50' }],
  },
};

export const EXAMPLE_RATE_LIMIT_ERROR: components['schemas']['Error'] = {
  error: {
    code: 'rate_limited',
    message: '请求过于频繁，请稍后再试。',
    requestId: 'req_b6PfR0aXw2Gd9KyM',
    retryAfterSeconds: 42,
  },
};

/**
 * 「快速上手」里一步一步的命令。它们共用几个 shell 变量（BASE、RELEASE、FILE），要按顺序运行。
 *
 * 这些命令是给人粘贴到终端里的，而 macOS 的终端默认是 zsh：变量名不能用 zsh 里有特殊含义的
 * 名字（例如 path 就是 PATH，赋值之后什么命令都找不到了）。测试里会用 sh、bash 和 zsh 各跑一遍。
 */
export function quickstartCommands(apiBaseUrl: string) {
  return {
    base: `BASE=${apiBaseUrl}`,
    search: 'curl "$BASE/repos?q=chat&limit=5"',
    repo: `curl "$BASE/repos/${EXAMPLE.owner}/${EXAMPLE.repo}"`,
    manifest: [`RELEASE=${EXAMPLE.releaseId}`, 'curl "$BASE/releases/$RELEASE/manifest"'].join('\n'),
    download: [
      `FILE=${EXAMPLE.fileId}`,
      `curl -fL -C - -o ${EXAMPLE.fileName} "$BASE/releases/$RELEASE/files/$FILE/content"`,
      `shasum -a 256 ${EXAMPLE.fileName}`,
    ].join('\n'),
    grant: 'curl "$BASE/releases/$RELEASE/files/$FILE/download"',
  } as const;
}

/**
 * 下载一个仓库的最新版本并核对：只用到不需要登录的读取接口。
 *
 * 这段是给人粘贴到终端里的，所以：
 * - 里面没有注释。交互式的 zsh 默认不认 `#`：写成 `OWNER=x  # 说明` 的话，赋值不会生效，
 *   还会报「command not found: #」。每一行在做什么，写在页面上脚本下面的说明里。
 * - 不用 exit。粘贴到 zsh 里时管道的最后一段在当前 shell 里运行，exit 会把终端关掉。
 * - 最后一条命令核对全部文件，所以整段脚本的退出状态就是核对的结果。
 * - 读不到版本（名字写错、仓库不存在、还没有发布过、网络不通）时说一句原因，并且不拿着空的版本 ID
 *   继续请求：那样的地址里有两个连着的斜杠，线上会先跳转一次，返回的不是 JSON，jq 报出来的错
 *   让人看不出问题在哪。清单是空的，后面的循环什么也不做，最后的核对以非零状态结束。
 *
 * 文件路径来自发布者。服务端只接受规范的相对路径（没有 ..、反斜杠和控制字符），这里仍然
 * 始终把它放在引号里并加上 ./，避免以连字符开头的名字被当成命令行选项。
 */
export function downloadLatestScript(apiBaseUrl: string): string {
  return [
    `BASE=${apiBaseUrl}`,
    `OWNER=${EXAMPLE.owner}`,
    `REPO=${EXAMPLE.repo}`,
    '',
    'RELEASE=$(curl -fsS "$BASE/repos/$OWNER/$REPO" | jq -r \'.latestReleaseId // empty\')',
    'MANIFEST=$([ -n "$RELEASE" ] && curl -fsS "$BASE/releases/$RELEASE/manifest")',
    '[ -n "$MANIFEST" ] || printf \'没有读到 %s/%s 的已发布版本\\n\' "$OWNER" "$REPO" >&2',
    '',
    'printf \'%s\\n\' "$MANIFEST" | jq -r \'.files[] | [.id, .sha256, .path] | @tsv\' |',
    '  while IFS="$(printf \'\\t\')" read -r id sha name; do',
    '    if [ -f "./$name" ] &&',
    '       printf \'%s  ./%s\\n\' "$sha" "$name" | shasum -a 256 -c - >/dev/null 2>&1',
    '    then continue; fi',
    '    mkdir -p "./$(dirname "$name")"',
    '    curl -fL --retry 5 -C - -o "./$name" "$BASE/releases/$RELEASE/files/$id/content"',
    '  done',
    '',
    'printf \'%s\\n\' "$MANIFEST" | jq -r \'.files[] | "\\(.sha256)  ./\\(.path)"\' | shasum -a 256 -c -',
  ].join('\n');
}
