/**
 * 生成「用命令行下载并核对」的脚本：适合几个 GiB 的大文件，支持断点续传，
 * 下载完用 SHA-256 与这个版本的清单逐个核对。
 *
 * 脚本是 POSIX sh，只依赖 curl 和 sha256sum（或 macOS 的 shasum）。
 * 文件路径来自用户上传的文件名，一律当作不可信内容：单引号包裹并转义，
 * 并且总是以 ./ 开头，避免被当成命令行选项。
 */

export interface ScriptFile {
  id: string;
  path: string;
  sizeBytes: number;
  sha256: string;
}

export interface DownloadScriptInput {
  /** 接口的根地址，例如 https://damox.dev/api/v1。 */
  apiBaseUrl: string;
  releaseId: string;
  owner: string;
  /** 仓库在地址里的名字（slug），不是显示名。 */
  repo: string;
  version: string;
  /** 这个版本的永久链接。 */
  permalink: string;
  files: readonly ScriptFile[];
}

/** 用单引号包裹，使内容在 sh 里按字面量处理。 */
export function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

/** 注释里不能有换行，否则后面的内容会变成命令。 */
function commentSafe(value: string): string {
  return value.replace(/[\u0000-\u001f\u007f\u2028\u2029]/g, ' ');
}

/** 能安全写进脚本和校验清单的相对路径：没有控制字符、反斜杠，不以 / 开头，没有 . 或 .. 段。 */
export function isScriptSafePath(path: string): boolean {
  if (path.length === 0 || path.startsWith('/')) return false;
  if (/[\u0000-\u001f\u007f\\\u2028\u2029]/.test(path)) return false;
  return path.split('/').every((segment) => segment !== '' && segment !== '.' && segment !== '..');
}

/** 默认的保存目录名：只留字母、数字、点、下划线和连字符。 */
export function defaultDirectoryName(repo: string, version: string): string {
  const clean = (value: string) => value.replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^[-.]+|[-.]+$/g, '');
  return [clean(repo), clean(version)].filter(Boolean).join('-') || 'damox-download';
}

export function scriptFileName(repo: string, version: string): string {
  return `download-${defaultDirectoryName(repo, version)}.sh`;
}

export interface DownloadScript {
  script: string;
  /** 路径不适合写进脚本、因而被跳过的文件。 */
  skipped: string[];
}

export function buildDownloadScript(input: DownloadScriptInput): DownloadScript {
  const base = input.apiBaseUrl.replace(/\/+$/, '');
  const usable = input.files.filter((file) => isScriptSafePath(file.path) && /^[0-9a-f]{64}$/.test(file.sha256));
  const skipped = input.files.filter((file) => !usable.includes(file)).map((file) => file.path);
  const directory = defaultDirectoryName(input.repo, input.version);
  const total = usable.reduce((sum, file) => sum + file.sizeBytes, 0);

  const lines: string[] = [
    '#!/bin/sh',
    `# Damox：下载 ${commentSafe(`${input.owner}/${input.repo}`)} 的版本 ${commentSafe(input.version)}，并用 SHA-256 核对每个文件。`,
    `# 版本永久链接：${commentSafe(input.permalink)}`,
    `# 共 ${usable.length} 个文件，${total} 字节。`,
    '#',
    `# 用法：sh ${scriptFileName(input.repo, input.version)} [保存目录]    默认保存到 ./${directory}`,
    '# 中断后重新运行即可：已经下载完的文件会跳过，没下完的从断点继续。',
    '# 需要 curl，以及 sha256sum 或 shasum（macOS 自带）。',
    'set -eu',
    '',
    `DEST="\${1:-${directory}}"`,
    'mkdir -p "$DEST"',
    'cd "$DEST"',
    '',
    '# fetch <相对路径> <字节数> <地址>',
    'fetch() {',
    '  if [ -f "./$1" ] && [ "$(wc -c < "./$1" | tr -d \' \')" = "$2" ]; then',
    '    printf \'已存在，跳过：%s\\n\' "$1"',
    '    return 0',
    '  fi',
    '  mkdir -p "$(dirname "./$1")"',
    '  printf \'下载：%s\\n\' "$1"',
    '  curl --fail --location --retry 5 --retry-delay 2 --continue-at - --output "./$1" "$3"',
    '}',
    '',
  ];
  for (const file of usable) {
    const url = `${base}/releases/${encodeURIComponent(input.releaseId)}/files/${encodeURIComponent(file.id)}/content`;
    lines.push(`fetch ${shellQuote(file.path)} ${file.sizeBytes} ${shellQuote(url)}`);
  }
  lines.push(
    '',
    '# 核对：与这个版本清单里的 SHA-256 逐个比较。',
    'if command -v sha256sum >/dev/null 2>&1; then',
    '  CHECK="sha256sum -c -"',
    'else',
    '  CHECK="shasum -a 256 -c -"',
    'fi',
    "$CHECK <<'DAMOX_SHA256_LIST'",
  );
  for (const file of usable) lines.push(`${file.sha256}  ./${file.path}`);
  lines.push('DAMOX_SHA256_LIST', "printf '全部文件与清单一致。\\n'", '');
  return { script: lines.join('\n'), skipped };
}
