import { openapiDocument } from '@damox/contracts/openapi';
import type { Metadata } from 'next';
import Link from 'next/link';
import { AuthBadge, CodeSample, Endpoint, SchemaBlock, TagIndex, TypeText } from '@/components/api-docs';
import { Icon } from '@/components/icons';
import { buildApiDocs, operationAnchor, schemaAnchor, tagAnchor, type DocTag } from '@/lib/api-docs';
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
} from '@/lib/api-docs-examples';
import { getPolicyFacts } from '@/lib/server/policy';
import { getBackendPublicUrl } from '@/lib/server/site';

export const metadata: Metadata = {
  title: 'API 文档',
  description: 'Damox 小模型社区的 HTTP 接口：搜索和读取仓库、版本与清单，下载并核对文件。',
};

/** 文档的内容只取决于契约，整理一次就够了。 */
const docs = buildApiDocs(openapiDocument);

const OPENAPI_PATH = '/api/v1/openapi.json';

const json = (value: unknown): string => JSON.stringify(value, null, 2);

/** 各组接口开头的补充说明：单看每个接口看不出来的先后顺序。 */
function TagGuide({ tag }: { tag: DocTag }) {
  const link = (id: string, label: string) => <a href={`#${operationAnchor(id)}`}>{label}</a>;
  if (tag.slug === 'releases') {
    return (
      <p>
        一个版本先是草稿：{link('createRelease', '新建草稿')}，{link('updateRelease', '填写版本号、许可证和模型卡')}
        ，上传文件，等全部文件通过校验后{link('publishRelease', '发布')}
        。发布之后，文件清单、模型卡和许可证就固定了，不能再改；要更新内容请发布新的版本。
      </p>
    );
  }
  if (tag.slug === 'uploads') {
    return (
      <ol className="bullets doc-steps">
        <li>
          {link('createUpload', '声明文件')}：给出路径和大小，服务端预留配额，返回上传会话（分片大小和片数）。
        </li>
        <li>
          {link('signUploadParts', '申请分片地址')}，把每一片用 <code>PUT</code> 直接传到对象存储。地址只在短时间内有效，过期了重新申请。
        </li>
        <li>
          {link('completeUpload', '完成上传')}：返回 202 后，轮询{link('getUpload', '会话状态')}，直到变成{' '}
          <code>verified</code>（通过）或 <code>failed</code>（没有通过）。服务端会独立计算 SHA-256 并检查文件结构。
        </li>
        <li>
          中断之后用{link('getUpload', '会话状态')}查出已经传到的分片，接着传剩下的；不想传了就{link('abortUpload', '中止')}
          ，预留的配额随即释放。
        </li>
      </ol>
    );
  }
  if (tag.slug === 'downloads') {
    return (
      <p>
        文件本身不经过这些接口：接口核对完权限后给出一个短期有效的地址，客户端直接从对象存储下载。{link('downloadFile', '直接下载')}
        用跳转给出地址，适合 curl 和 wget；{link('createDownloadGrant', '下载授权')}用 JSON 给出地址、大小和 SHA-256，适合自己写的程序。
      </p>
    );
  }
  if (tag.slug === 'admin') {
    return <p>只有管理员账号可以调用。每个会改变状态的操作都要写明理由，并记入审计记录。</p>;
  }
  return null;
}

export default async function ApiDocsPage() {
  const facts = await getPolicyFacts();
  const apiBase = `${getBackendPublicUrl()}/api/v1`;
  const commands = quickstartCommands(apiBase);

  const nav: Array<{ id: string; label: string; children: Array<{ id: string; label: string; count?: number }> }> = [
    {
      id: 'overview',
      label: '概览',
      children: [
        { id: 'base-url', label: '基础地址' },
        { id: 'auth', label: '身份与权限' },
        { id: 'conventions', label: '通用约定' },
        { id: 'errors', label: '错误' },
        { id: 'pagination', label: '分页' },
        { id: 'rate-limits', label: '限流' },
      ],
    },
    {
      id: 'quickstart',
      label: '快速上手',
      children: [
        { id: 'qs-search', label: '找模型' },
        { id: 'qs-repo', label: '读仓库和清单' },
        { id: 'qs-download', label: '下载并核对' },
        { id: 'qs-script', label: '下载整个版本' },
      ],
    },
    {
      id: 'reference',
      label: '接口',
      children: docs.tags.map((tag) => ({ id: tagAnchor(tag.slug), label: tag.name, count: tag.operations.length })),
    },
    { id: 'schemas', label: '数据结构', children: [] },
  ];

  const navList = (
    <ol>
      {nav.map((section) => (
        <li key={section.id}>
          <a className="docs-nav-top" href={`#${section.id}`}>
            {section.label}
          </a>
          {section.children.length > 0 ? (
            <ol>
              {section.children.map((child) => (
                <li key={child.id}>
                  <a href={`#${child.id}`}>
                    {child.label}
                    {child.count !== undefined ? <span className="btn-count">{child.count}</span> : null}
                  </a>
                </li>
              ))}
            </ol>
          ) : null}
        </li>
      ))}
    </ol>
  );

  return (
    <div className="container" data-testid="api-docs">
      <header className="page-header">
        <div>
          <h1>API 文档</h1>
          <p className="muted">
            本站的网页就是用这套 HTTP 接口读写数据的。其中读取和下载的部分不需要登录，可以直接用在脚本和程序里。
          </p>
          <p className="meta">
            {docs.operationCount} 个接口 · {docs.schemas.length} 个数据结构 · 契约版本 {docs.version} · OpenAPI {docs.openapi}
          </p>
        </div>
        <a className="btn" href={OPENAPI_PATH} data-testid="openapi-link">
          <Icon name="file" size={14} />
          OpenAPI 文档（JSON）
        </a>
      </header>

      <div className="split docs">
        <div className="docs-side">
          <nav className="docs-nav only-desktop" aria-label="文档目录" data-testid="docs-toc">
            {navList}
          </nav>
          <details className="box docs-nav-mobile only-mobile" data-testid="docs-toc-mobile">
            <summary className="box-header">
              <span className="row row-nowrap">
                <Icon name="list" size={14} />
                目录
              </span>
            </summary>
            <nav className="box-body docs-nav" aria-label="文档目录">
              {navList}
            </nav>
          </details>
        </div>

        <div className="docs-main">
          {/* ------------------------------------------------------------ 概览 */}
          <section aria-labelledby="overview">
            <h2 id="overview" className="section-title">
              概览
            </h2>

            <h3 id="base-url">基础地址</h3>
            <CodeSample code={apiBase} label="基础地址" />
            <p>
              下面写的路径都接在它后面，例如 <code>/repos</code> 就是 <code>{apiBase}/repos</code>。请求体和响应体都是 UTF-8 编码的 JSON。
            </p>
            <p>
              地址里的 <code>v1</code> 是接口的大版本：只有出现不兼容的改动才会换成下一个。这份文档对应契约版本 {docs.version}
              ，由机器可读的 <a href={OPENAPI_PATH}>OpenAPI {docs.openapi.replace(/\.\d+$/, '')} 文档</a>
              排版而成；那份 JSON 可以直接用来生成客户端代码，或者导入接口调试工具。
            </p>

            <h3 id="auth">身份与权限</h3>
            <p>每个接口都标着它对身份的要求：</p>
            <dl className="doc-legend">
              <dt>
                <AuthBadge auth="public" />
              </dt>
              <dd>任何人、任何程序都可以直接调用。</dd>
              <dt>
                <AuthBadge auth="optional" />
              </dt>
              <dd>不登录也能调用；带着登录会话时，会多返回只有本人能看到的内容，例如自己的草稿、是否点过星。</dd>
              <dt>
                <AuthBadge auth="user" />
              </dt>
              <dd>必须带着登录会话。</dd>
              <dt>
                <AuthBadge auth="admin" />
              </dt>
              <dd>只有管理员账号可以调用。</dd>
            </dl>
            <p>
              登录会话是在本站网页上登录之后，由服务端写进浏览器的 Cookie
              {docs.sessionCookie ? (
                <>
                  （<code>{docs.sessionCookie}</code>，页面脚本读不到）
                </>
              ) : null}
              。<strong>目前没有给脚本或第三方程序使用的访问令牌</strong>，所以：
            </p>
            <ul className="bullets">
              <li>
                脚本、命令行和其他程序可以使用所有标着「不需要登录」和「登录可选」的 <code>GET</code>{' '}
                接口：搜索和浏览仓库、读取版本与清单、下载文件。找到一个模型并把它下载下来，用这些就够了。
              </li>
              <li>
                需要登录的接口，以及所有会修改数据的接口（<code>POST</code>、<code>PUT</code>、<code>PATCH</code>、
                <code>DELETE</code>），只供本站的网页使用：除了登录会话，服务端还会核对请求头 <code>Origin</code>{' '}
                是不是本站，不是就返回 403（<code>origin_not_allowed</code>）。把它们也列在这里，是为了让接口的行为完全公开、可以核对。
              </li>
              <li>其他网站的页面脚本不能直接调用这些接口：响应里没有给它们的跨域许可，浏览器会拦下来。</li>
            </ul>

            <h3 id="conventions">通用约定</h3>
            <ul className="bullets">
              <li>资源的 ID 是 UUID，创建后不会变。</li>
              <li>
                时间一律是 UTC，写成 ISO 8601 的形式，例如 <code>2026-12-09T08:30:00.000Z</code>。
              </li>
              <li>文件大小和配额的单位是字节。</li>
              <li>
                每个响应都带响应头 <code>X-Request-Id</code>。反馈问题时带上它，方便定位。
              </li>
              <li>
                除了 OpenAPI 文档本身，响应都带 <code>Cache-Control: no-store</code>，不应当被缓存。
              </li>
              <li>
                标了请求头 <code>Idempotency-Key</code> 的接口可以放心重试：同一个键重复提交，得到的是第一次的结果（响应头{' '}
                <code>Idempotent-Replayed: true</code>），不会重复创建；同一个键配上不同的内容会返回 422。
              </li>
              <li>
                修改仓库和草稿时，要在请求头 <code>If-Match</code> 里带上读取时得到的 <code>revision</code>
                （不带会返回 422）。这期间如果别处改过，返回 409（<code>revision_conflict</code>），需要重新读取之后再改。
              </li>
            </ul>

            <h3 id="errors">错误</h3>
            <p>
              所有 4xx 和 5xx 响应的响应体都是同一种结构（<TypeText parts={[{ text: 'Error', ref: 'Error' }]} />
              ）。程序请按 <code>error.code</code> 判断具体原因；<code>error.message</code> 是给人看的说明，措辞可能调整。
            </p>
            <CodeSample code={json(EXAMPLE_ERROR)} label="错误响应的例子" copy={false} />
            <div className="table-wrap">
              <table className="table">
                <caption className="visually-hidden">各状态码的含义</caption>
                <thead>
                  <tr>
                    <th scope="col">状态码</th>
                    <th scope="col">含义</th>
                  </tr>
                </thead>
                <tbody>
                  {docs.errorStatuses.map((item) => (
                    <tr key={item.status}>
                      <th scope="row">
                        <code>{item.status}</code>
                      </th>
                      <td>{item.description}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p>
              请求的内容不合要求时，<code>issues</code> 会逐项指出是哪个字段、什么问题：
            </p>
            <CodeSample code={json(EXAMPLE_VALIDATION_ERROR)} label="内容无效时的错误响应" copy={false} />

            <h3 id="pagination">分页</h3>
            <p>
              列表接口用游标分页。<code>limit</code> 是每页的条数
              {docs.pageSize ? `（${docs.pageSize.min}–${docs.pageSize.max}，默认 ${docs.pageSize.default}）` : ''}
              。响应里的 <code>nextCursor</code> 不是 <code>null</code> 时，把它原样放进下一次请求的 <code>cursor</code>{' '}
              就是下一页；是 <code>null</code> 表示已经到头。游标是不透明的字符串，不要解析，也不要自己拼。
            </p>

            <h3 id="rate-limits">限流</h3>
            <p>
              为了让所有人都能正常使用，这些操作有频率上限：发起登录、创建仓库、创建上传和申请分片地址、提交举报，以及申请下载地址（按访客计）。超过上限时返回
              429，响应头 <code>Retry-After</code> 和响应体里的 <code>retryAfterSeconds</code>{' '}
              给出建议等待的秒数，等这么久再重试。批量下载时请一个一个来，不要并发地大量请求。
            </p>
            <CodeSample code={json(EXAMPLE_RATE_LIMIT_ERROR)} label="被限流时的错误响应" copy={false} />
          </section>

          {/* -------------------------------------------------------- 快速上手 */}
          <section aria-labelledby="quickstart">
            <h2 id="quickstart" className="section-title">
              快速上手
            </h2>
            <p>
              下面用 curl 走一遍「找到模型、读清单、下载并核对」。用到的都是不需要登录的接口；例子里的{' '}
              <code>
                {EXAMPLE.owner}/{EXAMPLE.repo}
              </code>{' '}
              和各个 ID 是为了演示编的，换成真实的仓库再运行。先把基础地址存进一个变量，后面的命令都用它：
            </p>
            <CodeSample code={commands.base} label="设置基础地址的命令" />

            <h3 id="qs-search">1. 找模型</h3>
            <CodeSample code={commands.search} label="搜索仓库的命令" />
            <p>
              <code>q</code> 是搜索词；还可以用 <code>task</code>、<code>format</code>、<code>license</code>、<code>owner</code>{' '}
              筛选，用 <code>sort</code> 排序，详见<a href={`#${operationAnchor('listRepos')}`}>搜索接口</a>。返回一页仓库摘要：
            </p>
            <CodeSample code={json(EXAMPLE_REPO_PAGE)} label="搜索结果的例子" copy={false} />

            <h3 id="qs-repo">2. 读仓库和清单</h3>
            <p>
              知道用户名和仓库名，就可以读到仓库的详情。里面的 <code>latestReleaseId</code> 是最新版本的 ID，
              <code>latestVersion</code> 是它的版本号：
            </p>
            <CodeSample code={commands.repo} label="读取仓库的命令" />
            <CodeSample code={json(EXAMPLE_REPO_DETAIL)} label="仓库详情的例子" copy={false} />
            <p>
              每个已发布的版本都有一份发布后不再变化的清单，列出全部文件的 ID、路径、大小和 SHA-256。按版本 ID 读取；也可以用{' '}
              <a href={`#${operationAnchor('getReleaseByVersion')}`}>版本号</a>读到同一个版本（清单在它的 <code>manifest</code>{' '}
              字段里）。
            </p>
            <CodeSample code={commands.manifest} label="读取清单的命令" />
            <CodeSample code={json(EXAMPLE_MANIFEST)} label="清单的例子" copy={false} />

            <h3 id="qs-download">3. 下载并核对</h3>
            <p>
              用清单里的文件 ID 请求<a href={`#${operationAnchor('downloadFile')}`}>直接下载</a>
              接口，它会跳转到一个短期有效的地址（现在是 {facts.downloadUrlMinutes} 分钟），文件由对象存储直接传给你：
            </p>
            <CodeSample code={commands.download} label="下载并计算摘要的命令" />
            <p>
              <code>-L</code> 让 curl 跟随跳转，<code>-C -</code> 表示从已经下载的位置接着传。中断之后把同一条命令再运行一遍就行：地址过期了也没关系，接口每次都会给出新的。下载完成后把{' '}
              <code>shasum</code>（Linux 上是 <code>sha256sum</code>）算出的值和清单里的 <code>sha256</code>{' '}
              比一比，一致才说明文件完整。
            </p>
            <p>
              自己写程序时，用<a href={`#${operationAnchor('createDownloadGrant')}`}>下载授权</a>接口更方便：它把地址、过期时间、大小和
              SHA-256 用 JSON 一起给出。续传或者地址过期后再次请求时，把 <code>sessionId</code> 放进查询参数{' '}
              <code>session</code>，这次下载就只算一次。
            </p>
            <CodeSample code={commands.grant} label="申请下载授权的命令" />
            <CodeSample code={json(EXAMPLE_DOWNLOAD_GRANT)} label="下载授权的例子" copy={false} />

            <h3 id="qs-script">4. 下载整个版本</h3>
            <p>
              把上面几步连起来，就是一段下载某个仓库最新版本并逐个核对的命令。需要 curl 和 jq；Linux 上把{' '}
              <code>shasum -a 256</code> 换成 <code>sha256sum</code>。把 <code>OWNER</code> 和 <code>REPO</code>{' '}
              换成发布者的用户名和仓库在网址里的名字，在想保存文件的目录里运行：
            </p>
            <CodeSample code={downloadLatestScript(apiBase)} label="下载整个版本的命令" testId="docs-script" />
            <ol className="bullets doc-steps">
              <li>
                先读出最新版本的 ID（<code>RELEASE</code>）和这个版本的清单（<code>MANIFEST</code>
                ）。读不到的时候（名字写错了、仓库不存在，或者它还没有发布过版本）会提示一句「没有读到……的已发布版本」，后面什么也不会下载。
              </li>
              <li>
                循环逐个处理清单里的文件：已经下完并且核对无误的跳过，其余的下载。中断之后把整段再运行一遍，会从断开的地方接着传。
              </li>
              <li>
                最后一行用清单里的 SHA-256 核对全部文件，每个文件输出一行：<code>OK</code> 是一致，<code>FAILED</code>{' '}
                是对不上（换成 <code>sha256sum</code> 之后，这两个词可能随系统语言显示成别的文字）。某个文件一直对不上时，把它删掉再运行一遍。全部一致时这段命令的退出状态是
                0，有文件对不上或者没有读到版本时不是 0，写进自己的脚本时可以据此判断。
              </li>
            </ol>
            <p>
              不想自己写的话，每个版本的页面上都有「用命令行下载」，那里给出的是为该版本生成好的脚本，文件列表和校验值都已经填好。可以先到
              <Link href="/explore">探索页</Link>找一个模型看看。
            </p>
          </section>

          {/* ------------------------------------------------------------ 接口 */}
          <section aria-labelledby="reference">
            <h2 id="reference" className="section-title">
              接口
            </h2>
            <p>
              共 {docs.operationCount} 个，按用途分成 {docs.tags.length} 组。类型一栏里带链接的是
              <a href="#schemas">数据结构</a>，点开可以看到它的全部字段。
            </p>
            {docs.tags.map((tag) => (
              <section key={tag.slug} className="doc-tag" aria-labelledby={tagAnchor(tag.slug)}>
                <h3 id={tagAnchor(tag.slug)}>
                  {tag.name}
                  <span className="meta">{tag.description}</span>
                </h3>
                <TagGuide tag={tag} />
                <TagIndex tag={tag} />
                {tag.operations.map((operation) => (
                  <Endpoint key={operation.id} operation={operation} />
                ))}
              </section>
            ))}
          </section>

          {/* -------------------------------------------------------- 数据结构 */}
          <section aria-labelledby="schemas">
            <h2 id="schemas" className="section-title">
              数据结构
            </h2>
            <p>
              请求体和响应体用到的全部结构，按名字排序。没有标「可选」的字段，在请求里必须提供，在响应里一定会出现；类型里的{' '}
              <code>| null</code> 表示这个字段可能是 <code>null</code>。
            </p>
            <ul className="doc-schema-index" aria-label="数据结构一览">
              {docs.schemas.map((schema) => (
                <li key={schema.name}>
                  <a href={`#${schemaAnchor(schema.name)}`}>
                    <code>{schema.name}</code>
                  </a>
                </li>
              ))}
            </ul>
            {docs.schemas.map((schema) => (
              <SchemaBlock key={schema.name} schema={schema} />
            ))}
          </section>
        </div>
      </div>
    </div>
  );
}
