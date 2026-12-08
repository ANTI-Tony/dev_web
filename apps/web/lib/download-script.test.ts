import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { buildDownloadScript, defaultDirectoryName, isScriptSafePath, scriptFileName, shellQuote, type ScriptFile } from './download-script';

const sha = (data: string) => createHash('sha256').update(data).digest('hex');

function file(path: string, content: string, id = `id-${path.length}`): ScriptFile {
  return { id, path, sizeBytes: Buffer.byteLength(content), sha256: sha(content) };
}

const INPUT = {
  apiBaseUrl: 'https://damox.test/api/v1/',
  releaseId: '0193a1b2-0000-7000-8000-000000000001',
  owner: 'alice',
  repo: 'Tiny-Model',
  version: 'v1.0.0',
  permalink: 'https://damox.test/alice/tiny-model/releases/v1.0.0',
};

test('shellQuote：任何内容都按字面量处理', () => {
  const samples = ['plain.gguf', "it's.gguf", '$(touch pwned).gguf', '`id`.bin', 'a b;rm -rf ~.gguf', '-rf', '!!', '中文 模型.gguf', "''", '"quoted"', '&|<>'];
  for (const sample of samples) {
    const echoed = execFileSync('/bin/sh', ['-c', `printf %s ${shellQuote(sample)}`], { encoding: 'utf8' });
    assert.equal(echoed, sample, sample);
  }
});

test('路径是否适合写进脚本', () => {
  for (const path of ['model.gguf', 'onnx/model.onnx', "weights/it's (v2).gguf", '中文/模型.gguf', '-leading-dash.gguf']) {
    assert.equal(isScriptSafePath(path), true, path);
  }
  for (const path of ['', '/etc/passwd', '../up.gguf', 'a/../b.gguf', 'a//b.gguf', './a.gguf', 'a\nb.gguf', 'a\\b.gguf', 'a\u2028b.gguf', 'tab\there.gguf']) {
    assert.equal(isScriptSafePath(path), false, JSON.stringify(path));
  }
});

test('保存目录和脚本文件名只含安全字符', () => {
  assert.equal(defaultDirectoryName('Tiny-Model', 'v1.0.0'), 'Tiny-Model-v1.0.0');
  assert.equal(defaultDirectoryName('a b/c', '$(x)'), 'a-b-c-x');
  assert.equal(defaultDirectoryName('..', '..'), 'damox-download');
  assert.equal(scriptFileName('Tiny-Model', 'v1.0.0'), 'download-Tiny-Model-v1.0.0.sh');
});

test('脚本的结构：每个文件一条下载命令和一条校验记录', () => {
  const files = [file('model.gguf', 'weights'), file("docs/it's a README.md", 'readme', 'file-2')];
  const { script, skipped } = buildDownloadScript({ ...INPUT, files });
  assert.deepEqual(skipped, []);
  assert.ok(script.startsWith('#!/bin/sh\n'), '以 #!/bin/sh 开头');
  assert.match(script, /\nset -eu\n/);
  assert.match(script, /DEST="\$\{1:-Tiny-Model-v1\.0\.0\}"/);
  assert.ok(
    script.includes(`fetch 'model.gguf' 7 'https://damox.test/api/v1/releases/0193a1b2-0000-7000-8000-000000000001/files/id-10/content'`),
    '地址指向直接下载接口，根地址末尾的斜杠被去掉',
  );
  assert.ok(script.includes(`fetch 'docs/it'\\''s a README.md' 6 `), '单引号被转义');
  assert.ok(script.includes(`${sha('weights')}  ./model.gguf\n`), '校验记录的路径以 ./ 开头');
  assert.ok(script.includes(`${sha('readme')}  ./docs/it's a README.md\n`));
  assert.match(script, /--continue-at -/);
  assert.match(script, /版本永久链接：https:\/\/damox\.test\/alice\/tiny-model\/releases\/v1\.0\.0/);
  // 语法检查。
  const syntax = spawnSync('/bin/sh', ['-n'], { input: script, encoding: 'utf8' });
  assert.equal(syntax.status, 0, syntax.stderr);
});

test('不适合写进脚本的路径被跳过并报告；注释里的换行被去掉', () => {
  const files = [file('ok.gguf', 'a'), { ...file('bad\nname.gguf', 'b'), id: 'x' }, { ...file('nohash.gguf', 'c'), sha256: 'zz' }];
  const { script, skipped } = buildDownloadScript({ ...INPUT, version: 'v1\nrm -rf /', owner: 'al\rice', files });
  assert.deepEqual(skipped, ['bad\nname.gguf', 'nohash.gguf']);
  assert.ok(!script.includes('\nrm -rf /'), '版本号里的换行不能让后面的内容变成命令');
  assert.ok(!script.includes('\r'), '不含回车');
  assert.equal(script.split('\n').filter((line) => line.startsWith('fetch ')).length, 1);
  assert.equal(spawnSync('/bin/sh', ['-n'], { input: script, encoding: 'utf8' }).status, 0);
});

test('实际运行：下载、跳过已有文件、核对通过；内容被改动时核对失败', () => {
  const work = mkdtempSync(join(tmpdir(), 'damox-script-'));
  try {
    // 用一个假的 curl 代替网络：把「服务器上」的文件复制到 --output 指定的位置。
    const remote = join(work, 'remote');
    mkdirSync(join(remote, 'sub dir'), { recursive: true });
    const contents: Record<string, string> = {
      'model.gguf': 'GGUF-weights-0123456789',
      "sub dir/it's $(touch pwned) `x`.safetensors": 'tensor-bytes',
      '-dash.json': '{"a":1}',
    };
    const files: ScriptFile[] = [];
    let index = 0;
    for (const [path, content] of Object.entries(contents)) {
      index += 1;
      writeFileSync(join(remote, `file-${index}`), content);
      files.push({ id: `file-${index}`, path, sizeBytes: Buffer.byteLength(content), sha256: sha(content) });
    }
    const bin = join(work, 'bin');
    mkdirSync(bin);
    writeFileSync(
      join(bin, 'curl'),
      `#!/bin/sh
out=""; url=""
while [ $# -gt 0 ]; do
  case "$1" in
    --output) out="$2"; shift 2 ;;
    --retry|--retry-delay|--continue-at) shift 2 ;;
    --*) shift ;;
    *) url="$1"; shift ;;
  esac
done
id=$(printf '%s' "$url" | sed 's#.*/files/\\([^/]*\\)/content#\\1#')
echo "$id" >> "${work}/calls.log"
cp "${remote}/$id" "$out"
`,
      { mode: 0o755 },
    );
    const { script, skipped } = buildDownloadScript({ ...INPUT, files });
    assert.deepEqual(skipped, []);
    const scriptPath = join(work, 'download.sh');
    writeFileSync(scriptPath, script);
    const env = { ...process.env, PATH: `${bin}:${process.env.PATH ?? ''}` };
    const run = () => spawnSync('/bin/sh', [scriptPath, join(work, 'out dir')], { cwd: work, env, encoding: 'utf8' });

    const first = run();
    assert.equal(first.status, 0, first.stdout + first.stderr);
    assert.match(first.stdout, /全部文件与清单一致/);
    for (const [path, content] of Object.entries(contents)) {
      assert.equal(readFileSync(join(work, 'out dir', path), 'utf8'), content, path);
    }
    assert.equal(readFileSync(join(work, 'calls.log'), 'utf8').trim().split('\n').length, 3);
    assert.equal(spawnSync('/bin/sh', ['-c', `ls ${shellQuote(work)} ${shellQuote(join(work, 'out dir'))}`], { encoding: 'utf8' }).stdout.includes('pwned'), false, '文件名里的命令没有被执行');

    // 再运行一次：三个文件都已存在且大小相符，不再下载。
    const second = run();
    assert.equal(second.status, 0, second.stdout + second.stderr);
    assert.equal((second.stdout.match(/已存在，跳过/g) ?? []).length, 3);
    assert.equal(readFileSync(join(work, 'calls.log'), 'utf8').trim().split('\n').length, 3, '没有新的下载');

    // 本地文件被改动（大小不变）：核对失败，脚本以非零状态退出。
    writeFileSync(join(work, 'out dir', 'model.gguf'), 'GGUF-weights-012345678X');
    const tampered = run();
    assert.notEqual(tampered.status, 0, '内容不一致时应失败');
    assert.doesNotMatch(tampered.stdout, /全部文件与清单一致/);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
});
