import { TERMS_VERSION } from '@damox/contracts';
import type { Metadata } from 'next';
import Link from 'next/link';
import { getPolicyFacts } from '@/lib/server/policy';
import { contactEmail, operatorName } from '@/lib/site';

export const metadata: Metadata = {
  title: '隐私说明',
  description: 'Damox 小模型社区收集哪些信息、用来做什么、保留多久，以及你可以怎样查看和删除。',
};

export default async function PrivacyPage() {
  const facts = await getPolicyFacts();
  const keep = facts.retention;
  const operator = operatorName();
  const email = contactEmail();
  return (
    <div className="container container-narrow">
      <article className="prose">
        <h1>隐私说明</h1>
        <p className="meta">版本 {TERMS_VERSION}。</p>
        <p>
          这里说明 Damox 小模型社区（下称「本站」，由{operator}运营）保存哪些与你有关的信息、用来做什么、保留多久。我们只保存运行这项服务所需要的信息，不投放广告，也不使用第三方的行为分析或广告追踪。
        </p>

        <h2>1. 我们保存的信息</h2>
        <h3>账号</h3>
        <ul>
          <li>你选定的用户名、显示名称和个人简介（都会公开显示在个人主页上）。</li>
          <li>登录方的名称、你在登录方那里的账号标识和登录名，用来在你再次登录时认出你。</li>
          <li>你确认服务条款的版本和时间，账号的创建时间和状态。</li>
        </ul>
        <p>
          本站不保存密码，不保存登录方发给我们的访问令牌，也不向登录方索取你的邮箱地址。
        </p>
        <h3>你发布的内容</h3>
        <ul>
          <li>仓库、版本、模型卡、文件及其校验值。发布之后这些内容是公开的；草稿只有你自己能看到。</li>
          <li>你的收藏（星标）。收藏列表只有你自己能看到，仓库的星标总数是公开的。</li>
        </ul>
        <h3>使用服务时产生的记录</h3>
        <ul>
          <li>登录会话：一个随机令牌的摘要、创建时间、最近使用时间和到期时间。</li>
          <li>
            下载记录：下载了哪个仓库、版本和文件，时间，登录时还有你的账号；以及由 IP 地址和浏览器标识经过带密钥的单向计算得到的一串摘要，用来把同一位访客的重复请求算作一次下载。我们不保存原始的 IP 地址。
          </li>
          <li>限流计数：按账号或 IP 地址的单向摘要统计请求次数，用来防止滥用。</li>
          <li>操作记录：创建、发布、撤下、删除等操作的时间、对象和请求编号，用于排查问题和追溯处置。</li>
        </ul>
        <h3>举报</h3>
        <ul>
          <li>举报的内容、类别、是否以权利人身份提出；登录时还有你的账号；你留下的联系邮箱。</li>
          <li>联系邮箱只用于回复处理结果，不会公开，也不会告诉被举报的人。</li>
        </ul>

        <h2>2. Cookie 与浏览器本地存储</h2>
        <ul>
          <li>登录会话 Cookie：登录后设置，只有服务器能读取（HttpOnly），只通过 HTTPS 传输，有效期 {facts.sessionDays} 天，退出登录时清除。</li>
          <li>登录过程 Cookie：点击登录后短暂存在，用来确认登录请求确实是从你的浏览器发起的，登录完成即删除。</li>
          <li>外观偏好 Cookie：记住你选择的亮色、深色或跟随系统。</li>
          <li>上传续传记录：保存在你的浏览器里，记录没有传完的文件传到了哪里，用于断点续传；上传完成或取消后删除。</li>
        </ul>
        <p>本站没有广告或统计用途的 Cookie。</p>

        <h2>3. 用途</h2>
        <ul>
          <li>提供服务本身：登录、展示和分发内容、同步收藏、执行配额。</li>
          <li>保护服务：限流、识别滥用、处理举报、追溯违规内容的处置过程。</li>
          <li>统计公开的计数：星标数和下载次数（按成功签发的独立下载会话计）。</li>
        </ul>
        <p>我们不出售个人信息，也不用它做广告投放或用户画像。</p>

        <h2>4. 谁会接触到这些信息</h2>
        <ul>
          <li>为本站提供基础设施的服务商：网站与接口的托管平台、数据库服务、对象存储服务。它们按我们的指示处理数据。</li>
          <li>登录方：登录时你会被带到登录方的页面，它会知道你在登录本站。</li>
          <li>下载文件时，你的浏览器直接连接对象存储服务，它会看到你的 IP 地址。</li>
          <li>法律要求时，我们会依法向有权机关提供信息。</li>
        </ul>

        <h2>5. 保留多久</h2>
        <ul>
          <li>账号资料和你发布的内容：保留到你删除它们或删除账号为止。</li>
          <li>
            登录会话：到期后 {keep.sessionAfterExpiry} 天内删除；主动退出或被撤销的，{keep.sessionAfterRevoke} 天后删除。
          </li>
          <li>下载记录：{keep.downloadSessions} 天。公开的下载次数只是一个累计数字，不含个人信息。</li>
          <li>限流计数：{keep.rateLimits} 天。</li>
          <li>举报里的联系邮箱：举报处理完成 {keep.reportContactEmail} 天后删除；举报内容和处置结果作为处置记录保留。</li>
          <li>被撤下或删除的文件：不再被任何版本引用后进入 {facts.blobGraceDays} 天的回收期，期满从存储中删除；因安全或侵权被清除的立即删除。</li>
          <li>操作记录：长期保留，用于追溯处置和排查问题。账号删除后，记录里与你有关的只剩内部编号和已经保留的用户名。</li>
          <li>备份：数据库和文件的备份按备份周期滚动覆盖，删除的内容会随之从备份中消失。</li>
        </ul>

        <h2>6. 你可以做什么</h2>
        <ul>
          <li>
            查看和修改：在 <Link href="/settings">账号设置</Link> 里查看和修改显示名称与简介，在个人主页管理自己的仓库。
          </li>
          <li>
            删除：可以撤下版本、删除仓库，或在账号设置里删除整个账号。删除账号会删除名下的仓库和文件、清除收藏、显示名称、简介和登录方绑定，并退出所有设备。用户名本身保留，不会再被别人注册。
          </li>
          <li>别人已经下载到本机的文件，我们无法替你撤回。</li>
          <li>
            其他请求（例如索取我们保存的与你有关的信息）
            {email ? (
              <>
                请发邮件到 <a href={`mailto:${email}`}>{email}</a>。
              </>
            ) : (
              <>
                请通过 <Link href="/report">举报页</Link> 的表单联系我们，并留下联系邮箱。
              </>
            )}
          </li>
        </ul>

        <h2>7. 未成年人</h2>
        <p>本站面向开发者，不面向儿童。如果你是未成年人，请在监护人同意和指导下使用。</p>

        <h2>8. 变更</h2>
        <p>
          这份说明有变化时，本页顶部的版本日期会更新。使用规则见 <Link href="/terms">服务条款</Link>。
        </p>
      </article>
    </div>
  );
}
