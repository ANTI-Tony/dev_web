# 恢复手册

出了事故之后怎么做：数据库恢复、对象备份与取回、对象存储核对、后台任务卡住、密钥泄露、处置失误、发布者误删。日常的部署在[部署说明](deployment.md)，上线顺序和告警的含义在[上线手册](runbook-launch.md)。

> **哪些做过，哪些没有（2026-12-08）**
>
> - 生产环境的数据库已经接入（Neon，PostgreSQL 18），迁移是按[部署说明](deployment.md)第 4 节在它上面执行的；对象存储还没有接入。除此之外本文**没有任何一步在真实的云端资源上执行过**，托管数据库的按时间点恢复也没有演练过。标了「未演练」的步骤第一次要在预发布环境做。
> - 在本机的一次性数据库上做过的：本文引用的每一条运维命令；本文的每一段 SQL（对着真实的表结构执行）；第 9 节的两套恢复步骤（用仓库里的代码先撤下、删除，再按步骤恢复，最后与初始状态逐行对比）；第 3 节的逻辑备份与恢复、摘要对比；抽查权重摘要的脚本（对着本机的 S3 兼容服务）；对象备份、按清单核对和取回的一次完整演练（两个桶都在本机的 S3 兼容服务上，记录在 3.4 节末尾）。
> - 没有做过的：托管数据库的按时间点恢复、真实 R2 上的对账与备份、生产规模的数据。

## 1. 运维命令的环境

本文的命令在运维人员自己的机器上执行，直接读写线上的数据库和对象存储。

**准备。** 取出线上正在运行的那个提交，执行 `npm ci`。把需要的变量写进一个只存在于这台机器上的文件，例如仓库根目录的 `.env.production`（`.env.*` 不会被提交），用完删除。导入：

```sh
set -a; . ./.env.production; set +a
npm run -w @damox/api cli -- ping        # 「数据库连接正常。」
psql "$DATABASE_URL" -Atc 'select current_database(), now()'
```

执行任何命令之前先看一眼连的是哪个库。

**四类命令，需要的变量不一样。**

| 命令 | 需要的变量 |
|---|---|
| 只读写数据库的：`@damox/api` 的 `migrate status`、`grant-admin`、`revoke-admin`、`recount`、`pause-uploads`、`resume-uploads`、`ping`；`@damox/jobs` 的 `status`、`dead`、`retry`、`pause`、`resume`、`backup status`（不带 `--list`） | `DATABASE_URL` |
| 会执行后台任务逻辑的：`@damox/jobs` 的 `drain`、`reconcile`、`gc`、`watch`、`maintenance` | **与线上完全相同的一整套**：`DAMOX_ENV=production`、`PUBLIC_BASE_URL`、`DATABASE_URL`、`S3_*`、`MONTHLY_BUDGET_USD`、`STORAGE_HARD_CAP_BYTES`、`ALERT_WEBHOOK_URL`，以及线上改过的所有限额与有效期变量 |
| 对象备份的：`@damox/jobs` 的 `backup run`、`backup restore`、`backup verify`、`backup prune-unknown`、`backup status --list` | 上一行的整套，再加备份桶的 `BACKUP_S3_ENDPOINT`、`BACKUP_S3_BUCKET`、`BACKUP_S3_ACCESS_KEY_ID`、`BACKUP_S3_SECRET_ACCESS_KEY`，以及线上设过的 `BACKUP_S3_REGION`、`BACKUP_S3_KEY_PREFIX`、`BACKUP_RETENTION_DAYS`。备份凭证平时只在 worker 上，不在网页的部署里（3.5 节） |
| 只对着桶的：`@damox/jobs` 的 `storage-probe`（核对一个桶是不是按应用依赖的方式工作，见 [infra/r2/README.md](../infra/r2/README.md) 第 4 节） | `DAMOX_ENV`、`PUBLIC_BASE_URL`、`S3_*`；带 `--backup` 时是 `BACKUP_S3_*`。不需要数据库，不读写应用的数据，只在 `probe/` 前缀下建对象并在结束时清掉 |

第二、三类不能缺变量，因为这些命令按**执行它的那个进程**的配置做决定：

- 缺了预算变量时执行 `watch` 或 `drain`，程序会认为没有预算限制，把预算触发的上传暂停**自动解除**。这一点在本机验证过。
- 对账和清理按 `UPLOAD_MAX_LIFETIME_SECONDS` 等有效期判断哪些东西可以清掉；备份按 `BACKUP_RETENTION_DAYS` 判断哪些副本可以清掉。
- 不设 `DAMOX_ENV` 时进程把自己当成本地环境，发出的告警标的是 `[damox local]`。设成 `production` 之后必须同时设置 `PUBLIC_BASE_URL`，否则命令拒绝启动。

每条命令的用法写在 `services/api/src/cli.ts` 和 `services/jobs/src/cli.ts` 的开头。执行 SQL 需要 `psql`；文中 `\set` 开头的行是给 `psql` 设变量，把尖括号里的内容换成实际的值。

## 2. 事故发生时先做什么

1. **记下时间（UTC）和看到的现象。** 数据库恢复需要一个准确的时间点。
2. **怀疑数据不一致或者有东西被误删时，先让后台处理停下来：**

   ```sh
   npm run -w @damox/jobs cli -- pause <理由>
   ```

   校验、清理、回收、对账、巡检全部停止，正在执行的那一个任务会做完。这个开关对网页函数和 worker 都有效，立即生效。暂停期间不要手工执行 `gc`、`reconcile`（不带 `--dry-run`）、`watch`、`maintenance`：手工执行的命令不看这个开关。

3. **存储或上传出了问题时，停止新上传：**

   ```sh
   npm run -w @damox/api cli -- pause-uploads <理由>
   ```

   下载不受影响。

4. 按下面对应的章节处理。处理完之后 `resume`、`resume-uploads`，并填写第 10 节的记录。

这两个开关都存在数据库里。**数据库恢复到较早的时间点之后，开关的状态也回到了那个时间点**，要重新设置（第 3 节）。

## 3. 数据库与对象：备份、恢复、演练

### 3.1 备份

- **数据库：主要手段是托管服务的按时间点恢复。** 保留期不短于 7 天。原因：发布者删除的文件在对象存储里保留 7 天（`BLOB_GC_GRACE_SECONDS`）才真正删除，所以把数据库恢复到 7 天以内的任意时间点，那时引用的权重文件都还在主桶里；恢复到更早的时间点，会有一部分版本指向已经删除的文件。配置了对象备份（3.5 节）时，回收掉的文件在备份桶里还会再留 `BACKUP_RETENTION_DAYS` 天（默认 35），这段时间里的时间点可以从备份桶取回。把回收期调长时，备份的保留期要跟着调长。
- **生产库现在达不到这一条。** 它是 Neon 的免费档，按时间点恢复最多只能回到 6 小时以前（[Neon 的说明](https://neon.com/docs/introduction/history-window)，2026-12 查阅）。公开上线前要换到能把恢复窗口设到 7 天以上的档位（按同一份说明，Launch 档最长 7 天，Scale 档最长 30 天）；在那之前靠下面的逻辑备份。
- **例外是加急清除。** 管理员下架时勾选了「加急清除」的内容立即从存储里删除，数据库恢复不能把它们带回来。备份桶里的副本在下一轮备份时一并清掉（每小时一轮）。
- **另存一份逻辑备份（建议）。** 放在数据库服务商之外，防备整个实例或账号出问题。用直连地址，`pg_dump` 的主版本不低于服务器（生产库是 18）：

  ```sh
  pg_dump --format=custom --no-owner --no-privileges \
    --file "damox-$(date -u +%Y%m%dT%H%M%SZ).dump" "$MIGRATION_DATABASE_URL"
  ```

  备份里有用户名、登录身份、举报里留的联系邮箱和会话令牌的摘要，要加密存放并限制访问。定时执行和异地存放的脚本仓库里没有，**待补**。

- **对象：一份权限独立的备份（3.5 节）。** 通过校验的权重每小时复制到另一个桶，那个桶用另一套密钥，网页的函数拿不到。没有配置 `BACKUP_S3_*` 时就没有这份备份，保护只剩两层：对象的键是随机生成的、从不覆盖；删除要先过回收期。这两层防得住程序和发布者的误操作，防不住桶被整个删除、令牌泄露后被恶意删除。**生产环境还没有接入对象存储，所以也还没有配置备份。**

### 3.2 按时间点恢复（未演练）

恢复到时间点 T 意味着 T 之后的一切数据库记录都没有了：注册的账号、新建的仓库和版本、星标、举报，以及**管理员的处置和用户的删除**。后两种必须补做，否则已经下架的内容会重新公开，已经删除的账号会重新出现。

1. **确定 T。** 取事故发生之前最近的一个确定正常的时间。T 在 7 天以内时，那时引用的文件都还在主桶里；更早、但还在备份的保留期（默认 35 天）以内的，回收掉的文件在第 9 步从备份桶取回；再早的取不回来。

2. **在现在的库上停止后台处理和上传**（库还连得上的话）：

   ```sh
   npm run -w @damox/jobs cli -- pause 数据库恢复
   npm run -w @damox/api cli -- pause-uploads 数据库恢复
   ```

3. **从现在的库里导出 T 之后的处置记录**（库还读得出的话）。这份文件是第 6 步的依据：

   ```sh
   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -v since='<T，例如 2026-12-01T03:20:00Z>' > audit-after-restore-point.csv <<'SQL'
   COPY (
     SELECT created_at, action, object_type, object_id, actor_kind, actor_id, reason, metadata
     FROM audit_events
     WHERE created_at >= :'since'
       AND action IN (
         'admin.repo.takedown', 'admin.repo.takedown_purge',
         'admin.release.takedown', 'admin.release.takedown_purge',
         'admin.report.decide', 'admin.user.freeze', 'admin.user.unfreeze',
         'admin.repo.restore', 'admin.release.restore', 'admin.quota.update',
         'user.delete_account', 'repo.delete', 'release.remove',
         'user.grant_admin', 'user.revoke_admin'
       )
     ORDER BY id
   ) TO STDOUT WITH (FORMAT csv, HEADER);
   SQL
   ```

4. **恢复到一个新的实例**，不要覆盖原来的。原来的库留到事故结束，用来查证。

5. **在新库上，应用连上来之前，重新设置两个开关并核对结构。** 把 `DATABASE_URL` 和 `MIGRATION_DATABASE_URL` 换成新库的地址后执行：

   ```sh
   npm run -w @damox/jobs cli -- pause 数据库恢复
   npm run -w @damox/api cli -- pause-uploads 数据库恢复
   npm run db:status      # 有没执行的迁移就执行 npm run db:migrate
   ```

6. **在新库上补做 T 之后的处置。** 对照第 3 步导出的文件：

   | 文件里的 `action` | 恢复之后的状态 | 怎么补 |
   |---|---|---|
   | `admin.repo.takedown`、`admin.release.takedown`，以及 `admin.report.decide` 里处置为下架的 | 内容重新公开 | 现在用下面的 SQL 先把仓库下架。切换之后在 `/admin` 里按原来的理由重做：只下架了某个版本的，先下架那个版本，再恢复仓库 |
   | `admin.repo.takedown_purge`、`admin.release.takedown_purge` | 内容重新公开，但文件已经不在存储里 | 同上；切换之后重做时勾选「加急清除」 |
   | `admin.user.freeze` | 账号恢复成了正常 | 现在用下面的 SQL 冻结 |
   | `user.delete_account` | 账号和它的仓库都回来了 | 现在用下面的 SQL 止损。彻底删除没有管理端的命令，**待补**；在补上之前请本人重新删除一次 |
   | `repo.delete`、`release.remove` | 发布者删掉的内容重新公开 | 现在先把仓库下架，切换之后联系发布者重新删除 |
   | `user.revoke_admin` | 管理员角色回来了 | `npm run -w @damox/api cli -- revoke-admin <用户名>` |
   | 其余（恢复、解冻、授权、调整配额） | 没有了 | 按需重做 |

   下架仓库（之后可以在 `/admin` 里正常恢复）：

   ```sql
   \set repo_id '<仓库 ID>'
   \set reason '数据库恢复后补做：<原来的理由>'
   BEGIN;
   UPDATE repositories
   SET state = 'taken_down', takedown_reason = :'reason', taken_down_at = now(),
       revision = revision + 1, updated_at = now()
   WHERE id = :'repo_id' AND state = 'active';
   INSERT INTO audit_events (actor_kind, action, object_type, object_id, reason)
   VALUES ('system', 'system.manual_repo_takedown', 'repo', :'repo_id', :'reason');
   COMMIT;
   ```

   冻结账号（管理员账号要先 `revoke-admin`）：

   ```sql
   \set user_id '<用户 ID>'
   \set reason '数据库恢复后补做：<原来的理由>'
   BEGIN;
   UPDATE users
   SET account_state = 'frozen', frozen_reason = :'reason', updated_at = now()
   WHERE id = :'user_id' AND account_state = 'active' AND role <> 'admin';
   INSERT INTO audit_events (actor_kind, action, object_type, object_id, reason)
   VALUES ('system', 'system.manual_user_freeze', 'user', :'user_id', :'reason');
   COMMIT;
   ```

   已删除账号的止损：下架它名下的全部仓库，登出并解除登录身份（之后这个账号登录不了）：

   ```sql
   \set user_id '<用户 ID>'
   \set reason '数据库恢复后补做：账号已删除'
   BEGIN;
   UPDATE repositories
   SET state = 'taken_down', takedown_reason = :'reason', taken_down_at = now(),
       revision = revision + 1, updated_at = now()
   WHERE owner_id = :'user_id' AND state = 'active';
   UPDATE sessions SET revoked_at = now() WHERE user_id = :'user_id' AND revoked_at IS NULL;
   DELETE FROM identities WHERE user_id = :'user_id';
   INSERT INTO audit_events (actor_kind, action, object_type, object_id, reason)
   VALUES ('system', 'system.manual_account_lockout', 'user', :'user_id', :'reason');
   COMMIT;
   ```

7. **让所有人重新登录。** T 之后退出登录或被撤销的会话，在恢复出来的库里又是有效的：

   ```sql
   UPDATE sessions SET revoked_at = now() WHERE revoked_at IS NULL;
   ```

8. **切换。** 把网页和 worker 的 `DATABASE_URL` 改成新库的地址，重新部署、重启。这时后台处理和上传都还是暂停的。做[部署说明](deployment.md)第 10 节的检查。

9. **先重做加急清除，再从备份桶取回缺失的文件**（配置了对象备份时才有这一步；需要第 1 节第三类的变量）。**顺序不能反：**

   1. 在 `/admin` 里把第 6 步表格中所有 `takedown_purge` 重做完，勾选「加急清除」。恢复出来的数据库不知道这些内容后来被清除过。如果它们在备份桶里的副本还没有来得及清掉，先取回就会把已经清除的内容复制回主桶。重做之后这些内容带着加急清除的标记，取回和核对都会跳过它们，副本在恢复后台处理之后的下一轮备份里清掉。
   2. 看主桶里缺什么，核对之后取回：

      ```sh
      npm run -w @damox/jobs cli -- backup restore --dry-run   # 只报告
      npm run -w @damox/jobs cli -- backup restore             # 从备份桶复制回主桶，复制时重算 SHA-256
      ```

      演习的输出里，`restored` 是将要取回的份数，`restoredSamples` 列出其中最多 20 份的内容编号（用第 5 节「文件丢失」第 1 步的 SQL 查它们属于哪些版本），确认里面没有应当清除的内容再正式执行。`unrecoverable` 不为 0 时命令以 1 退出，`problems` 里是主桶和备份桶里都没有的内容：T 之后被加急清除而上一小步漏了重做的、超过备份保留期的、从来没有备份过的。按第 5 节「文件丢失」处理。

10. **核对对象存储**（需要第 1 节说的整套变量）：

    ```sh
    npm run -w @damox/jobs cli -- reconcile --dry-run
    ```

    各项结果的含义在第 5 节。恢复之后预期会看到：

    - `unknownObjects`：T 之后上传的文件，数据库里已经没有它们的记录。程序只报告，不会自动删除。
    - `missingObjects`：T 之后被加急清除、或者回收期满被删除而又没能从备份取回的文件。按第 5 节处理。T 在 7 天以内、期间又没有加急清除时应当为 0。

    备份桶里同样会留下数据库不认识的对象（T 之后上传并且已经备份的）。`backup status --list` 的 `bucket.unknown` 是它们的数量和样本，处理办法在 3.5 节。

11. **核对配额账务：**

    ```sh
    npm run -w @damox/api cli -- recount          # 只报告
    npm run -w @damox/api cli -- recount --fix    # 确认之后修正
    ```

12. **恢复后台处理和上传，观察一轮：**

    ```sh
    npm run -w @damox/jobs cli -- resume
    npm run -w @damox/api cli -- resume-uploads
    npm run -w @damox/jobs cli -- status
    ```

    T 时刻进行到一半的上传会按期限自动过期并清理；T 时刻等待校验的文件会重新校验。

13. **告知用户**丢了什么：T 之后注册的账号、发布的版本、星标和举报需要重新做；所有人需要重新登录。填写第 10 节的记录。

只有少量数据被改坏时不必整库切换：恢复到新实例，对比之后把需要的行拷回原库。

### 3.3 从逻辑备份恢复

```sh
pg_restore --no-owner --no-privileges --exit-on-error --dbname "<新库的直连地址>" damox-<时间>.dump
```

之后从 3.2 的第 5 步接着做。

### 3.4 恢复演练

规格的验收项：从备份恢复，抽查仓库、manifest、权重和星标并对比摘要；数据库的按时间点恢复与对象备份的演练要覆盖同一时间点的 manifest 和实际权重。上线前做一次，之后每季度一次，在预发布环境做也可以。

1. 在一个写入少的时段，对线上的库执行下面的摘要查询，保存输出：

   ```sql
   SELECT 'repositories' AS what, count(*) AS n,
          md5(coalesce(string_agg(id::text || state || coalesce(latest_release_id::text, '') || star_count::text, ',' ORDER BY id), '')) AS digest
   FROM repositories
   UNION ALL
   SELECT 'releases', count(*),
          md5(coalesce(string_agg(id::text || state || coalesce(md5(manifest::text), ''), ',' ORDER BY id), ''))
   FROM releases
   UNION ALL
   SELECT 'release_files', count(*),
          md5(coalesce(string_agg(id::text || coalesce(blob_id::text, '') || coalesce(sha256, '') || size_bytes::text, ',' ORDER BY id), ''))
   FROM release_files
   UNION ALL
   SELECT 'blobs', count(*),
          md5(coalesce(string_agg(object_key || sha256 || size_bytes::text, ',' ORDER BY object_key), ''))
   FROM blobs WHERE deleted_at IS NULL
   UNION ALL
   SELECT 'stars', count(*),
          md5(coalesce(string_agg(user_id::text || repo_id::text, ',' ORDER BY user_id, repo_id), ''))
   FROM stars
   UNION ALL
   SELECT 'now', 0, now()::text;
   ```

   最后一行是查询的时间，把它当作恢复点 T。

2. 用托管服务的按时间点恢复，恢复到 T，建成一个新的实例。**不要把应用指过去。**

3. 对新实例执行同一个查询。五行的行数和摘要应当与第 1 步完全相同。不同的话，看那张表在 T 前后一分钟内有没有写入（`updated_at`），排除之后仍然不同就是恢复有问题。

4. **核对权重。** 配置了对象备份时，以新实例为准核对备份桶。在准备好第 1 节第三类变量的 shell 里，只把数据库地址换成新实例的：

   ```sh
   DATABASE_URL='<新实例的地址>' npm run -w @damox/jobs cli -- backup verify --deep
   ```

   这条命令只读，不改新实例，也不改任何桶。新实例里是 T 时刻的清单，所以它核对的就是「同一时间点的 manifest 和实际权重」：

   - T 时刻应当能下载到的每一份内容（没有回收、没有加急清除的），备份桶里都要有，大小一致。缺的记在 `missingInBackup`，大小不对的记在 `sizeMismatch`。
   - 带 `--deep` 时把备份桶里的对象逐个读出来重算 SHA-256，与数据库记录的摘要对比（`digestChecked`、`digestMismatch`）。权重多时用 `--sample <份数>` 随机抽查。
   - 每个已发布版本的 manifest 里写的每个文件的摘要和大小，要和它指向的那份内容一致（`manifestReleases`、`manifestFiles`、`manifestMismatch`）。

   `ok` 为 `true`、退出码为 0 才算通过。

   没有配置对象备份时，改为从主桶抽查：从新实例里随机取若干份内容，用一个只读的令牌从桶里读出来计算 SHA-256，与数据库和 manifest 里记录的摘要对比。在 bash 里执行；`shasum` 在 Linux 上换成 `sha256sum`：

   ```sh
   set -o pipefail
   psql "<新实例的地址>" -AtF ' ' -c "
     SELECT object_key, sha256 FROM blobs
     WHERE deleted_at IS NULL AND orphaned_at IS NULL
     ORDER BY random() LIMIT 10" |
   while read -r key expected; do
     if actual=$(curl -fsS --aws-sigv4 "aws:amz:${S3_REGION:-auto}:s3" \
                   --user "$S3_ACCESS_KEY_ID:$S3_SECRET_ACCESS_KEY" \
                   "$S3_ENDPOINT/$S3_BUCKET/$key" | shasum -a 256 | cut -d' ' -f1); then
       if [ "$actual" = "$expected" ]; then echo "一致   $key"; else echo "不一致 $key 记录 $expected 实际 $actual"; fi
     else
       echo "读不到 $key"
     fi
   done
   ```

   全部应当是「一致」。权重文件大，抽查的份数按带宽定。

5. 删除新实例，填写第 10 节的记录，把结论写进[验收记录](acceptance.md)。

**本机演练的记录（2026-12-08）。** 托管数据库的按时间点恢复还没有条件演练，这一次用逻辑备份代替「恢复到 T」，其余照上面的步骤做；主桶和备份桶是本机 S3 兼容服务上的两个桶，命令是本文写的那些，没有绕过任何一步。

| 做了什么 | 结果 |
|---|---|
| 走真实的上传、校验、发布流程，发布一个带两个文件的版本（41,943,232 字节和 224 字节） | 两个文件校验通过 |
| `backup run` | `copied: 2`，`copiedBytes: 41943456`，`pending: 0` |
| 记下 T：执行第 1 步的摘要查询，并做一份逻辑备份 | 五行摘要已保存 |
| T 之后：发布者删除这个版本，回收期满后执行 `gc`；再发布一个新版本并备份一轮 | 主桶里旧版本的两个对象已删除；备份桶里有 3 个对象（旧版本的两个副本在保留期内） |
| 把逻辑备份恢复成一个新的库，执行同一个摘要查询 | 五行的行数和摘要与 T 时刻完全相同 |
| 以新库为准执行 `backup verify --deep` | `ok: true`；2 份内容都在备份桶里，重算的 SHA-256 全部一致；1 个版本的 manifest、2 个文件与内容一致 |
| `backup restore --dry-run`，再 `backup restore`，再 `--dry-run` | 先报告主桶缺 2 份；取回 2 份共 41,943,456 字节；最后 `intact: 2` |
| 从主桶读出两个文件重算 SHA-256，与 T 时刻 manifest 里的摘要对比 | 两个都一致 |
| `reconcile --dry-run` | `missingObjects` 为 0；`unknownObjects` 为 1（T 之后上传的那个文件，16,576 字节） |
| `backup status --list`、`backup prune-unknown --older-than-days 0 --dry-run` | 备份桶里有 1 个新库不认识的对象，就是 T 之后上传的那个文件的副本 |

### 3.5 对象备份

**它做什么。** 通过校验的每一份权重，在另一个桶里留一份副本。

- 复制时重新计算 SHA-256，与数据库里记录的摘要一致，对象才会出现在备份桶里。主桶里已经丢失或损坏的内容不会进备份，而是发出 `backup.source_damaged` 告警。
- 备份只增不改：对象键是随机生成、从不覆盖的，每份内容只复制一次。备份桶里的对象键是 `BACKUP_S3_KEY_PREFIX` 加上主桶里的对象键，取回就是原样复制回去。
- 主桶里的对象被回收之后，副本再保留 `BACKUP_RETENTION_DAYS` 天（默认 35），然后在下一轮备份时清掉。这个天数不要短于数据库按时间点恢复能回到的最早时间。
- 加急清除的内容不等保留期：对象从主桶删除之后的下一轮备份就把副本清掉，还没有备份过的不再备份。

**防什么，不防什么。** 防的是主桶被整个删除、运行时令牌泄露之后的恶意删除或篡改、程序缺陷造成的误删：备份桶用另一套密钥，网页函数的环境里没有它。不防的有两种：执行备份的机器（worker）被攻破，它同时拿着两套密钥；以及还没有来得及备份的内容，校验通过到下一轮备份之间最长一小时。

**配置（每套环境做一次）。**

1. 另建一个私有桶，最好在另一个账号下。不需要跨域规则，不要配置会删除对象的生命周期规则。生产和预发布各用各的备份桶：`prune-unknown` 会把同一个桶里别的环境的对象当成来历不明的对象。
2. 建一个只对这个桶有效的读写令牌。它不能和 `S3_ACCESS_KEY_ID` 相同：相同时，生产和预发布环境的进程拒绝启动。
3. 把 `BACKUP_S3_ENDPOINT`、`BACKUP_S3_BUCKET`、`BACKUP_S3_ACCESS_KEY_ID`、`BACKUP_S3_SECRET_ACCESS_KEY` 设到 worker 上（[部署说明](deployment.md)第 7 节）。**不要设到网页的部署里。**
4. worker 带着这些变量启动之后，每小时自动备份一轮。没有部署 worker 时，在一台有整套变量的机器上用系统的定时任务每小时执行一次 `npm run -w @damox/jobs cli -- backup run`。

**日常。**

```sh
npm run -w @damox/jobs cli -- backup status                      # 进度
npm run -w @damox/jobs cli -- backup status --list               # 另外列出备份桶逐个对照
npm run -w @damox/jobs cli -- backup run                         # 立即备份一轮
npm run -w @damox/jobs cli -- backup verify --deep --sample 20   # 随机抽 20 份重算 SHA-256
```

`backup status` 的输出：

| 字段 | 含义 |
|---|---|
| `lastRun` | 最近一轮的时间和结果。`null` 表示从来没有跑过 |
| `pending` | 应当备份、还没有备份的内容。跑完一轮之后应当是 0 |
| `backedUp` | 数据库记着有副本的内容 |
| `retained` | 其中对象已经从主桶回收、副本还在保留期内的 |
| `awaitingPurge` | 其中已经加急清除、副本还没有清掉的。下一轮备份之后应当回到 0 |
| `bucket.missing`（带 `--list`） | 数据库记着有副本、备份桶里却没有或大小不对的。应当是 0；不是 0 说明备份桶里的东西被动过 |
| `bucket.unknown`（带 `--list`） | 备份桶里有、数据库里没有任何内容对应的对象。平时应当是 0，数据库按时间点恢复之后会出现 |

- `/admin` 的「运行状态」里，「存储」一栏的「对象备份」显示最近一轮的时间和还没有备份的数量。
- 两条告警：`backup.lagging`（有内容超过一天没有进备份）和 `backup.source_damaged`（备份时发现主桶里的内容不在、大小不符或摘要不符）。含义和处理在[上线手册](runbook-launch.md)第 4 节。
- 一轮备份可以随时中断和重跑：每份内容复制成功之后单独记账，没有复制完的大文件不会在备份桶里留下半个对象。同一时间只会有一轮在跑，后来的那一轮直接结束（输出里 `skipped` 为 `true`）。
- 连续 5 份内容复制失败时这一轮中止，按失败重试。多半是备份桶、备份凭证或网络的问题。
- 复制和记账不在同一个事务里，所以偶尔会有副本已经在备份桶里、数据库还没有记上的情况（复制完进程就停了，或者数据库被恢复到了更早的时间点）。下一轮备份会自己处理：内容还在的补记；已经回收的，加急清除的删掉副本，其余的补记后照常按保留期清理。
- 加急清除之后要求立刻把副本清干净时，等后台把主桶里的对象删掉（通常在一两分钟内），执行一次 `backup run`，再看 `backup status` 的 `awaitingPurge` 是否为 0。

**备份桶里来历不明的对象。** 数据库被恢复到时间点 T 之后，T 之后上传并且已经备份的内容在数据库里没有记录了，副本还留在备份桶里。确认不再需要之后清掉：

```sh
npm run -w @damox/jobs cli -- backup prune-unknown --older-than-days 7 --dry-run   # 只报告
npm run -w @damox/jobs cli -- backup prune-unknown --older-than-days 7             # 删除
```

只删数据库不认识、并且写进备份桶已经超过指定天数的对象；`--older-than-days 0` 是全部。数据库认识的副本不会被它动到。

**费用。** 备份桶里的存量大致等于主桶的存量，加上保留期内已经回收的内容。[上线手册](runbook-launch.md)第 5 节的预算和硬上限只算主桶（备份时从主桶读取的那一次也算在内），备份桶的存储和写入不在其中，定预算时要另算一份。

## 4. 迁移出错

- **迁移执行到一半失败。** 每个迁移在一个事务里执行，失败时整个回滚，不会留下半截的结构。修正之后重新执行 `npm run db:migrate`。还没有成功执行过的迁移文件可以改；已经执行过的不能改，`db:status` 会标出「文件内容与执行时不同」，`db:migrate` 会拒绝继续。
- **迁移成功了，但新结构有问题。** 写一个新的迁移改回去，不要回滚。
- **迁移损坏了数据。** 按第 3 节做按时间点恢复，T 取迁移开始之前。
- **`npm run db:rollback` 只用于空库和预发布库。** 它执行最近一个迁移的 `down` 文件，后面加数字可以连续回滚多个（`npm run db:rollback -- 2`）。`down` 文件会把表和里面的数据一起删掉：回滚 `0002_metric_counters` 删掉运行计数，回滚 `0001_init` 删掉所有表。持续集成里每次都会在空库上做一遍「执行、全部回滚、再执行」来保证每个 `down` 文件可用。
- 两个人同时执行迁移是安全的：执行期间持有一把锁，后来的会等前一个做完。

## 5. 对象存储：对账结果怎么处理

对账每天自动执行一次（UTC 19:00 排定），把桶里的对象、未完成的分片上传与数据库逐一对比。也可以手工执行：

```sh
npm run -w @damox/jobs cli -- reconcile --dry-run    # 只报告
npm run -w @damox/jobs cli -- reconcile              # 报告，并做下表里「自动处理」的事
npm run -w @damox/jobs cli -- status                 # lastReconciliation 是最近一次的完整结果
```

`--dry-run` 不删除对象、不中止分片上传、不修正星标数，但仍然会记下这一次对账，有发现时仍然会发告警。每一项发现最多附 20 个样本。

| 结果里的字段 | 含义 | 自动处理 | 需要人做什么 |
|---|---|---|---|
| `missingObjects` | 数据库认为存在的内容，桶里没有 | 不处理。告警级别是严重 | 见下面「文件丢失」 |
| `sizeMismatches` | 对象的大小与记录不一致 | 不处理。严重 | 当作文件丢失处理 |
| `unknownObjects` | 桶里有、数据库里没有任何记录的对象 | **只报告，永远不自动删除** | 查清来源。数据库恢复之后出现是正常的（恢复点之后上传的文件）；平时出现说明有人或别的程序往桶里写过东西。确认无用之后用 R2 控制台或 S3 工具删除 |
| `leakedObjects` | 记录显示已经清除或回收，对象却还在，并且超过了 1 小时 | 删除 | 不用处理。反复出现时查删除为什么失败 |
| `stuckCleanups` | 上传会话结束超过 1 小时，留下的对象或分片还没有清除 | 重新清除 | `count` 大于 `retried` 时看日志 |
| `staleMultipartUploads` | 会话已经结束，分片上传还挂在桶里 | 中止 | 不用处理 |
| `unknownMultipartUploads` | 数据库里没有记录的分片上传 | 超过会话最长期限再加一天之后中止 | 不用处理 |
| `overdueGcBlobs` | 回收期过了一天以上还没有删除的内容 | 不处理 | 回收任务没有在运行。看第 6 节，或者执行 `npm run -w @damox/jobs cli -- gc` |
| `stuckUploads` | 停在中间状态超过 1 小时的上传会话 | 不处理 | 第 6 节 |
| `partSignLimitHits` | 最近一天里重新签名次数达到上限的分片数 | 不处理 | 持续不为 0 说明有用户的分片反复上传失败，查跨域规则和网络 |
| `quotaDrift` | 配额行与明细算出来的不一致 | 不处理 | `recount` 查看，确认后 `recount --fix` |
| `starCountDrift` | 星标数与星标记录不一致 | 按记录重算 | 不用处理 |

桶上的生命周期规则（[infra/r2/README.md](../infra/r2/README.md)）是最后一道兜底：程序和对账都没有清掉的未完成分片上传，9 天后由 R2 自动中止。

### 文件丢失

文件丢失之后，下载会在向 R2 取文件时失败。

**先试着从备份取回**（配置了对象备份时；需要第 1 节第三类的变量）：

```sh
npm run -w @damox/jobs cli -- backup restore --dry-run                              # 只报告主桶缺什么、备份里有没有
npm run -w @damox/jobs cli -- backup restore --blob <blobId> --blob <blobId>        # 只取回指定的内容
npm run -w @damox/jobs cli -- backup restore                                        # 取回全部缺失的
```

取回时重算 SHA-256，与数据库记录的摘要一致才写回主桶；主桶里大小不对的对象会被取回的内容替换。取回之后再执行一次 `reconcile --dry-run`，`missingObjects` 应当回到 0。

取不回的（输出里的 `unrecoverable`：备份桶里没有，或者副本的摘要不符），以及没有配置对象备份时，丢失的文件只能由发布者重新上传：

1. 查出受影响的版本和发布者（把对账结果或 `problems` 里的 `blobId` 填进去）：

   ```sql
   SELECT b.id AS blob_id, b.object_key, u.handle AS owner, r.slug AS repo, l.version, l.state, l.id AS release_id, f.path
   FROM blobs b
   JOIN release_files f ON f.blob_id = b.id
   JOIN releases l ON l.id = f.release_id
   JOIN repositories r ON r.id = l.repo_id
   JOIN users u ON u.id = r.owner_id
   WHERE b.id IN ('<blobId>', '<blobId>')
   ORDER BY owner, repo, l.version, f.path;
   ```

2. 在 `/admin` 里下架这些版本并勾选「加急清除」，理由写明是存储故障。这样版本页如实显示为已下架，不会留下点了下载却失败的链接。
3. 通知发布者重新发布一个新版本。已经加急清除的版本不能恢复，版本号保持占用。
4. 查清文件是怎么丢的。程序只在三个地方删除主桶里的对象：回收（`gc`）、上传会话的清理、对账对 `leakedObjects` 的处理。三处都不会删除仍被引用的内容；备份只读主桶，取回时只往主桶里写，从不删除主桶里的对象。不是这三处删的，就要查桶的访问记录和令牌：运行时令牌可能已经泄露，按第 7 节轮换。

## 6. 后台任务：积压、死信、卡住

### 先看状态

```sh
npm run -w @damox/jobs cli -- status
```

- `paused` 不是 `null`：后台处理被人工暂停了，`reason` 是当时填的理由。确认可以恢复之后执行 `resume`。
- `jobs`：按种类和状态（`queued`、`running`、`dead`）列出数量。
- `undispatchedEvents`：业务事务写下、还没有转成任务的事件数。有执行者在运行时它应当很快回到 0。

更细的情况用 SQL 看：

```sql
SELECT id, kind, state, attempts, max_attempts, run_at, locked_by, locked_until, left(last_error, 200) AS last_error
FROM jobs
WHERE state IN ('queued', 'running', 'dead')
ORDER BY run_at
LIMIT 50;
```

### 积压（`jobs.backlog`）

到期的任务没有人处理，按顺序排查：

1. `status` 里 `paused` 是不是被设置了。
2. worker 是否在运行：它的 `/healthz`、所在平台的日志。
3. 没有部署 worker 时：网页函数只在有接口请求时处理任务，并且处理不了大文件（[部署说明](deployment.md)第 7 节）。网页上设置了 `JOBS_INLINE=false` 而 worker 又没有运行的话，没有任何执行者。
4. 临时手工处理一批（需要第 1 节说的整套变量）：

   ```sh
   npm run -w @damox/jobs cli -- drain 900
   ```

   参数是这一轮最多用多少秒。它按每秒 16 MiB 估算一个文件来不来得及校验，`drain 900` 可以领取 8 GiB 的文件；机器到 R2 的实际速度不够的话，任务会在时间用完时被打断并计一次失败。执行期间不要按 Ctrl-C：被中断的任务要等租约到期（默认 120 秒）才会被别的执行者重新领取。

### 文件一直停在「校验中」（`uploads.verify_slow`）

```sql
SELECT u.id AS upload_id, u.path, u.declared_size_bytes, u.completed_at,
       j.id AS job_id, j.state AS job_state, j.attempts, j.run_at, left(j.last_error, 200) AS last_error
FROM uploads u
LEFT JOIN jobs j ON j.dedupe_key = 'verify:' || u.id::text
WHERE u.state = 'verifying'
ORDER BY u.completed_at;
```

- 任务是 `queued`、`attempts` 为 0、文件很大：没有能处理它的执行者。部署 worker，或者用上面的 `drain 900` 处理。
- 任务是 `queued`、`attempts` 在增加：看 `last_error`。「超出了这一轮执行的时间预算」是读取太慢或者文件太大，同上。
- 没有对应的任务：每 2 分钟排定一次的 `recover_uploads` 会给等待超过 15 分钟的文件补一个校验任务，不需要手工处理。
- 任务失败满 8 次进入死信时，程序会自动把这个文件标记为校验失败，并提示发布者删除后重新上传。文件不会永远停在「校验中」。

### 死信（`job.dead`、`jobs.dead`）

```sh
npm run -w @damox/jobs cli -- dead              # 最近 100 个，含 last_error 和 payload
npm run -w @damox/jobs cli -- retry <任务编号>   # 修掉原因之后放回队列，尝试次数从头计
```

- `verify_upload`：文件已经被标记为失败，重试没有意义，由发布者重新上传。
- `alert`：告警没有发出去（Webhook 失效）。修好 Webhook 之后重试。告警任务自己进死信时不会再发告警，所以要定期看 `dead`。
- 其余种类（清理、回收、对账、巡检、过期处理、保留期清理）都是定时重新排定的，下一轮会再做一次。死信里的那一条修掉原因后可以重试，也可以不管；死信保留 90 天后自动清除。

### 任务停在 `running`

执行者崩溃时任务会停在 `running`。租约（`locked_until`）到期后，任何一个执行者的下一轮都会把它放回队列，不需要手工处理。

任务失败之后按 15 秒起、每次翻倍、最长 1 小时的间隔重试。修掉原因后不想等的话：

```sql
UPDATE jobs SET run_at = now(), updated_at = now() WHERE id = <任务编号> AND state = 'queued';
```

### 重放

不需要、也没有「重放事件」的命令。业务数据和事件在同一个事务里提交，事件转成任务也在一个事务里，每个事件恰好转一次。每一种事件之外都另有一个定时任务兜底：

| 事件 | 丢了也会被谁补上 |
|---|---|
| 上传完成，等待校验 | `recover_uploads`（每 2 分钟） |
| 上传会话结束，需要清理 | 每日对账的 `stuckCleanups` |
| 内容需要立即清除 | `gc_blobs`（每小时） |
| 上传会话到期 | `expire_uploads`（每 5 分钟） |

数据库恢复之后，队列和事件也回到了恢复点的状态，恢复后台处理时它们会接着执行。

## 7. 会话与密钥

登录会话是存在数据库里的随机令牌（只存摘要），每次请求都核对是否过期和被撤销。它不依赖任何密钥，所以轮换下面的任何一个密钥都不会让用户掉线。

### 撤销会话

```sql
-- 一个账号
\set handle '<用户名>'
UPDATE sessions SET revoked_at = now()
WHERE user_id = (SELECT id FROM users WHERE handle = :'handle') AND revoked_at IS NULL;

-- 所有人
UPDATE sessions SET revoked_at = now() WHERE revoked_at IS NULL;
```

立即生效，被撤销的人下一次请求就需要重新登录。

### 轮换密钥

改完变量都要重新部署网页；worker 用到的同时更新并重启。

| 密钥 | 怎么换 | 影响 |
|---|---|---|
| R2 运行时令牌（`S3_ACCESS_KEY_ID`、`S3_SECRET_ACCESS_KEY`） | 建一个权限相同的新令牌 → 更新网页和 worker → 上传、下载各验证一次 → 撤销旧令牌 | 旧令牌撤销时，用它签出的地址立即失效：正在进行的上传会自动重新签名后继续；已经发出的下载地址（最长 5 分钟）会失败，重新点下载即可。泄露时先撤销再换 |
| 数据库密码（`DATABASE_URL`、`MIGRATION_DATABASE_URL`） | 在服务商处重置 → 更新网页、worker 和运维用的文件 | 更新完成之前接口会报错，选访问少的时段 |
| `GITHUB_CLIENT_SECRET` | 在 OAuth 应用里生成新的 → 更新 → 登录验证一次 → 删除旧的 | 已登录的会话不受影响 |
| `CRON_SECRET` | `openssl rand -hex 32` → 更新 → **必须重新部署** | 定时器用的是构建时记下的值，不重新部署会继续用旧值。之后用[部署说明](deployment.md)第 10 节的两条定时入口检查验证 |
| `APP_SECRET` | `openssl rand -hex 32` → 更新 | 它只用来给访客标识和访客地址做摘要。换了之后下载去重和频率限制的计数从头开始，没有别的影响 |
| `ALERT_WEBHOOK_URL` | 在通知工具里重新生成 → 更新网页和 worker | 按[上线手册](runbook-launch.md)第 3 节第 4 步测试 |

没有设置 `APP_SECRET` 时它由 `DATABASE_URL` 推导，换数据库密码会连带改变它。生产环境要显式设置。

### 管理员账号出了问题

```sh
npm run -w @damox/api cli -- revoke-admin <用户名>
```

然后撤销它的会话（上面的 SQL）、在 `/admin` 里冻结，并从 `ADMIN_IDENTITIES` 里去掉它的身份后重新部署（不去掉的话，这个身份下次登录又会自动成为管理员）。它做过什么可以查审计：

```sql
\set handle '<用户名>'
SELECT created_at, action, object_type, object_id, reason
FROM audit_events
WHERE actor_id = (SELECT id FROM users WHERE handle = :'handle')
ORDER BY id DESC
LIMIT 200;
```

所有管理员都登录不了时，用 `grant-admin <用户名>` 给一个已有的账号授权，或者把一个身份加进 `ADMIN_IDENTITIES` 后重新部署。

## 8. 处置类事故

处置都在 `/admin` 里做，每一步都要求填写理由并记入审计。括号里是对应的接口。

| 事故 | 怎么恢复 |
|---|---|
| 仓库被误下架（没有勾选加急清除） | 「仓库」里找到它，点「恢复仓库」（`POST /api/v1/admin/repos/{id}/restore`）。仓库和它的版本重新公开 |
| 版本被误下架（没有勾选加急清除） | 打开那个版本的页面，点「恢复版本」（`POST /api/v1/admin/releases/{id}/restore`）。它如果是最新的版本，仓库的「最新版本」会自动指回来 |
| 误下架时勾选了加急清除 | **不能恢复。** 文件已经从存储里删除，备份桶里的副本也在下一轮备份（每小时一轮）时清掉，而且取回命令会跳过带加急清除标记的内容。恢复仓库之后它是公开的，但被清除的版本保持下架，由发布者重新发布一个新版本 |
| 账号被误冻结 | 「用户」里点「解冻」（`POST /api/v1/admin/users/{id}/unfreeze`） |
| 需要冻结的是管理员 | 管理员不能被冻结。先 `revoke-admin`，再冻结 |
| 举报处理错了 | 举报的结论不能改。按上面的办法恢复被下架的内容或解冻账号，在理由里写明 |
| 配额调错了 | 「用户」里重新调整（`PUT /api/v1/admin/users/{id}/quota`） |

两个要知道的行为：

- 下架不会阻止发布者删除自己的内容。被下架（没有清除）的版本，发布者仍然可以自己删掉，之后管理端的「恢复版本」对它不再适用，要按第 9 节处理。
- 冻结只阻止账号继续上传、发布和修改，不会下架它已经发布的内容。
- 加急清除之后，主桶里的对象由后台任务立即删除，备份桶里的副本最长留到下一轮备份。要求立刻清干净时按 3.5 节「日常」的最后一条做。

`/admin` 打不开而又必须立即让某个仓库停止下载时，用第 3.2 节第 6 步的「下架仓库」SQL。它立即停止新的下载授权；已经发出的下载地址最多再有效 5 分钟。

## 9. 发布者误删的恢复

发布者删除自己的版本或仓库，以及删除账号，都**没有撤销的功能**。删除之后：

- 版本的状态变成 `removed`，它的文件引用被删除；不再被任何版本引用的内容进入回收期，默认 7 天后对象才真正删除。
- 版本的 manifest 留在数据库里，里面有每个文件的编号、路径、大小和 SHA-256。

所以在回收期内，可以手工把文件引用按 manifest 重建，再用管理端的恢复功能收尾。下面的步骤在本机的一次性数据库上演练过（用仓库里的代码执行删除，再按步骤恢复，结果与删除前逐行相同），**没有在线上做过**。这是数据库层面的手工修改，做之前确认按时间点恢复可用。

### 9.1 恢复一个被发布者删掉的版本

1. **先把回收期推后**，免得做到一半对象被回收：

   ```sql
   \set release_id '<版本 ID>'
   UPDATE blobs
   SET purge_after = now() + interval '30 days'
   WHERE repo_id = (SELECT repo_id FROM releases WHERE id = :'release_id')
     AND orphaned_at IS NOT NULL AND deleted_at IS NULL AND deleting_at IS NULL;
   ```

2. **核对 manifest 里的每个文件都还有内容可用：**

   ```sql
   SELECT f->>'path' AS path, (f->>'sizeBytes')::bigint AS size_bytes, b.id AS blob_id, b.orphaned_at IS NOT NULL AS orphaned
   FROM releases r
   CROSS JOIN LATERAL jsonb_array_elements(r.manifest->'files') AS f
   LEFT JOIN LATERAL (
     SELECT id, orphaned_at FROM blobs
     WHERE repo_id = r.repo_id AND sha256 = f->>'sha256' AND size_bytes = (f->>'sizeBytes')::bigint
       AND verification_state = 'verified' AND deleted_at IS NULL AND deleting_at IS NULL
     ORDER BY (orphaned_at IS NULL) DESC, created_at DESC
     LIMIT 1
   ) b ON true
   WHERE r.id = :'release_id'
   ORDER BY 1;
   ```

   每一行都要有 `blob_id`。有一行是空的，就说明那个文件的对象已经被回收，这个版本恢复不了，到此为止。

3. **重建文件引用，取回内容，把版本改成「管理员下架」的状态。** 文件沿用 manifest 里的编号，原来的下载链接保持有效：

   ```sql
   BEGIN;

   INSERT INTO release_files (id, release_id, path, path_key, blob_id, size_bytes, sha256, format, state)
   SELECT (f->>'id')::uuid, r.id, f->>'path', lower(f->>'path'), b.id, (f->>'sizeBytes')::bigint, f->>'sha256', f->>'format', 'ready'
   FROM releases r
   CROSS JOIN LATERAL jsonb_array_elements(r.manifest->'files') AS f
   CROSS JOIN LATERAL (
     SELECT id FROM blobs
     WHERE repo_id = r.repo_id AND sha256 = f->>'sha256' AND size_bytes = (f->>'sizeBytes')::bigint
       AND verification_state = 'verified' AND deleted_at IS NULL AND deleting_at IS NULL
     ORDER BY (orphaned_at IS NULL) DESC, created_at DESC
     LIMIT 1
   ) b
   WHERE r.id = :'release_id' AND r.state = 'removed' AND r.purged_at IS NULL;

   -- 两个数必须相等，否则执行 ROLLBACK
   SELECT (SELECT count(*) FROM release_files WHERE release_id = :'release_id') AS restored_files,
          (SELECT jsonb_array_length(manifest->'files') FROM releases WHERE id = :'release_id') AS manifest_files;

   UPDATE blobs
   SET orphaned_at = NULL, purge_after = NULL
   WHERE id IN (SELECT blob_id FROM release_files WHERE release_id = :'release_id')
     AND orphaned_at IS NOT NULL AND deleted_at IS NULL AND deleting_at IS NULL;

   UPDATE releases
   SET state = 'taken_down', removed_by = 'admin', removal_reason = '恢复发布者误删的版本', updated_at = now()
   WHERE id = :'release_id' AND state = 'removed' AND purged_at IS NULL;

   INSERT INTO audit_events (actor_kind, action, object_type, object_id, reason)
   VALUES ('system', 'system.manual_release_recovery', 'release', :'release_id', '按恢复手册第 9 节重建文件引用');

   COMMIT;
   ```

4. **在 `/admin` 里恢复这个版本**（打开版本页，点「恢复版本」）。这一步由程序把版本改回已发布、重新计算仓库的最新版本，并记入审计。

5. **修正配额。** 内容进入回收期时已经从发布者的用量里扣掉，现在要加回去：

   ```sh
   npm run -w @damox/api cli -- recount          # 应当看到这个账号的 usedBytes 小于 expectedUsedBytes
   npm run -w @damox/api cli -- recount --fix
   ```

6. 下载一个文件，核对 SHA-256。

说明：

- 同一份文件如果还被别的版本引用，或者发布者删除之后又上传过一份相同的，上面的语句会直接用那份没有进入回收期的内容，不会冲突。
- 文件名里有非英文字母时，`lower()` 算出来的 `path_key` 在个别字符上可能与程序算的不同。它只用于同一版本内的重名检查和排序，不影响下载。
- 第 1 步推后了这个仓库全部待回收内容的回收时间。没有用上的那些 30 天后照常回收。

### 9.2 恢复一个被发布者删掉的仓库

删除仓库时，它的草稿和星标被删除，已发布的版本全部变成 `removed`。星标恢复不了。

1. **列出要恢复的版本。** 随仓库一起被删的版本，`removed_at` 与仓库的 `deleted_at` 相同：

   ```sql
   \set repo_id '<仓库 ID>'
   SELECT l.id, l.version, l.state, l.removed_by, l.removed_at = r.deleted_at AS removed_with_repo, l.purged_at
   FROM releases l JOIN repositories r ON r.id = l.repo_id
   WHERE l.repo_id = :'repo_id'
   ORDER BY l.published_at;
   ```

2. **把仓库改成「管理员下架」的状态：**

   ```sql
   BEGIN;
   UPDATE repositories
   SET state = 'taken_down', deleted_at = NULL, takedown_reason = '恢复发布者误删的仓库', taken_down_at = now(),
       revision = revision + 1, updated_at = now()
   WHERE id = :'repo_id' AND state = 'deleted';
   INSERT INTO audit_events (actor_kind, action, object_type, object_id, reason)
   VALUES ('system', 'system.manual_repo_recovery', 'repo', :'repo_id', '按恢复手册第 9 节恢复');
   COMMIT;
   ```

3. 对第 1 步里 `removed_with_repo` 为真的每个版本，做 9.1 的第 1 到第 4 步。这时仓库还是下架状态，内容不会提前公开。
4. **在 `/admin` 的「仓库」里恢复这个仓库。**
5. 执行 9.1 的第 5、6 步。

### 9.3 删除账号

删除账号时，名下的仓库按上面的方式删除，登录身份被解除，个人资料被清空，用户名保留不再开放注册。仓库可以按 9.2 恢复；账号本身没有恢复的步骤，**待补**。这种请求先确认身份，再决定是否值得做一次按时间点恢复来取回数据。

## 10. 演练与事故记录

每次演练和每次真实的恢复都填一份，放在团队内部，不要把姓名和联系方式提交到这个仓库。

```
类型：演练 / 事故
环境：生产 / 预发布
日期（UTC）：
执行人（角色）：
线上提交：

起因或演练的场景：
恢复点 T（UTC）：
开始时间：                 应用切换到恢复出的库的时间：
实际丢失的数据范围（恢复点目标）：
从开始到恢复服务用了多久（恢复时间目标）：

摘要对比（第 3.4 节第 1、3 步）
  表              行数（恢复前/后）     摘要是否一致
  repositories
  releases
  release_files
  blobs
  stars

权重核对（第 3.4 节第 4 步）
  backup verify --deep：ok：      blobs：      digestChecked：      digestMismatch：
                        missingInBackup：      sizeMismatch：      manifestMismatch：
  或者从主桶抽查：抽了    份，一致    份，不一致    份，读不到    份
从备份取回（backup restore）：restored：      unrecoverable：

对账结果（reconcile --dry-run）：
  missingObjects：      sizeMismatches：      unknownObjects：      （字节数：      ）
recount 的偏差：        是否执行了 --fix：

补做的处置（下架、冻结、删除账号）：
让所有人重新登录：是 / 否

与手册不一致或手册没有写到的地方：
后续要改的事项：
```

## 11. 现在没有的能力

写这份手册时确认代码和基础设施里没有、需要补上的：

| 缺什么 | 现在的替代办法 |
|---|---|
| 生产库的按时间点恢复窗口达到 7 天（现在是免费档的 6 小时） | 换档位之前，手工执行 3.1 的 `pg_dump` |
| 数据库逻辑备份的定时执行和异地存放 | 手工执行 3.1 的 `pg_dump` |
| 没有部署 worker 时对象备份的定时执行 | 在有备份凭证的机器上用系统的定时任务执行 `backup run`（3.5 节） |
| 管理员代为删除账号 | 3.2 第 6 步的止损 SQL，再请本人重新删除 |
| 撤销发布者的删除 | 第 9 节的手工步骤 |
| 恢复已删除的账号 | 没有 |
| 按需重新校验主桶里一份已发布的权重 | 3.4 第 4 步的抽查脚本（`backup verify --deep` 校验的是备份桶里的副本） |
| 列出全部 `unknownObjects`（结果里只有 20 个样本） | 用 S3 工具列出桶，与 `blobs.object_key`、`uploads.object_key` 对比 |
| 维护模式（整站暂停访问） | 在 Vercel 一侧处理 |
