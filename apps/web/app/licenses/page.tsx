import { LICENSES, LICENSE_IDS } from '@damox/contracts';
import type { Metadata } from 'next';
import Link from 'next/link';
import { Icon } from '@/components/icons';
import { exploreHref } from '@/lib/urls';

export const metadata: Metadata = {
  title: '许可证说明',
  description: '发布模型时可以选择的许可证，以及它们各自允许和要求什么。',
};

export default function LicensesPage() {
  return (
    <div className="container stack stack-lg">
      <header className="page-header">
        <div>
          <h1>许可证说明</h1>
          <p className="muted">
            本站的每个版本都必须带有许可证：它告诉下载者可以怎样使用这个模型。下面是发布时可以选择的许可证。这里的说明只是帮助理解，不构成法律意见；以许可证全文为准。
          </p>
        </div>
      </header>

      <div className="table-wrap box">
        <table className="table">
          <caption className="visually-hidden">可以选择的许可证</caption>
          <thead>
            <tr>
              <th scope="col">许可证</th>
              <th scope="col">SPDX 标识</th>
              <th scope="col">要点</th>
              <th scope="col">
                <span className="visually-hidden">链接</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {LICENSE_IDS.map((id) => {
              const license = LICENSES[id];
              return (
                <tr key={id} id={id}>
                  <th scope="row">{license.name}</th>
                  <td className="mono">{license.spdx ?? '—'}</td>
                  <td>{license.note}</td>
                  <td className="actions nowrap">
                    {license.url ? (
                      <a href={license.url} rel="noopener noreferrer" target="_blank">
                        全文 <Icon name="external" size={12} label="（在新窗口打开）" />
                      </a>
                    ) : null}
                    {id !== 'other' ? (
                      <>
                        {' · '}
                        <Link href={exploreHref({}, { license: id })}>用它的模型</Link>
                      </>
                    ) : null}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <section className="prose">
        <h2>发布者：怎么选</h2>
        <ul>
          <li>
            <strong>先看上游。</strong>
            如果你的权重是在别人的模型上微调、量化或转换得到的，你能选什么许可证取决于上游的许可证。上游要求相同方式共享的（例如 GPL、CC BY-SA），衍生版本通常也要沿用；上游禁止商用的，你不能改成允许商用。
          </li>
          <li>
            <strong>希望别人尽量自由地使用</strong>：Apache-2.0（带专利授权）、MIT 或 BSD。
          </li>
          <li>
            <strong>希望改进版本保持开放</strong>：GPL-3.0、AGPL-3.0 或 CC BY-SA 4.0。
          </li>
          <li>
            <strong>不允许商用</strong>：CC BY-NC 4.0 或 CC BY-NC-SA 4.0。
          </li>
          <li>
            <strong>列表里没有的许可证</strong>
            （包括一些模型专用的许可证）：选「其他许可证」，写明许可证名称，并给出全文链接或在版本里附上 LICENSE 文件。
          </li>
        </ul>
        <p>
          许可证随版本固定：版本发布后，它的许可证不能再改；想换许可证，请发布新版本。发布时你还需要声明权重来源、基础模型和再分发依据。
        </p>

        <h2>下载者：要注意什么</h2>
        <ul>
          <li>许可证显示在仓库页的侧栏和每个版本页上，并写入该版本的文件清单（manifest）。</li>
          <li>使用前请阅读许可证全文，特别是署名、相同方式共享和商用方面的要求。</li>
          <li>模型的许可证只覆盖发布者有权授权的部分。训练数据、基础模型可能另有限制，发布者应在模型卡的「来源声明」里写明。</li>
          <li>
            如果你认为某个仓库标注的许可证不对，或者侵犯了你的权利，请到 <Link href="/report">举报页</Link> 告诉我们。
          </li>
        </ul>
      </section>
    </div>
  );
}
