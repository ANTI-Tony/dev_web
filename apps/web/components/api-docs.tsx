/**
 * 接口文档页的排版部件：接口卡片、参数与字段表、类型写法。
 * 都是在服务端渲染的静态内容，数据来自 lib/api-docs.ts。
 */
import type { ReactNode } from 'react';
import {
  MAX_FIELD_DEPTH,
  operationAnchor,
  schemaAnchor,
  type DocAuth,
  type DocField,
  type DocNote,
  type DocOperation,
  type DocParam,
  type DocSchema,
  type DocTag,
  type TypePart,
} from '@/lib/api-docs';
import { CopyButton } from './copy-button';

const AUTH_LABEL: Record<DocAuth, string> = {
  public: '不需要登录',
  optional: '登录可选',
  user: '需要登录',
  admin: '需要管理员',
};

const AUTH_CLASS: Record<DocAuth, string> = {
  public: 'badge badge-ok',
  optional: 'badge badge-ok',
  user: 'badge badge-warn',
  admin: 'badge badge-danger',
};

export function AuthBadge({ auth }: { auth: DocAuth }) {
  return <span className={AUTH_CLASS[auth]}>{AUTH_LABEL[auth]}</span>;
}

export function MethodBadge({ method }: { method: string }) {
  return <span className={`method method-${method.toLowerCase()}`}>{method}</span>;
}

/** 类型写法：具名的数据结构链接到它的说明。 */
export function TypeText({ parts }: { parts: readonly TypePart[] }) {
  return (
    <code className="doc-type">
      {parts.map((part, index) =>
        part.ref ? (
          <a key={index} href={`#${schemaAnchor(part.ref)}`}>
            {part.text}
          </a>
        ) : (
          <span key={index}>{part.text}</span>
        ),
      )}
    </code>
  );
}

function Notes({ notes }: { notes: readonly DocNote[] }) {
  if (notes.length === 0) return null;
  return (
    <ul className="doc-notes">
      {notes.map((note, index) => (
        <li key={index}>
          {note.label ? <span>{note.label}：</span> : null}
          {note.text}
          {note.codes?.map((code) => (
            <code key={code} className="chip">
              {code}
            </code>
          ))}
        </li>
      ))}
    </ul>
  );
}

/** 带层级的名字：前面各层淡一些，最后一段是这一行自己的名字。 */
function FieldName({ path }: { path: string }) {
  const cut = path.lastIndexOf('.');
  if (cut < 0) return <code className="doc-name">{path}</code>;
  return (
    <code className="doc-name">
      <span className="doc-name-prefix">{path.slice(0, cut + 1)}</span>
      {path.slice(cut + 1)}
    </code>
  );
}

/**
 * 三栏的说明表。窄屏上每一行叠成一块（见样式），表格元素的 display 被改掉之后
 * 有的浏览器不再把它当表格读，所以把语义角色显式写出来。
 */
function DocTable({
  caption,
  head,
  className = '',
  children,
}: {
  caption: string;
  head: readonly string[];
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className="table-wrap">
      <table className={`table doc-table ${className}`.trim()} role="table">
        <caption className="visually-hidden">{caption}</caption>
        <thead role="rowgroup">
          <tr role="row">
            {head.map((label) => (
              <th key={label} scope="col" role="columnheader">
                {label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody role="rowgroup">{children}</tbody>
      </table>
    </div>
  );
}

function Presence({ required, mode }: { required: boolean; mode: 'request' | 'schema' }) {
  if (required) return mode === 'request' ? <span className="doc-flag doc-flag-required">必填</span> : null;
  return <span className="doc-flag">可选</span>;
}

/**
 * 字段表。mode 为 request 时每一行都标出必填或可选；为 schema 时只标「可选」
 * （请求和响应共用一种写法：没有标的，请求里必须提供，响应里一定会出现）。
 */
export function FieldTable({
  fields,
  caption,
  mode,
}: {
  fields: readonly DocField[];
  caption: string;
  mode: 'request' | 'schema';
}) {
  return (
    <DocTable caption={caption} head={['字段', '类型', '说明']}>
      {fields.map((field) => (
        <tr key={field.path} role="row">
          <th scope="row" role="rowheader" data-depth={field.depth > 0 ? Math.min(field.depth, MAX_FIELD_DEPTH) : undefined}>
            <FieldName path={field.path} />
            <Presence required={field.required} mode={mode} />
          </th>
          <td role="cell">
            <TypeText parts={field.type} />
          </td>
          <td role="cell">
            {field.description}
            <Notes notes={field.notes} />
          </td>
        </tr>
      ))}
    </DocTable>
  );
}

function ParamTable({ params, caption }: { params: readonly DocParam[]; caption: string }) {
  return (
    <DocTable caption={caption} head={['名称', '类型', '说明']}>
      {params.map((param) => (
        <tr key={param.name} role="row">
          <th scope="row" role="rowheader">
            <code className="doc-name">{param.name}</code>
            <Presence required={param.required} mode="request" />
          </th>
          <td role="cell">
            <TypeText parts={param.type} />
          </td>
          <td role="cell">
            {param.description}
            <Notes notes={param.notes} />
          </td>
        </tr>
      ))}
    </DocTable>
  );
}

function Part({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="endpoint-part">
      <h5>{title}</h5>
      {children}
    </div>
  );
}

export function Endpoint({ operation }: { operation: DocOperation }) {
  const anchor = operationAnchor(operation.id);
  return (
    <section className="box endpoint" id={anchor} aria-labelledby={`${anchor}-title`} data-testid="endpoint">
      <div className="box-header endpoint-head">
        <span className="endpoint-route">
          <MethodBadge method={operation.method} />
          <code className="endpoint-path">{operation.path}</code>
        </span>
        <AuthBadge auth={operation.auth} />
      </div>
      <div className="box-body stack">
        <div>
          <h4 id={`${anchor}-title`} className="endpoint-title">
            <a href={`#${anchor}`}>{operation.summary}</a>
          </h4>
          {operation.description ? <p className="endpoint-description">{operation.description}</p> : null}
        </div>

        {operation.pathParams.length > 0 ? (
          <Part title="路径参数">
            <ParamTable params={operation.pathParams} caption={`${operation.summary}：路径参数`} />
          </Part>
        ) : null}
        {operation.queryParams.length > 0 ? (
          <Part title="查询参数">
            <ParamTable params={operation.queryParams} caption={`${operation.summary}：查询参数`} />
          </Part>
        ) : null}
        {operation.headerParams.length > 0 ? (
          <Part title="请求头">
            <ParamTable params={operation.headerParams} caption={`${operation.summary}：请求头`} />
          </Part>
        ) : null}
        {operation.body ? (
          <Part title="请求体">
            <p className="meta">
              JSON，结构为 <TypeText parts={operation.body.type} />。
            </p>
            {operation.body.fields.length > 0 ? (
              <FieldTable fields={operation.body.fields} caption={`${operation.summary}：请求体`} mode="request" />
            ) : (
              <p className="meta">没有字段：发送空对象 {'{}'}，或者不带请求体。</p>
            )}
          </Part>
        ) : null}

        <Part title="响应">
          <ul className="doc-responses">
            {operation.success.map((response) => (
              <li key={response.status}>
                <code className="chip chip-ok">{response.status}</code>
                <span>
                  {response.description}
                  {response.body ? (
                    <>
                      ：<TypeText parts={response.body} />
                    </>
                  ) : null}
                </span>
              </li>
            ))}
            {operation.errors.length > 0 ? (
              <li>
                <span className="doc-error-codes">
                  {operation.errors.map((error) => (
                    <code key={error.status} className="chip" title={error.description}>
                      {error.status}
                    </code>
                  ))}
                </span>
                <span>
                  出错时的状态码，含义见<a href="#errors">错误</a>；响应体都是{' '}
                  <TypeText parts={[{ text: 'Error', ref: 'Error' }]} />
                </span>
              </li>
            ) : null}
          </ul>
        </Part>
      </div>
    </section>
  );
}

/** 一组接口开头的索引表。 */
export function TagIndex({ tag }: { tag: DocTag }) {
  return (
    <DocTable caption={`${tag.name}：接口一览`} head={['接口', '用途', '身份']} className="doc-index">
      {tag.operations.map((operation) => (
        <tr key={operation.id} role="row">
          <th scope="row" role="rowheader">
            <a className="endpoint-route" href={`#${operationAnchor(operation.id)}`}>
              <MethodBadge method={operation.method} />
              <code className="endpoint-path">{operation.path}</code>
            </a>
          </th>
          <td role="cell">{operation.summary}</td>
          <td role="cell" className="nowrap">
            <AuthBadge auth={operation.auth} />
          </td>
        </tr>
      ))}
    </DocTable>
  );
}

/**
 * 用到某个数据结构的接口，一个挨一个排开。链接之间放一个真正的空格：相邻的两个链接之间如果什么都没有，
 * 能不能在那里换行各个浏览器说法不一（Safari 不换，整行会撑出页面），有空格就都能换。
 */
function UsageLinks({ usages }: { usages: DocSchema['usedBy'] }) {
  return usages.flatMap((usage) => [
    <a key={usage.operationId} href={`#${operationAnchor(usage.operationId)}`}>
      <code>{usage.label}</code>
    </a>,
    ' ',
  ]);
}

export function SchemaBlock({ schema }: { schema: DocSchema }) {
  const anchor = schemaAnchor(schema.name);
  const requests = schema.usedBy.filter((usage) => usage.role === 'request');
  const responses = schema.usedBy.filter((usage) => usage.role === 'response');
  return (
    <section className="schema" id={anchor} aria-labelledby={`${anchor}-title`} data-testid="schema">
      <h3 id={`${anchor}-title`}>
        <a href={`#${anchor}`}>
          <code>{schema.name}</code>
        </a>
      </h3>
      {schema.description ? <p>{schema.description}</p> : null}
      {schema.fields.length > 0 ? (
        <FieldTable fields={schema.fields} caption={`${schema.name} 的字段`} mode="schema" />
      ) : (
        <div className="meta">
          类型 <TypeText parts={schema.type} />
          <Notes notes={schema.notes} />
        </div>
      )}
      {schema.usedBy.length > 0 ? (
        <p className="meta doc-usage">
          {requests.length > 0 ? (
            <span>
              作为请求体：
              <UsageLinks usages={requests} />
            </span>
          ) : null}
          {responses.length > 0 ? (
            <span>
              作为响应体：
              <UsageLinks usages={responses} />
            </span>
          ) : null}
        </p>
      ) : null}
    </section>
  );
}

/** 可以整段复制的命令或示例。 */
export function CodeSample({ code, label, copy = true, testId }: { code: string; label: string; copy?: boolean; testId?: string }) {
  return (
    <div className="code-sample">
      <pre className="code-block" tabIndex={0} aria-label={label} data-testid={testId}>
        <code>{code}</code>
      </pre>
      {copy ? <CopyButton text={code} label={`复制${label}`} className="btn btn-sm btn-icon" /> : null}
    </div>
  );
}
