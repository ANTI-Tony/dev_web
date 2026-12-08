import type { Metadata } from 'next';
import Link from 'next/link';
import { ReportForm, ReportStatusLookup, type ReportTarget } from '@/components/report-form';
import { Notice } from '@/components/ui';
import { getReleaseByVersion, getRepo } from '@/lib/server/api';
import { getPolicyFacts } from '@/lib/server/policy';
import { contactEmail } from '@/lib/site';
import { releasePath, repoPath } from '@/lib/urls';

export const metadata: Metadata = {
  title: '举报内容',
  description: '举报侵权、许可证问题、恶意文件或其他违规内容；权利人联系渠道与处理进度查询。',
};

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

const first = (value: string | string[] | undefined): string => ((Array.isArray(value) ? value[0] : value) ?? '').trim();

interface Resolved {
  target: ReportTarget | null;
  problem: string | null;
}

/** 把网址里的 owner/name（和版本）解析成举报对象。 */
async function resolveTarget(repoParam: string, versionParam: string): Promise<Resolved> {
  if (!repoParam) return { target: null, problem: null };
  const match = /^([^/\s]+)\/([^/\s]+)$/.exec(repoParam.replace(/^\/+|\/+$/g, ''));
  if (!match) return { target: null, problem: '请按「用户名/仓库名」的形式填写，例如 alice/tiny-model。' };
  const [, owner, slug] = match as unknown as [string, string, string];
  const repo = await getRepo(owner, slug);
  if (!repo.ok) {
    return {
      target: null,
      problem:
        repo.error.status === 404 || repo.error.status === 400
          ? `没有找到仓库 ${owner}/${slug}。请检查拼写。`
          : repo.error.status === 410
            ? `仓库 ${owner}/${slug} 已经被下架。`
            : repo.error.message,
    };
  }
  const fullName = `${repo.data.owner.handle}/${repo.data.name}`;
  if (versionParam) {
    const release = await getReleaseByVersion(repo.data.owner.handle, repo.data.slug, versionParam);
    if (!release.ok || release.data.state === 'draft') {
      return { target: null, problem: `${fullName} 没有版本 ${versionParam}。可以去掉版本号，举报整个仓库。` };
    }
    return {
      target: {
        type: 'release',
        id: release.data.id,
        label: `${fullName} 的版本 ${release.data.version}`,
        href: releasePath(repo.data.owner.handle, repo.data.slug, release.data.version ?? versionParam),
      },
      problem: null,
    };
  }
  return {
    target: { type: 'repo', id: repo.data.id, label: fullName, href: repoPath(repo.data.owner.handle, repo.data.slug) },
    problem: null,
  };
}

export default async function ReportPage({ searchParams }: { searchParams: SearchParams }) {
  const raw = await searchParams;
  const repoParam = first(raw.repo).slice(0, 200);
  const versionParam = first(raw.version).slice(0, 64);
  const { target, problem } = await resolveTarget(repoParam, versionParam);
  const email = contactEmail();
  const contactRetentionDays = (await getPolicyFacts()).retention.reportContactEmail;

  return (
    <div className="container container-narrow stack stack-lg">
      <header className="page-header">
        <div>
          <h1>举报内容</h1>
          <p className="muted">
            发现侵权、许可证不符、恶意文件或其他违规内容，请在这里告诉我们。每条举报都会有处理结果和理由，可以凭查询凭证查看。
          </p>
        </div>
      </header>

      <section className="stack" aria-labelledby="report-title">
        <h2 id="report-title" className="section-title">
          提交举报
        </h2>
        {problem ? (
          <Notice kind="danger" role="alert">
            {problem}
          </Notice>
        ) : null}
        {target ? (
          <ReportForm key={target.id} target={target} contactRetentionDays={contactRetentionDays} />
        ) : (
          <form className="stack" method="get" action="/report" data-testid="report-target-form">
            <p>先指明要举报的仓库。也可以在仓库页或版本页的侧栏点「举报」，会自动带上对象。</p>
            <div className="field-row">
              <div className="field">
                <label className="field-label" htmlFor="target-repo">
                  仓库
                </label>
                <input
                  id="target-repo"
                  name="repo"
                  className="input mono"
                  defaultValue={repoParam}
                  placeholder="用户名/仓库名"
                  autoCapitalize="none"
                  spellCheck={false}
                  required
                />
              </div>
              <div className="field">
                <label className="field-label" htmlFor="target-version">
                  版本 <span className="optional">（选填，只举报某个版本时填写）</span>
                </label>
                <input
                  id="target-version"
                  name="version"
                  className="input mono"
                  defaultValue={versionParam}
                  autoCapitalize="none"
                  spellCheck={false}
                />
              </div>
            </div>
            <div>
              <button type="submit" className="btn btn-primary">
                下一步
              </button>
            </div>
          </form>
        )}
      </section>

      <section className="stack" aria-labelledby="rights-title">
        <h2 id="rights-title" className="section-title">
          权利人联系渠道
        </h2>
        <p>
          如果你是版权或其他权利的权利人（或其代理人），请在上面的表单里勾选「我是相关权利的权利人」，并写明：原作品及权利归属、被举报内容的位置、你的联系方式，以及内容属实的声明。
          核实后我们会下架相关仓库或版本并记录处置理由；紧急情况可以要求同时清除文件。
        </p>
        {email ? (
          <p>
            也可以直接发邮件到 <a href={`mailto:${email}`}>{email}</a>。
          </p>
        ) : null}
        <p className="meta">
          被处置的发布者如有异议，同样可以通过这个页面提交说明。处置规则见 <Link href="/terms">服务条款</Link>。
        </p>
      </section>

      <section className="stack" aria-labelledby="status-title">
        <h2 id="status-title" className="section-title">
          查询处理进度
        </h2>
        <ReportStatusLookup />
      </section>
    </div>
  );
}
