# 部署说明

这份文档说明怎样把 damox.dev 部署起来：网页与接口放在 Vercel，数据放在托管的 PostgreSQL，文件放在 Cloudflare R2，登录用 GitHub。

> **现状（2026-12-08）**
>
> - Vercel 项目 `damox-dev` 已经连接 GitHub 仓库（生产分支 `main`，推送即发布）并且已经部署。线上地址是 <https://damox.dev>，`www.damox.dev` 和 Vercel 分配的 `damox-dev.vercel.app` 都跳转到它（第 9 节）。生产环境里设置了 `APP_SECRET` 和 `CRON_SECRET`。
> - **数据库已经接入**：Neon 的免费档，经 Vercel 的集成创建，只连接到 Production 环境，迁移已经执行。线上的 `/api/v1/readyz` 显示 `database: ok`，仓库列表接口返回空列表。它的限制和上线前要做的事在第 4 节。
> - **GitHub 登录已经接入**：管理员名单里有一个账号，注册关闭。登录跳转的参数在线上核对过。换域名之后，GitHub 应用里登记的回调地址要由应用的所有者改成新域名，改之前登录会在 GitHub 那一步失败；真实账号的实际登录还没有记录（第 6 节）。
> - **对象存储已经接入**：Cloudflare R2 的生产桶，跨域规则在控制台里配置；应用会发出的每一种请求用存储探测在这个桶上核对过（第 5 节）。还没有经浏览器实际上传过文件。没有备份桶，没有 worker，单文件上限暂时是 2 GiB（第 7 节）。
> - 本文第 2 节的项目设置、第 4 节「现在用的库」、第 5 节的生产桶、第 9 节的域名、第 10 节的检查，是在线上核对过的。第 6 节的登录应用按步骤配置过（实际登录除外）。第 5 节的备份桶、第 7 节的 worker、第 8 节**没有实际执行过**；第一次执行时，把结果记进 [acceptance.md](acceptance.md) 的待验证项。

环境变量的完整清单、默认值和含义在 [.env.example](../.env.example)，本文只说每个变量在部署时从哪里来、设在哪里。

## 1. 组成

| 部件 | 放在哪里 | 说明 |
|---|---|---|
| 网页 + 接口 | Vercel（一个项目） | 接口默认挂在网页同源的 `/api/v1` 下，与网页在同一个函数里运行，不需要单独部署 |
| 数据库 | 托管 PostgreSQL 15 或更高（现在是 Neon 上的 18） | 需要 `pg_trgm` 扩展、连接池、按时间点恢复 |
| 文件 | Cloudflare R2 私有桶 | 浏览器凭预签名地址直传和下载，文件内容不经过 Vercel |
| 文件的备份 | 另一个私有桶，另一套令牌 | 由 worker 每小时复制，凭证不放在 Vercel 上。见第 5 节 |
| 登录 | GitHub OAuth 应用 | 也支持任何符合 OpenID Connect 的身份服务 |
| 后台任务 | 网页所在的函数顺带处理，和/或一个常驻的容器 worker | 见第 7 节。大文件校验需要 worker |

环境分两套：生产和预发布。两套各有自己的数据库、桶、OAuth 应用和密钥，互不共用。在 Vercel 上，Production 环境对应生产，Preview 环境对应预发布（代码按 `VERCEL_ENV` 自动判断，不需要设置 `DAMOX_ENV`）。

## 2. Vercel 项目

项目设置是下面这样，都已经设置好。

| 设置 | 取值 | 说明 |
|---|---|---|
| Root Directory | `apps/web` | 定时器配置在 `apps/web/vercel.json` |
| Framework Preset | Next.js | |
| Build Command、Install Command、Output Directory | 不覆盖，用默认值 | |
| Node.js Version | 26.x | 与 `.nvmrc` 一致 |
| Deployment Protection | Standard Protection | 生产域名公开；预览地址和每次部署自带的地址需要登录 Vercel 才能打开 |
| Include files outside the root directory in the Build Step | 打开（默认就是打开的） | 网页从仓库里的 `packages/contracts`、`services/api`、`services/jobs` 引用代码，关掉会构建失败 |
| Fluid compute | 打开（新项目默认打开） | 接口和定时入口声明了最长执行 300 秒（`maxDuration = 300`）。免费的 Hobby 方案在开启 Fluid compute 时上限正好是 300 秒 |
| 函数所在地区 | 现在是默认的 `iad1`（美国东部）。数据库要建在离它近的地方，或者把它改到离数据库近的地方 | 在项目的 Functions 设置里改 |

部署有两种方式：

- **连接 Git 仓库（现在用的方式）。** 项目已经连接仓库，生产分支是 `main`。推送到 `main` 自动发布到生产，其他分支和拉取请求生成预览部署。
- **用命令行。** 在仓库根目录执行（不要进到 `apps/web` 里执行；项目的关联信息在根目录的 `.vercel/` 里，这个目录不进版本库，第一次要先执行 `npx vercel link`）：

  ```sh
  npx vercel deploy          # 预览部署
  npx vercel deploy --prod   # 发布到生产
  ```

2026-12-08 的首次部署（提交 `88e403c`）构建通过，之后每次推送都自动构建并发布。

改了环境变量之后要重新部署才生效，已经在运行的部署不会读到新值。

### 定时器

`apps/web/vercel.json` 里配置了一个定时器：每天 UTC 19:00 请求 `/api/internal/cron`，处理到期的定时任务和积压的后台任务。

- Vercel 调用时自动带上 `Authorization: Bearer <CRON_SECRET>`。没有设置 `CRON_SECRET` 时这个入口返回 503，凭证不对返回 401。
- 定时器只在生产部署上运行，预览部署不会被调用。
- 调用失败不会自动重试。
- `CRON_SECRET` 的值在构建时就被这次部署记下来了。改了它之后必须重新部署，否则定时器继续用旧值。
- **Hobby 方案只允许每天一次**，而且不保证准点：配置成 19:00，实际会在 19:00–19:59 之间触发。配置成更频繁的表达式，部署会直接失败。Pro 方案可以到每分钟一次，那时可以把 `vercel.json` 里的表达式改密（例如 `*/5 * * * *`）。

每天一次意味着：没有常驻 worker 时，后台任务主要靠访问量带动，见第 7 节。

## 3. 环境变量

在 Vercel 项目的 Environment Variables 里设置。每个变量都要选它属于哪个环境：**生产库、生产桶和生产密钥只放进 Production**，不要勾选 Preview，否则预览部署会读写生产数据。

### 网页（Vercel）

| 变量 | 取值来源 | 备注 |
|---|---|---|
| `APP_SECRET` | `openssl rand -hex 32` | 已设置 |
| `CRON_SECRET` | `openssl rand -hex 32` | 已设置。改动后要重新部署 |
| `PUBLIC_BASE_URL` | 站点的对外地址，例如 `https://damox.dev` | 不设时用 Vercel 的生产域名。建议显式设置，换域名时只改这一处 |
| `DATABASE_URL` | 数据库服务商给的**连接池**地址 | 已设置（Neon 集成写入，只在 Production）。第 4 节 |
| `S3_ENDPOINT`、`S3_BUCKET`、`S3_ACCESS_KEY_ID`、`S3_SECRET_ACCESS_KEY` | R2 的端点、桶名、运行时令牌 | 第 5 节。四个要同时设置；只设一部分会被当成配置错误，所有接口请求都会失败 |
| `GITHUB_CLIENT_ID`、`GITHUB_CLIENT_SECRET` | GitHub OAuth 应用 | 第 6 节。两个要同时设置，否则同样是配置错误 |
| `ADMIN_IDENTITIES` | `github:<数字 ID>` | 第 6 节 |
| `SITE_OPERATOR`、`CONTACT_EMAIL` | 运营主体名称、对外联系邮箱 | 显示在服务条款和隐私说明里，上线前必须填 |
| `ALERT_WEBHOOK_URL` | 接收告警的 Webhook | 不设时告警只写进日志 |
| `MONTHLY_BUDGET_USD`、`STORAGE_HARD_CAP_BYTES` | 对象存储的月度预算和存量硬上限 | 不设就不按费用和容量限制。见[上线手册](runbook-launch.md) |
| `LIMIT_MAX_FILE_BYTES` | 单文件上限 | 没有部署 worker 时要调小，见第 7 节 |
| `REGISTRATION_OPEN` | `true` | 上线时才设。不设时生产和预发布环境不开放注册 |
| `SITE_INDEXABLE` | `true` | 上线时才设。不设时整站不允许搜索引擎收录 |

其余的限额、频率限制、有效期都有默认值，按需调整。

### 不要设到线上的

- `TEST_*`、`E2E_*`、`DAMOX_PG_PORT` 等本地开发与测试用的变量。
- `MIGRATION_DATABASE_URL`：只在执行迁移的那台机器上设置。
- `BACKUP_S3_*`：对象备份的凭证只放在 worker 或运维用的机器上（第 5 节）。网页的函数不执行备份，拿到它反而让一处泄露同时危及两份数据。
- 指向测试身份服务的 `OIDC_*`。预发布和生产环境只接受 `https://` 的登录地址，本地的测试身份服务接不上来。

### 预览环境

预览部署按预发布环境运行。给 Preview 环境单独配一套数据库、桶和 OAuth 应用；什么都不配的话，预览部署以「未接入」状态运行，可以看页面，不能登录和上传。

## 4. 数据库

要求：PostgreSQL 15 或更高，UTF-8 编码，能创建 `pg_trgm` 扩展（搜索要用）。生产和预发布各用一个库。按时间点恢复的保留期建议不短于 7 天，原因见[恢复手册](runbook-recovery.md)。持续集成在 15 和 18 两个大版本上各跑一遍全部测试。

### 现在用的库：Neon（免费档）

2026-12-08 经 Vercel 的集成创建，只连接到 Production 环境：

```sh
npx vercel integration accept-terms neon        # 接受 Neon 的条款，把集成装到账号上（一次）
npx vercel integration add neon --name damox-dev-db \
  --meta region=iad1 --meta auth=false --billing-plan free_v3 \
  -e production --no-env-pull
```

| 项目 | 取值 |
|---|---|
| 资源 | `damox-dev-db`，在 Vercel 项目的 Storage 页里可以打开 Neon 的控制台 |
| 地区 | 美国东部（`iad1`），和函数在同一个地区 |
| 版本 | PostgreSQL 18；`pg_trgm` 由第一个迁移创建 |
| 连接到 | 只有 Production。预览部署读不到它，仍然以「未接入」运行 |
| 迁移 | `0001_init`、`0002_metric_counters`、`0003_blob_backup` 已执行 |

集成往 Production 环境里写了一批变量。**程序只读其中的 `DATABASE_URL`**（连接池地址）；执行迁移用 `DATABASE_URL_UNPOOLED` 的值（直连地址）。其余的不用管，也不要删（它们由集成管理）：

- `PG*`、`POSTGRES_*`：同一个库的其他写法。
- `NEON_DATA_API_URL`：Neon 自带的一个 HTTP 数据接口。不带令牌访问返回 401；库里没有给它用的角色，也没有对任何表授权。本站不用它，保持不配置它的登录即可。
- `AWS_*`：Neon 自带的对象存储的凭证。本站**没有使用**：规格要求 Cloudflare R2；而且在免费档上它和数据库共用每月 5 GB 的流量额度，下载几个权重文件就会用完，用完之后数据库也被暂停。

把连接串取到运维用的机器上（文件里是生产库的密码，用完删除，不要放进仓库目录）：

```sh
npx vercel env pull /安全的位置/.env.production --environment=production
```

**免费档的限制**（[Neon 的套餐说明](https://neon.com/docs/introduction/plans)、[恢复窗口](https://neon.com/docs/introduction/history-window)、[空闲暂停](https://neon.com/docs/introduction/scale-to-zero)，2026-12 查阅；以它的页面为准）：

| 限制 | 对本站意味着什么 |
|---|---|
| 按时间点恢复最多回到 6 小时以前 | 达不到 7 天的要求。公开上线前换档位，并把恢复窗口设到 7 天以上 |
| 空闲 5 分钟后暂停，下一个请求把它唤醒（免费档不能关闭） | 安静一阵之后的第一个请求会慢一些 |
| 每月 100 个计算单元小时，用完后数据库暂停到下个计费周期 | 最小规格一直醒着，一个月大约要 180 个。**不要让外部的可用性监控每隔几分钟访问会查数据库的地址**（`/healthz`、`/api/v1/readyz` 和各个页面）；只想看函数是否存活时访问 `/api/v1/healthz`，它不碰数据库 |
| 每月 5 GB 对外流量，用完后数据库暂停 | 接口返回的 JSON 很小，正常使用远低于这个数；`pg_dump` 也算在里面 |
| 存储 1 GB，满了之后写入失败 | 本站的表里只有元数据，权重不进数据库；仍然要在「运行状态」之外留意 Neon 控制台里的用量 |

这一档适合把链路接通、做验收。**开放注册之前换成付费档**（[上线手册](runbook-launch.md)第 2 节的清单里有这一条）。

### 两个连接地址

| 用途 | 变量 | 用哪种地址 |
|---|---|---|
| 应用运行 | `DATABASE_URL` | 连接池地址。函数实例多的时候不会把数据库的连接数占满。每个实例最多开 `DATABASE_POOL_MAX` 个连接，默认 5 |
| 执行迁移 | `MIGRATION_DATABASE_URL` | **直连**地址。迁移全程持有一把会话级的锁，经过事务级连接池会出错 |

连接串里按服务商的要求带上 TLS 参数（通常是 `?sslmode=require`）。程序把 `sslmode=require`、`prefer`、`verify-ca` 一律按 `verify-full` 处理：校验证书链和主机名。数据库的证书不是公共机构签发的话，连接会失败，这时要在连接串里按驱动的写法另行指定，不要关掉校验。

### 执行迁移

部署不会自动执行迁移。先迁移、再部署需要新结构的代码。在自己的机器上取出要部署的那个提交，然后：

```sh
npm ci
export MIGRATION_DATABASE_URL='postgres://<属主用户>:<密码>@<直连主机>/<库名>?sslmode=require'   # Neon：DATABASE_URL_UNPOOLED 的值
npm run db:status     # 看哪些迁移还没有执行
npm run db:migrate    # 执行
npm run db:status     # 确认全部显示「已执行」
```

- 已经执行过的迁移文件不能再改。改了之后 `db:status` 会标出「文件内容与执行时不同」，`db:migrate` 会拒绝继续。要改结构就新增一个迁移文件。
- `npm run db:rollback` 回滚最近一个迁移，后面加数字可以连续回滚多个。回滚会把表和里面的数据一起删掉，回滚到第一个迁移等于**删掉所有表**，只能对空库和预发布库使用。生产库出了问题用按时间点恢复，不用回滚。

### 分开迁移账号和应用账号（可选，未演练）

规格要求数据库操作分级授权。代码支持把两者分开：迁移用属主账号，应用用只能读写数据的账号。迁移执行完之后，用属主账号执行：

```sql
CREATE ROLE damox_app LOGIN PASSWORD '<强密码>';
GRANT USAGE ON SCHEMA public TO damox_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO damox_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO damox_app;
-- 以后的迁移新建的表和序列也自动授权。在属主账号的会话里执行，默认权限才会记在属主名下。
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO damox_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO damox_app;
```

然后让 `DATABASE_URL` 使用 `damox_app`。这几条语句在本地库上执行过，语法没有问题；应用用这个受限账号完整运行还没有测过。不做这一步也能运行，只是应用账号的权限比它需要的大。

## 5. 对象存储

建桶、创建令牌、应用跨域规则和生命周期规则、逐项验证，都在 [infra/r2/README.md](../infra/r2/README.md)。做完之后把这四个变量填进 Vercel（以及 worker）：

| 变量 | 取值 |
|---|---|
| `S3_ENDPOINT` | `https://<账号 ID>.r2.cloudflarestorage.com` |
| `S3_BUCKET` | 桶名 |
| `S3_ACCESS_KEY_ID`、`S3_SECRET_ACCESS_KEY` | 运行时令牌（Object Read & Write，范围只限这一个桶） |

`S3_REGION` 不用设（默认 `auto`）。跨域规则里的站点来源必须和 `PUBLIC_BASE_URL` 一致，换域名之后要重新应用。

填好之后在自己的机器上执行一次存储探测。它用应用自己的存储客户端，把应用会发出的每一种请求在这个桶上走一遍（直传、跨域、签名约束、合并、读取、下载、中止），结束时清掉自己建的对象；有不通过的项时退出码为 1：

```sh
# 需要 DAMOX_ENV、PUBLIC_BASE_URL 和 S3_*，不需要数据库
npm run -w @damox/jobs cli -- storage-probe
```

它核对的内容和怎么读输出，见 [infra/r2/README.md](../infra/r2/README.md) 第 4 节。换桶、换令牌、改跨域规则之后都重跑一次。

### 现在的生产桶

2026-12-08 接入。私有桶，位置在大洋洲；运行时令牌只限这一个桶。四个变量设在 Vercel 的 Production 环境里，另外设了 `LIMIT_MAX_FILE_BYTES=2147483648`（没有 worker，见第 7 节）。跨域规则在控制台里配置，放行 `https://damox.dev`；旧地址 `https://damox-dev.vercel.app` 也还在名单里，它现在只做跳转，可以去掉。存储探测 37 项全部通过。

还没有做的：

- 生命周期规则没有核对过。运行时令牌读不了桶的配置；在控制台的桶设置里把「中止未完成的分片上传」确认成 9 天（理由见 [infra/r2/README.md](../infra/r2/README.md) 第 3 节）。
- 桶和函数不在同一个地区（函数和数据库在美国东部）。浏览器的上传下载不受影响，校验时函数要跨地区读整个文件，速度没有测过，见第 7 节。R2 没有给已有的桶换位置的操作；按 Cloudflare 的文档，同名的桶删掉重建也还在原来的位置，要换位置只能用新的名字建桶，再把对象迁过去。
- 预发布环境没有桶。

### 备份桶

规格要求有一份权限独立的对象备份。做法、命令和演练在[恢复手册](runbook-recovery.md)第 3.5 节，这里只说部署时要做的：

1. 另建一个私有桶（最好在另一个 Cloudflare 账号下），不配置跨域规则和生命周期规则。
2. 建一个只对这个桶有效的 Object Read & Write 令牌。
3. 把下面四个变量设到 **worker** 上，不要设到 Vercel：

| 变量 | 取值 |
|---|---|
| `BACKUP_S3_ENDPOINT` | `https://<备份桶所在账号的 ID>.r2.cloudflarestorage.com` |
| `BACKUP_S3_BUCKET` | 备份桶的名字。不能和 `S3_BUCKET` 是同一个桶 |
| `BACKUP_S3_ACCESS_KEY_ID`、`BACKUP_S3_SECRET_ACCESS_KEY` | 备份桶的令牌。和运行时令牌相同时，生产和预发布环境的进程拒绝启动 |

可选的 `BACKUP_S3_REGION`、`BACKUP_S3_KEY_PREFIX`、`BACKUP_RETENTION_DAYS` 见 `.env.example`。

备份任务每小时排一次，只有配置了这四个变量的执行者才会排、才会领；网页的函数既不排也不领。所以**只用第 7 节的方式一、没有 worker 时没有自动备份**，要在一台有整套变量的机器上定时执行 `npm run -w @damox/jobs cli -- backup run`。

> 待验证：备份还没有对着真实的 R2 跑过（两个桶、两套令牌）。本机的演练记录在[恢复手册](runbook-recovery.md)第 3.4 节末尾。

## 6. 登录

### GitHub OAuth 应用

在 GitHub 的 Settings → Developer settings → OAuth Apps 里新建（归组织所有的话在组织的设置里建）：

| 字段 | 填什么 |
|---|---|
| Homepage URL | `PUBLIC_BASE_URL` 的值 |
| Authorization callback URL | `<PUBLIC_BASE_URL>/api/v1/auth/callback/github` |

生产环境的站点地址是 `https://damox.dev`，所以 Homepage URL 填 `https://damox.dev`，回调地址填 `https://damox.dev/api/v1/auth/callback/github`。这两项只能由应用的所有者在 GitHub 的网页上改，没有接口可以代劳。回调地址和站点地址对不上时，GitHub 会在授权那一步提示回调地址与这个应用不符，登录走不下去。

创建后把 Client ID 和生成的 Client Secret 填进 `GITHUB_CLIENT_ID`、`GITHUB_CLIENT_SECRET`。

- 应用不申请任何权限范围，只读取账号的数字 ID 和登录名，不读取邮箱。
- 一个 OAuth 应用只有一个回调地址，所以**每套环境建一个应用**。
- 换域名时，回调地址和 `PUBLIC_BASE_URL` 要一起改，然后重新部署。账号按 GitHub 的数字 ID 识别，换域名不影响已有账号。
- 预览部署的地址每个分支都不一样，对不上回调地址，所以预览部署默认不能用 GitHub 登录。需要的话给预览环境绑一个固定域名，为它单建一个 OAuth 应用，并在 Preview 环境里设置 `PUBLIC_BASE_URL`。

### 通用 OIDC（可选）

设置 `OIDC_ISSUER`、`OIDC_CLIENT_ID`、`OIDC_CLIENT_SECRET` 三个变量即可接入一个符合 OpenID Connect 的身份服务，回调地址是 `<PUBLIC_BASE_URL>/api/v1/auth/callback/<OIDC_PROVIDER_ID>`（`OIDC_PROVIDER_ID` 默认是 `oidc`）。它可以和 GitHub 同时启用。

### 管理员

管理员用登录身份指定，不用用户名：

```sh
curl -s https://api.github.com/users/<GitHub 登录名>    # 返回内容里的 id 就是数字 ID
```

把 `ADMIN_IDENTITIES` 设为 `github:<数字 ID>`，多个用逗号分隔，然后重新部署。名单里的人登录时自动成为管理员；注册关闭期间他们也能完成注册。

- 从名单里去掉某人**不会**撤销他已有的管理员角色。撤销要执行：`npm run -w @damox/api cli -- revoke-admin <用户名>`。
- 也可以不用名单，等对方注册之后执行 `npm run -w @damox/api cli -- grant-admin <用户名>`。
- 这两条命令在自己的机器上执行，只需要生产环境的 `DATABASE_URL`（怎样准备运维用的环境变量见[恢复手册](runbook-recovery.md)第 1 节）。操作会记入审计。

### 注册开关

生产和预发布环境默认不开放注册：已有账号照常登录，新身份（管理员名单除外）会被挡住。上线时把 `REGISTRATION_OPEN` 设为 `true`，见[上线手册](runbook-launch.md)。

## 7. 后台任务

后台任务做这些事：校验上传完成的文件（流式读取、计算 SHA-256、检查格式）、清理过期和中止的上传、回收不再被引用的文件、每日对账、预算与积压巡检、按保留期清理旧记录，以及（配置了备份桶的 worker 上）每小时一轮的对象备份。任务排在数据库里的队列中，带租约、重试和死信，同一个任务同一时间只会有一个执行者。

代码支持两种执行方式，可以只用第一种，也可以两种同时用。

### 方式一：由网页所在的函数顺带处理（默认，不需要额外部署）

- 每次有接口请求（`/api/v1/...`）时，函数在响应发出之后处理一批任务，一轮最多 `JOBS_DRAIN_BUDGET_SECONDS` 秒（默认 240）。
- 每天一次的定时器再兜底一轮。
- 上传的人在页面上等待校验时，页面会定时查询状态，这些查询会带动任务执行，所以正常情况下校验在几秒到几分钟内开始。

它的限制：

- **没有访问就没有执行。** 过期上传的清理、回收、预算巡检本来按几分钟到一小时的间隔排定，在没有任何接口请求的时段里，它们要等到下一次请求或者每天那一次定时器。
- **大文件校验不了。** 一轮只有 240 秒，函数按每秒 16 MiB 的保守速度估算一个文件来不来得及，只领取估算下来能做完的任务。一轮刚开始时这个上限约 3.6 GiB，这一轮里已经做过别的任务的话还会更小。超过上限的文件没有执行者会领取，会一直停在「校验中」；等待超过 30 分钟时会发出「有文件等待校验」的告警。
- 实际读取速度低于每秒 16 MiB 时，校验会在时间用完时被打断并计一次失败，之后重试；连续失败 8 次后这个文件标记为校验失败，上传的人需要重新上传。

所以**只用方式一时，把单文件上限调小**。建议 2 GiB：

```
LIMIT_MAX_FILE_BYTES=2147483648
```

> 待验证：Vercel 函数里从 R2 读取文件的实际速度还没有测过。现在的生产桶在大洋洲，函数在美国东部，读取要跨地区，更需要实测。第一次上传真实模型之后，看 `jobs` 表里 `verify_upload` 那一条从开始到结束用了多久（`npm run -w @damox/jobs cli -- status` 看有没有积压和死信），按文件大小算出速度，再决定上限。速度不到每秒 16 MiB 时，要么把上限再调小，要么用新的桶名在美国东部建桶并迁移，要么部署一个 worker。

### 方式二：常驻的容器 worker

规格要求的方式，开放 8 GiB 的单文件上限需要它。worker 是一个不对外提供服务的常驻进程，只需要能连出去访问数据库和 R2。可以放在任何能运行容器、并且**不会在空闲时把实例缩到零**的平台上。

构建（在仓库根目录）：

```sh
docker build -f services/jobs/Dockerfile -t damox-jobs .
```

运行时需要的环境变量：

| 变量 | 说明 |
|---|---|
| `DAMOX_ENV` | `production`（或 `staging`）。**必须显式设置**：不在 Vercel 上的进程不设它会被当成本地环境 |
| `PUBLIC_BASE_URL` | 与网页的取值相同。不设的话，生产环境下进程会因为配置检查不通过而拒绝启动 |
| `DATABASE_URL` | worker 是常驻进程，用直连地址或连接池地址都可以 |
| `S3_ENDPOINT`、`S3_BUCKET`、`S3_ACCESS_KEY_ID`、`S3_SECRET_ACCESS_KEY` | 与网页相同 |
| `ALERT_WEBHOOK_URL` | 与网页相同 |
| `BACKUP_S3_ENDPOINT`、`BACKUP_S3_BUCKET`、`BACKUP_S3_ACCESS_KEY_ID`、`BACKUP_S3_SECRET_ACCESS_KEY` | 对象备份，第 5 节。只设在 worker 上。没有这些变量的 worker 不排也不领备份任务，其余任务照常处理 |
| `MONTHLY_BUDGET_USD`、`STORAGE_HARD_CAP_BYTES`，以及改过的限额和有效期（`LIMIT_*`、`UPLOAD_*`、`BLOB_GC_GRACE_SECONDS` 等） | **必须与网页的取值完全相同。** 预算巡检、对账和清理由领到任务的那个进程按它自己的配置执行，两边不一致时行为取决于谁领到了任务 |
| `WORKER_CONCURRENCY` 等 | 可选，见 `.env.example` 第十节 |

镜像默认在 8080 端口提供 `GET /healthz` 给平台做健康检查：调度循环正常时返回 200，超过一分钟没有动静返回 503。收到 `SIGTERM` 后 worker 停止领取新任务，把手头的任务放回队列（不计失败次数），最多 25 秒后退出，所以滚动更新和重启是安全的。

部署了 worker 之后，网页这边有两种选择：

- 保持默认。网页的函数继续顺带处理小任务，worker 处理包括大文件在内的所有任务。两边不会重复执行同一个任务。
- 设置 `JOBS_INLINE=false`。网页的函数不再处理任何任务，定时入口也不再处理，全部交给 worker。这时 worker 停了就没有任何后台处理，要给它的健康检查配上告警。

镜像在持续集成里每次都会构建，并且用它启动容器跑一遍 worker 的进程测试（`services/jobs/test/worker.test.ts`，设置 `WORKER_IMAGE` 时被测对象换成容器）：容器里的 worker 要校验完一个真实上传的文件、通过健康检查、收到 `SIGTERM` 后以 0 退出。基础镜像是 Node 26，与 `.nvmrc` 一致。

> 待验证：还没有部署到任何容器平台，也没有对着托管数据库和 R2 运行过。第一次先在预发布环境运行，观察一次完整的上传校验。

### 怎么选

| 阶段 | 建议 |
|---|---|
| 接入初期、内部试用 | 方式一，`LIMIT_MAX_FILE_BYTES` 设为 2 GiB |
| 公开上线 | 加上 worker；确认大文件校验正常后再把单文件上限调回默认值 |

## 8. 接口独立部署（可选，未验证）

规格里接口的地址是独立的 `api.damox.dev/v1`。代码支持这种形态，但现在没有用，也没有在真实环境里验证过：

- `services/api/src/server.ts` 是独立运行的入口（`npm run -w @damox/api start`，默认端口 8787，路径是 `/v1/...`、`/healthz`、`/readyz`）。**仓库里没有它的 Dockerfile，待补。**
- 在网页的 Vercel 项目里设置 `API_UPSTREAM_URL=https://api.damox.dev/v1`，网页会把 `/api/v1` 的请求转发过去。浏览器仍然只访问网页的域名，所以登录回调地址、Cookie 和来源校验都不变。
- 这种形态下网页的函数不处理后台任务，定时入口直接返回「已跳过」，**必须部署 worker**。
- 接口服务要设置的变量与第 3 节相同，另加 `DAMOX_ENV`、`PUBLIC_BASE_URL`（填网页的地址）和 `TRUST_PROXY=true`（访客地址由网页转发过来）。接口服务不应当能被网页以外的来源直接访问，否则访客地址可以伪造，按地址做的频率限制会失效。
- 网页这边仍然要设置 `S3_PUBLIC_ENDPOINT`（填 R2 的端点），页面的内容安全策略靠它放行浏览器到对象存储的直传。

## 9. 域名与收录

**域名。** `damox.dev` 在 2026-12-08 买下（在 Vercel 上注册，解析也在 Vercel），已经绑定到项目：

| 域名 | 作用 |
|---|---|
| `damox.dev` | 主域名，也是 `PUBLIC_BASE_URL` 的取值 |
| `www.damox.dev` | 308 跳转到主域名的同一路径 |
| `damox-dev.vercel.app` | Vercel 分配的地址，308 跳转到主域名的同一路径 |

换域名要做的事按下面的顺序。这一次第 1、2、4、5 步已经做完并核对过；第 3 步要应用的所有者去做，第 6 步里的登录和上传排在它后面。

1. 在 Vercel 项目的 Domains 里添加域名。域名不在 Vercel 上注册时，按提示配置 DNS。
2. 把 `PUBLIC_BASE_URL` 改成新地址，重新部署。
3. 把 GitHub OAuth 应用的 Homepage URL 和回调地址改成新域名（第 6 节）。
4. 把新的来源加进 R2 的跨域规则（在控制台里改，或者 `SITE_ORIGINS=https://damox.dev sh infra/r2/apply.sh`），然后执行第 5 节的存储探测确认。
5. 把旧地址设成跳转到新域名。来源校验只认 `PUBLIC_BASE_URL`（和 `ALLOWED_ORIGINS`），旧地址上的页面发出的写操作会被拒绝，所以不要让两个地址同时提供服务。
6. 把第 10 节的检查再做一遍，另外核对一次登录、一次上传。

不想跳转、要让 `www.damox.dev` 这样的第二个域名直接提供服务的话，要把它加进 `ALLOWED_ORIGINS` 和 R2 的跨域规则，否则从那个域名发出的写操作和直传会被拒绝。

**跳转不影响定时器。** Vercel 的定时器不经过域名，它调用的是生产部署自己的地址（`<项目>-<编号>-<团队>.vercel.app`），而且不跟随跳转。旧地址改成跳转之后手动触发过一次（`vercel crons run /api/internal/cron`），请求记录里的主机名是部署自己的地址，返回 200，任务照常入队并执行。改动之后按计划时间自动触发的那一次还没有看到记录；每天 19 点（UTC）之后在 Vercel 项目的 Cron Jobs 页面可以看到。如果以后在程序里加「不是主域名就跳转」的逻辑，要把 `/api/internal/cron` 排除在外，否则定时器拿到的是跳转，后台任务就不执行了。

**收录。** `SITE_INDEXABLE` 不设置时，`/robots.txt` 禁止抓取整站，页面带 `noindex`，站点地图是空的。真实链路验收通过之前保持这样。打开的步骤在[上线手册](runbook-launch.md)。预览环境永远不要设置它。

## 10. 部署后的检查

每次部署之后执行。把 `BASE` 换成站点地址。

```sh
BASE=https://<站点地址>

curl -s "$BASE/healthz"
curl -s "$BASE/api/v1/readyz"
curl -s "$BASE/api/v1/meta"
curl -s -o /dev/null -w '%{http_code} %{content_type}\n' "$BASE/api/v1/openapi.json"
curl -s -o /dev/null -w '%{http_code}\n' "$BASE/docs/api"
curl -s "$BASE/robots.txt"
curl -s -o /dev/null -w '%{http_code}\n' "$BASE/api/internal/cron"
curl -s -H "Authorization: Bearer <CRON_SECRET 的值>" "$BASE/api/internal/cron"
```

| 检查 | 全部接入后应当看到 | 还没有接入时 |
|---|---|---|
| `/healthz` | `{"status":"ok","storage":"configured","database":"ok"}` | `storage`、`database` 为 `not_configured`，状态码仍是 200。`database` 为 `error` 且状态码 503 表示配了数据库但连不上 |
| `/api/v1/readyz` | 200，`{"status":"ready","checks":{"database":"ok","storage":"ok"}}` | 503，`not_ready`。注意 `storage` 只表示变量配了，不代表令牌有效 |
| `/api/v1/meta` | `environment` 是 `production`；`features.storageConfigured` 为 `true`；`features.authProviders` 里有 `github`；`features.registrationOpen` 与预期一致 | `authProviders` 为空数组，`storageConfigured` 为 `false` |
| `/api/v1/openapi.json` | `200 application/json; charset=utf-8` | 同左 |
| `/docs/api` | 200。页面上写的基础地址应当是站点自己的地址加 `/api/v1`（取自 `PUBLIC_BASE_URL`） | 同左 |
| `/robots.txt` | 上线前是 `Disallow: /` | 同左 |
| 定时入口，不带凭证 | 401 | 没有设置 `CRON_SECRET` 时是 503 |
| 定时入口，带凭证 | 200，`{"ok":true,"result":{…}}`，`result.paused` 为 `false` | 没有数据库时 `result` 为 `null` |

接入全部完成后，再用浏览器走一遍：GitHub 登录 → 新建仓库 → 上传一个文件（看到校验通过）→ 发布 → 退出登录后匿名下载并核对 SHA-256 → 另一个账号搜索并点星。对象存储和签名的专项检查（存储探测）在第 5 节和 [infra/r2/README.md](../infra/r2/README.md) 第 4 节。

日志在 Vercel 项目的 Logs 里。每个接口请求有一行 JSON，字段是 `requestId`、`method`、`route`、`path`、`status`、`durationMs`；响应头 `X-Request-Id` 里是同一个编号，用户报告问题时可以凭它找到对应的日志。日志里的令牌、Cookie 和签名参数会被隐去。
