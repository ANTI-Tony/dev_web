/**
 * HTTP/JSON 契约里的数据结构。
 *
 * 这里是唯一的来源：API 用它校验请求并（在测试里）校验响应，
 * OpenAPI 文档和网页使用的类型都由它生成（见 scripts/generate.ts）。
 * 带 `.meta({ id })` 的结构会成为 OpenAPI 里的具名组件。
 *
 * 字段的说明写在 `.describe()` 里而不是注释里：它们会进入 OpenAPI 文档，
 * 网页上的接口文档（/docs/api）也是照着这份文档排出来的。
 */
import { z } from 'zod';
import {
  FILE_FORMATS,
  LICENSE_IDS,
  MAX_PARTS_PER_SIGN_REQUEST,
  MULTIPART_LIMITS,
  TASK_IDS,
  WEIGHT_FORMATS,
} from './constants';

const uuid = () => z.uuid();
const timestamp = () => z.iso.datetime();
const byteCount = () => z.int().min(0);
const count = () => z.int().min(0);
const sha256Hex = () => z.string().regex(/^[0-9a-f]{64}$/);
const cursor = () =>
  z.string().min(1).max(512).describe('上一页返回的 nextCursor，原样传回；不传则从第一页开始。');
const pageLimit = () => z.coerce.number().int().min(1).max(50).default(20).describe('每页条数。');

const isHttpUrl = (value: string): boolean => {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:';
  } catch {
    return false;
  }
};

export function page<T extends z.ZodType>(item: T) {
  return z.object({
    items: z.array(item).describe('这一页的内容。'),
    nextCursor: z.string().nullable().describe('下一页的游标；没有更多时为 null。'),
  });
}

// ---------------------------------------------------------------------------
// 枚举
// ---------------------------------------------------------------------------

export const TaskId = z.enum(TASK_IDS).meta({ id: 'TaskId', description: '小模型任务标签' });
export const WeightFormat = z.enum(WEIGHT_FORMATS).meta({ id: 'WeightFormat', description: '权重格式' });
export const FileFormat = z.enum(FILE_FORMATS).meta({ id: 'FileFormat', description: '文件格式' });
export const LicenseId = z.enum(LICENSE_IDS).meta({ id: 'LicenseId', description: '许可证标识' });

export const RepoState = z.enum(['active', 'taken_down', 'deleted']).meta({
  id: 'RepoState',
  description: '仓库状态：active 正常；taken_down 已被管理员下架；deleted 已被发布者删除。',
});
export const ReleaseState = z.enum(['draft', 'published', 'removed', 'taken_down']).meta({
  id: 'ReleaseState',
  description:
    '版本状态：draft 草稿，只有本人可见；published 已发布；removed 已被发布者撤下；taken_down 已被管理员下架。',
});
export const FileState = z.enum(['uploading', 'verifying', 'ready', 'failed', 'quarantined']).meta({
  id: 'FileState',
  description:
    '文件检查状态：uploading 上传中；verifying 已传完，等待服务端校验；ready 校验通过；failed 内容破损或与声明不符；quarantined 内容可疑，已被隔离。',
});
export const ModerationState = z.enum(['pending', 'approved', 'quarantined']).meta({
  id: 'ModerationState',
  description: '内容审核状态：pending 还没有检查完；approved 检查通过；quarantined 已被隔离。',
});
export const UploadStatus = z
  .enum(['uploading', 'completing', 'verifying', 'verified', 'failed', 'aborted', 'expired'])
  .meta({
    id: 'UploadStatus',
    description:
      '上传会话的状态：uploading 正在传分片；completing 正在合并分片；verifying 等待或正在校验；verified 校验通过；failed 校验未通过；aborted 已中止；expired 超过期限被清理。',
  });
export const ReportCategory = z
  .enum(['copyright', 'license', 'malware', 'illegal', 'privacy', 'spam', 'other'])
  .meta({
    id: 'ReportCategory',
    description:
      '举报类别：copyright 侵犯版权或其他权利；license 许可证问题；malware 恶意或可疑文件；illegal 违法内容；privacy 泄露隐私；spam 垃圾或误导信息；other 其他。',
  });
export const ReportStatusValue = z.enum(['open', 'actioned', 'dismissed']).meta({
  id: 'ReportStatusValue',
  description: '举报的处理状态：open 处理中；actioned 已处置；dismissed 不予处置。',
});
export const ReportAction = z.enum(['dismiss', 'takedown_repo', 'takedown_release', 'freeze_owner']).meta({
  id: 'ReportAction',
  description:
    '处置动作：dismiss 不予处置；takedown_repo 下架整个仓库；takedown_release 下架这个版本；freeze_owner 冻结发布者。',
});

// ---------------------------------------------------------------------------
// 错误
// ---------------------------------------------------------------------------

export const ErrorBody = z
  .object({
    error: z
      .object({
        code: z.string().describe('稳定的机器可读错误码，例如 not_found、rate_limited。程序按它分支，不要解析 message。'),
        message: z.string().describe('给人看的说明。'),
        requestId: z.string().describe('本次请求的编号，与响应头 X-Request-Id 相同；反馈问题时请带上。'),
        details: z
          .record(z.string(), z.unknown())
          .optional()
          .describe('与这个错误有关的补充数据，内容随错误码而不同。'),
        issues: z
          .array(
            z.object({
              path: z.string().describe('出问题的字段。'),
              code: z.string().describe('问题的类别。'),
              message: z.string().describe('给人看的说明。'),
            }),
          )
          .optional()
          .describe('请求内容无效时逐项列出问题。'),
        retryAfterSeconds: z
          .int()
          .optional()
          .describe('被限流或服务暂不可用时建议的重试等待秒数，与响应头 Retry-After 相同。'),
      })
      .describe('错误信息。'),
  })
  .meta({ id: 'Error', description: '统一错误结构：所有 4xx 和 5xx 响应的响应体都是它。' });

// ---------------------------------------------------------------------------
// 用户、会话、配额
// ---------------------------------------------------------------------------

export const UserRef = z
  .object({
    id: uuid().describe('用户 ID。'),
    handle: z.string().describe('用户名：网址里使用，只有小写字母、数字和连字符。'),
    displayName: z.string().describe('显示名称。'),
  })
  .meta({ id: 'UserRef', description: '对一个用户的引用' });

export const Quota = z
  .object({
    storageLimitBytes: byteCount().describe('账号的存储上限。'),
    usedBytes: byteCount().describe('已通过校验并被引用的文件占用。'),
    reservedBytes: byteCount().describe('进行中的上传预留的额度。'),
    remainingBytes: byteCount().describe('还可以使用的额度：上限减去已用和预留。'),
    maxFileBytes: byteCount().describe('单个文件的上限。'),
    maxReleaseBytes: byteCount().describe('单个版本的上限。'),
    maxConcurrentUploads: z.int().min(0).describe('同时进行的上传任务数上限。'),
    activeUploads: count().describe('当前进行中的上传任务数。'),
  })
  .meta({ id: 'Quota', description: '账号的配额与用量；容量的单位都是字节' });

export const UserRole = z
  .enum(['user', 'admin'])
  .meta({ id: 'UserRole', description: '角色：user 普通用户；admin 管理员。' });
export const AccountState = z.enum(['active', 'frozen']).meta({
  id: 'AccountState',
  description: '账号状态：active 正常；frozen 已被冻结，不能创建、上传和发布。',
});

export const Me = z
  .object({
    id: uuid().describe('用户 ID。'),
    handle: z.string().describe('用户名；选定后不能修改。'),
    displayName: z.string().describe('显示名称。'),
    bio: z.string().describe('个人简介。'),
    role: UserRole.describe('角色。'),
    accountState: AccountState.describe('账号状态。'),
    frozenReason: z.string().nullable().describe('账号被冻结时的说明；未冻结为 null。'),
    createdAt: timestamp().describe('注册时间。'),
    quota: Quota.describe('配额与用量。'),
  })
  .meta({ id: 'Me', description: '本人资料' });

export const SessionInfo = z
  .object({
    state: z
      .enum(['anonymous', 'signup_pending', 'authenticated'])
      .describe(
        '会话状态：anonymous 未登录；signup_pending 已通过登录方验证，还没有选定用户名；authenticated 已登录。',
      ),
    user: Me.nullable().describe('已登录时是本人资料，否则为 null。'),
    signup: z
      .object({
        provider: z.string().describe('登录方的标识，例如 github。'),
        suggestedHandle: z.string().describe('建议的用户名；推不出合适的名字时为空串。'),
        displayName: z.string().describe('登录方提供的显示名称。'),
      })
      .nullable()
      .describe('首次登录、尚未选定用户名时给出建议值；其他状态为 null。'),
  })
  .meta({ id: 'SessionInfo', description: '当前会话' });

export const UserProfile = z
  .object({
    id: uuid().describe('用户 ID。'),
    handle: z.string().describe('用户名。'),
    displayName: z.string().describe('显示名称。'),
    bio: z.string().describe('个人简介。'),
    createdAt: timestamp().describe('注册时间。'),
    publicRepoCount: count().describe('已有公开版本的仓库数。'),
  })
  .meta({ id: 'UserProfile', description: '公开的个人主页信息' });

export const SignupRequest = z
  .strictObject({
    handle: z
      .string()
      .min(1)
      .max(39)
      .describe('用户名：小写字母、数字和连字符，不能以连字符开头或结尾，连字符不能连续。选定后不能修改。'),
    displayName: z.string().max(80).optional().describe('显示名称；不填则用登录方提供的名称。'),
    acceptTerms: z.literal(true).describe('必须为 true：同意当前版本的服务条款与隐私说明。'),
  })
  .meta({ id: 'SignupRequest', description: '完成注册' });

export const UpdateProfileRequest = z
  .strictObject({
    displayName: z.string().max(80).optional().describe('新的显示名称。'),
    bio: z.string().max(500).optional().describe('新的个人简介。'),
  })
  .meta({ id: 'UpdateProfileRequest', description: '修改个人资料；只带上要修改的字段' });

export const DeleteAccountRequest = z
  .strictObject({ confirmHandle: z.string().min(1).max(39).describe('本人的用户名，用于确认。') })
  .meta({ id: 'DeleteAccountRequest', description: '填写自己的用户名以确认删除账号' });

export const Meta = z
  .object({
    apiVersion: z.literal('v1').describe('接口版本。'),
    environment: z.enum(['local', 'test', 'staging', 'production']).describe('运行环境。'),
    features: z
      .object({
        registrationOpen: z.boolean().describe('是否开放新用户注册。'),
        storageConfigured: z.boolean().describe('对象存储是否已接入；未接入时不能上传和下载。'),
        uploadsPaused: z
          .boolean()
          .describe('是否暂停了新上传（存储预算达到上限时）；已发布内容的浏览和下载不受影响。'),
        authProviders: z
          .array(
            z.object({
              id: z.string().describe('登录方的标识，用在登录接口的路径里。'),
              name: z.string().describe('显示名称。'),
            }),
          )
          .describe('可用的登录方式。'),
      })
      .describe('已开放的功能。'),
    limits: z
      .object({
        maxFileBytes: byteCount().describe('单个文件的上限（字节）。'),
        maxReleaseBytes: byteCount().describe('单个版本的上限（字节）。'),
        accountBytes: byteCount().describe('每个账号默认的存储上限（字节）。'),
        maxAuxFileBytes: byteCount().describe('JSON 与文本配套文件的单文件上限（字节）。'),
        maxConcurrentUploads: z.int().describe('每个账号同时进行的上传任务数。'),
        maxFilesPerRelease: z.int().describe('单个版本的文件数上限。'),
        partSizeBytes: byteCount().describe('分片上传的固定分片大小（字节）；末片可以更小。'),
        uploadSessionTtlSeconds: z.int().describe('上传会话的有效期（秒）。'),
        partUrlTtlSeconds: z.int().describe('分片上传地址的有效期（秒）。'),
        downloadUrlTtlSeconds: z.int().describe('下载地址的有效期（秒）。'),
      })
      .describe('当前的限额与有效期。'),
    termsVersion: z.string().describe('当前的服务条款版本。'),
  })
  .meta({ id: 'Meta', description: '公开的运行配置' });

// ---------------------------------------------------------------------------
// 模型卡
// ---------------------------------------------------------------------------

export const CardExample = z
  .object({
    input: z.string().max(4000).describe('输入。'),
    output: z.string().max(4000).describe('模型的输出。'),
    note: z.string().max(500).describe('补充说明。'),
  })
  .meta({ id: 'CardExample', description: '输入输出样例' });

export const CardDevice = z
  .object({
    device: z.string().min(1).max(120).describe('设备型号，例如 MacBook Air M2 16 GB。'),
    runtime: z.string().max(120).describe('运行时与版本，例如 llama.cpp b4000。'),
    performance: z.string().max(160).describe('实测速度，例如 42 tokens/s。'),
    memory: z.string().max(80).describe('内存或显存占用，例如 1.8 GiB。'),
    notes: z.string().max(300).describe('补充说明。'),
  })
  .meta({ id: 'CardDevice', description: '实测设备' });

export const CardProvenance = z
  .object({
    weightsSource: z.string().max(1000).describe('权重来源：自行训练、从哪个上游转换或量化而来。'),
    baseModel: z.string().max(300).describe('基础模型；从头训练的写明「无」。'),
    redistribution: z.string().max(1000).describe('再分发许可：依据什么有权在这里公开分发这些权重。'),
    redistributionConfirmed: z.boolean().describe('发布者确认上述声明属实。发布时必须为 true。'),
  })
  .meta({ id: 'CardProvenance', description: '来源声明' });

export const Card = z
  .object({
    description: z.string().max(50_000).describe('说明正文，Markdown。按不可信内容渲染，原始 HTML 不生效。'),
    examples: z.array(CardExample).max(10).describe('输入输出样例。'),
    provenance: CardProvenance.describe('来源声明。'),
    intendedUse: z.string().max(10_000).describe('适用范围，Markdown。'),
    limitations: z.string().max(10_000).describe('失败案例与已知局限，Markdown。'),
    devices: z.array(CardDevice).max(20).describe('实测设备。'),
  })
  .meta({ id: 'ModelCard', description: '模型卡' });

export function emptyCard(): z.infer<typeof Card> {
  return {
    description: '',
    examples: [],
    provenance: { weightsSource: '', baseModel: '', redistribution: '', redistributionConfirmed: false },
    intendedUse: '',
    limitations: '',
    devices: [],
  };
}

// ---------------------------------------------------------------------------
// 仓库
// ---------------------------------------------------------------------------

const repoSummaryShape = {
  id: uuid().describe('仓库 ID。'),
  owner: UserRef.describe('发布者。'),
  name: z.string().describe('展示用的仓库名，保留大小写。'),
  slug: z.string().describe('网址里使用的规范名，小写。'),
  summary: z.string().describe('一句话用途。'),
  task: TaskId.describe('任务标签。'),
  visibility: z.enum(['public']).describe('可见范围；目前只有 public。'),
  state: RepoState.describe('仓库状态。'),
  published: z.boolean().describe('是否已有公开版本；没有时只有本人可见（私有草稿）。'),
  license: LicenseId.nullable().describe('最新版本的许可证；尚未发布时为 null。'),
  formats: z.array(WeightFormat).describe('最新版本包含的权重格式。'),
  totalSizeBytes: byteCount().describe('最新版本的总大小（字节）。'),
  starCount: count().describe('星标数。'),
  downloadCount: count().describe('下载次数。口径：成功签发的独立下载会话数。'),
  latestVersion: z.string().nullable().describe('最新版本的版本号；尚未发布时为 null。'),
  latestReleaseId: uuid().nullable().describe('最新版本的 ID；尚未发布时为 null。'),
  createdAt: timestamp().describe('创建时间。'),
  updatedAt: timestamp().describe('最近一次发布的时间；尚未发布时为创建时间。'),
};

export const RepoSummary = z.object(repoSummaryShape).meta({ id: 'RepoSummary', description: '仓库摘要：列表里的一项' });

export const RepoPage = page(RepoSummary).meta({ id: 'RepoPage', description: '一页仓库' });

export const RepoDetail = z
  .object({
    ...repoSummaryShape,
    revision: z.int().describe('版本戳：修改仓库时放进 If-Match。'),
    draftReleaseId: uuid()
      .nullable()
      .describe('进行中的草稿的 ID；只对本人和管理员返回，没有草稿或无权查看时为 null。'),
    moderation: z
      .object({
        takenDownAt: timestamp().describe('下架时间。'),
        reason: z.string().describe('处置理由。'),
      })
      .nullable()
      .describe('仓库被下架时的处置记录；只对本人和管理员返回（其他人请求已下架的仓库会收到 410），未下架时为 null。'),
    viewer: z
      .object({
        starred: z.boolean().describe('是否已点星；未登录为 false。'),
        isOwner: z.boolean().describe('是否是发布者本人。'),
        canEdit: z.boolean().describe('是否可以修改：发布者本人，并且仓库没有被下架。'),
      })
      .describe('当前访问者与这个仓库的关系。'),
  })
  .meta({ id: 'RepoDetail', description: '仓库详情：摘要加上只在详情里给出的内容' });

export const CreateRepoRequest = z
  .strictObject({
    name: z
      .string()
      .min(1)
      .max(100)
      .describe('仓库名：字母、数字、点、下划线和连字符，首尾必须是字母或数字。同一用户名下不区分大小写判重。'),
    summary: z.string().max(200).describe('一句话用途。'),
    task: TaskId.describe('任务标签。'),
  })
  .meta({ id: 'CreateRepoRequest', description: '创建仓库' });

export const UpdateRepoRequest = z
  .strictObject({
    summary: z.string().max(200).optional().describe('新的一句话用途。'),
    task: TaskId.optional().describe('新的任务标签。'),
  })
  .meta({ id: 'UpdateRepoRequest', description: '修改仓库；只带上要修改的字段' });

export const StarState = z
  .object({
    starred: z.boolean().describe('当前用户是否已点星。'),
    starCount: count().describe('仓库的星标总数。'),
  })
  .meta({ id: 'StarState', description: '当前用户对仓库的星标状态与仓库星标总数' });

// ---------------------------------------------------------------------------
// 版本与文件
// ---------------------------------------------------------------------------

export const FileFailure = z
  .object({
    code: z.string().describe('原因的机器可读代码。'),
    message: z.string().describe('给人看的说明。'),
  })
  .meta({ id: 'FileFailure', description: '文件没有通过校验的原因' });

export const ReleaseFile = z
  .object({
    id: uuid().describe('文件 ID。'),
    path: z.string().describe('仓库内的规范路径。'),
    sizeBytes: byteCount().describe('文件大小（字节）。'),
    sha256: sha256Hex().nullable().describe('服务端独立计算的 SHA-256（小写十六进制）；校验完成前为 null。'),
    format: FileFormat.describe('文件格式。'),
    state: FileState.describe('检查状态。'),
    moderation: ModerationState.describe('审核状态。'),
    failure: FileFailure.nullable().describe('没有通过校验的原因；没有失败时为 null。'),
    upload: z
      .object({
        id: uuid().describe('上传会话 ID。'),
        status: UploadStatus.describe('会话状态。'),
        expiresAt: timestamp().describe('会话期限。'),
      })
      .nullable()
      .describe('进行中的上传会话；只对本人返回，其余情况为 null。'),
    details: z
      .record(z.string(), z.unknown())
      .nullable()
      .describe('格式检查得到的摘要信息，例如 GGUF 的架构与量化方式；没有时为 null。'),
    createdAt: timestamp().describe('加入这个版本的时间。'),
  })
  .meta({ id: 'ReleaseFile', description: '版本里的一个文件及其检查状态' });

export const ManifestFile = z
  .object({
    id: uuid().describe('文件 ID；下载时用它。'),
    path: z.string().describe('仓库内的规范路径。'),
    sizeBytes: byteCount().describe('文件大小（字节）。'),
    sha256: sha256Hex().describe('文件内容的 SHA-256（小写十六进制）；下载后用它核对。'),
    format: FileFormat.describe('文件格式。'),
  })
  .meta({ id: 'ManifestFile', description: '清单里的一个文件' });

export const ManifestCard = z
  .object({
    summary: z.string().describe('发布时仓库的一句话用途。'),
    task: TaskId.describe('发布时仓库的任务标签。'),
    description: z.string().describe('说明正文，Markdown。'),
    examples: z.array(CardExample).describe('输入输出样例。'),
    provenance: CardProvenance.describe('来源声明。'),
    intendedUse: z.string().describe('适用范围，Markdown。'),
    limitations: z.string().describe('失败案例与已知局限，Markdown。'),
    devices: z.array(CardDevice).describe('实测设备。'),
  })
  .meta({ id: 'ManifestCard', description: '发布时的模型卡快照' });

export const Manifest = z
  .object({
    schemaVersion: z.literal(1).describe('清单格式的版本。'),
    releaseId: uuid().describe('版本 ID。'),
    owner: z.string().describe('发布者用户名。'),
    repo: z.string().describe('仓库的规范名。'),
    version: z.string().describe('版本号。'),
    license: LicenseId.describe('许可证。'),
    licenseName: z.string().nullable().describe('许可证的名称；没有时为 null。'),
    licenseUrl: z.string().nullable().describe('许可证全文的链接；没有时为 null。'),
    card: ManifestCard.describe('发布时的模型卡。'),
    files: z.array(ManifestFile).describe('全部文件，按路径排序。'),
    totalSizeBytes: byteCount().describe('全部文件的总大小（字节）。'),
    publishedAt: timestamp().describe('发布时间。'),
  })
  .meta({ id: 'Manifest', description: '发布后不再变化的版本清单' });

const releaseSummaryShape = {
  id: uuid().describe('版本 ID。'),
  repoId: uuid().describe('所属仓库的 ID。'),
  version: z.string().nullable().describe('版本号；草稿可以暂时没有（null）。'),
  state: ReleaseState.describe('版本状态。'),
  license: LicenseId.nullable().describe('许可证；草稿还没有选择时为 null。'),
  totalSizeBytes: byteCount().describe('文件总大小（字节）。'),
  fileCount: count().describe('文件数。'),
  isLatest: z.boolean().describe('是否是仓库的最新版本。'),
  createdAt: timestamp().describe('创建时间。'),
  updatedAt: timestamp().describe('最近修改时间。'),
  publishedAt: timestamp().nullable().describe('发布时间；草稿为 null。'),
};

export const ReleaseSummary = z
  .object(releaseSummaryShape)
  .meta({ id: 'ReleaseSummary', description: '版本摘要：列表里的一项' });

export const ReleasePage = page(ReleaseSummary).meta({ id: 'ReleasePage', description: '一页版本' });

export const ReleaseDetail = z
  .object({
    ...releaseSummaryShape,
    revision: z.int().describe('版本戳：修改草稿时放进 If-Match。'),
    repo: z
      .object({
        id: uuid().describe('仓库 ID。'),
        owner: UserRef.describe('发布者。'),
        name: z.string().describe('展示用的仓库名。'),
        slug: z.string().describe('网址里使用的规范名。'),
        summary: z.string().describe('一句话用途。'),
        task: TaskId.describe('任务标签。'),
        state: RepoState.describe('仓库状态。'),
      })
      .describe('所属仓库。'),
    licenseName: z
      .string()
      .nullable()
      .describe('许可证的名称：列表里的许可证给出标准名称，「其他许可证」给出发布者填写的名称；还没有选择时为 null。'),
    licenseUrl: z.string().nullable().describe('许可证全文的链接；没有时为 null。'),
    card: Card.describe('模型卡。'),
    files: z.array(ReleaseFile).describe('文件及其检查状态。'),
    manifest: Manifest.nullable().describe('已发布版本的固定清单；草稿为 null。'),
    permalink: z.string().nullable().describe('已发布版本的永久链接（指向网页的版本页）；草稿为 null。'),
    removal: z
      .object({
        by: z.enum(['owner', 'admin']).describe('由谁执行：owner 发布者撤下；admin 管理员下架。'),
        at: timestamp().describe('时间。'),
        reason: z.string().nullable().describe('理由；没有填写时为 null。'),
      })
      .nullable()
      .describe('版本被撤下或下架时的记录；只对本人和管理员返回（其他人请求时会收到 410），否则为 null。'),
    viewer: z
      .object({
        canEdit: z.boolean().describe('是否可以修改：发布者本人，版本还是草稿，并且仓库没有被下架。'),
      })
      .describe('当前访问者与这个版本的关系。'),
  })
  .meta({ id: 'ReleaseDetail', description: '版本详情：摘要加上模型卡、文件和清单' });

export const CreateReleaseRequest = z
  .strictObject({
    version: z.string().min(1).max(64).optional().describe('版本号，例如 v1.0.0；可以稍后再填。'),
    license: LicenseId.optional().describe('许可证；可以稍后再选。'),
    copyFromLatest: z
      .boolean()
      .optional()
      .describe('沿用上一个已发布版本的文件（引用同一份已校验内容，不重复占用配额）。'),
  })
  .meta({ id: 'CreateReleaseRequest', description: '新建草稿' });

export const UpdateReleaseRequest = z
  .strictObject({
    version: z
      .string()
      .min(1)
      .max(64)
      .nullable()
      .optional()
      .describe('版本号：字母、数字、点、下划线和连字符，首尾必须是字母或数字；传 null 清空。'),
    license: LicenseId.nullable().optional().describe('许可证；传 null 清空。'),
    licenseName: z.string().max(200).nullable().optional().describe('许可证名称；选择「其他许可证」时必填。'),
    licenseUrl: z
      .string()
      .max(500)
      .refine(isHttpUrl, { error: '请填写以 http:// 或 https:// 开头的完整链接。' })
      .nullable()
      .optional()
      .describe('许可证全文的链接，以 http:// 或 https:// 开头。'),
    card: Card.optional().describe('模型卡；带上时整份替换。'),
  })
  .meta({ id: 'UpdateReleaseRequest', description: '修改草稿；只带上要修改的字段' });

export const PublishRequest = z
  .strictObject({
    expectedLatestReleaseId: uuid()
      .nullable()
      .optional()
      .describe(
        '可选的并发保护：客户端认为的当前最新版本。与服务端不一致时返回 409，防止基于过期状态的发布覆盖更新的发布。尚无已发布版本时传 null。',
      ),
  })
  .meta({ id: 'PublishRequest', description: '发布草稿' });

// ---------------------------------------------------------------------------
// 上传
// ---------------------------------------------------------------------------

export const UploadedPart = z
  .object({
    partNumber: z.int().min(1).describe('片号，从 1 开始。'),
    etag: z.string().describe('对象存储为这一片返回的 ETag。'),
    sizeBytes: byteCount().describe('这一片的字节数。'),
  })
  .meta({ id: 'UploadedPart', description: '对象存储上已经存在的一个分片' });

export const UploadSession = z
  .object({
    id: uuid().describe('上传会话 ID。'),
    releaseId: uuid().describe('所属草稿的 ID。'),
    fileId: uuid().describe('对应的文件 ID。'),
    path: z.string().describe('文件在仓库内的规范路径。'),
    sizeBytes: byteCount().describe('文件大小（字节）。'),
    partSizeBytes: byteCount().describe('固定分片大小（字节）；末片可以更小。'),
    partCount: z.int().min(1).describe('分片总数。'),
    status: UploadStatus.describe('会话状态。'),
    expiresAt: timestamp().describe('会话期限。继续签发分片会顺延，超过期限后由后台中止并释放配额。'),
    declaredSha256: sha256Hex()
      .nullable()
      .describe(
        '创建会话时声明的整文件 SHA-256（没有声明时为 null）。续传时客户端用它确认重新选择的是同一个文件，不必等到合并后才发现内容不同。',
      ),
    uploadedParts: z.array(UploadedPart).describe('对象存储上已经存在的分片（以存储侧为准）；只在上传中返回。'),
    nextPartsCursor: z.string().nullable().describe('已传分片一页放不下时的下一页游标；没有更多时为 null。'),
    failure: FileFailure.nullable().describe('失败的原因；没有失败时为 null。'),
  })
  .meta({ id: 'UploadSession', description: '一个文件的上传会话' });

export const CreateUploadRequest = z
  .strictObject({
    path: z.string().min(1).max(1024).describe('文件在仓库内的路径，例如 model.Q4_K_M.gguf 或 tokenizer/config.json。'),
    sizeBytes: z.int().min(1).describe('文件大小（字节）。'),
    sha256: sha256Hex().optional().describe('已知摘要时提供：仓库内已有相同内容则直接复用，不必重传。'),
  })
  .meta({ id: 'CreateUploadRequest', description: '声明要上传的一个文件' });

export const CreateUploadResponse = z
  .object({
    reused: z.boolean().describe('true 表示复用了仓库内已校验的相同内容，没有创建上传会话。'),
    upload: UploadSession.nullable().describe('上传会话；复用已有内容时为 null。'),
    file: ReleaseFile.describe('草稿里的文件记录。'),
  })
  .meta({ id: 'CreateUploadResponse', description: '上传会话，或者复用已有内容的结果' });

export const SignPartsRequest = z
  .strictObject({
    partNumbers: z
      .array(z.int().min(1).max(MULTIPART_LIMITS.maxParts))
      .min(1)
      .max(MAX_PARTS_PER_SIGN_REQUEST)
      .describe('要签发上传地址的片号。'),
  })
  .meta({ id: 'SignPartsRequest', description: '为若干分片申请上传地址' });

export const SignedPart = z
  .object({
    partNumber: z.int().min(1).describe('片号。'),
    url: z.string().describe('短时有效，只能向这个对象、这次会话的这一片写入。请求时不要附带 Cookie。'),
    method: z.literal('PUT').describe('请求方法。'),
    sizeBytes: byteCount().describe('这一片必须恰好是这么多字节；长度已绑定在签名里。'),
    expiresAt: timestamp().describe('地址的过期时间。'),
  })
  .meta({ id: 'SignedPart', description: '一个分片的上传地址' });

export const SignPartsResponse = z
  .object({ parts: z.array(SignedPart).describe('各片的上传地址。') })
  .meta({ id: 'SignPartsResponse', description: '分片的上传地址' });

export const CompleteUploadRequest = z
  .strictObject({
    sha256: sha256Hex().describe('客户端对整个文件计算的 SHA-256；服务端独立重算并比对。'),
    parts: z
      .array(
        z.strictObject({
          partNumber: z.int().min(1).describe('片号。'),
          etag: z.string().min(1).max(200).describe('上传这一片时对象存储返回的 ETag。'),
        }),
      )
      .max(MULTIPART_LIMITS.maxParts)
      .optional()
      .describe('可选：客户端记录的分片 ETag，服务端与存储侧核对。'),
    partStats: z
      .strictObject({
        attempts: z.int().min(0).max(10_000_000).describe('向对象存储传分片的总次数。'),
        failures: z.int().min(0).max(10_000_000).describe('其中失败的次数。'),
      })
      .optional()
      .describe(
        '可选：这次上传里，客户端向对象存储传分片的次数和其中失败的次数（断网和用户暂停不算）。只用于统计分片失败率，不影响上传结果。',
      ),
  })
  .meta({ id: 'CompleteUploadRequest', description: '完成上传' });

// ---------------------------------------------------------------------------
// 下载
// ---------------------------------------------------------------------------

export const DownloadGrant = z
  .object({
    url: z.string().describe('短期有效的下载地址，直接指向对象存储。不要长期保存或分享。'),
    expiresAt: timestamp().describe('地址的过期时间。'),
    sizeBytes: byteCount().describe('文件大小（字节）。'),
    sha256: sha256Hex().describe('文件内容的 SHA-256（小写十六进制）；下载后用它核对。'),
    path: z.string().describe('文件在仓库内的路径。'),
    fileName: z.string().describe('建议保存的文件名。'),
    sessionId: uuid().describe('下载会话。续传时带回同一个会话，不会被重复计数。'),
  })
  .meta({ id: 'DownloadGrant', description: '下载授权' });

// ---------------------------------------------------------------------------
// 举报与处置
// ---------------------------------------------------------------------------

export const CreateReportRequest = z
  .strictObject({
    targetType: z.enum(['repo', 'release']).describe('举报的对象：repo 整个仓库；release 某个版本。'),
    targetId: uuid().describe('对象的 ID。'),
    category: ReportCategory.describe('类别。'),
    details: z.string().min(10).max(5000).describe('具体情况。'),
    contactEmail: z.email().max(254).optional().describe('未登录时必填，用于回复处理结果。'),
    rightsHolder: z.boolean().optional().describe('是否以权利人或其代理人的身份提出。'),
  })
  .meta({ id: 'CreateReportRequest', description: '提交举报' });

export const ReportReceipt = z
  .object({
    id: uuid().describe('举报编号。'),
    status: ReportStatusValue.describe('处理状态。'),
    trackingCode: z.string().describe('查询处理进度的凭证，只在提交时返回一次。'),
    createdAt: timestamp().describe('提交时间。'),
  })
  .meta({ id: 'ReportReceipt', description: '举报回执' });

export const ReportStatus = z
  .object({
    id: uuid().describe('举报编号。'),
    status: ReportStatusValue.describe('处理状态。'),
    category: ReportCategory.describe('类别。'),
    createdAt: timestamp().describe('提交时间。'),
    decidedAt: timestamp().nullable().describe('处理时间；尚未处理时为 null。'),
    action: ReportAction.nullable().describe('处置动作；尚未处理时为 null。'),
    reason: z.string().nullable().describe('处置理由；尚未处理时为 null。'),
  })
  .meta({ id: 'ReportStatus', description: '举报的处理进度' });

export const AdminReport = z
  .object({
    id: uuid().describe('举报编号。'),
    status: ReportStatusValue.describe('处理状态。'),
    category: ReportCategory.describe('类别。'),
    details: z.string().describe('举报人填写的具体情况。'),
    targetType: z.enum(['repo', 'release']).describe('举报的对象：repo 整个仓库；release 某个版本。'),
    target: z
      .object({
        repoId: uuid().describe('仓库 ID。'),
        releaseId: uuid().nullable().describe('版本 ID；举报的是整个仓库时为 null。'),
        owner: z.string().describe('发布者用户名。'),
        ownerId: uuid().describe('发布者的用户 ID。'),
        name: z.string().describe('仓库名。'),
        slug: z.string().describe('仓库的规范名。'),
        version: z.string().nullable().describe('版本号；举报的是整个仓库时为 null。'),
        repoState: RepoState.describe('仓库现在的状态。'),
        releaseState: ReleaseState.nullable().describe('版本现在的状态；举报的是整个仓库时为 null。'),
      })
      .describe('被举报的内容。'),
    reporter: z
      .object({
        userId: uuid().nullable().describe('举报人的用户 ID；未登录提交时为 null。'),
        handle: z.string().nullable().describe('举报人的用户名；未登录提交时为 null。'),
        contactEmail: z.string().nullable().describe('举报人留下的联系邮箱；没有留时为 null。'),
        rightsHolder: z.boolean().describe('是否以权利人或其代理人的身份提出。'),
      })
      .describe('举报人。'),
    createdAt: timestamp().describe('提交时间。'),
    decision: z
      .object({
        action: ReportAction.describe('处置动作。'),
        reason: z.string().describe('处置理由。'),
        decidedBy: z.string().nullable().describe('处理人的用户名。'),
        decidedAt: timestamp().describe('处理时间。'),
      })
      .nullable()
      .describe('处理结果；尚未处理时为 null。'),
  })
  .meta({ id: 'AdminReport', description: '举报队列里的一项' });

export const AdminReportPage = page(AdminReport).meta({ id: 'AdminReportPage', description: '一页举报' });

export const ReportDecisionRequest = z
  .strictObject({
    action: ReportAction.describe('处置动作。'),
    reason: z.string().min(3).max(2000).describe('处置理由：记入审计记录，举报人凭查询凭证可以看到。'),
    purge: z.boolean().optional().describe('加急处置：跳过回收期，立即清除对象。清除后不能恢复。'),
  })
  .meta({ id: 'ReportDecisionRequest', description: '处理一条举报' });

export const ModerationRequest = z
  .strictObject({
    reason: z.string().min(3).max(2000).describe('下架理由，记入审计记录。'),
    purge: z.boolean().optional().describe('加急处置：跳过回收期，立即清除对象。清除后不能恢复。'),
  })
  .meta({ id: 'ModerationRequest', description: '下架' });

export const ReasonRequest = z
  .strictObject({ reason: z.string().min(3).max(2000).describe('理由，记入审计记录。') })
  .meta({ id: 'ReasonRequest', description: '需要写明理由的管理操作' });

export const AdminUser = z
  .object({
    id: uuid().describe('用户 ID。'),
    handle: z.string().describe('用户名。'),
    displayName: z.string().describe('显示名称。'),
    role: UserRole.describe('角色。'),
    accountState: z
      .enum(['active', 'frozen', 'deleted'])
      .describe('账号状态：active 正常；frozen 已冻结；deleted 已删除。'),
    frozenReason: z.string().nullable().describe('冻结理由；未冻结为 null。'),
    createdAt: timestamp().describe('注册时间。'),
    repoCount: count().describe('名下的仓库数。'),
    quota: Quota.nullable().describe('配额与用量；没有配额记录时为 null。'),
  })
  .meta({ id: 'AdminUser', description: '管理页里的一个用户' });

export const AdminUserPage = page(AdminUser).meta({ id: 'AdminUserPage', description: '一页用户' });

export const UpdateQuotaRequest = z
  .strictObject({
    storageLimitBytes: byteCount().optional().describe('新的存储上限（字节）。'),
    maxFileBytes: byteCount().optional().describe('新的单文件上限（字节）。'),
    maxReleaseBytes: byteCount().optional().describe('新的单版本上限（字节）。'),
    maxConcurrentUploads: z.int().min(0).max(64).optional().describe('新的并发上传数上限。'),
    reason: z.string().min(3).max(2000).describe('调整理由，记入审计记录。'),
  })
  .meta({ id: 'UpdateQuotaRequest', description: '调整一个用户的配额；只带上要修改的项' });

export const AuditEvent = z
  .object({
    id: z.string().describe('记录编号。'),
    actor: z
      .object({
        id: uuid().nullable().describe('操作者的用户 ID；后台任务为 null。'),
        handle: z.string().nullable().describe('操作者的用户名；后台任务为 null。'),
        kind: z.enum(['user', 'admin', 'system']).describe('操作者的类别：user 用户本人；admin 管理员；system 后台任务。'),
      })
      .describe('操作者。'),
    action: z.string().describe('动作，例如 user.signup。'),
    objectType: z.string().describe('对象的类别。'),
    objectId: z.string().describe('对象的 ID。'),
    reason: z.string().nullable().describe('理由；没有填写时为 null。'),
    metadata: z.record(z.string(), z.unknown()).describe('与这次操作有关的补充数据。'),
    requestId: z.string().nullable().describe('触发这次操作的请求编号；没有时为 null。'),
    createdAt: timestamp().describe('发生时间。'),
  })
  .meta({ id: 'AuditEvent', description: '审计记录：操作者、对象、理由与时间' });

export const AuditPage = page(AuditEvent).meta({ id: 'AuditPage', description: '一页审计记录' });

export const OpsStats = z
  .object({
    generatedAt: timestamp().describe('这份统计生成的时间。'),
    users: z
      .object({
        total: count().describe('用户总数。'),
        frozen: count().describe('其中被冻结的。'),
      })
      .describe('用户。'),
    repos: z
      .object({
        total: count().describe('仓库总数。'),
        published: count().describe('已有公开版本的。'),
        takenDown: count().describe('已被下架的。'),
      })
      .describe('仓库。'),
    storage: z
      .object({
        liveBytes: byteCount().describe('已校验且仍被引用的字节数。'),
        reservedBytes: byteCount().describe('进行中的上传预留的字节数。'),
        pendingGcBytes: byteCount().describe('引用归零、等待回收的字节数。'),
        hardCapBytes: byteCount().nullable().describe('存储的硬上限（字节）；没有设置时为 null。'),
        uploadsPaused: z.boolean().describe('是否已暂停新上传。'),
        backup: z
          .object({
            lastRunAt: timestamp().nullable().describe('最近一轮备份结束的时间；从来没有运行过时为 null。'),
            pendingObjects: count().describe('应当有备份、还没有的内容的个数。'),
            pendingBytes: byteCount().describe('这些内容的字节数。'),
            oldestPendingSeconds: z.int().nullable().describe('其中等得最久的一份已经等了多少秒；没有时为 null。'),
          })
          .describe('对象备份（另一个桶、另一套凭证）的进度。'),
      })
      .describe('存储。'),
    uploads: z
      .object({
        active: count().describe('进行中的上传数。'),
        verifying: count().describe('等待校验的上传数。'),
        oldestVerifyingSeconds: z.int().nullable().describe('等待校验最久的一个已经等了多少秒；没有时为 null。'),
        failedLast24h: count().describe('近 24 小时没有通过校验的上传数。'),
        partAttemptsLast24h: count().describe('近 24 小时浏览器上报的分片上传次数（上传完成时上报）。'),
        partFailuresLast24h: count().describe('其中失败的次数。'),
        partFailureRate: z.number().min(0).max(1).nullable().describe('分片失败率，0 到 1；近 24 小时没有上报时为 null。'),
      })
      .describe('上传。'),
    api: z
      .object({
        recent: z
          .object({
            windowMinutes: z.int().describe('窗口的长度（分钟）。'),
            requests: count().describe('请求数。'),
            serverErrors: count().describe('服务端出错（5xx）的次数；功能被主动停用或尚未接入时的 503 不算。'),
            errorRate: z.number().min(0).max(1).nullable().describe('错误率，0 到 1；窗口内没有请求时为 null。'),
          })
          .describe('近一段时间：巡检按这个窗口判断要不要告警。'),
        last24h: z
          .object({
            requests: count().describe('请求数。'),
            serverErrors: count().describe('服务端出错（5xx）的次数。'),
            errorRate: z.number().min(0).max(1).nullable().describe('错误率，0 到 1；没有请求时为 null。'),
          })
          .describe('近 24 小时。'),
      })
      .describe('接口请求。'),
    jobs: z
      .object({
        queued: count().describe('排队中的任务数。'),
        running: count().describe('执行中的任务数。'),
        dead: count().describe('多次失败后不再重试的任务数。'),
        oldestQueuedSeconds: z.int().nullable().describe('排队最久的任务已经等了多少秒；没有排队的任务时为 null。'),
      })
      .describe('后台任务。'),
    reports: z.object({ open: count().describe('待处理的举报数。') }).describe('举报。'),
    cost: z
      .object({
        month: z.string().describe('统计月份，UTC，例如 2026-12。'),
        classAOperations: count().describe('对象存储的 A 类操作（写入、列出）次数。'),
        classBOperations: count().describe('对象存储的 B 类操作（读取）次数。'),
        estimatedUsd: z.number().describe('按公布单价估算的本月对象存储费用（美元），不含免费额度与其他服务。'),
        budgetUsd: z.number().nullable().describe('月度预算（美元）；没有设置时为 null。'),
      })
      .describe('费用估算。'),
  })
  .meta({ id: 'OpsStats', description: '运行指标' });

// ---------------------------------------------------------------------------
// 查询参数与路径参数
// ---------------------------------------------------------------------------

export const ListReposQuery = z.object({
  q: z.string().max(200).optional().describe('搜索词：匹配用户名、仓库名和用途。多个词用空格分隔，需全部命中。'),
  task: TaskId.optional().describe('只看这个任务标签。'),
  format: WeightFormat.optional().describe('只看包含这种权重格式的。'),
  license: LicenseId.optional().describe('只看使用这个许可证的。'),
  owner: z.string().max(39).optional().describe('只看某个用户名下的公开仓库。'),
  sort: z.enum(['updated', 'stars']).default('updated').describe('排序：updated 最近发布的在前；stars 星标多的在前。'),
  cursor: cursor().optional(),
  limit: pageLimit(),
});

export const PageQuery = z.object({ cursor: cursor().optional(), limit: pageLimit() });

export const GetUploadQuery = z.object({
  partsCursor: z.string().max(16).optional().describe('上一页返回的 nextPartsCursor。'),
  partsLimit: z.coerce.number().int().min(1).max(1000).default(1000).describe('一次最多返回多少个已传分片。'),
});

export const DownloadQuery = z.object({
  session: uuid().optional().describe('续传或重取失效签名时带上之前的下载会话，不重复计数。'),
});

export const ReportStatusQuery = z.object({
  code: z.string().min(8).max(128).describe('提交举报时得到的查询凭证（trackingCode）。'),
});

export const AdminListReportsQuery = z.object({
  status: ReportStatusValue.optional().describe('只看这个处理状态的。'),
  cursor: cursor().optional(),
  limit: pageLimit(),
});

export const AdminListReposQuery = z.object({
  state: RepoState.optional().describe('只看这个状态的。'),
  q: z.string().max(200).optional().describe('搜索词。'),
  cursor: cursor().optional(),
  limit: pageLimit(),
});

export const AdminListUsersQuery = z.object({
  q: z.string().max(100).optional().describe('搜索词。'),
  cursor: cursor().optional(),
  limit: pageLimit(),
});

export const AdminAuditQuery = z.object({
  objectType: z.string().max(40).optional().describe('只看这类对象的记录。'),
  objectId: z.string().max(80).optional().describe('只看这个对象的记录。'),
  action: z.string().max(80).optional().describe('只看这个动作的记录。'),
  cursor: cursor().optional(),
  limit: pageLimit(),
});

export const LoginQuery = z.object({
  returnTo: z.string().max(512).optional().describe('登录完成后回到的站内路径。'),
});

export const CallbackQuery = z.object({
  code: z.string().max(2048).optional().describe('登录方给出的授权码。'),
  state: z.string().max(512).optional().describe('发起登录时生成的随机值，原样带回。'),
  error: z.string().max(200).optional().describe('登录方给出的错误代码。'),
  error_description: z.string().max(1000).optional().describe('登录方给出的错误说明。'),
});

// 路径里的 {id}：各类资源各写一份，只是为了让文档说清楚这里要的是哪一种 ID。
export const RepoIdParams = z.object({ id: uuid().describe('仓库 ID。') });
export const ReleaseIdParams = z.object({ id: uuid().describe('版本 ID。') });
export const UploadIdParams = z.object({ id: uuid().describe('上传会话 ID。') });
export const ReportIdParams = z.object({ id: uuid().describe('举报编号。') });
export const UserIdParams = z.object({ id: uuid().describe('用户 ID。') });
export const RepoPathParams = z.object({
  owner: z.string().min(1).max(39).describe('发布者的用户名。'),
  slug: z.string().min(1).max(100).describe('仓库的规范名（网址里的名字，不区分大小写）。'),
});
export const RepoVersionParams = z.object({
  owner: z.string().min(1).max(39).describe('发布者的用户名。'),
  slug: z.string().min(1).max(100).describe('仓库的规范名（网址里的名字，不区分大小写）。'),
  version: z.string().min(1).max(64).describe('版本号。'),
});
export const ReleaseFileParams = z.object({
  id: uuid().describe('版本 ID。'),
  fileId: uuid().describe('文件 ID。'),
});
export const ProviderParams = z.object({
  provider: z.string().min(1).max(40).describe('登录方的标识，取自运行配置里的 authProviders。'),
});
export const HandleParams = z.object({ handle: z.string().min(1).max(39).describe('用户名。') });
export const SessionIdParams = z.object({ sessionId: uuid().describe('下载会话的 ID。') });
