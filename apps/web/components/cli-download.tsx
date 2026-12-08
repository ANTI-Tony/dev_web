'use client';

/**
 * 用命令行下载整个版本：适合几个 GiB 的大文件。脚本支持断点续传，下载完逐个核对 SHA-256。
 * 脚本在服务端按这个版本的清单生成，这里只负责展示、复制和另存。
 */
import { CopyButton } from './copy-button';
import { Icon } from './icons';

export function CliDownload({ script, fileName, skipped }: { script: string; fileName: string; skipped: readonly string[] }) {
  function save() {
    const url = URL.createObjectURL(new Blob([script], { type: 'text/x-shellscript' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = fileName;
    link.className = 'visually-hidden';
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return (
    <details className="box" data-testid="cli-download">
      <summary className="box-header">
        <h3 className="row row-nowrap">
          <Icon name="download" size={14} />
          用命令行下载（适合大文件）
        </h3>
      </summary>
      <div className="box-body stack">
        <p className="meta">
          把下面的脚本保存为 <code className="mono">{fileName}</code>，在 macOS 或 Linux 的终端里运行{' '}
          <code className="mono">sh {fileName}</code>。它用 curl 逐个下载这个版本的文件，中断后重新运行会从断点继续，全部下载完用
          SHA-256 与清单逐个核对。Windows 可以在 WSL 或 Git Bash 里运行；也可以用浏览器下载后，再用{' '}
          <code className="mono">certutil -hashfile 文件名 SHA256</code> 核对。
        </p>
        <div className="row">
          <button type="button" className="btn" onClick={save} data-testid="cli-save">
            <Icon name="file" size={14} />
            保存脚本
          </button>
          <CopyButton text={script} label="复制下载脚本" className="btn">
            复制脚本
          </CopyButton>
        </div>
        {skipped.length > 0 ? (
          <p className="field-error" role="alert">
            这些文件的名字里有不适合写进脚本的字符，脚本没有包含它们，请在上面的清单里单独下载：{skipped.join('、')}
          </p>
        ) : null}
        <pre className="code-block" tabIndex={0} aria-label="下载脚本" data-testid="cli-script">
          <code>{script}</code>
        </pre>
      </div>
    </details>
  );
}
