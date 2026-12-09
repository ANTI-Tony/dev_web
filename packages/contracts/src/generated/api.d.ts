// 由 packages/contracts/scripts/generate.ts 生成，不要手改。运行 npm run contracts:generate 更新。

export interface paths {
    "/meta": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** 运行配置：已开放的功能、登录方式与限额 */
        get: operations["getMeta"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/auth/login/{provider}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** 跳转到登录方的授权页 */
        get: operations["startLogin"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/auth/callback/{provider}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** 登录方回调：建立会话后跳回网页 */
        get: operations["authCallback"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/session": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** 当前会话状态 */
        get: operations["getSession"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/auth/signup": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** 首次登录后选定用户名并同意条款，完成注册 */
        post: operations["signup"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/auth/logout": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** 退出登录 */
        post: operations["logout"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/me": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** 本人资料与配额 */
        get: operations["getMe"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        /** 修改显示名称与简介 */
        patch: operations["updateMe"];
        trace?: never;
    };
    "/me/deletion": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * 删除账号
         * @description 删除本人账号：立即退出所有会话，名下仓库下线并进入回收期，星标与登录身份一并清除。不可撤销。
         */
        post: operations["deleteMe"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/me/repos": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** 本人的仓库，包含尚未发布的草稿 */
        get: operations["listMyRepos"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/me/stars": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** 本人的收藏，按收藏时间倒序；换设备后一致 */
        get: operations["listMyStars"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/users/{handle}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** 公开的个人主页信息 */
        get: operations["getUser"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/repos": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** 搜索、筛选与分页浏览公开仓库 */
        get: operations["listRepos"];
        put?: never;
        /** 创建仓库 */
        post: operations["createRepo"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/repos/{owner}/{slug}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** 仓库详情与最新版本引用 */
        get: operations["getRepo"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/repos/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        /**
         * 删除仓库（软删除）
         * @description 立即停止新的下载授权并从搜索中移除；文件在回收期满后清除。已签出的短期链接可能持续到过期。
         */
        delete: operations["deleteRepo"];
        options?: never;
        head?: never;
        /** 修改仓库用途与任务标签 */
        patch: operations["updateRepo"];
        trace?: never;
    };
    "/repos/{id}/star": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        /** 点星。对同一用户幂等 */
        put: operations["starRepo"];
        post?: never;
        /** 取消星标。对同一用户幂等 */
        delete: operations["unstarRepo"];
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/repos/{owner}/{slug}/releases": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** 仓库的已发布版本，按发布时间倒序 */
        get: operations["listReleases"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/repos/{owner}/{slug}/releases/{version}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** 按版本号读取版本 */
        get: operations["getReleaseByVersion"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/repos/{id}/releases": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** 新建草稿。每个仓库同时只有一份草稿 */
        post: operations["createRelease"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/releases/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** 读取版本：清单、模型卡与文件检查状态 */
        get: operations["getRelease"];
        put?: never;
        post?: never;
        /**
         * 删除草稿，或撤下自己已发布的版本
         * @description 撤下已发布版本后，版本号不能再次使用，原版本页显示为已撤下。
         */
        delete: operations["deleteRelease"];
        options?: never;
        head?: never;
        /** 修改草稿的版本号、许可证与模型卡 */
        patch: operations["updateRelease"];
        trace?: never;
    };
    "/releases/{id}/manifest": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * 已发布版本的固定清单
         * @description 清单不含下载地址；下载地址通过下载授权接口另行获取。
         */
        get: operations["getManifest"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/releases/{id}/publish": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * 发布草稿
         * @description 所有文件通过校验后原子发布：写入清单、切换状态并更新最新版本指针。重试返回同一个版本。
         */
        post: operations["publishRelease"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/releases/{id}/files/{fileId}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        /** 从草稿里移除一个文件 */
        delete: operations["deleteReleaseFile"];
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/releases/{id}/uploads": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * 声明一个文件并预留配额，返回上传会话
         * @description 校验写权限、规范文件路径与大小，并在同一事务内预留配额。相同的 Idempotency-Key 返回已有会话。仓库内已有相同内容时直接复用（状态码 200，reused 为 true）。
         */
        post: operations["createUpload"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/uploads/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** 恢复会话：状态与对象存储上已有的分片 */
        get: operations["getUpload"];
        put?: never;
        post?: never;
        /** 中止上传并释放预留的配额。重复调用结果相同 */
        delete: operations["abortUpload"];
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/uploads/{id}/parts/sign": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** 为指定片号签发短时有效的上传地址 */
        post: operations["signUploadParts"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/uploads/{id}/complete": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * 完成上传。先返回 202，再轮询会话状态等待校验结果
         * @description 服务端复核实际分片的大小、编号、总量与归属后合并对象，随后异步计算 SHA-256 并检查文件结构。重复调用返回当前状态。
         */
        post: operations["completeUpload"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/releases/{id}/files/{fileId}/download": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * 下载授权：短期有效的下载地址、过期时间、大小与摘要
         * @description 先核对仓库可见性、发布状态与处置状态，再签发短期地址，客户端直接从对象存储传输。下载统计按成功签发的独立下载会话计数；续传带上 session 参数不重复计数。
         */
        get: operations["createDownloadGrant"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/releases/{id}/files/{fileId}/content": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * 直接下载：跳转到短期有效的下载地址（命令行与脚本用）
         * @description 核对与计数规则和「下载授权」相同，区别只是以 302 跳转的方式给出地址，便于 curl -L、wget 这类不解析 JSON 的工具使用。断点续传的 Range 请求由对象存储处理；地址过期后重新请求本接口即可。
         */
        get: operations["downloadFile"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/downloads/{sessionId}/complete": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** 客户端上报下载完成，用于估算完成率 */
        post: operations["completeDownload"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/reports": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** 举报仓库或版本；权利人也通过这里提出 */
        post: operations["createReport"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/reports/{id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** 凭提交时得到的凭证查询处理进度 */
        get: operations["getReportStatus"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/admin/reports": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** 举报队列 */
        get: operations["adminListReports"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/admin/reports/{id}/decision": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** 处理举报：记录理由并执行处置 */
        post: operations["adminDecideReport"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/admin/repos": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** 按状态查看仓库（含已下架） */
        get: operations["adminListRepos"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/admin/repos/{id}/takedown": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * 下架仓库
         * @description 立即停止新的下载授权并从搜索中移除；已签出的短期链接按期限到期。
         */
        post: operations["adminTakedownRepo"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/admin/repos/{id}/restore": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** 恢复已下架的仓库 */
        post: operations["adminRestoreRepo"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/admin/releases/{id}/takedown": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** 下架某个版本 */
        post: operations["adminTakedownRelease"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/admin/releases/{id}/restore": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** 恢复已下架的版本 */
        post: operations["adminRestoreRelease"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/admin/users": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** 查找用户 */
        get: operations["adminListUsers"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/admin/users/{id}/freeze": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** 冻结发布者：不能再创建、上传和发布 */
        post: operations["adminFreezeUser"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/admin/users/{id}/unfreeze": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** 解除冻结 */
        post: operations["adminUnfreezeUser"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/admin/users/{id}/quota": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        /** 调整配额 */
        put: operations["adminUpdateQuota"];
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/admin/audit": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** 审计记录 */
        get: operations["adminListAudit"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/admin/stats": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** 运行指标：队列、等待校验时长、待回收字节与费用估算 */
        get: operations["adminGetStats"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
}
export type webhooks = Record<string, never>;
export interface components {
    schemas: {
        /**
         * @description 账号状态：active 正常；frozen 已被冻结，不能创建、上传和发布。
         * @enum {string}
         */
        AccountState: "active" | "frozen";
        /** @description 举报队列里的一项 */
        AdminReport: {
            /**
             * Format: uuid
             * @description 举报编号。
             */
            id: string;
            /** @description 处理状态。 */
            status: components["schemas"]["ReportStatusValue"];
            /** @description 类别。 */
            category: components["schemas"]["ReportCategory"];
            /** @description 举报人填写的具体情况。 */
            details: string;
            /**
             * @description 举报的对象：repo 整个仓库；release 某个版本。
             * @enum {string}
             */
            targetType: "repo" | "release";
            /** @description 被举报的内容。 */
            target: {
                /**
                 * Format: uuid
                 * @description 仓库 ID。
                 */
                repoId: string;
                /** @description 版本 ID；举报的是整个仓库时为 null。 */
                releaseId: string | null;
                /** @description 发布者用户名。 */
                owner: string;
                /**
                 * Format: uuid
                 * @description 发布者的用户 ID。
                 */
                ownerId: string;
                /** @description 仓库名。 */
                name: string;
                /** @description 仓库的规范名。 */
                slug: string;
                /** @description 版本号；举报的是整个仓库时为 null。 */
                version: string | null;
                /** @description 仓库现在的状态。 */
                repoState: components["schemas"]["RepoState"];
                /** @description 版本现在的状态；举报的是整个仓库时为 null。 */
                releaseState: components["schemas"]["ReleaseState"] | null;
            };
            /** @description 举报人。 */
            reporter: {
                /** @description 举报人的用户 ID；未登录提交时为 null。 */
                userId: string | null;
                /** @description 举报人的用户名；未登录提交时为 null。 */
                handle: string | null;
                /** @description 举报人留下的联系邮箱；没有留时为 null。 */
                contactEmail: string | null;
                /** @description 是否以权利人或其代理人的身份提出。 */
                rightsHolder: boolean;
            };
            /**
             * Format: date-time
             * @description 提交时间。
             */
            createdAt: string;
            /** @description 处理结果；尚未处理时为 null。 */
            decision: {
                /** @description 处置动作。 */
                action: components["schemas"]["ReportAction"];
                /** @description 处置理由。 */
                reason: string;
                /** @description 处理人的用户名。 */
                decidedBy: string | null;
                /**
                 * Format: date-time
                 * @description 处理时间。
                 */
                decidedAt: string;
            } | null;
        };
        /** @description 一页举报 */
        AdminReportPage: {
            /** @description 这一页的内容。 */
            items: components["schemas"]["AdminReport"][];
            /** @description 下一页的游标；没有更多时为 null。 */
            nextCursor: string | null;
        };
        /** @description 管理页里的一个用户 */
        AdminUser: {
            /**
             * Format: uuid
             * @description 用户 ID。
             */
            id: string;
            /** @description 用户名。 */
            handle: string;
            /** @description 显示名称。 */
            displayName: string;
            /** @description 角色。 */
            role: components["schemas"]["UserRole"];
            /**
             * @description 账号状态：active 正常；frozen 已冻结；deleted 已删除。
             * @enum {string}
             */
            accountState: "active" | "frozen" | "deleted";
            /** @description 冻结理由；未冻结为 null。 */
            frozenReason: string | null;
            /**
             * Format: date-time
             * @description 注册时间。
             */
            createdAt: string;
            /** @description 名下的仓库数。 */
            repoCount: number;
            /** @description 配额与用量；没有配额记录时为 null。 */
            quota: components["schemas"]["Quota"] | null;
        };
        /** @description 一页用户 */
        AdminUserPage: {
            /** @description 这一页的内容。 */
            items: components["schemas"]["AdminUser"][];
            /** @description 下一页的游标；没有更多时为 null。 */
            nextCursor: string | null;
        };
        /** @description 审计记录：操作者、对象、理由与时间 */
        AuditEvent: {
            /** @description 记录编号。 */
            id: string;
            /** @description 操作者。 */
            actor: {
                /** @description 操作者的用户 ID；后台任务为 null。 */
                id: string | null;
                /** @description 操作者的用户名；后台任务为 null。 */
                handle: string | null;
                /**
                 * @description 操作者的类别：user 用户本人；admin 管理员；system 后台任务。
                 * @enum {string}
                 */
                kind: "user" | "admin" | "system";
            };
            /** @description 动作，例如 user.signup。 */
            action: string;
            /** @description 对象的类别。 */
            objectType: string;
            /** @description 对象的 ID。 */
            objectId: string;
            /** @description 理由；没有填写时为 null。 */
            reason: string | null;
            /** @description 与这次操作有关的补充数据。 */
            metadata: {
                [key: string]: unknown;
            };
            /** @description 触发这次操作的请求编号；没有时为 null。 */
            requestId: string | null;
            /**
             * Format: date-time
             * @description 发生时间。
             */
            createdAt: string;
        };
        /** @description 一页审计记录 */
        AuditPage: {
            /** @description 这一页的内容。 */
            items: components["schemas"]["AuditEvent"][];
            /** @description 下一页的游标；没有更多时为 null。 */
            nextCursor: string | null;
        };
        /** @description 实测设备 */
        CardDevice: {
            /** @description 设备型号，例如 MacBook Air M2 16 GB。 */
            device: string;
            /** @description 运行时与版本，例如 llama.cpp b4000。 */
            runtime: string;
            /** @description 实测速度，例如 42 tokens/s。 */
            performance: string;
            /** @description 内存或显存占用，例如 1.8 GiB。 */
            memory: string;
            /** @description 补充说明。 */
            notes: string;
        };
        /** @description 输入输出样例 */
        CardExample: {
            /** @description 输入。 */
            input: string;
            /** @description 模型的输出。 */
            output: string;
            /** @description 补充说明。 */
            note: string;
        };
        /** @description 来源声明 */
        CardProvenance: {
            /** @description 权重来源：自行训练、从哪个上游转换或量化而来。 */
            weightsSource: string;
            /** @description 基础模型；从头训练的写明「无」。 */
            baseModel: string;
            /** @description 再分发许可：依据什么有权在这里公开分发这些权重。 */
            redistribution: string;
            /** @description 发布者确认上述声明属实。发布时必须为 true。 */
            redistributionConfirmed: boolean;
        };
        /** @description 完成上传 */
        CompleteUploadRequest: {
            /** @description 客户端对整个文件计算的 SHA-256；服务端独立重算并比对。 */
            sha256: string;
            /** @description 可选：客户端记录的分片 ETag，服务端与存储侧核对。 */
            parts?: {
                /** @description 片号。 */
                partNumber: number;
                /** @description 上传这一片时对象存储返回的 ETag。 */
                etag: string;
            }[];
            /** @description 可选：这次上传里，客户端向对象存储传分片的次数和其中失败的次数（断网和用户暂停不算）。只用于统计分片失败率，不影响上传结果。 */
            partStats?: {
                /** @description 向对象存储传分片的总次数。 */
                attempts: number;
                /** @description 其中失败的次数。 */
                failures: number;
            };
        };
        /** @description 新建草稿 */
        CreateReleaseRequest: {
            /** @description 版本号，例如 v1.0.0；可以稍后再填。 */
            version?: string;
            /** @description 许可证；可以稍后再选。 */
            license?: components["schemas"]["LicenseId"];
            /** @description 沿用上一个已发布版本的文件（引用同一份已校验内容，不重复占用配额）。 */
            copyFromLatest?: boolean;
        };
        /** @description 创建仓库 */
        CreateRepoRequest: {
            /** @description 仓库名：字母、数字、点、下划线和连字符，首尾必须是字母或数字。同一用户名下不区分大小写判重。 */
            name: string;
            /** @description 一句话用途。 */
            summary: string;
            /** @description 任务标签。 */
            task: components["schemas"]["TaskId"];
        };
        /** @description 提交举报 */
        CreateReportRequest: {
            /**
             * @description 举报的对象：repo 整个仓库；release 某个版本。
             * @enum {string}
             */
            targetType: "repo" | "release";
            /**
             * Format: uuid
             * @description 对象的 ID。
             */
            targetId: string;
            /** @description 类别。 */
            category: components["schemas"]["ReportCategory"];
            /** @description 具体情况。 */
            details: string;
            /**
             * Format: email
             * @description 未登录时必填，用于回复处理结果。
             */
            contactEmail?: string;
            /** @description 是否以权利人或其代理人的身份提出。 */
            rightsHolder?: boolean;
        };
        /** @description 声明要上传的一个文件 */
        CreateUploadRequest: {
            /** @description 文件在仓库内的路径，例如 model.Q4_K_M.gguf 或 tokenizer/config.json。 */
            path: string;
            /** @description 文件大小（字节）。 */
            sizeBytes: number;
            /** @description 已知摘要时提供：仓库内已有相同内容则直接复用，不必重传。 */
            sha256?: string;
        };
        /** @description 上传会话，或者复用已有内容的结果 */
        CreateUploadResponse: {
            /** @description true 表示复用了仓库内已校验的相同内容，没有创建上传会话。 */
            reused: boolean;
            /** @description 上传会话；复用已有内容时为 null。 */
            upload: components["schemas"]["UploadSession"] | null;
            /** @description 草稿里的文件记录。 */
            file: components["schemas"]["ReleaseFile"];
        };
        /** @description 填写自己的用户名以确认删除账号 */
        DeleteAccountRequest: {
            /** @description 本人的用户名，用于确认。 */
            confirmHandle: string;
        };
        /** @description 下载授权 */
        DownloadGrant: {
            /** @description 短期有效的下载地址，直接指向对象存储。不要长期保存或分享。 */
            url: string;
            /**
             * Format: date-time
             * @description 地址的过期时间。
             */
            expiresAt: string;
            /** @description 文件大小（字节）。 */
            sizeBytes: number;
            /** @description 文件内容的 SHA-256（小写十六进制）；下载后用它核对。 */
            sha256: string;
            /** @description 文件在仓库内的路径。 */
            path: string;
            /** @description 建议保存的文件名。 */
            fileName: string;
            /**
             * Format: uuid
             * @description 下载会话。续传时带回同一个会话，不会被重复计数。
             */
            sessionId: string;
        };
        /** @description 统一错误结构：所有 4xx 和 5xx 响应的响应体都是它。 */
        Error: {
            /** @description 错误信息。 */
            error: {
                /** @description 稳定的机器可读错误码，例如 not_found、rate_limited。程序按它分支，不要解析 message。 */
                code: string;
                /** @description 给人看的说明。 */
                message: string;
                /** @description 本次请求的编号，与响应头 X-Request-Id 相同；反馈问题时请带上。 */
                requestId: string;
                /** @description 与这个错误有关的补充数据，内容随错误码而不同。 */
                details?: {
                    [key: string]: unknown;
                };
                /** @description 请求内容无效时逐项列出问题。 */
                issues?: {
                    /** @description 出问题的字段。 */
                    path: string;
                    /** @description 问题的类别。 */
                    code: string;
                    /** @description 给人看的说明。 */
                    message: string;
                }[];
                /** @description 被限流或服务暂不可用时建议的重试等待秒数，与响应头 Retry-After 相同。 */
                retryAfterSeconds?: number;
            };
        };
        /** @description 文件没有通过校验的原因 */
        FileFailure: {
            /** @description 原因的机器可读代码。 */
            code: string;
            /** @description 给人看的说明。 */
            message: string;
        };
        /**
         * @description 文件格式
         * @enum {string}
         */
        FileFormat: "gguf" | "safetensors" | "onnx" | "tflite" | "onnx-data" | "json" | "text";
        /**
         * @description 文件检查状态：uploading 上传中；verifying 已传完，等待服务端校验；ready 校验通过；failed 内容破损或与声明不符；quarantined 内容可疑，已被隔离。
         * @enum {string}
         */
        FileState: "uploading" | "verifying" | "ready" | "failed" | "quarantined";
        /**
         * @description 许可证标识
         * @enum {string}
         */
        LicenseId: "apache-2.0" | "mit" | "bsd-3-clause" | "bsd-2-clause" | "mpl-2.0" | "lgpl-3.0" | "gpl-3.0" | "agpl-3.0" | "cc0-1.0" | "cc-by-4.0" | "cc-by-sa-4.0" | "cc-by-nc-4.0" | "cc-by-nc-sa-4.0" | "unlicense" | "other";
        /** @description 发布后不再变化的版本清单 */
        Manifest: {
            /**
             * @description 清单格式的版本。
             * @constant
             */
            schemaVersion: 1;
            /**
             * Format: uuid
             * @description 版本 ID。
             */
            releaseId: string;
            /** @description 发布者用户名。 */
            owner: string;
            /** @description 仓库的规范名。 */
            repo: string;
            /** @description 版本号。 */
            version: string;
            /** @description 许可证。 */
            license: components["schemas"]["LicenseId"];
            /** @description 许可证的名称；没有时为 null。 */
            licenseName: string | null;
            /** @description 许可证全文的链接；没有时为 null。 */
            licenseUrl: string | null;
            /** @description 发布时的模型卡。 */
            card: components["schemas"]["ManifestCard"];
            /** @description 全部文件，按路径排序。 */
            files: components["schemas"]["ManifestFile"][];
            /** @description 全部文件的总大小（字节）。 */
            totalSizeBytes: number;
            /**
             * Format: date-time
             * @description 发布时间。
             */
            publishedAt: string;
        };
        /** @description 发布时的模型卡快照 */
        ManifestCard: {
            /** @description 发布时仓库的一句话用途。 */
            summary: string;
            /** @description 发布时仓库的任务标签。 */
            task: components["schemas"]["TaskId"];
            /** @description 说明正文，Markdown。 */
            description: string;
            /** @description 输入输出样例。 */
            examples: components["schemas"]["CardExample"][];
            /** @description 来源声明。 */
            provenance: components["schemas"]["CardProvenance"];
            /** @description 适用范围，Markdown。 */
            intendedUse: string;
            /** @description 失败案例与已知局限，Markdown。 */
            limitations: string;
            /** @description 实测设备。 */
            devices: components["schemas"]["CardDevice"][];
        };
        /** @description 清单里的一个文件 */
        ManifestFile: {
            /**
             * Format: uuid
             * @description 文件 ID；下载时用它。
             */
            id: string;
            /** @description 仓库内的规范路径。 */
            path: string;
            /** @description 文件大小（字节）。 */
            sizeBytes: number;
            /** @description 文件内容的 SHA-256（小写十六进制）；下载后用它核对。 */
            sha256: string;
            /** @description 文件格式。 */
            format: components["schemas"]["FileFormat"];
        };
        /** @description 本人资料 */
        Me: {
            /**
             * Format: uuid
             * @description 用户 ID。
             */
            id: string;
            /** @description 用户名；选定后不能修改。 */
            handle: string;
            /** @description 显示名称。 */
            displayName: string;
            /** @description 个人简介。 */
            bio: string;
            /** @description 角色。 */
            role: components["schemas"]["UserRole"];
            /** @description 账号状态。 */
            accountState: components["schemas"]["AccountState"];
            /** @description 账号被冻结时的说明；未冻结为 null。 */
            frozenReason: string | null;
            /**
             * Format: date-time
             * @description 注册时间。
             */
            createdAt: string;
            /** @description 配额与用量。 */
            quota: components["schemas"]["Quota"];
        };
        /** @description 公开的运行配置 */
        Meta: {
            /**
             * @description 接口版本。
             * @constant
             */
            apiVersion: "v1";
            /**
             * @description 运行环境。
             * @enum {string}
             */
            environment: "local" | "test" | "staging" | "production";
            /** @description 已开放的功能。 */
            features: {
                /** @description 是否开放新用户注册。 */
                registrationOpen: boolean;
                /** @description 对象存储是否已接入；未接入时不能上传和下载。 */
                storageConfigured: boolean;
                /** @description 是否暂停了新上传（存储预算达到上限时）；已发布内容的浏览和下载不受影响。 */
                uploadsPaused: boolean;
                /** @description 可用的登录方式。 */
                authProviders: {
                    /** @description 登录方的标识，用在登录接口的路径里。 */
                    id: string;
                    /** @description 显示名称。 */
                    name: string;
                }[];
            };
            /** @description 当前的限额与有效期。 */
            limits: {
                /** @description 单个文件的上限（字节）。 */
                maxFileBytes: number;
                /** @description 单个版本的上限（字节）。 */
                maxReleaseBytes: number;
                /** @description 每个账号默认的存储上限（字节）。 */
                accountBytes: number;
                /** @description JSON 与文本配套文件的单文件上限（字节）。 */
                maxAuxFileBytes: number;
                /** @description 每个账号同时进行的上传任务数。 */
                maxConcurrentUploads: number;
                /** @description 单个版本的文件数上限。 */
                maxFilesPerRelease: number;
                /** @description 分片上传的固定分片大小（字节）；末片可以更小。 */
                partSizeBytes: number;
                /** @description 上传会话的有效期（秒）。 */
                uploadSessionTtlSeconds: number;
                /** @description 分片上传地址的有效期（秒）。 */
                partUrlTtlSeconds: number;
                /** @description 下载地址的有效期（秒）。 */
                downloadUrlTtlSeconds: number;
            };
            /** @description 当前的服务条款版本。 */
            termsVersion: string;
        };
        /** @description 模型卡 */
        ModelCard: {
            /** @description 说明正文，Markdown。按不可信内容渲染，原始 HTML 不生效。 */
            description: string;
            /** @description 输入输出样例。 */
            examples: components["schemas"]["CardExample"][];
            /** @description 来源声明。 */
            provenance: components["schemas"]["CardProvenance"];
            /** @description 适用范围，Markdown。 */
            intendedUse: string;
            /** @description 失败案例与已知局限，Markdown。 */
            limitations: string;
            /** @description 实测设备。 */
            devices: components["schemas"]["CardDevice"][];
        };
        /** @description 下架 */
        ModerationRequest: {
            /** @description 下架理由，记入审计记录。 */
            reason: string;
            /** @description 加急处置：跳过回收期，立即清除对象。清除后不能恢复。 */
            purge?: boolean;
        };
        /**
         * @description 内容审核状态：pending 还没有检查完；approved 检查通过；quarantined 已被隔离。
         * @enum {string}
         */
        ModerationState: "pending" | "approved" | "quarantined";
        /** @description 运行指标 */
        OpsStats: {
            /**
             * Format: date-time
             * @description 这份统计生成的时间。
             */
            generatedAt: string;
            /** @description 用户。 */
            users: {
                /** @description 用户总数。 */
                total: number;
                /** @description 其中被冻结的。 */
                frozen: number;
            };
            /** @description 仓库。 */
            repos: {
                /** @description 仓库总数。 */
                total: number;
                /** @description 已有公开版本的。 */
                published: number;
                /** @description 已被下架的。 */
                takenDown: number;
            };
            /** @description 存储。 */
            storage: {
                /** @description 已校验且仍被引用的字节数。 */
                liveBytes: number;
                /** @description 进行中的上传预留的字节数。 */
                reservedBytes: number;
                /** @description 引用归零、等待回收的字节数。 */
                pendingGcBytes: number;
                /** @description 存储的硬上限（字节）；没有设置时为 null。 */
                hardCapBytes: number | null;
                /** @description 是否已暂停新上传。 */
                uploadsPaused: boolean;
                /** @description 对象备份（另一个桶、另一套凭证）的进度。 */
                backup: {
                    /** @description 最近一轮备份结束的时间；从来没有运行过时为 null。 */
                    lastRunAt: string | null;
                    /** @description 应当有备份、还没有的内容的个数。 */
                    pendingObjects: number;
                    /** @description 这些内容的字节数。 */
                    pendingBytes: number;
                    /** @description 其中等得最久的一份已经等了多少秒；没有时为 null。 */
                    oldestPendingSeconds: number | null;
                };
            };
            /** @description 上传。 */
            uploads: {
                /** @description 进行中的上传数。 */
                active: number;
                /** @description 等待校验的上传数。 */
                verifying: number;
                /** @description 等待校验最久的一个已经等了多少秒；没有时为 null。 */
                oldestVerifyingSeconds: number | null;
                /** @description 近 24 小时没有通过校验的上传数。 */
                failedLast24h: number;
                /** @description 近 24 小时浏览器上报的分片上传次数（上传完成时上报）。 */
                partAttemptsLast24h: number;
                /** @description 其中失败的次数。 */
                partFailuresLast24h: number;
                /** @description 分片失败率，0 到 1；近 24 小时没有上报时为 null。 */
                partFailureRate: number | null;
            };
            /** @description 接口请求。 */
            api: {
                /** @description 近一段时间：巡检按这个窗口判断要不要告警。 */
                recent: {
                    /** @description 窗口的长度（分钟）。 */
                    windowMinutes: number;
                    /** @description 请求数。 */
                    requests: number;
                    /** @description 服务端出错（5xx）的次数；功能被主动停用或尚未接入时的 503 不算。 */
                    serverErrors: number;
                    /** @description 错误率，0 到 1；窗口内没有请求时为 null。 */
                    errorRate: number | null;
                };
                /** @description 近 24 小时。 */
                last24h: {
                    /** @description 请求数。 */
                    requests: number;
                    /** @description 服务端出错（5xx）的次数。 */
                    serverErrors: number;
                    /** @description 错误率，0 到 1；没有请求时为 null。 */
                    errorRate: number | null;
                };
            };
            /** @description 后台任务。 */
            jobs: {
                /** @description 排队中的任务数。 */
                queued: number;
                /** @description 执行中的任务数。 */
                running: number;
                /** @description 多次失败后不再重试的任务数。 */
                dead: number;
                /** @description 排队最久的任务已经等了多少秒；没有排队的任务时为 null。 */
                oldestQueuedSeconds: number | null;
            };
            /** @description 举报。 */
            reports: {
                /** @description 待处理的举报数。 */
                open: number;
            };
            /** @description 费用估算。 */
            cost: {
                /** @description 统计月份，UTC，例如 2026-12。 */
                month: string;
                /** @description 对象存储的 A 类操作（写入、列出）次数。 */
                classAOperations: number;
                /** @description 对象存储的 B 类操作（读取）次数。 */
                classBOperations: number;
                /** @description 按公布单价估算的本月对象存储费用（美元），不含免费额度与其他服务。 */
                estimatedUsd: number;
                /** @description 月度预算（美元）；没有设置时为 null。 */
                budgetUsd: number | null;
            };
        };
        /** @description 发布草稿 */
        PublishRequest: {
            /** @description 可选的并发保护：客户端认为的当前最新版本。与服务端不一致时返回 409，防止基于过期状态的发布覆盖更新的发布。尚无已发布版本时传 null。 */
            expectedLatestReleaseId?: string | null;
        };
        /** @description 账号的配额与用量；容量的单位都是字节 */
        Quota: {
            /** @description 账号的存储上限。 */
            storageLimitBytes: number;
            /** @description 已通过校验并被引用的文件占用。 */
            usedBytes: number;
            /** @description 进行中的上传预留的额度。 */
            reservedBytes: number;
            /** @description 还可以使用的额度：上限减去已用和预留。 */
            remainingBytes: number;
            /** @description 单个文件的上限。 */
            maxFileBytes: number;
            /** @description 单个版本的上限。 */
            maxReleaseBytes: number;
            /** @description 同时进行的上传任务数上限。 */
            maxConcurrentUploads: number;
            /** @description 当前进行中的上传任务数。 */
            activeUploads: number;
        };
        /** @description 需要写明理由的管理操作 */
        ReasonRequest: {
            /** @description 理由，记入审计记录。 */
            reason: string;
        };
        /** @description 版本详情：摘要加上模型卡、文件和清单 */
        ReleaseDetail: {
            /**
             * Format: uuid
             * @description 版本 ID。
             */
            id: string;
            /**
             * Format: uuid
             * @description 所属仓库的 ID。
             */
            repoId: string;
            /** @description 版本号；草稿可以暂时没有（null）。 */
            version: string | null;
            /** @description 版本状态。 */
            state: components["schemas"]["ReleaseState"];
            /** @description 许可证；草稿还没有选择时为 null。 */
            license: components["schemas"]["LicenseId"] | null;
            /** @description 文件总大小（字节）。 */
            totalSizeBytes: number;
            /** @description 文件数。 */
            fileCount: number;
            /** @description 是否是仓库的最新版本。 */
            isLatest: boolean;
            /**
             * Format: date-time
             * @description 创建时间。
             */
            createdAt: string;
            /**
             * Format: date-time
             * @description 最近修改时间。
             */
            updatedAt: string;
            /** @description 发布时间；草稿为 null。 */
            publishedAt: string | null;
            /** @description 版本戳：修改草稿时放进 If-Match。 */
            revision: number;
            /** @description 所属仓库。 */
            repo: {
                /**
                 * Format: uuid
                 * @description 仓库 ID。
                 */
                id: string;
                /** @description 发布者。 */
                owner: components["schemas"]["UserRef"];
                /** @description 展示用的仓库名。 */
                name: string;
                /** @description 网址里使用的规范名。 */
                slug: string;
                /** @description 一句话用途。 */
                summary: string;
                /** @description 任务标签。 */
                task: components["schemas"]["TaskId"];
                /** @description 仓库状态。 */
                state: components["schemas"]["RepoState"];
            };
            /** @description 许可证的名称：列表里的许可证给出标准名称，「其他许可证」给出发布者填写的名称；还没有选择时为 null。 */
            licenseName: string | null;
            /** @description 许可证全文的链接；没有时为 null。 */
            licenseUrl: string | null;
            /** @description 模型卡。 */
            card: components["schemas"]["ModelCard"];
            /** @description 文件及其检查状态。 */
            files: components["schemas"]["ReleaseFile"][];
            /** @description 已发布版本的固定清单；草稿为 null。 */
            manifest: components["schemas"]["Manifest"] | null;
            /** @description 已发布版本的永久链接（指向网页的版本页）；草稿为 null。 */
            permalink: string | null;
            /** @description 版本被撤下或下架时的记录；只对本人和管理员返回（其他人请求时会收到 410），否则为 null。 */
            removal: {
                /**
                 * @description 由谁执行：owner 发布者撤下；admin 管理员下架。
                 * @enum {string}
                 */
                by: "owner" | "admin";
                /**
                 * Format: date-time
                 * @description 时间。
                 */
                at: string;
                /** @description 理由；没有填写时为 null。 */
                reason: string | null;
            } | null;
            /** @description 当前访问者与这个版本的关系。 */
            viewer: {
                /** @description 是否可以修改：发布者本人，版本还是草稿，并且仓库没有被下架。 */
                canEdit: boolean;
            };
        };
        /** @description 版本里的一个文件及其检查状态 */
        ReleaseFile: {
            /**
             * Format: uuid
             * @description 文件 ID。
             */
            id: string;
            /** @description 仓库内的规范路径。 */
            path: string;
            /** @description 文件大小（字节）。 */
            sizeBytes: number;
            /** @description 服务端独立计算的 SHA-256（小写十六进制）；校验完成前为 null。 */
            sha256: string | null;
            /** @description 文件格式。 */
            format: components["schemas"]["FileFormat"];
            /** @description 检查状态。 */
            state: components["schemas"]["FileState"];
            /** @description 审核状态。 */
            moderation: components["schemas"]["ModerationState"];
            /** @description 没有通过校验的原因；没有失败时为 null。 */
            failure: components["schemas"]["FileFailure"] | null;
            /** @description 进行中的上传会话；只对本人返回，其余情况为 null。 */
            upload: {
                /**
                 * Format: uuid
                 * @description 上传会话 ID。
                 */
                id: string;
                /** @description 会话状态。 */
                status: components["schemas"]["UploadStatus"];
                /**
                 * Format: date-time
                 * @description 会话期限。
                 */
                expiresAt: string;
            } | null;
            /** @description 格式检查得到的摘要信息，例如 GGUF 的架构与量化方式；没有时为 null。 */
            details: {
                [key: string]: unknown;
            } | null;
            /**
             * Format: date-time
             * @description 加入这个版本的时间。
             */
            createdAt: string;
        };
        /** @description 一页版本 */
        ReleasePage: {
            /** @description 这一页的内容。 */
            items: components["schemas"]["ReleaseSummary"][];
            /** @description 下一页的游标；没有更多时为 null。 */
            nextCursor: string | null;
        };
        /**
         * @description 版本状态：draft 草稿，只有本人可见；published 已发布；removed 已被发布者撤下；taken_down 已被管理员下架。
         * @enum {string}
         */
        ReleaseState: "draft" | "published" | "removed" | "taken_down";
        /** @description 版本摘要：列表里的一项 */
        ReleaseSummary: {
            /**
             * Format: uuid
             * @description 版本 ID。
             */
            id: string;
            /**
             * Format: uuid
             * @description 所属仓库的 ID。
             */
            repoId: string;
            /** @description 版本号；草稿可以暂时没有（null）。 */
            version: string | null;
            /** @description 版本状态。 */
            state: components["schemas"]["ReleaseState"];
            /** @description 许可证；草稿还没有选择时为 null。 */
            license: components["schemas"]["LicenseId"] | null;
            /** @description 文件总大小（字节）。 */
            totalSizeBytes: number;
            /** @description 文件数。 */
            fileCount: number;
            /** @description 是否是仓库的最新版本。 */
            isLatest: boolean;
            /**
             * Format: date-time
             * @description 创建时间。
             */
            createdAt: string;
            /**
             * Format: date-time
             * @description 最近修改时间。
             */
            updatedAt: string;
            /** @description 发布时间；草稿为 null。 */
            publishedAt: string | null;
        };
        /** @description 仓库详情：摘要加上只在详情里给出的内容 */
        RepoDetail: {
            /**
             * Format: uuid
             * @description 仓库 ID。
             */
            id: string;
            /** @description 发布者。 */
            owner: components["schemas"]["UserRef"];
            /** @description 展示用的仓库名，保留大小写。 */
            name: string;
            /** @description 网址里使用的规范名，小写。 */
            slug: string;
            /** @description 一句话用途。 */
            summary: string;
            /** @description 任务标签。 */
            task: components["schemas"]["TaskId"];
            /**
             * @description 可见范围；目前只有 public。
             * @enum {string}
             */
            visibility: "public";
            /** @description 仓库状态。 */
            state: components["schemas"]["RepoState"];
            /** @description 是否已有公开版本；没有时只有本人可见（私有草稿）。 */
            published: boolean;
            /** @description 最新版本的许可证；尚未发布时为 null。 */
            license: components["schemas"]["LicenseId"] | null;
            /** @description 最新版本包含的权重格式。 */
            formats: components["schemas"]["WeightFormat"][];
            /** @description 最新版本的总大小（字节）。 */
            totalSizeBytes: number;
            /** @description 星标数。 */
            starCount: number;
            /** @description 下载次数。口径：成功签发的独立下载会话数。 */
            downloadCount: number;
            /** @description 最新版本的版本号；尚未发布时为 null。 */
            latestVersion: string | null;
            /** @description 最新版本的 ID；尚未发布时为 null。 */
            latestReleaseId: string | null;
            /**
             * Format: date-time
             * @description 创建时间。
             */
            createdAt: string;
            /**
             * Format: date-time
             * @description 最近一次发布的时间；尚未发布时为创建时间。
             */
            updatedAt: string;
            /** @description 版本戳：修改仓库时放进 If-Match。 */
            revision: number;
            /** @description 进行中的草稿的 ID；只对本人和管理员返回，没有草稿或无权查看时为 null。 */
            draftReleaseId: string | null;
            /** @description 仓库被下架时的处置记录；只对本人和管理员返回（其他人请求已下架的仓库会收到 410），未下架时为 null。 */
            moderation: {
                /**
                 * Format: date-time
                 * @description 下架时间。
                 */
                takenDownAt: string;
                /** @description 处置理由。 */
                reason: string;
            } | null;
            /** @description 当前访问者与这个仓库的关系。 */
            viewer: {
                /** @description 是否已点星；未登录为 false。 */
                starred: boolean;
                /** @description 是否是发布者本人。 */
                isOwner: boolean;
                /** @description 是否可以修改：发布者本人，并且仓库没有被下架。 */
                canEdit: boolean;
            };
        };
        /** @description 一页仓库 */
        RepoPage: {
            /** @description 这一页的内容。 */
            items: components["schemas"]["RepoSummary"][];
            /** @description 下一页的游标；没有更多时为 null。 */
            nextCursor: string | null;
        };
        /**
         * @description 仓库状态：active 正常；taken_down 已被管理员下架；deleted 已被发布者删除。
         * @enum {string}
         */
        RepoState: "active" | "taken_down" | "deleted";
        /** @description 仓库摘要：列表里的一项 */
        RepoSummary: {
            /**
             * Format: uuid
             * @description 仓库 ID。
             */
            id: string;
            /** @description 发布者。 */
            owner: components["schemas"]["UserRef"];
            /** @description 展示用的仓库名，保留大小写。 */
            name: string;
            /** @description 网址里使用的规范名，小写。 */
            slug: string;
            /** @description 一句话用途。 */
            summary: string;
            /** @description 任务标签。 */
            task: components["schemas"]["TaskId"];
            /**
             * @description 可见范围；目前只有 public。
             * @enum {string}
             */
            visibility: "public";
            /** @description 仓库状态。 */
            state: components["schemas"]["RepoState"];
            /** @description 是否已有公开版本；没有时只有本人可见（私有草稿）。 */
            published: boolean;
            /** @description 最新版本的许可证；尚未发布时为 null。 */
            license: components["schemas"]["LicenseId"] | null;
            /** @description 最新版本包含的权重格式。 */
            formats: components["schemas"]["WeightFormat"][];
            /** @description 最新版本的总大小（字节）。 */
            totalSizeBytes: number;
            /** @description 星标数。 */
            starCount: number;
            /** @description 下载次数。口径：成功签发的独立下载会话数。 */
            downloadCount: number;
            /** @description 最新版本的版本号；尚未发布时为 null。 */
            latestVersion: string | null;
            /** @description 最新版本的 ID；尚未发布时为 null。 */
            latestReleaseId: string | null;
            /**
             * Format: date-time
             * @description 创建时间。
             */
            createdAt: string;
            /**
             * Format: date-time
             * @description 最近一次发布的时间；尚未发布时为创建时间。
             */
            updatedAt: string;
        };
        /**
         * @description 处置动作：dismiss 不予处置；takedown_repo 下架整个仓库；takedown_release 下架这个版本；freeze_owner 冻结发布者。
         * @enum {string}
         */
        ReportAction: "dismiss" | "takedown_repo" | "takedown_release" | "freeze_owner";
        /**
         * @description 举报类别：copyright 侵犯版权或其他权利；license 许可证问题；malware 恶意或可疑文件；illegal 违法内容；privacy 泄露隐私；spam 垃圾或误导信息；other 其他。
         * @enum {string}
         */
        ReportCategory: "copyright" | "license" | "malware" | "illegal" | "privacy" | "spam" | "other";
        /** @description 处理一条举报 */
        ReportDecisionRequest: {
            /** @description 处置动作。 */
            action: components["schemas"]["ReportAction"];
            /** @description 处置理由：记入审计记录，举报人凭查询凭证可以看到。 */
            reason: string;
            /** @description 加急处置：跳过回收期，立即清除对象。清除后不能恢复。 */
            purge?: boolean;
        };
        /** @description 举报回执 */
        ReportReceipt: {
            /**
             * Format: uuid
             * @description 举报编号。
             */
            id: string;
            /** @description 处理状态。 */
            status: components["schemas"]["ReportStatusValue"];
            /** @description 查询处理进度的凭证，只在提交时返回一次。 */
            trackingCode: string;
            /**
             * Format: date-time
             * @description 提交时间。
             */
            createdAt: string;
        };
        /** @description 举报的处理进度 */
        ReportStatus: {
            /**
             * Format: uuid
             * @description 举报编号。
             */
            id: string;
            /** @description 处理状态。 */
            status: components["schemas"]["ReportStatusValue"];
            /** @description 类别。 */
            category: components["schemas"]["ReportCategory"];
            /**
             * Format: date-time
             * @description 提交时间。
             */
            createdAt: string;
            /** @description 处理时间；尚未处理时为 null。 */
            decidedAt: string | null;
            /** @description 处置动作；尚未处理时为 null。 */
            action: components["schemas"]["ReportAction"] | null;
            /** @description 处置理由；尚未处理时为 null。 */
            reason: string | null;
        };
        /**
         * @description 举报的处理状态：open 处理中；actioned 已处置；dismissed 不予处置。
         * @enum {string}
         */
        ReportStatusValue: "open" | "actioned" | "dismissed";
        /** @description 当前会话 */
        SessionInfo: {
            /**
             * @description 会话状态：anonymous 未登录；signup_pending 已通过登录方验证，还没有选定用户名；authenticated 已登录。
             * @enum {string}
             */
            state: "anonymous" | "signup_pending" | "authenticated";
            /** @description 已登录时是本人资料，否则为 null。 */
            user: components["schemas"]["Me"] | null;
            /** @description 首次登录、尚未选定用户名时给出建议值；其他状态为 null。 */
            signup: {
                /** @description 登录方的标识，例如 github。 */
                provider: string;
                /** @description 建议的用户名；推不出合适的名字时为空串。 */
                suggestedHandle: string;
                /** @description 登录方提供的显示名称。 */
                displayName: string;
            } | null;
        };
        /** @description 为若干分片申请上传地址 */
        SignPartsRequest: {
            /** @description 要签发上传地址的片号。 */
            partNumbers: number[];
        };
        /** @description 分片的上传地址 */
        SignPartsResponse: {
            /** @description 各片的上传地址。 */
            parts: components["schemas"]["SignedPart"][];
        };
        /** @description 一个分片的上传地址 */
        SignedPart: {
            /** @description 片号。 */
            partNumber: number;
            /** @description 短时有效，只能向这个对象、这次会话的这一片写入。请求时不要附带 Cookie。 */
            url: string;
            /**
             * @description 请求方法。
             * @constant
             */
            method: "PUT";
            /** @description 这一片必须恰好是这么多字节；长度已绑定在签名里。 */
            sizeBytes: number;
            /**
             * Format: date-time
             * @description 地址的过期时间。
             */
            expiresAt: string;
        };
        /** @description 完成注册 */
        SignupRequest: {
            /** @description 用户名：小写字母、数字和连字符，不能以连字符开头或结尾，连字符不能连续。选定后不能修改。 */
            handle: string;
            /** @description 显示名称；不填则用登录方提供的名称。 */
            displayName?: string;
            /**
             * @description 必须为 true：同意当前版本的服务条款与隐私说明。
             * @constant
             */
            acceptTerms: true;
        };
        /** @description 当前用户对仓库的星标状态与仓库星标总数 */
        StarState: {
            /** @description 当前用户是否已点星。 */
            starred: boolean;
            /** @description 仓库的星标总数。 */
            starCount: number;
        };
        /**
         * @description 小模型任务标签
         * @enum {string}
         */
        TaskId: "text-generation" | "chat" | "text-classification" | "information-extraction" | "summarization" | "translation" | "embedding" | "reranking" | "code" | "speech-recognition" | "text-to-speech" | "image-classification" | "object-detection" | "image-segmentation" | "ocr" | "vision-language" | "time-series" | "other";
        /** @description 修改个人资料；只带上要修改的字段 */
        UpdateProfileRequest: {
            /** @description 新的显示名称。 */
            displayName?: string;
            /** @description 新的个人简介。 */
            bio?: string;
        };
        /** @description 调整一个用户的配额；只带上要修改的项 */
        UpdateQuotaRequest: {
            /** @description 新的存储上限（字节）。 */
            storageLimitBytes?: number;
            /** @description 新的单文件上限（字节）。 */
            maxFileBytes?: number;
            /** @description 新的单版本上限（字节）。 */
            maxReleaseBytes?: number;
            /** @description 新的并发上传数上限。 */
            maxConcurrentUploads?: number;
            /** @description 调整理由，记入审计记录。 */
            reason: string;
        };
        /** @description 修改草稿；只带上要修改的字段 */
        UpdateReleaseRequest: {
            /** @description 版本号：字母、数字、点、下划线和连字符，首尾必须是字母或数字；传 null 清空。 */
            version?: string | null;
            /** @description 许可证；传 null 清空。 */
            license?: components["schemas"]["LicenseId"] | null;
            /** @description 许可证名称；选择「其他许可证」时必填。 */
            licenseName?: string | null;
            /** @description 许可证全文的链接，以 http:// 或 https:// 开头。 */
            licenseUrl?: string | null;
            /** @description 模型卡；带上时整份替换。 */
            card?: components["schemas"]["ModelCard"];
        };
        /** @description 修改仓库；只带上要修改的字段 */
        UpdateRepoRequest: {
            /** @description 新的一句话用途。 */
            summary?: string;
            /** @description 新的任务标签。 */
            task?: components["schemas"]["TaskId"];
        };
        /** @description 一个文件的上传会话 */
        UploadSession: {
            /**
             * Format: uuid
             * @description 上传会话 ID。
             */
            id: string;
            /**
             * Format: uuid
             * @description 所属草稿的 ID。
             */
            releaseId: string;
            /**
             * Format: uuid
             * @description 对应的文件 ID。
             */
            fileId: string;
            /** @description 文件在仓库内的规范路径。 */
            path: string;
            /** @description 文件大小（字节）。 */
            sizeBytes: number;
            /** @description 固定分片大小（字节）；末片可以更小。 */
            partSizeBytes: number;
            /** @description 分片总数。 */
            partCount: number;
            /** @description 会话状态。 */
            status: components["schemas"]["UploadStatus"];
            /**
             * Format: date-time
             * @description 会话期限。继续签发分片会顺延，超过期限后由后台中止并释放配额。
             */
            expiresAt: string;
            /** @description 创建会话时声明的整文件 SHA-256（没有声明时为 null）。续传时客户端用它确认重新选择的是同一个文件，不必等到合并后才发现内容不同。 */
            declaredSha256: string | null;
            /** @description 对象存储上已经存在的分片（以存储侧为准）；只在上传中返回。 */
            uploadedParts: components["schemas"]["UploadedPart"][];
            /** @description 已传分片一页放不下时的下一页游标；没有更多时为 null。 */
            nextPartsCursor: string | null;
            /** @description 失败的原因；没有失败时为 null。 */
            failure: components["schemas"]["FileFailure"] | null;
        };
        /**
         * @description 上传会话的状态：uploading 正在传分片；completing 正在合并分片；verifying 等待或正在校验；verified 校验通过；failed 校验未通过；aborted 已中止；expired 超过期限被清理。
         * @enum {string}
         */
        UploadStatus: "uploading" | "completing" | "verifying" | "verified" | "failed" | "aborted" | "expired";
        /** @description 对象存储上已经存在的一个分片 */
        UploadedPart: {
            /** @description 片号，从 1 开始。 */
            partNumber: number;
            /** @description 对象存储为这一片返回的 ETag。 */
            etag: string;
            /** @description 这一片的字节数。 */
            sizeBytes: number;
        };
        /** @description 公开的个人主页信息 */
        UserProfile: {
            /**
             * Format: uuid
             * @description 用户 ID。
             */
            id: string;
            /** @description 用户名。 */
            handle: string;
            /** @description 显示名称。 */
            displayName: string;
            /** @description 个人简介。 */
            bio: string;
            /**
             * Format: date-time
             * @description 注册时间。
             */
            createdAt: string;
            /** @description 已有公开版本的仓库数。 */
            publicRepoCount: number;
        };
        /** @description 对一个用户的引用 */
        UserRef: {
            /**
             * Format: uuid
             * @description 用户 ID。
             */
            id: string;
            /** @description 用户名：网址里使用，只有小写字母、数字和连字符。 */
            handle: string;
            /** @description 显示名称。 */
            displayName: string;
        };
        /**
         * @description 角色：user 普通用户；admin 管理员。
         * @enum {string}
         */
        UserRole: "user" | "admin";
        /**
         * @description 权重格式
         * @enum {string}
         */
        WeightFormat: "gguf" | "safetensors" | "onnx" | "tflite";
    };
    responses: never;
    parameters: {
        /** @description 客户端生成的唯一键（建议 UUID）。相同的键重试得到相同的结果；同一个键配不同的请求内容返回 422。 */
        IdempotencyKey: string;
        /** @description 资源当前的版本戳（响应里的 revision）。与服务端不一致返回 409。 */
        IfMatch: string;
    };
    requestBodies: never;
    headers: {
        /** @description 本次请求的唯一标识，排查问题时提供。 */
        RequestId: string;
    };
    pathItems: never;
}
export type $defs = Record<string, never>;
export interface operations {
    getMeta: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description 成功 */
            200: {
                headers: {
                    "X-Request-Id": components["headers"]["RequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Meta"];
                };
            };
            /** @description 被限流；Retry-After 给出建议的重试等待时间 */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 服务内部错误 */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 服务暂不可用 */
            503: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    startLogin: {
        parameters: {
            query?: {
                /** @description 登录完成后回到的站内路径。 */
                returnTo?: string;
            };
            header?: never;
            path: {
                /** @description 登录方的标识，取自运行配置里的 authProviders。 */
                provider: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description 跳转 */
            302: {
                headers: {
                    Location?: string;
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description 不存在或不可见 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 内容无效 */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 服务内部错误 */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 服务暂不可用 */
            503: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    authCallback: {
        parameters: {
            query?: {
                /** @description 登录方给出的授权码。 */
                code?: string;
                /** @description 发起登录时生成的随机值，原样带回。 */
                state?: string;
                /** @description 登录方给出的错误代码。 */
                error?: string;
                /** @description 登录方给出的错误说明。 */
                error_description?: string;
            };
            header?: never;
            path: {
                /** @description 登录方的标识，取自运行配置里的 authProviders。 */
                provider: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description 跳转 */
            302: {
                headers: {
                    Location?: string;
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description 不存在或不可见 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 内容无效 */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 服务内部错误 */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 服务暂不可用 */
            503: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    getSession: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description 成功 */
            200: {
                headers: {
                    "X-Request-Id": components["headers"]["RequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["SessionInfo"];
                };
            };
            /** @description 被限流；Retry-After 给出建议的重试等待时间 */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 服务内部错误 */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 服务暂不可用 */
            503: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    signup: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["SignupRequest"];
            };
        };
        responses: {
            /** @description 成功 */
            201: {
                headers: {
                    "X-Request-Id": components["headers"]["RequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Me"];
                };
            };
            /** @description 请求格式错误 */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 需要登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 无权执行 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 并发冲突或状态不允许 */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 内容无效 */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 被限流；Retry-After 给出建议的重试等待时间 */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 服务内部错误 */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 服务暂不可用 */
            503: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    logout: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description 成功，无返回内容 */
            204: {
                headers: {
                    "X-Request-Id": components["headers"]["RequestId"];
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description 无权执行 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 被限流；Retry-After 给出建议的重试等待时间 */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 服务内部错误 */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 服务暂不可用 */
            503: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    getMe: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description 成功 */
            200: {
                headers: {
                    "X-Request-Id": components["headers"]["RequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Me"];
                };
            };
            /** @description 需要登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 无权执行 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 被限流；Retry-After 给出建议的重试等待时间 */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 服务内部错误 */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 服务暂不可用 */
            503: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    updateMe: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["UpdateProfileRequest"];
            };
        };
        responses: {
            /** @description 成功 */
            200: {
                headers: {
                    "X-Request-Id": components["headers"]["RequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Me"];
                };
            };
            /** @description 请求格式错误 */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 需要登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 无权执行 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 内容无效 */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 被限流；Retry-After 给出建议的重试等待时间 */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 服务内部错误 */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 服务暂不可用 */
            503: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    deleteMe: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["DeleteAccountRequest"];
            };
        };
        responses: {
            /** @description 成功，无返回内容 */
            204: {
                headers: {
                    "X-Request-Id": components["headers"]["RequestId"];
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description 请求格式错误 */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 需要登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 无权执行 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 内容无效 */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 被限流；Retry-After 给出建议的重试等待时间 */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 服务内部错误 */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 服务暂不可用 */
            503: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    listMyRepos: {
        parameters: {
            query?: {
                /** @description 上一页返回的 nextCursor，原样传回；不传则从第一页开始。 */
                cursor?: string;
                /** @description 每页条数。 */
                limit?: number;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description 成功 */
            200: {
                headers: {
                    "X-Request-Id": components["headers"]["RequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["RepoPage"];
                };
            };
            /** @description 需要登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 无权执行 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 内容无效 */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 被限流；Retry-After 给出建议的重试等待时间 */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 服务内部错误 */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 服务暂不可用 */
            503: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    listMyStars: {
        parameters: {
            query?: {
                /** @description 上一页返回的 nextCursor，原样传回；不传则从第一页开始。 */
                cursor?: string;
                /** @description 每页条数。 */
                limit?: number;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description 成功 */
            200: {
                headers: {
                    "X-Request-Id": components["headers"]["RequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["RepoPage"];
                };
            };
            /** @description 需要登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 无权执行 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 内容无效 */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 被限流；Retry-After 给出建议的重试等待时间 */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 服务内部错误 */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 服务暂不可用 */
            503: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    getUser: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /** @description 用户名。 */
                handle: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description 成功 */
            200: {
                headers: {
                    "X-Request-Id": components["headers"]["RequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["UserProfile"];
                };
            };
            /** @description 不存在或不可见 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 被限流；Retry-After 给出建议的重试等待时间 */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 服务内部错误 */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 服务暂不可用 */
            503: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    listRepos: {
        parameters: {
            query?: {
                /** @description 搜索词：匹配用户名、仓库名和用途。多个词用空格分隔，需全部命中。 */
                q?: string;
                /** @description 只看这个任务标签。 */
                task?: components["schemas"]["TaskId"];
                /** @description 只看包含这种权重格式的。 */
                format?: components["schemas"]["WeightFormat"];
                /** @description 只看使用这个许可证的。 */
                license?: components["schemas"]["LicenseId"];
                /** @description 只看某个用户名下的公开仓库。 */
                owner?: string;
                /** @description 排序：updated 最近发布的在前；stars 星标多的在前。 */
                sort?: "updated" | "stars";
                /** @description 上一页返回的 nextCursor，原样传回；不传则从第一页开始。 */
                cursor?: string;
                /** @description 每页条数。 */
                limit?: number;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description 成功 */
            200: {
                headers: {
                    "X-Request-Id": components["headers"]["RequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["RepoPage"];
                };
            };
            /** @description 内容无效 */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 被限流；Retry-After 给出建议的重试等待时间 */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 服务内部错误 */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 服务暂不可用 */
            503: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    createRepo: {
        parameters: {
            query?: never;
            header?: {
                /** @description 客户端生成的唯一键（建议 UUID）。相同的键重试得到相同的结果；同一个键配不同的请求内容返回 422。 */
                "Idempotency-Key"?: components["parameters"]["IdempotencyKey"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["CreateRepoRequest"];
            };
        };
        responses: {
            /** @description 成功 */
            201: {
                headers: {
                    "X-Request-Id": components["headers"]["RequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["RepoDetail"];
                };
            };
            /** @description 请求格式错误 */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 需要登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 无权执行 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 并发冲突或状态不允许 */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 超出限额 */
            413: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 内容无效 */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 被限流；Retry-After 给出建议的重试等待时间 */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 服务内部错误 */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 服务暂不可用 */
            503: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    getRepo: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /** @description 发布者的用户名。 */
                owner: string;
                /** @description 仓库的规范名（网址里的名字，不区分大小写）。 */
                slug: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description 成功 */
            200: {
                headers: {
                    "X-Request-Id": components["headers"]["RequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["RepoDetail"];
                };
            };
            /** @description 不存在或不可见 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 已下架或已撤下 */
            410: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 被限流；Retry-After 给出建议的重试等待时间 */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 服务内部错误 */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 服务暂不可用 */
            503: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    deleteRepo: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /** @description 仓库 ID。 */
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description 成功，无返回内容 */
            204: {
                headers: {
                    "X-Request-Id": components["headers"]["RequestId"];
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description 需要登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 无权执行 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 不存在或不可见 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 被限流；Retry-After 给出建议的重试等待时间 */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 服务内部错误 */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 服务暂不可用 */
            503: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    updateRepo: {
        parameters: {
            query?: never;
            header: {
                /** @description 资源当前的版本戳（响应里的 revision）。与服务端不一致返回 409。 */
                "If-Match": components["parameters"]["IfMatch"];
            };
            path: {
                /** @description 仓库 ID。 */
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["UpdateRepoRequest"];
            };
        };
        responses: {
            /** @description 成功 */
            200: {
                headers: {
                    "X-Request-Id": components["headers"]["RequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["RepoDetail"];
                };
            };
            /** @description 请求格式错误 */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 需要登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 无权执行 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 不存在或不可见 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 并发冲突或状态不允许 */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 内容无效 */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 被限流；Retry-After 给出建议的重试等待时间 */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 服务内部错误 */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 服务暂不可用 */
            503: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    starRepo: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /** @description 仓库 ID。 */
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description 成功 */
            200: {
                headers: {
                    "X-Request-Id": components["headers"]["RequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["StarState"];
                };
            };
            /** @description 需要登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 无权执行 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 不存在或不可见 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 已下架或已撤下 */
            410: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 被限流；Retry-After 给出建议的重试等待时间 */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 服务内部错误 */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 服务暂不可用 */
            503: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    unstarRepo: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /** @description 仓库 ID。 */
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description 成功 */
            200: {
                headers: {
                    "X-Request-Id": components["headers"]["RequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["StarState"];
                };
            };
            /** @description 需要登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 无权执行 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 不存在或不可见 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 已下架或已撤下 */
            410: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 被限流；Retry-After 给出建议的重试等待时间 */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 服务内部错误 */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 服务暂不可用 */
            503: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    listReleases: {
        parameters: {
            query?: {
                /** @description 上一页返回的 nextCursor，原样传回；不传则从第一页开始。 */
                cursor?: string;
                /** @description 每页条数。 */
                limit?: number;
            };
            header?: never;
            path: {
                /** @description 发布者的用户名。 */
                owner: string;
                /** @description 仓库的规范名（网址里的名字，不区分大小写）。 */
                slug: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description 成功 */
            200: {
                headers: {
                    "X-Request-Id": components["headers"]["RequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ReleasePage"];
                };
            };
            /** @description 不存在或不可见 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 已下架或已撤下 */
            410: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 内容无效 */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 被限流；Retry-After 给出建议的重试等待时间 */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 服务内部错误 */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 服务暂不可用 */
            503: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    getReleaseByVersion: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /** @description 发布者的用户名。 */
                owner: string;
                /** @description 仓库的规范名（网址里的名字，不区分大小写）。 */
                slug: string;
                /** @description 版本号。 */
                version: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description 成功 */
            200: {
                headers: {
                    "X-Request-Id": components["headers"]["RequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ReleaseDetail"];
                };
            };
            /** @description 不存在或不可见 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 已下架或已撤下 */
            410: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 被限流；Retry-After 给出建议的重试等待时间 */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 服务内部错误 */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 服务暂不可用 */
            503: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    createRelease: {
        parameters: {
            query?: never;
            header?: {
                /** @description 客户端生成的唯一键（建议 UUID）。相同的键重试得到相同的结果；同一个键配不同的请求内容返回 422。 */
                "Idempotency-Key"?: components["parameters"]["IdempotencyKey"];
            };
            path: {
                /** @description 仓库 ID。 */
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["CreateReleaseRequest"];
            };
        };
        responses: {
            /** @description 成功 */
            201: {
                headers: {
                    "X-Request-Id": components["headers"]["RequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ReleaseDetail"];
                };
            };
            /** @description 请求格式错误 */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 需要登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 无权执行 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 不存在或不可见 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 并发冲突或状态不允许 */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 内容无效 */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 被限流；Retry-After 给出建议的重试等待时间 */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 服务内部错误 */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 服务暂不可用 */
            503: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    getRelease: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /** @description 版本 ID。 */
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description 成功 */
            200: {
                headers: {
                    "X-Request-Id": components["headers"]["RequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ReleaseDetail"];
                };
            };
            /** @description 不存在或不可见 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 已下架或已撤下 */
            410: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 被限流；Retry-After 给出建议的重试等待时间 */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 服务内部错误 */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 服务暂不可用 */
            503: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    deleteRelease: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /** @description 版本 ID。 */
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description 成功，无返回内容 */
            204: {
                headers: {
                    "X-Request-Id": components["headers"]["RequestId"];
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description 需要登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 无权执行 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 不存在或不可见 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 被限流；Retry-After 给出建议的重试等待时间 */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 服务内部错误 */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 服务暂不可用 */
            503: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    updateRelease: {
        parameters: {
            query?: never;
            header: {
                /** @description 资源当前的版本戳（响应里的 revision）。与服务端不一致返回 409。 */
                "If-Match": components["parameters"]["IfMatch"];
            };
            path: {
                /** @description 版本 ID。 */
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["UpdateReleaseRequest"];
            };
        };
        responses: {
            /** @description 成功 */
            200: {
                headers: {
                    "X-Request-Id": components["headers"]["RequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ReleaseDetail"];
                };
            };
            /** @description 请求格式错误 */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 需要登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 无权执行 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 不存在或不可见 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 并发冲突或状态不允许 */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 内容无效 */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 被限流；Retry-After 给出建议的重试等待时间 */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 服务内部错误 */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 服务暂不可用 */
            503: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    getManifest: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /** @description 版本 ID。 */
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description 成功 */
            200: {
                headers: {
                    "X-Request-Id": components["headers"]["RequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Manifest"];
                };
            };
            /** @description 不存在或不可见 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 已下架或已撤下 */
            410: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 被限流；Retry-After 给出建议的重试等待时间 */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 服务内部错误 */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 服务暂不可用 */
            503: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    publishRelease: {
        parameters: {
            query?: never;
            header?: {
                /** @description 客户端生成的唯一键（建议 UUID）。相同的键重试得到相同的结果；同一个键配不同的请求内容返回 422。 */
                "Idempotency-Key"?: components["parameters"]["IdempotencyKey"];
            };
            path: {
                /** @description 版本 ID。 */
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["PublishRequest"];
            };
        };
        responses: {
            /** @description 成功 */
            200: {
                headers: {
                    "X-Request-Id": components["headers"]["RequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ReleaseDetail"];
                };
            };
            /** @description 请求格式错误 */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 需要登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 无权执行 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 不存在或不可见 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 并发冲突或状态不允许 */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 超出限额 */
            413: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 内容无效 */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 被限流；Retry-After 给出建议的重试等待时间 */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 服务内部错误 */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 服务暂不可用 */
            503: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    deleteReleaseFile: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /** @description 版本 ID。 */
                id: string;
                /** @description 文件 ID。 */
                fileId: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description 成功，无返回内容 */
            204: {
                headers: {
                    "X-Request-Id": components["headers"]["RequestId"];
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description 需要登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 无权执行 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 不存在或不可见 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 并发冲突或状态不允许 */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 被限流；Retry-After 给出建议的重试等待时间 */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 服务内部错误 */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 服务暂不可用 */
            503: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    createUpload: {
        parameters: {
            query?: never;
            header?: {
                /** @description 客户端生成的唯一键（建议 UUID）。相同的键重试得到相同的结果；同一个键配不同的请求内容返回 422。 */
                "Idempotency-Key"?: components["parameters"]["IdempotencyKey"];
            };
            path: {
                /** @description 版本 ID。 */
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["CreateUploadRequest"];
            };
        };
        responses: {
            /** @description 成功 */
            200: {
                headers: {
                    "X-Request-Id": components["headers"]["RequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["CreateUploadResponse"];
                };
            };
            /** @description 成功 */
            201: {
                headers: {
                    "X-Request-Id": components["headers"]["RequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["CreateUploadResponse"];
                };
            };
            /** @description 请求格式错误 */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 需要登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 无权执行 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 不存在或不可见 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 并发冲突或状态不允许 */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 超出限额 */
            413: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 内容无效 */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 被限流；Retry-After 给出建议的重试等待时间 */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 服务内部错误 */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 服务暂不可用 */
            503: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    getUpload: {
        parameters: {
            query?: {
                /** @description 上一页返回的 nextPartsCursor。 */
                partsCursor?: string;
                /** @description 一次最多返回多少个已传分片。 */
                partsLimit?: number;
            };
            header?: never;
            path: {
                /** @description 上传会话 ID。 */
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description 成功 */
            200: {
                headers: {
                    "X-Request-Id": components["headers"]["RequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["UploadSession"];
                };
            };
            /** @description 需要登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 无权执行 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 不存在或不可见 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 内容无效 */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 被限流；Retry-After 给出建议的重试等待时间 */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 服务内部错误 */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 服务暂不可用 */
            503: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    abortUpload: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /** @description 上传会话 ID。 */
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description 成功，无返回内容 */
            204: {
                headers: {
                    "X-Request-Id": components["headers"]["RequestId"];
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description 需要登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 无权执行 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 不存在或不可见 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 并发冲突或状态不允许 */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 被限流；Retry-After 给出建议的重试等待时间 */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 服务内部错误 */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 服务暂不可用 */
            503: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    signUploadParts: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /** @description 上传会话 ID。 */
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["SignPartsRequest"];
            };
        };
        responses: {
            /** @description 成功 */
            200: {
                headers: {
                    "X-Request-Id": components["headers"]["RequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["SignPartsResponse"];
                };
            };
            /** @description 请求格式错误 */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 需要登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 无权执行 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 不存在或不可见 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 并发冲突或状态不允许 */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 内容无效 */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 被限流；Retry-After 给出建议的重试等待时间 */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 服务内部错误 */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 服务暂不可用 */
            503: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    completeUpload: {
        parameters: {
            query?: never;
            header?: {
                /** @description 客户端生成的唯一键（建议 UUID）。相同的键重试得到相同的结果；同一个键配不同的请求内容返回 422。 */
                "Idempotency-Key"?: components["parameters"]["IdempotencyKey"];
            };
            path: {
                /** @description 上传会话 ID。 */
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["CompleteUploadRequest"];
            };
        };
        responses: {
            /** @description 成功 */
            202: {
                headers: {
                    "X-Request-Id": components["headers"]["RequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["UploadSession"];
                };
            };
            /** @description 请求格式错误 */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 需要登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 无权执行 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 不存在或不可见 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 并发冲突或状态不允许 */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 内容无效 */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 被限流；Retry-After 给出建议的重试等待时间 */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 服务内部错误 */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 服务暂不可用 */
            503: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    createDownloadGrant: {
        parameters: {
            query?: {
                /** @description 续传或重取失效签名时带上之前的下载会话，不重复计数。 */
                session?: string;
            };
            header?: never;
            path: {
                /** @description 版本 ID。 */
                id: string;
                /** @description 文件 ID。 */
                fileId: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description 成功 */
            200: {
                headers: {
                    "X-Request-Id": components["headers"]["RequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["DownloadGrant"];
                };
            };
            /** @description 不存在或不可见 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 并发冲突或状态不允许 */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 已下架或已撤下 */
            410: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 内容无效 */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 被限流；Retry-After 给出建议的重试等待时间 */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 服务内部错误 */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 服务暂不可用 */
            503: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    downloadFile: {
        parameters: {
            query?: {
                /** @description 续传或重取失效签名时带上之前的下载会话，不重复计数。 */
                session?: string;
            };
            header?: never;
            path: {
                /** @description 版本 ID。 */
                id: string;
                /** @description 文件 ID。 */
                fileId: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description 跳转 */
            302: {
                headers: {
                    Location?: string;
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description 不存在或不可见 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 并发冲突或状态不允许 */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 已下架或已撤下 */
            410: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 内容无效 */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 被限流；Retry-After 给出建议的重试等待时间 */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 服务内部错误 */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 服务暂不可用 */
            503: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    completeDownload: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /** @description 下载会话的 ID。 */
                sessionId: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description 成功，无返回内容 */
            204: {
                headers: {
                    "X-Request-Id": components["headers"]["RequestId"];
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description 无权执行 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 不存在或不可见 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 被限流；Retry-After 给出建议的重试等待时间 */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 服务内部错误 */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 服务暂不可用 */
            503: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    createReport: {
        parameters: {
            query?: never;
            header?: {
                /** @description 客户端生成的唯一键（建议 UUID）。相同的键重试得到相同的结果；同一个键配不同的请求内容返回 422。 */
                "Idempotency-Key"?: components["parameters"]["IdempotencyKey"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["CreateReportRequest"];
            };
        };
        responses: {
            /** @description 成功 */
            201: {
                headers: {
                    "X-Request-Id": components["headers"]["RequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ReportReceipt"];
                };
            };
            /** @description 请求格式错误 */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 无权执行 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 不存在或不可见 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 已下架或已撤下 */
            410: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 内容无效 */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 被限流；Retry-After 给出建议的重试等待时间 */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 服务内部错误 */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 服务暂不可用 */
            503: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    getReportStatus: {
        parameters: {
            query: {
                /** @description 提交举报时得到的查询凭证（trackingCode）。 */
                code: string;
            };
            header?: never;
            path: {
                /** @description 举报编号。 */
                id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description 成功 */
            200: {
                headers: {
                    "X-Request-Id": components["headers"]["RequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ReportStatus"];
                };
            };
            /** @description 不存在或不可见 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 内容无效 */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 被限流；Retry-After 给出建议的重试等待时间 */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 服务内部错误 */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 服务暂不可用 */
            503: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    adminListReports: {
        parameters: {
            query?: {
                /** @description 只看这个处理状态的。 */
                status?: components["schemas"]["ReportStatusValue"];
                /** @description 上一页返回的 nextCursor，原样传回；不传则从第一页开始。 */
                cursor?: string;
                /** @description 每页条数。 */
                limit?: number;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description 成功 */
            200: {
                headers: {
                    "X-Request-Id": components["headers"]["RequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AdminReportPage"];
                };
            };
            /** @description 需要登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 无权执行 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 内容无效 */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 被限流；Retry-After 给出建议的重试等待时间 */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 服务内部错误 */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 服务暂不可用 */
            503: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    adminDecideReport: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /** @description 举报编号。 */
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["ReportDecisionRequest"];
            };
        };
        responses: {
            /** @description 成功 */
            200: {
                headers: {
                    "X-Request-Id": components["headers"]["RequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AdminReport"];
                };
            };
            /** @description 请求格式错误 */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 需要登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 无权执行 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 不存在或不可见 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 并发冲突或状态不允许 */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 内容无效 */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 被限流；Retry-After 给出建议的重试等待时间 */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 服务内部错误 */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 服务暂不可用 */
            503: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    adminListRepos: {
        parameters: {
            query?: {
                /** @description 只看这个状态的。 */
                state?: components["schemas"]["RepoState"];
                /** @description 搜索词。 */
                q?: string;
                /** @description 上一页返回的 nextCursor，原样传回；不传则从第一页开始。 */
                cursor?: string;
                /** @description 每页条数。 */
                limit?: number;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description 成功 */
            200: {
                headers: {
                    "X-Request-Id": components["headers"]["RequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["RepoPage"];
                };
            };
            /** @description 需要登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 无权执行 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 内容无效 */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 被限流；Retry-After 给出建议的重试等待时间 */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 服务内部错误 */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 服务暂不可用 */
            503: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    adminTakedownRepo: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /** @description 仓库 ID。 */
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["ModerationRequest"];
            };
        };
        responses: {
            /** @description 成功 */
            200: {
                headers: {
                    "X-Request-Id": components["headers"]["RequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["RepoDetail"];
                };
            };
            /** @description 请求格式错误 */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 需要登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 无权执行 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 不存在或不可见 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 并发冲突或状态不允许 */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 内容无效 */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 被限流；Retry-After 给出建议的重试等待时间 */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 服务内部错误 */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 服务暂不可用 */
            503: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    adminRestoreRepo: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /** @description 仓库 ID。 */
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["ReasonRequest"];
            };
        };
        responses: {
            /** @description 成功 */
            200: {
                headers: {
                    "X-Request-Id": components["headers"]["RequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["RepoDetail"];
                };
            };
            /** @description 请求格式错误 */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 需要登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 无权执行 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 不存在或不可见 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 并发冲突或状态不允许 */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 内容无效 */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 被限流；Retry-After 给出建议的重试等待时间 */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 服务内部错误 */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 服务暂不可用 */
            503: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    adminTakedownRelease: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /** @description 版本 ID。 */
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["ModerationRequest"];
            };
        };
        responses: {
            /** @description 成功 */
            200: {
                headers: {
                    "X-Request-Id": components["headers"]["RequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ReleaseSummary"];
                };
            };
            /** @description 请求格式错误 */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 需要登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 无权执行 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 不存在或不可见 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 并发冲突或状态不允许 */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 内容无效 */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 被限流；Retry-After 给出建议的重试等待时间 */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 服务内部错误 */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 服务暂不可用 */
            503: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    adminRestoreRelease: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /** @description 版本 ID。 */
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["ReasonRequest"];
            };
        };
        responses: {
            /** @description 成功 */
            200: {
                headers: {
                    "X-Request-Id": components["headers"]["RequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ReleaseSummary"];
                };
            };
            /** @description 请求格式错误 */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 需要登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 无权执行 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 不存在或不可见 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 并发冲突或状态不允许 */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 内容无效 */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 被限流；Retry-After 给出建议的重试等待时间 */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 服务内部错误 */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 服务暂不可用 */
            503: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    adminListUsers: {
        parameters: {
            query?: {
                /** @description 搜索词。 */
                q?: string;
                /** @description 上一页返回的 nextCursor，原样传回；不传则从第一页开始。 */
                cursor?: string;
                /** @description 每页条数。 */
                limit?: number;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description 成功 */
            200: {
                headers: {
                    "X-Request-Id": components["headers"]["RequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AdminUserPage"];
                };
            };
            /** @description 需要登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 无权执行 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 内容无效 */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 被限流；Retry-After 给出建议的重试等待时间 */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 服务内部错误 */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 服务暂不可用 */
            503: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    adminFreezeUser: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /** @description 用户 ID。 */
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["ReasonRequest"];
            };
        };
        responses: {
            /** @description 成功 */
            200: {
                headers: {
                    "X-Request-Id": components["headers"]["RequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AdminUser"];
                };
            };
            /** @description 请求格式错误 */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 需要登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 无权执行 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 不存在或不可见 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 并发冲突或状态不允许 */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 内容无效 */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 被限流；Retry-After 给出建议的重试等待时间 */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 服务内部错误 */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 服务暂不可用 */
            503: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    adminUnfreezeUser: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /** @description 用户 ID。 */
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["ReasonRequest"];
            };
        };
        responses: {
            /** @description 成功 */
            200: {
                headers: {
                    "X-Request-Id": components["headers"]["RequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AdminUser"];
                };
            };
            /** @description 请求格式错误 */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 需要登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 无权执行 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 不存在或不可见 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 并发冲突或状态不允许 */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 内容无效 */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 被限流；Retry-After 给出建议的重试等待时间 */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 服务内部错误 */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 服务暂不可用 */
            503: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    adminUpdateQuota: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /** @description 用户 ID。 */
                id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["UpdateQuotaRequest"];
            };
        };
        responses: {
            /** @description 成功 */
            200: {
                headers: {
                    "X-Request-Id": components["headers"]["RequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AdminUser"];
                };
            };
            /** @description 请求格式错误 */
            400: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 需要登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 无权执行 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 不存在或不可见 */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 内容无效 */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 被限流；Retry-After 给出建议的重试等待时间 */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 服务内部错误 */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 服务暂不可用 */
            503: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    adminListAudit: {
        parameters: {
            query?: {
                /** @description 只看这类对象的记录。 */
                objectType?: string;
                /** @description 只看这个对象的记录。 */
                objectId?: string;
                /** @description 只看这个动作的记录。 */
                action?: string;
                /** @description 上一页返回的 nextCursor，原样传回；不传则从第一页开始。 */
                cursor?: string;
                /** @description 每页条数。 */
                limit?: number;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description 成功 */
            200: {
                headers: {
                    "X-Request-Id": components["headers"]["RequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AuditPage"];
                };
            };
            /** @description 需要登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 无权执行 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 内容无效 */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 被限流；Retry-After 给出建议的重试等待时间 */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 服务内部错误 */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 服务暂不可用 */
            503: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
    adminGetStats: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description 成功 */
            200: {
                headers: {
                    "X-Request-Id": components["headers"]["RequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["OpsStats"];
                };
            };
            /** @description 需要登录 */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 无权执行 */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 被限流；Retry-After 给出建议的重试等待时间 */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 服务内部错误 */
            500: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
            /** @description 服务暂不可用 */
            503: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Error"];
                };
            };
        };
    };
}
