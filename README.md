# Damox · 小模型社区

damox.dev 的源码：一个发布、发现和下载小模型的网站。开发者发布带版本、许可证、模型卡和真实权重文件的仓库；访客浏览和下载公开版本；登录用户点星收藏。权重文件由浏览器分片直传到对象存储，服务端独立校验摘要和文件格式之后才允许发布。

规格见 [docs/spec/DamoxDev_生产开发规格.md](docs/spec/DamoxDev_生产开发规格.md)。

## 当前状态

**尚未公开上线。** 本地和持续集成里的完整链路（浏览器、数据库、对象存储、异步校验）已经通过自动化验收。真实云端资源都已经接上：数据库、GitHub 登录、对象存储（Cloudflare R2）和域名；但还没有用真实账号在线上登录、上传、发布、下载过一遍。逐项的证据和待验证项见 [docs/acceptance.md](docs/acceptance.md)。

代码部署在 <https://damox.dev>（推送 `main` 自动发布）。现在可以匿名浏览，仓库列表是空的；注册关闭，只有管理员名单里的账号能登录和发布。在待验证项全部通过之前，站点保持不可收录（`SITE_INDEXABLE` 不设置）、注册关闭。

## 仓库结构

| 目录 | 内容 |
|---|---|
| `apps/web` | 网页（Next.js）。API 默认挂在同源的 `/api/v1` 下，和网页在同一个进程里运行 |
| `services/api` | 接口服务：登录、仓库、版本、分片直传、下载授权、举报与处置。数据库迁移在 `services/api/migrations`，运维命令行是 `services/api/src/cli.ts` |
| `services/jobs` | 异步任务：权重校验、过期清理、回收、对账、预算巡检。可以随网页进程运行，也可以作为独立的容器 worker 运行（`services/jobs/Dockerfile`） |
| `packages/contracts` | 接口契约：路由、数据结构、限额等常量。OpenAPI 文档由它生成到 `packages/contracts/openapi/v1.json` |
| `tests/e2e` | 浏览器端到端测试（Playwright） |
| `infra/local` | 本地依赖的 Docker 配置（PostgreSQL + S3 兼容服务） |
| `infra/r2` | 线上对象存储（Cloudflare R2）的跨域与生命周期配置 |
| `scripts` | 本地开发与测试的启动脚本 |
| `docs` | 规格、验收记录、部署说明、上线与恢复手册 |

## 本地起步

需要：

- Node.js 26（最低 20.19）。版本写在 `.nvmrc` 里。
- 本地依赖，二选一：
  - 本机安装 PostgreSQL 15 或更高版本（要有 `initdb`、`pg_ctl`）和 `minio`，由脚本直接启动，不需要 Docker；
  - 或者 Docker（带 Compose）。
- 跑端到端测试还需要 Chrome，或者用 Playwright 自带的 Chromium。

```sh
npm ci

# 启动本地依赖（二选一）
npm run stack start
docker compose -f infra/local/docker-compose.yml up -d

# 启动网页、接口和异步任务
npm run dev
```

打开 <http://localhost:3000>。登录时点「本地测试账号」，账号标识随便填；用 `admin` 登录的是管理员。

`npm run dev` 会自己执行数据库迁移、创建桶、启动一个只监听本机的测试身份服务，并拼好全部环境变量，所以本地开发不需要 `.env` 文件。要用浏览器地址栏里的 `localhost` 访问，不要换成 `127.0.0.1`：写操作和浏览器直传都按来源校验。

两种本地依赖用的是同一组端口和账号（PostgreSQL `127.0.0.1:54329`，S3 兼容服务 `127.0.0.1:9100`），不要同时启动。数据分别放在 `.local/` 目录和 Docker 卷里。

> 这份 Docker 配置就是持续集成用的那一份，每次推送都会在 Linux 上启动并跑完全部测试；在 macOS 的 Docker Desktop 上还没有实际启动过，遇到问题先用 `npm run stack start`。

停止和清空：

```sh
npm run stack stop        # 停止
npm run stack reset       # 停止并清空本地数据
docker compose -f infra/local/docker-compose.yml down       # 停止，保留数据
docker compose -f infra/local/docker-compose.yml down -v    # 停止并清空数据
```

## 常用命令

| 命令 | 作用 | 需要本地依赖 |
|---|---|---|
| `npm run dev` | 本地开发服务器（端口 3000，用 `PORT` 修改） | 是 |
| `npm run typecheck` | 全部工作区的类型检查 | 否 |
| `npm run test:unit` | 只跑不依赖数据库和对象存储的测试 | 否 |
| `npm test` | 全部单元与集成测试 | 是 |
| `npm test -w @damox/api` | 只跑一个工作区的测试（`@damox/contracts`、`@damox/api`、`@damox/jobs`、`@damox/web`） | 视工作区而定 |
| `npm run contracts:generate` | 由 `packages/contracts` 重新生成 OpenAPI 文档和类型 | 否 |
| `npm run contracts:check` | 重新生成并确认与仓库里的文件没有差异 | 否 |
| `npm run build` | 网页的生产构建 | 否 |
| `npm run check` | 依次执行契约检查、类型检查、全部测试、生产构建 | 是 |
| `npm run test:e2e` | 浏览器端到端测试：清空 `damox_e2e` 库和 `damox-e2e` 桶，构建并以生产模式启动网页，再跑全部用例 | 是 |
| `npm run db:migrate` / `db:rollback` / `db:status` | 对 `DATABASE_URL` 指向的数据库执行、回滚、查看迁移 | 数据库 |
| `npx tsx scripts/make-icons.ts` | 站标的路径（`apps/web/lib/brand.ts`）改了之后，重新生成站点图标 `icon.svg`、`favicon.ico`、`apple-icon.png` | 否（要用本机的 Chrome） |

改了 `packages/contracts` 里的路由或数据结构之后，要执行 `npm run contracts:generate` 并把生成的文件一起提交；持续集成会检查这一点。

端到端测试的几个用法：

```sh
npm run test:e2e -- specs/01-cross-device.spec.ts      # 只跑一个文件；-- 后面的参数原样交给 Playwright
E2E_BROWSER_CHANNEL=bundled npm run test:e2e           # 用 Playwright 自带的 Chromium（先执行 npx playwright install chromium）
E2E_SERVE=1 E2E_MODE=dev npm run test:e2e              # 只把测试环境起好并保持运行，方便手工查看
E2E_LARGE=1 npm run test:e2e -- specs/07-large.spec.ts # 大权重用例，约需 2.5 GiB 磁盘，第一次要能访问 Hugging Face
```

失败用例的截图和跟踪文件在 `tests/e2e/test-results/`，网页进程的日志是同一目录下的 `server.log`。

运维命令行（需要 `DATABASE_URL`，涉及对象存储的还需要 `S3_*`，对象备份的还需要 `BACKUP_S3_*`）：

```sh
npm run -w @damox/api cli -- migrate status    # 另有：grant-admin、revoke-admin、recount、pause-uploads、resume-uploads
npm run -w @damox/jobs cli -- status           # 另有：drain、reconcile、gc、watch、maintenance、dead、retry、pause、resume
npm run -w @damox/jobs cli -- backup status    # 对象备份，另有：backup run、verify、restore、prune-unknown
```

每条命令的用法写在 `services/api/src/cli.ts` 和 `services/jobs/src/cli.ts` 的开头，什么情况下用哪一条见 [docs/runbook-recovery.md](docs/runbook-recovery.md)。

## 配置

代码读取的全部环境变量、默认值和本地取值都列在 [.env.example](.env.example) 里。数据库、对象存储、登录方式都可以暂时不配：缺哪一项，对应的功能如实显示「尚未接入」，其余照常工作。

## 文档

| 文档 | 内容 |
|---|---|
| [docs/spec/DamoxDev_生产开发规格.md](docs/spec/DamoxDev_生产开发规格.md) | 产品与技术规格 |
| [docs/acceptance.md](docs/acceptance.md) | 验收记录：测试环境、逐项证据、待验证项、已知限制 |
| [docs/deployment.md](docs/deployment.md) | 部署说明：Vercel、数据库、对象存储、登录、后台任务、域名 |
| [docs/runbook-launch.md](docs/runbook-launch.md) | 上线手册：上线前检查、步骤、监控与告警、回滚 |
| [docs/runbook-recovery.md](docs/runbook-recovery.md) | 恢复手册：数据库恢复、对象备份与取回、对象核对、任务重放、密钥轮换、处置类事故 |
| [infra/r2/README.md](infra/r2/README.md) | R2 桶、令牌、跨域与生命周期的配置和验证 |
| [.env.example](.env.example) | 环境变量清单 |
| 站点上的 `/docs/api` | 给人读的接口文档：基础地址、身份与权限、错误、分页、限流、可以直接运行的命令，以及每个接口和数据结构的字段说明。页面由下面那份 OpenAPI 文档排版而成（`apps/web/lib/api-docs.ts`），页脚的「API 文档」指向它 |
| `packages/contracts/openapi/v1.json` | 机器可读的接口文档（OpenAPI 3.1），运行时在 `/api/v1/openapi.json` 提供同一份。每个字段、参数和数据结构的说明写在 `packages/contracts/src/schemas.ts` 的 `.describe()` 里，改完执行 `npm run contracts:generate` |

## 持续集成

`.github/workflows/ci.yml` 在每次推送到 `main` 和每个拉取请求上执行：契约无差异、类型检查、迁移的执行与回滚、全部测试、worker 镜像的构建与容器内的真实校验、生产构建、浏览器端到端测试。它用的命令就是上面表里的那些，依赖服务用 `infra/local/docker-compose.yml` 启动。
