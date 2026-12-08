import { SUPPORTED_FORMATS_HINT, TERMS_VERSION, formatBytes } from '@damox/contracts';
import type { Metadata } from 'next';
import Link from 'next/link';
import { getPolicyFacts } from '@/lib/server/policy';
import { contactEmail, operatorName } from '@/lib/site';

export const metadata: Metadata = {
  title: '服务条款',
  description: 'Damox 小模型社区的使用规则：账号、发布内容、许可证、举报与处置。',
};

export default async function TermsPage() {
  const facts = await getPolicyFacts();
  const operator = operatorName();
  const email = contactEmail();
  return (
    <div className="container container-narrow">
      <article className="prose">
        <h1>服务条款</h1>
        <p className="meta">版本 {TERMS_VERSION}。注册时确认的是当时公布的版本。</p>

        <p>
          Damox 小模型社区（下称「本站」）由{operator}运营，用来发布、发现和下载小模型。使用本站即表示你同意这些条款；不同意请不要使用。
        </p>

        <h2>1. 账号</h2>
        <ul>
          <li>浏览和下载公开内容不需要账号。收藏、创建仓库和发布需要通过第三方登录方登录，并选定一个用户名。</li>
          <li>用户名选定后不能修改。不得冒充他人或机构，不得使用容易与本站官方混淆的名称。</li>
          <li>你对自己账号下的全部操作负责。发现账号被他人使用，请尽快联系我们。</li>
          <li>
            你可以随时在 <Link href="/settings">账号设置</Link> 里删除账号。删除后名下的仓库与文件随之删除，用户名保留不再开放注册。
          </li>
        </ul>

        <h2>2. 你发布的内容</h2>
        <ul>
          <li>你发布的模型、文件和说明的权利仍归你或原权利人所有。</li>
          <li>
            发布前你必须声明权重来源、基础模型和再分发依据，并确认你有权在这里公开分发。声明不实造成的后果由你承担。
          </li>
          <li>
            每个版本都必须选择许可证。下载者按该许可证使用你的内容。各许可证的含义见 <Link href="/licenses">许可证说明</Link>。
          </li>
          <li>
            你授权本站为提供服务而存储、复制、展示和分发你公开发布的内容（包括生成校验值、文件清单和分享预览）。这项授权在内容被撤下、下架或删除并完成回收后终止。
          </li>
          <li>
            版本一经发布，文件清单、模型卡和许可证即固定，不能修改；要更新请发布新版本。你可以撤下自己的版本或删除仓库，但别人已经下载的副本无法撤回。
          </li>
        </ul>

        <h2>3. 可以上传什么</h2>
        <ul>
          <li>{SUPPORTED_FORMATS_HINT}</li>
          <li>不接受可执行脚本、pickle 格式的权重和任意压缩包。把这类内容伪装成受支持的格式上传，会被隔离并可能导致账号被冻结。</li>
          <li>
            不得上传：侵犯他人著作权、商业秘密或其他权利的内容；含有恶意代码或后门的文件；含有可识别个人信息的内容；违反法律法规的内容；与模型无关的垃圾信息。
          </li>
          <li>
            当前限额：单个文件不超过 {formatBytes(facts.maxFileBytes)}，单个版本不超过 {formatBytes(facts.maxReleaseBytes)}、最多{' '}
            {facts.maxFilesPerRelease} 个文件，每个账号默认 {formatBytes(facts.accountBytes)}。限额可能调整，以页面上显示的为准。
          </li>
          <li>没有传完的上传保留 {facts.uploadSessionHours} 小时，过期后自动清理并释放预留的空间。</li>
          <li>存储预算达到上限时，本站可能暂停新的上传；已发布内容的浏览和下载不受影响。</li>
        </ul>

        <h2>4. 下载和使用模型</h2>
        <ul>
          <li>使用下载到的模型时，请遵守该版本标注的许可证和适用的法律。</li>
          <li>
            本站对每个文件做的是完整性和格式结构检查：服务端独立计算 SHA-256，并检查文件头和结构是否符合声明的格式。这不代表模型的质量、效果、安全性或适用性得到了保证。
          </li>
          <li>模型卡由发布者填写，本站不保证其准确。把模型用于重要用途前，请自行评估和测试。</li>
          <li>下载后可以在版本页用清单里的 SHA-256 核对文件是否完整。</li>
        </ul>

        <h2>5. 举报与处置</h2>
        <ul>
          <li>
            任何人都可以在 <Link href="/report">举报页</Link> 举报违规内容；权利人可以在同一页面提出权利主张。每条举报都有处理结果和理由，可凭查询凭证查看。
          </li>
          <li>
            核实后，管理员可以下架版本或整个仓库、冻结发布者的账号、调整配额；涉及安全或侵权的紧急情况可以同时清除文件。每次处置都会记录操作者、对象、理由和时间。
          </li>
          <li>
            下架后，新的下载授权立即停止；此前已经发出的下载链接最长在 {facts.downloadUrlMinutes} 分钟内失效。已经下载到本机的副本无法撤回。
          </li>
          <li>被处置的发布者可以通过举报页提交说明申请复核。处置不当的，会恢复内容并记录。</li>
        </ul>

        <h2>6. 不得从事的行为</h2>
        <ul>
          <li>绕过鉴权、配额、限流或内容检查；探测、攻击本站或干扰其正常运行。</li>
          <li>用自动化手段大量注册账号、刷星标或刷下载量。</li>
          <li>提交虚假或恶意的举报。</li>
        </ul>

        <h2>7. 服务的提供</h2>
        <ul>
          <li>本站处于开放测试阶段，功能、限额和这些条款都可能调整。条款更新后，本页顶部的版本日期随之更新，并适用于此后的使用。</li>
          <li>
            本站按现状提供。在法律允许的范围内，{operator}不对因使用或无法使用本站、或因使用从本站下载的内容而产生的损失承担责任。
          </li>
          <li>请自行保留重要文件的副本。本站不是备份服务。</li>
        </ul>

        <h2>8. 联系</h2>
        <p>
          内容问题和权利主张请使用 <Link href="/report">举报页</Link>
          {email ? (
            <>
              ，其他事项可以发邮件到 <a href={`mailto:${email}`}>{email}</a>
            </>
          ) : null}
          。个人信息的处理见 <Link href="/privacy">隐私说明</Link>。
        </p>
      </article>
    </div>
  );
}
