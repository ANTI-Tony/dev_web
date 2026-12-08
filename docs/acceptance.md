# 验收记录

对应规格：[`docs/spec/DamoxDev_生产开发规格.md`](spec/DamoxDev_生产开发规格.md) 第 8 节。

## 结论

**尚未达到「可公开上线」。**

- 本地的完整链路（真实浏览器 + PostgreSQL + S3 兼容对象存储 + 异步校验）全部通过，同一套测试在持续集成（Linux）里也全部通过，结果见下文。
- 规格要求「只有真实端到端链路通过后标记可公开上线」。真实链路需要的云端资源现在都接上了（2026-12-08）：托管数据库（Neon 免费档）、GitHub 登录应用、Cloudflare R2 的生产桶、域名 `damox.dev`。但链路本身还没有走通：还没有真实账号登录过，也没有经浏览器上传、校验、发布、下载过一个真实文件。相关项目全部列在[待验证项](#待验证项)里，没有一项标成通过。
- 线上部署（<https://damox.dev>）的就绪检查通过（数据库和对象存储都是 `ok`），可以匿名浏览，仓库列表是空的。注册关闭，只有管理员名单里的账号能登录；整站不允许搜索引擎收录。详见[线上部署记录](#线上部署记录)。
- 接入 R2 时发现了两处只在真实的桶上才会出现的问题，都已经修复：对账任务会中止进行中的上传；设备时钟慢的用户会拿着过期的上传地址反复重试。见线上部署记录里「探测发现的两处」。

## 测试环境

| 项目 | 取值 |
|---|---|
| 日期 | 2026-12-08 |
| 机器 | macOS 15.6.1，arm64 |
| Node.js | 20.19.5 与 26.14.0：两个版本下都跑过全部单元测试、集成测试和浏览器端到端测试（大权重用例只在 20.19.5 下跑过）。26.x 是部署平台使用的版本 |
| 数据库 | PostgreSQL 15.9，本机，每轮测试前清空并重新执行迁移。线上的库是 Neon 上的 PostgreSQL 18.7 |
| 对象存储 | MinIO RELEASE.2025-09-06，本机，S3 协议（分片上传、预签名地址、Range）。允许浏览器直传的来源名单和持续集成里的相同（本地开发与端到端测试的两个地址） |
| 持续集成 | GitHub Actions（ubuntu-latest、Node 26.13.1、PostgreSQL 与 MinIO 容器、Playwright 自带的 Chromium），见 `.github/workflows/ci.yml`。每次推送执行下表除大权重以外的全部套件，在 PostgreSQL 15（支持的最低版本）和 18（线上的版本）上各跑一遍。接入对象存储这一批提交的情况：`9754a92`、`50bdf82` 两轮在新加的存储探测测试上失败——测试用的来源不在持续集成里那个 MinIO 放行的名单内，而本机的 MinIO 当时放行所有来源，所以在本机看不出来；`81c1d4b` 改了测试，`4c7b170` 把本机的配置改成和持续集成一致。`4c7b170` 的那一轮（<https://github.com/ANTI-Tony/dev_web/actions/runs/48088904571>）：PostgreSQL 18 全部通过；PostgreSQL 15 上单元与集成测试通过，之后两次都卡在「安装端到端测试用的浏览器」这一步（运行环境下载依赖的问题，同一步在另一格上用了 20 秒），浏览器端到端测试在这一格上没有跑到。紧接着的 `834cac1`（只改了这份记录，代码相同）那一轮在两个版本上全部通过：<https://github.com/ANTI-Tony/dev_web/actions/runs/48094415957> |
| 浏览器 | Google Chrome 158.0.8127.108，以及 Playwright 1.65.2 自带的 Chromium（Chrome Headless Shell 159.0.8154.6，持续集成用的就是它）；两种浏览器下端到端测试都全部通过 |
| 登录 | 测试用的 OIDC 身份服务（`services/api/src/testing/mock-oidc.ts`），走完整的授权码流程。线上用的是 GitHub 登录，它换取令牌和读取账号是另一段代码，对着一个模拟的 GitHub 测（`services/api/test/auth.test.ts`） |
| 应用 | Next.js 16.5.1 生产构建（`next build` + `next start`），接口与异步任务和网页在同一进程 |

线上用到、本地没有的部分：Cloudflare R2、GitHub OAuth、Vercel 函数运行环境、独立部署的 worker。托管 PostgreSQL 和 R2 已经接入线上，但自动化测试没有对着它们跑过（测试会清空数据库和桶）；R2 的行为用存储探测核对过，见线上部署记录。

## 结果总览

| 套件 | 命令 | 结果 |
|---|---|---|
| 契约（OpenAPI 生成、结构、限额） | `npm test -w @damox/contracts` | 21 / 21 |
| 接口集成测试（真实数据库与对象存储；每个响应都对照 OpenAPI 校验） | `npm test -w @damox/api` | 96 / 96 |
| 异步任务（校验流水线、队列、生命周期、对账、预算、对象备份、存储探测） | `npm test -w @damox/jobs` | 191 / 191 |
| 网页单元测试（上传引擎、续传记录、发布检查、内容安全策略、Markdown 策略等） | `npm test -w @damox/web` | 150 / 150 |
| 浏览器端到端 | `npm run test:e2e` | 55 / 55（另有 2 条大权重用例默认跳过，见下一行） |
| 大权重（1 GiB 文件 + 真实多分片模型） | `E2E_LARGE=1 npm run test:e2e -- specs/07-large.spec.ts` | 2 / 2 |
| worker 镜像（`services/jobs/Dockerfile`） | 持续集成里：构建镜像，再以 `WORKER_IMAGE` 指定它重跑 `services/jobs/test/worker.test.ts` | 通过：容器里的 worker 校验完一个真实上传的文件，健康检查正常，收到 SIGTERM 后以 0 退出 |
| 类型检查 | `npm run typecheck` | 通过 |
| 生产构建 | `npm run build` | 通过 |

端到端测试经真实 HTTP 调用接口时，每个 JSON 响应都用 Ajv 对照 `packages/contracts/openapi/v1.json` 独立校验（不经过服务端自己的校验代码）。一轮下来覆盖到的「接口 + 状态码」组合写在 `tests/e2e/test-results/contract-coverage.json`，本轮为 28 个接口、54 种组合。

## 规格第 8 节验收表

| 验收测试 | 通过条件 | 证据 | 环境 | 状态 |
|---|---|---|---|---|
| 两个预发布账号、两个独立浏览器会话 | A 发布模型，B 搜索、点星并下载，摘要与原文件一致；刷新后收藏保留；重复请求只计一颗星；B 无法访问 A 的草稿 | `tests/e2e/specs/01-cross-device.spec.ts`（8 条）；接口层 `services/api/test/smoke.test.ts`、`repos.test.ts`「星标：幂等、计数、排序与跨会话一致」 | 本地 | 本地通过；预发布环境待验证 |
| 大权重与中断 | 至少 1 GiB 的文件和一个真实多分片模型；断网、签名过期、重启后仅重传缺片；最终 SHA-256 与原文件一致 | `tests/e2e/specs/07-large.spec.ts`：1,076,887,744 字节、17 片（每片 64 MiB），依次断网、让第 9 片的签名被存储真实拒绝（403）、关掉浏览器重开，17 片各只成功上传一次，服务端算出的 SHA-256 与原文件一致（`e5fa66f3…f1e9618d`），下载回来再算一遍一致，Range 请求返回 206。真实模型：llama.cpp 测试用的 stories15M 三分片 GGUF，逐片摘要一致，拿掉中间一片时服务端报「共 3 片，缺第 2 片」。小文件版的同类场景在 `02-resume.spec.ts`（4 条） | 本地（MinIO） | 本地通过；R2 上待验证 |
| 内容完整性 | 缺分片、错摘要、重复路径、无许可、额度不足均产生明确错误；校验未过的版本没有下载授权 | `tests/e2e/specs/03-integrity.spec.ts`（7 条）；接口层 `releases.test.ts`「发布前检查：缺什么就明确说缺什么」、`moderation.test.ts`「草稿里的文件没有下载授权」；流水线 `services/jobs/test/pipeline.test.ts` | 本地 | 本地通过 |
| 故障恢复 | Complete 后数据库短暂断连、worker 重试、重复发布与并发删除；没有双计费、半发布版本或误删仍被引用的 blob | `services/api/test/uploads.test.ts`「合并成功后数据库短暂断连：不会重复计费，重试后状态补齐」「合并成功但响应丢失」；`releases.test.ts`「版本号冲突与并发发布」「发布与删除同时发生…不会留下半个版本」；`services/jobs/test/pipeline.test.ts`「执行者中途崩溃：租约到期后由别的执行者重做，不会重复记账」；`lifecycle.test.ts`「回收前发现内容仍被引用：不删除，撤销回收并告警」 | 本地（故障由测试注入） | 本地通过；真实云端故障待演练 |
| 权限与下架 | 普通账号不能修改他人草稿；下架后搜索及新签名失效；验证既有短链接的最大残留时间 | `tests/e2e/specs/04-moderation.spec.ts`（12 条）；`06-platform.spec.ts`「下载地址是短期签名」：签名有效期等于 `DOWNLOAD_URL_TTL_SECONDS`（默认 300 秒），这就是下架后旧地址的最长残留时间；`moderation.test.ts`「已签出的下载地址最长残留到签名有效期结束」 | 本地 | 本地通过 |
| 真实恢复与账单 | 从备份恢复抽样仓库、manifest、权重和星标并对比摘要；记录一周试运行的实际存量、操作、费用与误差 | 步骤见 [`runbook-recovery.md`](runbook-recovery.md) 第 3 节。本机按步骤演练过一次（3.4 节末尾的记录）：数据库恢复后五张表的摘要与恢复点一致，备份桶里的权重逐个重算 SHA-256 与恢复点的 manifest 一致，取回主桶后再核对一致。自动化测试：`services/jobs/test/backup.test.ts`（16 条）、`lifecycle.test.ts` 的「对账」各条 | 本地（逻辑备份代替按时间点恢复；两个桶都在 MinIO） | **本地演练通过；真实环境未做**：托管数据库的按时间点恢复、真实 R2 上的备份与取回、一周试运行都还没有 |

## 规格其余要求

| 要求 | 证据 |
|---|---|
| API 契约验收：独立 HTTP 测试核对响应与 OpenAPI 一致 | `services/api/test/contract.test.ts`「50 个接口各调用一遍，响应全部符合 OpenAPI 定义」；端到端测试里的契约校验（见上） |
| 关键页的加载、空、出错、无权限、下架、离线状态 | `tests/e2e/specs/00-empty.spec.ts`、`05-experience.spec.ts`（状态页、离线横幅、加载进度条）、`04-moderation.spec.ts`（无权限、下架） |
| 搜索分页保留过滤条件；中文子串与英文前缀 | `05-experience.spec.ts`「搜索分页保留筛选条件，翻页不重不漏」；`repos.test.ts`「中文子串搜索」「英文前缀搜索，不区分大小写」 |
| 默认亮色、提供深色模式；正文 16px、元数据 14px、文件名等用等宽字体 | `05-experience.spec.ts`「深色模式…两种模式下文字对比度足够」「字号与等宽」 |
| 键盘能完成核心操作；进度条提供可读数值 | `05-experience.spec.ts`「键盘」「进度条提供可读的数值」 |
| 手机聚焦表单时键盘不遮住主按钮 | `05-experience.spec.ts`「手机键盘」——在 Chromium 里模拟可视视口缩小；真机见待验证项 |
| Markdown 与上传文件按不可信内容处理，禁用原始 HTML，外链图片限制来源 | `05-experience.spec.ts`「模型卡 Markdown 按不可信内容处理」；`03-integrity.spec.ts`「伪装文件」；`pipeline.test.ts`「伪装成权重的可执行文件、压缩包和 pickle：隔离」 |
| 会话 Cookie 为 HttpOnly，写请求校验来源 | `06-platform.spec.ts`「会话 Cookie 只有服务端能读」；`04-moderation.spec.ts`「跨站请求被拒绝」；`auth.test.ts` |
| 条款、隐私说明、许可证入口、举报与权利人渠道、处置记录、账号删除 | `06-platform.spec.ts`「法律页面」「注销账号」；`04-moderation.spec.ts`（举报、处置、审计） |
| 没有真实模型时展示空状态；测试数据不进生产 | `00-empty.spec.ts`；测试身份服务只能以 HTTP 运行，而预发布和生产环境拒绝非 HTTPS 的登录地址（`config.test.ts`） |
| 监控指标与预算 | `moderation.test.ts`「运行指标」；`services/api/test/metrics.test.ts`；`services/jobs/test/ops.test.ts`「预算：到 80% 通知一次；到 100% 暂停新上传；回落后自动恢复」以及接口错误率、分片失败率两条告警 |
| 权限独立的对象备份；恢复演练覆盖同一时间点的 manifest 和实际权重 | `services/jobs/test/backup.test.ts`：复制时重算摘要、主桶内容损坏时不进备份并告警、保留期与加急清除、以数据库为准核对备份（缺失、摘要不符、manifest 不符都查得出）、取回后下载到的字节与原文件一致、中断与并发、没有备份凭证的执行者不排不领；`config.test.ts`「对象备份：要用另一个桶和另一套密钥」；`moderation.test.ts`「加急处置」里的加急标记。做法和演练记录在[恢复手册](runbook-recovery.md)第 3.4、3.5 节 |
| 数据库连接校验服务端证书 | `services/api/src/db/connection.test.ts`：连接串里的 `sslmode=require` 按 `verify-full` 处理 |

## 待验证项

以下各项需要云端凭证、域名或真人参与，本轮没有验证。

| 项目 | 需要什么 | 怎么验证 |
|---|---|---|
| Cloudflare R2 | 生产桶已接入，存储探测全部通过（见线上部署记录）。还缺：真实浏览器经站点的直传；线上函数从桶里读文件的实际速度（桶在大洋洲，函数在美国东部）；桶上的生命周期规则（运行时令牌读不了桶配置，没有核对）；预发布桶 | 管理员登录后上传一个大于一个分片（64 MiB）的真实模型，走完校验、发布、匿名下载并比对 SHA-256，记下校验用时；在控制台确认生命周期规则是 9 天。建了预发布桶之后，把 `TEST_S3_*` 指向它重跑 `npm test -w @damox/api` 与端到端测试（含 `E2E_LARGE=1`） |
| GitHub 登录 | OAuth 应用已创建，`GITHUB_CLIENT_ID`、`GITHUB_CLIENT_SECRET`、`ADMIN_IDENTITIES` 已设置（见线上部署记录）。还缺：应用里登记的回调地址改成 `https://damox.dev/...`（只有应用的所有者能改），以及真实账号的实际登录 | 管理员账号登录一次，确认回到站点、完成注册并且是管理员；再用两个真实账号走一遍注册、发布、收藏 |
| 托管 PostgreSQL | 已接入 Neon 免费档并执行了迁移（见线上部署记录）。还缺：能把按时间点恢复窗口设到 7 天以上的档位（免费档只有 6 小时） | 换档位之后做一次按时间点恢复的演练，按 [`runbook-recovery.md`](runbook-recovery.md) 第 3.4 节执行并用第 10 节的模板记录。接口集成测试没有对着托管库跑（会清空数据），由持续集成在同一个大版本（18）上跑 |
| 对象备份（真实环境） | 第二个 R2 桶和只管这个桶的令牌；一个常驻的 worker，或者一台定时执行备份命令的机器 | 按[恢复手册](runbook-recovery.md)第 3.5 节配置；`backup run` 之后 `backup status` 的 `pending` 为 0；`backup verify --deep` 通过；删掉主桶里一个测试对象后 `backup restore` 能取回 |
| 异步任务的运行方式 | 决定用独立 worker 容器还是只靠网页函数和每天一次的定时器 | worker 镜像在持续集成里构建，并在容器里完成过真实的上传校验（见「结果总览」），但还没有部署到任何容器平台。只靠网页函数时，一轮最多处理约 3.6 GiB 的文件（[部署说明](deployment.md)第 7 节），实际读取速度要接入 R2 后用真实文件测 |
| 域名 | `damox.dev` 已购买并绑定，旧地址跳转过来（见线上部署记录）。还缺：GitHub 应用里的回调地址改成新域名之后的实际登录 | 登录一次，核对回调、Cookie；开放收录之前核对规范地址和站点地图 |
| 真机 | iOS Safari、Android Chrome 各一台 | 键盘弹出时发布按钮不被遮住；移动网络下并发 2 的上传；Safari、Firefox 的整体走查（自动化测试只跑了 Chrome） |
| 法律文本 | 运营主体名称、联系邮箱（`SITE_OPERATOR`、`CONTACT_EMAIL`），以及律师审阅 | 条款、隐私说明、许可证说明目前是按功能如实写的草稿，没有经过法律审阅 |
| 告警与值班 | 告警通知渠道（`ALERT_WEBHOOK_URL`）、值班人与账单负责人 | 触发一次测试告警；确认预算 80% 通知和硬上限暂停上传 |
| 一周试运行 | 真实流量或内部试用 | 记录实际存量、A 类与 B 类操作数、费用，与规格里的算例对比 |
| 首发内容 | 一个已获分发许可的真实小模型 | 在预发布环境走一遍发布流程后作为首发内容 |

## 线上部署记录

| 项目 | 取值 |
|---|---|
| 平台 | Vercel，项目 `damox-dev`，Root Directory `apps/web`，Node 26.x，函数区域 `iad1` |
| 地址 | <https://damox.dev>（2026-12-08 在 Vercel 购买并绑定）。`www.damox.dev` 和平台分配的 `damox-dev.vercel.app` 都是 308 跳转到它 |
| 发布方式 | 已连接 GitHub 仓库，推送 `main` 自动发布 |
| 首次部署 | 2026-12-08，提交 `88e403c` |
| 已配置 | `APP_SECRET`、`CRON_SECRET`（随机生成）；`DATABASE_URL`（2026-12-08 由 Neon 集成写入，只在 Production 环境）；`GITHUB_CLIENT_ID`、`GITHUB_CLIENT_SECRET`、`ADMIN_IDENTITIES`（2026-12-08，名单里是一个账号）；`S3_ENDPOINT`、`S3_BUCKET`、`S3_ACCESS_KEY_ID`、`S3_SECRET_ACCESS_KEY`、`LIMIT_MAX_FILE_BYTES`（2 GiB）、`PUBLIC_BASE_URL`（2026-12-08） |
| 对象存储 | Cloudflare R2，私有桶 `damox-prod`，位置在大洋洲（`OC`）。运行时令牌是 Object Read & Write 并且只限这一个桶：用它列全部桶、读桶的配置、访问别的桶都被拒绝。跨域规则在控制台里配置，允许 `https://damox.dev` 和 `https://damox-dev.vercel.app` 两个来源 |
| 数据库 | Neon 免费档，资源名 `damox-dev-db`，美国东部，PostgreSQL 18.7；迁移 `0001_init`、`0002_metric_counters`、`0003_blob_backup` 已执行。限制见[部署说明](deployment.md)第 4 节 |
| 未配置 | 对象备份（`BACKUP_S3_*`）、告警通知渠道（`ALERT_WEBHOOK_URL`）、运营主体与联系邮箱；没有部署 worker |

在 <https://damox.dev> 实际核对过的内容（2026-12-08。对象存储和域名是随提交 `39e8b13` 的部署接入的；除另有说明的以外，下面各项在提交 `9754a92` 的部署上又核对了一遍）：

- **就绪**：`/healthz` 返回 `{"status":"ok","storage":"configured","database":"ok"}`；`/api/v1/readyz` 返回 200，`checks` 里 `database` 和 `storage` 都是 `ok`；`/api/v1/meta` 的 `environment` 为 `production`，`registrationOpen` 为 `false`，`storageConfigured` 为 `true`，`authProviders` 里只有 `github`，`limits.maxFileBytes` 为 2147483648。
- **域名**：`https://damox.dev` 证书有效；`https://www.damox.dev/...` 和 `https://damox-dev.vercel.app/...` 返回 308，跳到主域名下的同一路径。
- **数据库**：迁移用直连地址执行，三个迁移全部显示「已执行」；应用走连接池地址，`GET /api/v1/repos` 返回 200 和空列表。连接校验服务端证书（`verify-full`）。Neon 自带的 HTTP 数据接口不带令牌访问返回 401；库里只有属主账号和 Neon 自己的内部角色，没有任何表对其他角色授权。
- **页面**：探索页返回 200，显示「还没有公开的模型」；登录页、欢迎页、管理页、条款都返回 200。没有编造任何数据。
- **响应头**：`Strict-Transport-Security`、`X-Content-Type-Options: nosniff`、`X-Frame-Options: DENY`、`Referrer-Policy`；页面的 `Cache-Control` 为 `private, no-store`；内容安全策略的 `connect-src` 只有本站和 R2 的 S3 端点。
- **登录**：登录页显示「使用 GitHub 登录」和「注册尚未开放」。`/api/v1/auth/login/github` 返回 302，跳到 GitHub 的授权页，参数里的回调地址是 `https://damox.dev/api/v1/auth/callback/github`，带 PKCE（S256）和 `state`；防伪造用的临时 Cookie 是 `__Host-` 前缀、`HttpOnly`、`Secure`、`SameSite=Lax`。向 GitHub 的换取令牌接口提交这组 Client ID 与 Secret 加一个无效的授权码，得到的是「授权码无效」而不是「凭证错误」，说明凭证有效。**还没有真实账号实际登录过**：回调之后向 GitHub 换取令牌、读取账号、建立会话、注册、按数字 ID 认定管理员，这一段只对着模拟的 GitHub 测过（`services/api/test/auth.test.ts`，模拟按 GitHub 文档里的做法应答，核对回调地址和 PKCE），没有对着真实的 GitHub 走过。GitHub 应用里登记的回调地址要由应用的所有者改成新域名，改之前 GitHub 会拒绝这次登录。
- **来源校验**：不带登录状态的写请求，来源是 `https://damox.dev` 时返回 401 `unauthenticated`（通过了来源校验），来源是旧地址或别的站点时返回 403 `origin_not_allowed`。`robots.txt` 为整站 `Disallow: /`。定时入口不带口令返回 401。
- **后台任务**：旧地址改成跳转之后，用 `vercel crons run /api/internal/cron` 触发定时器，数据库的 `jobs` 表里随即多出这个时间段的 `recover_uploads` 和 `expire_uploads`，都是一次执行成功。Vercel 的请求记录里，这次调用的主机名是部署自己的地址（不是任何一个域名），在美国东部（`iad1`）执行，返回 200，所以域名上的跳转不影响它。改动之后按计划时间（每天 19 点 UTC 起的一小时内）自动触发的那一次，写这份记录时还没有发生。
- **线上函数访问 R2**：接入之后线上第一次执行了 `reconcile_storage`、`gc_blobs`、`recover_uploads`，都是一次成功。对账报告（`reconciliation_runs` 第 1 条）`clean` 为 `true`：桶里 0 个对象、0 个挂着的分片上传，各项发现都是 0。
- **存储探测**：在运维机器上用生产的端点、桶和运行时令牌执行 `npm run -w @damox/jobs cli -- storage-probe`（来源 `https://damox.dev`），37 项全部通过，结束后桶里没有留下任何东西。它用应用自己的存储客户端把应用会发出的每一种请求走了一遍：
  - 凭预签名地址上传分片，响应带本站来源的跨域头并把 `ETag` 暴露给页面脚本；本站来源的预检放行，别的来源的预检返回 403。
  - 请求体长度和签进地址的长度不一致、改动签名、改动签名覆盖的参数、地址过期，都返回 403。
  - 列出的分片大小和 `ETag` 与上传时拿到的一致；`ETag` 不对时合并被拒绝；合并之后再列分片返回 `NoSuchUpload`，再中止不报错（「上一次已经合并」的恢复路径靠这两条）。
  - 服务端整个读回和按范围读取，SHA-256 一致；读不存在的对象返回 `NoSuchKey`。
  - 凭预签名地址下载：是附件、带文件名、类型为 `application/octet-stream`、支持按范围续传；过期的地址和不带签名的访问被拒绝。
  - 只有一个 8 字节分片的上传可以合并；服务端自己上传分片、中止、列出进行中的上传、直接写入和删除小对象都正常。
- **探测发现的两处与本地存储不同的行为**：
  - R2 列出分片上传时给的编号，和创建时返回的不是同一个字符串，两次列出来的也互不相同。对账任务原来按编号是否相等判断一个上传是不是数据库里记着的那个，在 R2 上会把每个进行中超过一小时的上传当成多余的而中止。**这是一个只有对着真实的桶才看得出来的缺陷，已经修复**（提交 `39e8b13`，在存储接入线上的同一次部署里），`services/jobs/test/lifecycle.test.ts` 里新增的用例用一层包装模拟 R2 的做法，在旧逻辑下会失败。
  - 过期的预签名地址返回的 403 不带跨域头，浏览器里的脚本读不到状态码，看起来和网络错误一样。上传代码原来只按设备的时钟判断地址是不是快过期了，设备时钟慢的用户会拿着已经过期的地址反复重试，直到这个文件显示为没有传上去。**已经修复**：一次看起来像网络错误的失败之后，只要手里的地址不是一分钟之内刚拿到的，就换一个新的再传（[`infra/r2/README.md`](../infra/r2/README.md) 第 5 节）。`apps/web/lib/upload/engine.test.ts` 里新增的用例在旧逻辑下会失败。这一处只在单元测试里模拟过，没有在真实浏览器里对着 R2 复现。
- **运行日志**：接入对象存储之前的几轮里只有配置提醒，没有错误，没有数据库驱动的 TLS 警告。接入之后的日志没有重新通读。

接入数据库之前（同一天早些时候）用真实浏览器核对过、之后没有重做的：没有控制台错误和加载失败的资源，深色模式在线上的内容安全策略下生效，手机宽度下没有横向滚动。

线上还**没有**走通的：真实账号登录，以及经浏览器上传一个文件并走完校验、发布、下载。在这之前不能说真实端到端链路通过。

## 已知限制

- **格式检查的边界**：ONNX 的外部数据文件只在被同一版本里的 ONNX 文件引用时才接受，内容只按强特征识别；长度只有 2–3 字节的文件特征不用来判断不透明数据。
- **发布前检查**：浏览器里的检查清单不包含「分片文件名与文件自述不一致」「外部数据没有被引用」「引用的文件缺失」这三项，它们由服务端在发布时判断并返回明确的错误。
- **接口地址**：规格写的是独立域名 `api.damox.dev/v1`。当前默认把接口挂在网页同源的 `/api/v1` 下（同一个部署，少一次跨域）；设置 `API_UPSTREAM_URL` 后可以改为独立部署的接口服务，两种方式的路径与来源校验都有测试（`contract.test.ts`）。
- **浏览器覆盖**：自动化测试只在 Chromium 内核上运行（Chrome，以及 Playwright 自带的 Chromium）。
- **桶和函数不在同一个地区**：生产桶在大洋洲，函数和数据库在美国东部。浏览器的上传下载走 Cloudflare 的网络，不受影响；受影响的是校验，它由函数把整个文件从桶里读一遍。跨地区读取的实际速度没有测过，低于每秒 16 MiB 时接近上限的文件会校验超时（[部署说明](deployment.md)第 7 节）。单文件上限暂时设成了 2 GiB，第一次上传真实模型时要记下校验用时，再决定上限和要不要换桶。R2 没有给已有的桶换位置的操作，要换只能用新的名字建桶再迁移。
- **没有 worker**：线上只靠网页函数处理后台任务。没有访问的时段里定时任务要等下一次请求或者每天一次的定时器；没有自动的对象备份。
- **对象备份**：代码、命令、告警和手册都有，本机演练通过，但没有对着真实的 R2 跑过，生产环境也还没有配置。它由 worker 执行；只靠网页函数、没有 worker 时没有自动备份，要另外安排一台机器定时执行备份命令。执行备份的机器同时拿着两套密钥，它被攻破时两份数据都保不住。见[恢复手册](runbook-recovery.md)第 3.5 节。
- **生产数据库是免费档**：按时间点恢复最多回到 6 小时以前，达不到手册要求的 7 天；每月的计算时长和流量有额度，用完之后数据库暂停到下个计费周期；空闲 5 分钟后暂停，下一个请求唤醒。适合接通链路和验收，开放注册之前要换档位。见[部署说明](deployment.md)第 4 节。
- **监控**：规格要求监控的五项（API 错误率、分片失败率、等待校验时长、孤儿字节、存储成本）都有站内指标和自动告警。其中两项有口径上的限制：API 错误率只统计到达程序的请求，函数超时和平台返回的 502、504 要看托管平台自己的监控；分片失败率来自浏览器在文件传完时的上报，中途放弃的上传不在其中，是偏乐观的估计。两条告警线是起步值，没有经过真实流量校准。见[上线手册](runbook-launch.md)第 4 节。
- **手册里标了「待补」的运维能力**：管理员代为删除账号、撤销发布者的删除（现在是手工 SQL）、维护模式、数据库逻辑备份的定时执行。清单在[恢复手册](runbook-recovery.md)第 11 节。
- **首发范围之外**：团队私库、讨论区、模型推理、订阅收费、Git 协议按规格另行排期，没有实现。

## 复现方法

```bash
npm ci
npm run stack start          # 本机的 PostgreSQL 与 MinIO
npm run check                # 契约无差异、类型检查、全部单元与集成测试、生产构建
npm run test:e2e             # 浏览器端到端（约 5 分钟）
E2E_LARGE=1 npm run test:e2e -- specs/07-large.spec.ts   # 1 GiB 与真实模型（需要约 2.5 GiB 磁盘）
```

大权重用例默认的本机对象存储要有足够的磁盘空间；分片大小用 `E2E_EXTRA_ENV='{"UPLOAD_PART_SIZE_BYTES":"67108864"}'` 设成线上的默认值 64 MiB。
