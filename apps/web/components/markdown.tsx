/**
 * 渲染发布者写的 Markdown。内容按不可信处理：
 * 原始 HTML 一律丢弃；链接只保留 http、https、mailto 和页内锚点；
 * 外链图片只有来源在允许名单里才加载，否则显示成一个链接。没有任何可执行的预览。
 */
import type { ComponentProps } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { imageAllowed, safeLink } from '@/lib/markdown-policy';

export function Markdown({ source, imageHosts = [] }: { source: string; imageHosts?: readonly string[] }) {
  if (!source.trim()) return null;
  return (
    <div className="prose">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        skipHtml
        // 地址的取舍在下面的组件里逐个判断，这里原样传下去。
        urlTransform={(url) => url}
        components={{
          // 页面标题已经是一级标题，正文里的标题整体降一级。
          h1: (props) => <h2>{props.children}</h2>,
          h2: (props) => <h3>{props.children}</h3>,
          h3: (props) => <h4>{props.children}</h4>,
          h4: (props) => <h5>{props.children}</h5>,
          h5: (props) => <h6>{props.children}</h6>,
          a: ({ href, children }: ComponentProps<'a'>) => {
            const safe = safeLink(href);
            if (!safe) return <span>{children}</span>;
            if (safe.startsWith('#')) return <a href={safe}>{children}</a>;
            return (
              <a href={safe} target="_blank" rel="nofollow ugc noopener noreferrer">
                {children}
              </a>
            );
          },
          img: ({ src, alt }: ComponentProps<'img'>) => {
            const source = typeof src === 'string' ? src : undefined;
            if (imageAllowed(source, imageHosts)) {
              // eslint-disable-next-line @next/next/no-img-element
              return <img src={source} alt={alt ?? ''} loading="lazy" decoding="async" referrerPolicy="no-referrer" />;
            }
            const link = safeLink(source);
            return (
              <span className="blocked-image">
                外部图片未加载
                {link && !link.startsWith('mailto:') ? (
                  <>
                    ：
                    <a href={link} target="_blank" rel="nofollow ugc noopener noreferrer">
                      {alt || '打开图片链接'}
                    </a>
                  </>
                ) : alt ? (
                  `：${alt}`
                ) : null}
              </span>
            );
          },
          input: (props: ComponentProps<'input'>) => <input type="checkbox" checked={Boolean(props.checked)} disabled readOnly />,
        }}
      >
        {source}
      </ReactMarkdown>
    </div>
  );
}
