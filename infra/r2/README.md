# R2 桶配置

线上的文件放在 Cloudflare R2 的私有桶里，生产与预发布各用一个桶。这个目录是桶一侧需要的全部配置：

| 文件 | 内容 |
|---|---|
| `cors.json` | 跨域规则：允许站点来源从浏览器直传分片，并读到响应里的 `ETag` |
| `lifecycle.json` | 生命周期规则：自动中止长期没有完成的分片上传（兜底） |
| `apply.sh` | 用 aws 命令行经 R2 的 S3 端点应用上面两项 |

> 状态（2026-12-08）：生产桶已经建好并接入线上。跨域规则是在控制台里配置的（第 3 节末尾的办法）；预检、签名约束和应用会发出的每一种请求，用第 4 节的存储探测在这个桶上核对过，结果记在 [docs/acceptance.md](../../docs/acceptance.md) 的线上部署记录里。还没有核对的：生命周期规则（运行时令牌读不了桶的配置）、经真实浏览器的直传（第 4 节第 4 项）、预发布桶。`apply.sh` 没有对着真实的桶执行过，只在本机用一个替身 aws 命令核对过它拼出的参数。

本地开发不用这里的东西：本地用 MinIO，桶由 `npm run dev` 和测试自己创建，见 [infra/local](../local/docker-compose.yml)。

## 1. 建桶

在 Cloudflare 控制台的 R2 页面创建，生产和预发布各一个，例如 `damox-prod` 与 `damox-staging`：

- 存储类型选 Standard；不要打开公开访问（不启用 `r2.dev` 地址，不绑定公开的自定义域）。所有下载都走应用签发的短期地址。
- 位置按主要用户和数据库所在地选，建桶时就要选对：R2 没有给已有的桶换位置的操作。选 Automatic 时，Cloudflare 按创建请求发出的地方来定，不看数据库和函数在哪里。按 Cloudflare 的文档，位置提示只在一个桶名第一次创建时起作用：同名的桶删掉重建还在原来的位置，要换位置只能换一个名字。校验任务要把整个文件从桶里读一遍，桶离执行校验的地方（Vercel 函数或 worker）远的话校验会变慢，见[部署说明](../../docs/deployment.md)第 7 节。如果建的是带管辖区（jurisdiction）的桶，S3 端点不一样，例如欧盟是 `https://<账号 ID>.eu.r2.cloudflarestorage.com`；`S3_ENDPOINT` 要填对应的那个。
- 不要使用 `damox-dev`、`damox-test`、`damox-e2e` 这三个名字：它们是本地开发和自动化测试固定使用的桶名，测试会清空桶里的全部对象。
- 两套环境不要共用一个桶。对账任务会把「数据库里没有记录的对象」报告成异常；共用桶时两边会互相报告对方的文件。

应用按路径风格访问：`<S3_ENDPOINT>/<桶名>/<对象键>`，区域填 `auto`（默认值）。

## 2. 两个 API 令牌

在 R2 页面的「API Tokens」里创建。Secret Access Key 只在创建时显示一次。

| 用途 | 权限 | 范围 | 给谁用 |
|---|---|---|---|
| 运行时 | Object Read & Write | 只选这一个桶 | 网页（Vercel）与 worker 的 `S3_ACCESS_KEY_ID`、`S3_SECRET_ACCESS_KEY` |
| 改桶配置 | Admin Read & Write | 账号内全部桶（这个权限不能限定到单个桶） | 只在执行 `apply.sh` 时用，用完吊销 |

运行时令牌只需要对象级的操作。代码实际发出的请求是这些（出处：`services/api/src/storage/s3.ts`）：

`CreateMultipartUpload`、`UploadPart`（由浏览器凭预签名地址发出）、`ListParts`、`CompleteMultipartUpload`、`AbortMultipartUpload`、`PutObject`、`HeadObject`、`GetObject`（含 Range；下载由浏览器凭预签名地址发出）、`DeleteObject`、`ListObjectsV2`、`ListMultipartUploads`。

建桶和查看桶（`CreateBucket`、`HeadBucket`）只出现在本地与测试用的 `ensure-bucket` 里，生产环境下这条命令会拒绝执行，所以运行时令牌不需要任何桶级权限。生产和预发布各建各的令牌，不要共用。

不想创建账号级的令牌时，跨域规则和生命周期规则也可以在控制台里手工配置，见第 3 节末尾。

## 3. 应用跨域规则与生命周期规则

需要 aws 命令行（[安装办法](https://docs.aws.amazon.com/cli/latest/userguide/getting-started-install.html)）。在仓库根目录执行：

```sh
export R2_ENDPOINT='https://<账号 ID>.r2.cloudflarestorage.com'
export R2_BUCKET='damox-staging'
export SITE_ORIGINS='https://<预发布站点的域名>'
export R2_ADMIN_ACCESS_KEY_ID='<改桶配置的令牌>'
export R2_ADMIN_SECRET_ACCESS_KEY='<它的 Secret>'

sh infra/r2/apply.sh --dry-run   # 先看将要应用的内容；这一步不访问网络，不需要令牌
sh infra/r2/apply.sh             # 应用，然后读回来显示
sh infra/r2/apply.sh --show      # 之后随时查看桶上现有的规则
```

`SITE_ORIGINS` 是网页的来源，也就是 `PUBLIC_BASE_URL` 去掉路径后的部分，多个用逗号分隔。来源必须和浏览器地址栏里的完全一致（协议、主机、端口），不能带路径和结尾斜杠。域名 `damox.dev` 买下并绑定之前，这里填 Vercel 分配给项目的 `https://<项目名>.vercel.app`；换域名之后要重新执行一次。每个桶只列自己那套环境的来源：生产桶不放预发布的来源，反过来也一样。

两项规则都是整体覆盖：桶上原有的跨域规则和生命周期规则会被替换成这里的内容。规则变更最长可能要等 30 秒才生效。

### cors.json 里每一项的理由

| 字段 | 值 | 理由 |
|---|---|---|
| `AllowedOrigins` | 站点来源（`apply.sh` 用 `SITE_ORIGINS` 替换文件里的示例值） | 只有本站的页面可以从浏览器直传 |
| `AllowedMethods` | `PUT`、`GET`、`HEAD` | 分片直传用 `PUT`，这是目前浏览器脚本唯一会发的跨源请求。下载是整页跳转到预签名地址，不受跨域规则约束。`GET`、`HEAD` 是给以后在页面里直接读取文件内容预留的，现在去掉也不影响任何功能 |
| `AllowedHeaders` | `Content-Type` | 现在的上传代码不设置任何请求头（分片是从文件切出来的一段，没有类型，浏览器不会带 `Content-Type`），预检请求里没有需要放行的头。列出它是为了将来给分片加上类型时不用再改桶配置 |
| `ExposeHeaders` | `ETag` | 必需。浏览器要读到每个分片响应里的 `ETag`，完成上传时交给服务端核对 |
| `MaxAgeSeconds` | `3600` | 浏览器缓存预检结果一小时，少发预检请求 |

### lifecycle.json 的天数怎么来的

只有一条规则：分片上传开始 9 天后还没有完成的，由 R2 自动中止。

应用自己会清理：上传会话最长存活 `UPLOAD_MAX_LIFETIME_SECONDS`（默认 7 天），到期后后台任务中止对应的分片上传；每天的对账任务还会中止「数据库里没有记录、且超过最长期限 24 小时」的分片上传。桶上的规则排在这两者之后（7 天 + 24 小时 → 9 天），只负责兜住应用没清掉的东西。

按 Cloudflare 的文档，新建的桶自带一条「7 天后中止分片上传」的默认规则，它和会话的最长期限正好是同一个时间点。应用这里的配置之后以 9 天为准；应用完看一眼读回来的结果，确认只剩这一条。

调大过 `UPLOAD_MAX_LIFETIME_SECONDS` 时，先把 `lifecycle.json` 的天数相应调大（至少是「期限折成的天数 + 2」），执行时带上这个变量，脚本会核对：

```sh
UPLOAD_MAX_LIFETIME_SECONDS=1209600 sh infra/r2/apply.sh --dry-run
```

文件对象没有设置任何过期规则。已发布的文件只由应用的回收流程删除（引用归零 → 回收期 → 再次核对引用 → 删除）。

### 不用令牌，在控制台里配置

桶的 Settings 页面：

- CORS Policy → Add CORS policy，粘贴下面的内容。控制台要的是一个数组，和 aws 命令行的格式不同：

  ```json
  [
    {
      "AllowedOrigins": ["https://<站点域名>"],
      "AllowedMethods": ["PUT", "GET", "HEAD"],
      "AllowedHeaders": ["Content-Type"],
      "ExposeHeaders": ["ETag"],
      "MaxAgeSeconds": 3600
    }
  ]
  ```

- Object Lifecycle Rules：把中止未完成分片上传的那条规则改成 9 天。

## 4. 验证

规格要求在真实的预发布桶上验证签名和跨域。下面的检查先在预发布桶上做，全部通过后再对生产桶重复第 1、2、6 项。

**存储探测：第 1、2、5 项的自动做法。** 在自己的机器上导入这套环境的 `DAMOX_ENV`、`PUBLIC_BASE_URL` 和 `S3_*`（不需要数据库），执行：

```sh
npm run -w @damox/jobs cli -- storage-probe
```

它用应用自己的存储客户端（`services/api/src/storage/s3.ts`），在桶里 `probe/<时间戳>-<随机数>/` 下把应用会发出的每一种请求走一遍，结束时把自己建的对象和分片上传清掉，桶里别的东西不碰。每一项输出「通过」或「失败」，有失败时退出码为 1。核对的内容：

- 浏览器直传：凭预签名地址上传分片；响应允许本站来源，并把 `ETag` 暴露给页面脚本；本站来源的预检放行，别的来源的预检被拒绝（只在 `DAMOX_ENV` 是 `production` 或 `staging` 时算检查项，本地的 MinIO 放行所有来源）。
- 签名约束：请求体长度和签进地址的不一致、签名被改、签名覆盖的参数被改、地址过期，都被拒绝。
- 合并：列出的分片大小和 `ETag` 与上传时拿到的一致；`ETag` 不对时合并被拒绝；合并之后再列分片返回 `NoSuchUpload`，再中止不报错。「上一次已经合并、但没来得及写回数据库」的恢复路径靠后两条。
- 服务端读取：整个读回和按范围读取，SHA-256 一致；读不存在的对象返回 `NoSuchKey`。
- 下载：预签名地址的响应是附件、带文件名、类型是 `application/octet-stream`、支持按范围续传；过期的地址和不带签名的访问被拒绝。
- 其余：只有一个很小的分片的上传可以合并（模型卡、配置文件走的就是这条路）；服务端自己上传分片；用列出来的编号中止；直接写入和删除小对象。

输出里「注意」开头的行不算对错，是这个存储和本地的 MinIO 不一样的地方，第 5 节有说明。`--origin <来源>` 换一个来源核对跨域；`--backup` 对着备份桶做（需要 `BACKUP_S3_*`，不核对跨域）。换了桶、令牌或跨域规则之后都重跑一次。它产生几十次请求和约 12 MiB 的临时对象，费用可以忽略。

探测代替不了第 4 项：它不经过浏览器，也不经过站点的接口。

**1）预检。** 本站来源应当被放行，别的来源不应当：

```sh
curl -sS -i -X OPTIONS \
  -H 'Origin: https://<预发布站点的域名>' \
  -H 'Access-Control-Request-Method: PUT' \
  "$R2_ENDPOINT/$R2_BUCKET/cors-probe"
```

期望：响应里有 `Access-Control-Allow-Origin: https://<预发布站点的域名>`，`Access-Control-Allow-Methods` 里有 `PUT`。把 `Origin` 换成 `https://example.com` 再发一次，响应里不应当出现 `Access-Control-Allow-Origin`。没有带 `Origin` 头的请求，R2 不会返回任何跨域相关的头，这是正常的。

**2）运行时令牌与签名。** 用运行时令牌列一下对象，确认端点、区域和令牌是对的：

```sh
curl -sS -o /dev/null -w '%{http_code}\n' \
  --aws-sigv4 'aws:amz:auto:s3' --user "$S3_ACCESS_KEY_ID:$S3_SECRET_ACCESS_KEY" \
  "$S3_ENDPOINT/$S3_BUCKET?list-type=2&max-keys=1"
```

期望 `200`。`403` 说明令牌、桶的范围或端点不对。

**3）对账任务走一遍只读流程。** 在自己的机器上导入预发布环境的变量（办法见 `.env.example` 开头），执行：

```sh
npm run -w @damox/jobs cli -- reconcile --dry-run
```

它会用运行时令牌列出桶里的对象和未完成的分片上传。空桶、空库时期望输出里 `clean` 为 `true`。`--dry-run` 不删除也不中止任何东西，但会在数据库里留一条对账记录。

**4）浏览器直传。** 打开预发布站点，登录后上传一个大于一个分片的文件（默认分片 64 MiB，所以文件要大于 64 MiB），浏览器开发者工具的 Network 面板里确认：

- 每个分片有一次 `OPTIONS`（预检）和一次 `PUT`，`PUT` 返回 `200`；
- `PUT` 的响应头里看得到 `ETag`，控制台里没有跨域报错；
- 上传完成后文件进入校验，通过后可以发布；
- 发布后匿名下载这个文件，SHA-256 与原文件一致。

**5）签名约束。** 分片的预签名地址把分片长度签了进去。在 Network 面板里对某个分片的 `PUT` 选「复制为 cURL」，把请求体换成一个长度不同的文件再发一次，应当得到 `403`；改动地址里的任何一个签名参数也应当得到 `403`；等地址过期（默认 15 分钟）之后原样重发，应当得到 `403`。

**6）生命周期。** `sh infra/r2/apply.sh --show` 的输出里只有一条规则：`AbortIncompleteMultipartUpload`，`DaysAfterInitiation` 为 9。

**7）下架后的残留时间。** 下载地址的有效期是 `DOWNLOAD_URL_TTL_SECONDS`（默认 300 秒）。下架一个版本之后，之前签出的地址在这段时间内仍然可用，之后失效；新的下载请求立即被拒绝。

## 5. 已知的注意事项

- **过期的预签名地址在浏览器里表现为网络错误。** 过期的预签名地址返回 `403 ExpiredRequest`，而且这个响应不带跨域头，所以浏览器里的脚本读不到状态码，只能看到一次失败的请求。Cloudflare 的文档是这样写的，在生产桶上也核对过（存储探测的「注意」里有这一条）。上传代码有两层处理：一是在地址到期前 60 秒主动重新签发，这一层用的是用户设备的时钟，设备时钟慢了一分钟以上时会漏掉；二是一次看起来像网络错误的失败之后，只要手里的地址不是一分钟之内刚拿到的，就换一个新的再传，这一层只看过去了多久，不受设备时钟快慢的影响。所以设备时钟慢的用户最多多传一次这一片。刚拿到的地址失败时不换，是为了网络差的时候不白白消耗每一片有限的签发次数（`LIMIT_SIGNS_PER_PART`，默认 20）。本地的 MinIO 对所有响应都带跨域头，这种情况由上传引擎的单元测试模拟（`apps/web/lib/upload/engine.test.ts`），没有在真实浏览器里对着 R2 复现过。
- **列出来的分片上传编号不能拿来比较。** R2 的 `ListMultipartUploads` 返回的 `UploadId`，和 `CreateMultipartUpload` 返回的不是同一个字符串，两次列出来的也互不相同；但其中任何一个都可以用来列分片和中止。所以判断「桶里这个分片上传是不是数据库里记着的那个」只能看对象键（`uploads.object_key` 唯一）和会话的状态，中止时用列出来的那个编号。对账任务（`services/jobs/src/handlers/reconcile.ts`）原来按编号是否相等来判断，在 R2 上会把进行中超过一小时的上传当成多余的而中止；已经改掉。MinIO 返回的是同一个字符串，所以这一点靠存储探测和 `services/jobs/test/lifecycle.test.ts` 里模拟 R2 做法的用例看住。
- **预签名地址只能用 R2 的 S3 API 域名。** 不要把 `S3_PUBLIC_ENDPOINT` 指到桶的自定义域：预签名地址在自定义域上无效。一般不需要设置这个变量，它默认等于 `S3_ENDPOINT`。
- **内容安全策略跟着端点走。** 页面只允许浏览器连接 `S3_PUBLIC_ENDPOINT`（或 `S3_ENDPOINT`）的来源。换了端点要重新部署网页；如果 API 是独立部署的，网页这边也要设置这个变量，否则直传会被页面自己的安全策略拦住。
- **费用估算的口径。** 管理后台的费用估算按 R2 Standard 的公布单价计算（存储 0.015 美元/GB·月，A 类操作 4.50 美元/百万次，B 类 0.36 美元/百万次），不扣除免费额度，所以会略高于账单。执行 `apply.sh` 本身产生的几次请求不计入估算。
- **aws 命令行报校验和相关的错误时。** 较新的 aws 命令行默认给请求附加校验和。如果 `apply.sh` 因此被拒绝，可以先设置 `AWS_REQUEST_CHECKSUM_CALCULATION=when_required` 和 `AWS_RESPONSE_CHECKSUM_VALIDATION=when_required` 再试。这一条没有在 R2 上验证过，只作为排查线索。
- **生命周期规则被拒绝时。** `lifecycle.json` 的写法与 Cloudflare 文档里的示例一致（规则里没有 `Filter`）。如果应用时返回格式错误，在规则里加上 `"Filter": {"Prefix": ""}` 再试。同样没有验证过。
