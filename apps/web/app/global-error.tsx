'use client';

/** 连全站布局都渲染失败时的兜底页。不依赖任何样式表和组件。 */
export default function GlobalError({ error, retry }: { error: Error & { digest?: string }; retry: () => void }) {
  return (
    <html lang="zh-CN">
      <body>
        <main>
          <h1>页面出错了</h1>
          <p>站点暂时没能显示出来，请稍后重试。</p>
          {error.digest ? <p>错误编号 {error.digest}</p> : null}
          <button type="button" onClick={() => retry()}>
            重试
          </button>
        </main>
      </body>
    </html>
  );
}
