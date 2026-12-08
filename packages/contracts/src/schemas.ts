/**
 * HTTP/JSON 契约里的数据结构。
 *
 * 这里是唯一的来源：API 用它校验请求并（在测试里）校验响应，
 * OpenAPI 文档和网页使用的类型都由它生成（见 scripts/generate.ts）。
 * 带 `.meta({ id })` 的结构会成为 OpenAPI 里的具名组件。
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
const cursor = () => z.string().min(1).max(512);
const pageLimit = () => z.coerce.number().int().min(1).max(50).default(20);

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
    items: z.array(item),
    /** 下一页的游标；没有更多时为 null。 */
    nextCursor: z.string().nullable(),
  });
}

// ---------------------------------------------------------------------------
// 枚举
// ---------------------------------------------------------------------------

export const TaskId = z.enum(TASK_IDS).meta({ id: 'TaskId', description: '小模型任务标签' });
export const WeightFormat = z.enum(WEIGHT_FORMATS).meta({ id: 'WeightFormat', description: '权重格式' });
export const FileFormat = z.enum(FILE_FORMATS).meta({ id: 'FileFormat', description: '文件格式' });
export const LicenseId = z.enum(LICENSE_IDS).meta({ id: 'LicenseId', description: '许可证标识' });

export const RepoState = z.enum(['active', 'taken_down', 'deleted']).meta({ id: 'RepoState' });
export const ReleaseState = z
  .enum(['draft', 'published', 'removed', 'taken_down'])
  .meta({ id: 'ReleaseState' });
export const FileState = z
  .enum(['uploading', 'verifying', 'ready', 'failed', 'quarantined'])
  .meta({ id: 'FileState', description: '文件检查状态' });
export const ModerationState = z
  .enum(['pending', 'approved', 'quarantined'])
  .meta({ id: 'ModerationState', description: '内容审核状态' });
export const UploadStatus = z
  .enum(['uploading', 'completing', 'verifying', 'verified', 'failed', 'aborted', 'expired'])
  .meta({ id: 'UploadStatus' });
export const ReportCategory = z
  .enum(['copyright', 'license', 'malware', 'illegal', 'privacy', 'spam', 'other'])
  .meta({ id: 'ReportCategory' });
export const ReportStatusValue = z.enum(['open', 'actioned', 'dismissed']).meta({ id: 'ReportStatusValue' });
export const ReportAction = z
  .enum(['dismiss', 'takedown_repo', 'takedown_release', 'freeze_owner'])
  .meta({ id: 'ReportAction' });

// ---------------------------------------------------------------------------
// 错误
// ---------------------------------------------------------------------------

export const ErrorBody = z
  .object({
    error: z.object({
      /** 稳定的机器可读错误码。 */
      code: z.string(),
      /** 给人看的说明。 */
      message: z.string(),
      requestId: z.string(),
      details: z.record(z.string(), z.unknown()).optional(),
      /** 请求内容无效时逐项列出问题。 */
      issues: z.array(z.object({ path: z.string(), code: z.string(), message: z.string() })).optional(),
      /** 被限流时建议的重试等待秒数。 */
      retryAfterSeconds: z.int().optional(),
    }),
  })
  .meta({ id: 'Error', description: '统一错误结构' });

// ---------------------------------------------------------------------------
// 用户、会话、配额
// ---------------------------------------------------------------------------

export const UserRef = z
  .object({ id: uuid(), handle: z.string(), displayName: z.string() })
  .meta({ id: 'UserRef' });

export const Quota = z
  .object({
    storageLimitBytes: byteCount(),
    /** 已通过校验并被引用的文件占用。 */
    usedBytes: byteCount(),
    /** 进行中的上传预留的额度。 */
    reservedBytes: byteCount(),
    remainingBytes: byteCount(),
    maxFileBytes: byteCount(),
    maxReleaseBytes: byteCount(),
    maxConcurrentUploads: z.int().min(0),
    activeUploads: count(),
  })
  .meta({ id: 'Quota' });

export const UserRole = z.enum(['user', 'admin']).meta({ id: 'UserRole' });
export const AccountState = z.enum(['active', 'frozen']).meta({ id: 'AccountState' });

export const Me = z
  .object({
    id: uuid(),
    handle: z.string(),
    displayName: z.string(),
    bio: z.string(),
    role: UserRole,
    accountState: AccountState,
    /** 账号被冻结时的说明；未冻结为 null。 */
    frozenReason: z.string().nullable(),
    createdAt: timestamp(),
    quota: Quota,
  })
  .meta({ id: 'Me' });

export const SessionInfo = z
  .object({
    state: z.enum(['anonymous', 'signup_pending', 'authenticated']),
    user: Me.nullable(),
    /** 首次登录、尚未选定用户名时给出建议值。 */
    signup: z
      .object({ provider: z.string(), suggestedHandle: z.string(), displayName: z.string() })
      .nullable(),
  })
  .meta({ id: 'SessionInfo' });

export const UserProfile = z
  .object({
    id: uuid(),
    handle: z.string(),
    displayName: z.string(),
    bio: z.string(),
    createdAt: timestamp(),
    publicRepoCount: count(),
  })
  .meta({ id: 'UserProfile' });

export const SignupRequest = z
  .strictObject({
    handle: z.string().min(1).max(39),
    displayName: z.string().max(80).optional(),
    /** 必须为 true：同意当前版本的服务条款与隐私说明。 */
    acceptTerms: z.literal(true),
  })
  .meta({ id: 'SignupRequest' });

export const UpdateProfileRequest = z
  .strictObject({ displayName: z.string().max(80).optional(), bio: z.string().max(500).optional() })
  .meta({ id: 'UpdateProfileRequest' });

export const DeleteAccountRequest = z
  .strictObject({ confirmHandle: z.string().min(1).max(39) })
  .meta({ id: 'DeleteAccountRequest', description: '填写自己的用户名以确认删除账号' });

export const Meta = z
  .object({
    apiVersion: z.literal('v1'),
    environment: z.enum(['local', 'test', 'staging', 'production']),
    features: z.object({
      registrationOpen: z.boolean(),
      /** 对象存储是否已接入；未接入时不能上传和下载。 */
      storageConfigured: z.boolean(),
      /** 预算达到硬上限时暂停新上传，已有下载不受影响。 */
      uploadsPaused: z.boolean(),
      authProviders: z.array(z.object({ id: z.string(), name: z.string() })),
    }),
    limits: z.object({
      maxFileBytes: byteCount(),
      maxReleaseBytes: byteCount(),
      accountBytes: byteCount(),
      maxAuxFileBytes: byteCount(),
      maxConcurrentUploads: z.int(),
      maxFilesPerRelease: z.int(),
      partSizeBytes: byteCount(),
      uploadSessionTtlSeconds: z.int(),
      partUrlTtlSeconds: z.int(),
      downloadUrlTtlSeconds: z.int(),
    }),
    termsVersion: z.string(),
  })
  .meta({ id: 'Meta', description: '公开的运行配置' });

// ---------------------------------------------------------------------------
// 模型卡
// ---------------------------------------------------------------------------

export const CardExample = z
  .object({
    input: z.string().max(4000),
    output: z.string().max(4000),
    note: z.string().max(500),
  })
  .meta({ id: 'CardExample', description: '输入输出样例' });

export const CardDevice = z
  .object({
    /** 设备型号，例如 MacBook Air M2 16 GB。 */
    device: z.string().min(1).max(120),
    /** 运行时与版本，例如 llama.cpp b4000。 */
    runtime: z.string().max(120),
    /** 实测速度，例如 42 tokens/s。 */
    performance: z.string().max(160),
    /** 内存或显存占用，例如 1.8 GiB。 */
    memory: z.string().max(80),
    notes: z.string().max(300),
  })
  .meta({ id: 'CardDevice', description: '实测设备' });

export const CardProvenance = z
  .object({
    /** 权重来源：自行训练、从哪个上游转换或量化而来。 */
    weightsSource: z.string().max(1000),
    /** 基础模型；从头训练的写明「无」。 */
    baseModel: z.string().max(300),
    /** 再分发许可：依据什么有权在这里公开分发这些权重。 */
    redistribution: z.string().max(1000),
    /** 发布者确认上述声明属实。发布时必须为 true。 */
    redistributionConfirmed: z.boolean(),
  })
  .meta({ id: 'CardProvenance', description: '来源声明' });

export const Card = z
  .object({
    /** 说明正文，Markdown。按不可信内容渲染，原始 HTML 不生效。 */
    description: z.string().max(50_000),
    examples: z.array(CardExample).max(10),
    provenance: CardProvenance,
    /** 适用范围，Markdown。 */
    intendedUse: z.string().max(10_000),
    /** 失败案例与已知局限，Markdown。 */
    limitations: z.string().max(10_000),
    devices: z.array(CardDevice).max(20),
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
  id: uuid(),
  owner: UserRef,
  /** 展示用的仓库名，保留大小写。 */
  name: z.string(),
  /** 网址里使用的规范名，小写。 */
  slug: z.string(),
  /** 一句话用途。 */
  summary: z.string(),
  task: TaskId,
  visibility: z.enum(['public']),
  state: RepoState,
  /** 是否已有公开版本；没有时只有本人可见（私有草稿）。 */
  published: z.boolean(),
  license: LicenseId.nullable(),
  formats: z.array(WeightFormat),
  /** 最新版本的总大小。 */
  totalSizeBytes: byteCount(),
  starCount: count(),
  /** 口径：成功签发的独立下载会话数。 */
  downloadCount: count(),
  latestVersion: z.string().nullable(),
  latestReleaseId: uuid().nullable(),
  createdAt: timestamp(),
  /** 最近一次发布的时间；尚未发布时为创建时间。 */
  updatedAt: timestamp(),
};

export const RepoSummary = z.object(repoSummaryShape).meta({ id: 'RepoSummary' });

export const RepoPage = page(RepoSummary).meta({ id: 'RepoPage' });

export const RepoDetail = z
  .object({
    ...repoSummaryShape,
    /** 版本戳：修改仓库时放进 If-Match。 */
    revision: z.int(),
    /** 本人或管理员可见：进行中的草稿。 */
    draftReleaseId: uuid().nullable(),
    /** 仓库被下架时的处置记录；只对本人和管理员返回，其他人收到 410。 */
    moderation: z.object({ takenDownAt: timestamp(), reason: z.string() }).nullable(),
    viewer: z.object({ starred: z.boolean(), isOwner: z.boolean(), canEdit: z.boolean() }),
  })
  .meta({ id: 'RepoDetail' });

export const CreateRepoRequest = z
  .strictObject({
    name: z.string().min(1).max(100),
    summary: z.string().max(200),
    task: TaskId,
  })
  .meta({ id: 'CreateRepoRequest' });

export const UpdateRepoRequest = z
  .strictObject({ summary: z.string().max(200).optional(), task: TaskId.optional() })
  .meta({ id: 'UpdateRepoRequest' });

export const StarState = z
  .object({ starred: z.boolean(), starCount: count() })
  .meta({ id: 'StarState', description: '当前用户对仓库的星标状态与仓库星标总数' });

// ---------------------------------------------------------------------------
// 版本与文件
// ---------------------------------------------------------------------------

export const FileFailure = z
  .object({ code: z.string(), message: z.string() })
  .meta({ id: 'FileFailure' });

export const ReleaseFile = z
  .object({
    id: uuid(),
    /** 仓库内的规范路径。 */
    path: z.string(),
    sizeBytes: byteCount(),
    /** 服务端独立计算的摘要；校验完成前为 null。 */
    sha256: sha256Hex().nullable(),
    format: FileFormat,
    state: FileState,
    moderation: ModerationState,
    failure: FileFailure.nullable(),
    /** 进行中的上传会话；本人可见。 */
    upload: z.object({ id: uuid(), status: UploadStatus, expiresAt: timestamp() }).nullable(),
    /** 格式检查得到的摘要信息，例如 GGUF 的架构与量化方式。 */
    details: z.record(z.string(), z.unknown()).nullable(),
    createdAt: timestamp(),
  })
  .meta({ id: 'ReleaseFile' });

export const ManifestFile = z
  .object({
    id: uuid(),
    path: z.string(),
    sizeBytes: byteCount(),
    sha256: sha256Hex(),
    format: FileFormat,
  })
  .meta({ id: 'ManifestFile' });

export const ManifestCard = z
  .object({
    summary: z.string(),
    task: TaskId,
    description: z.string(),
    examples: z.array(CardExample),
    provenance: CardProvenance,
    intendedUse: z.string(),
    limitations: z.string(),
    devices: z.array(CardDevice),
  })
  .meta({ id: 'ManifestCard', description: '发布时的模型卡快照' });

export const Manifest = z
  .object({
    schemaVersion: z.literal(1),
    releaseId: uuid(),
    /** 发布者用户名。 */
    owner: z.string(),
    /** 仓库的规范名。 */
    repo: z.string(),
    version: z.string(),
    license: LicenseId,
    licenseName: z.string().nullable(),
    licenseUrl: z.string().nullable(),
    card: ManifestCard,
    files: z.array(ManifestFile),
    totalSizeBytes: byteCount(),
    publishedAt: timestamp(),
  })
  .meta({ id: 'Manifest', description: '发布后不再变化的版本清单' });

const releaseSummaryShape = {
  id: uuid(),
  repoId: uuid(),
  /** 草稿可以暂时没有版本号。 */
  version: z.string().nullable(),
  state: ReleaseState,
  license: LicenseId.nullable(),
  totalSizeBytes: byteCount(),
  fileCount: count(),
  isLatest: z.boolean(),
  createdAt: timestamp(),
  updatedAt: timestamp(),
  publishedAt: timestamp().nullable(),
};

export const ReleaseSummary = z.object(releaseSummaryShape).meta({ id: 'ReleaseSummary' });

export const ReleasePage = page(ReleaseSummary).meta({ id: 'ReleasePage' });

export const ReleaseDetail = z
  .object({
    ...releaseSummaryShape,
    /** 版本戳：修改草稿时放进 If-Match。 */
    revision: z.int(),
    repo: z.object({
      id: uuid(),
      owner: UserRef,
      name: z.string(),
      slug: z.string(),
      summary: z.string(),
      task: TaskId,
      state: RepoState,
    }),
    licenseName: z.string().nullable(),
    licenseUrl: z.string().nullable(),
    card: Card,
    files: z.array(ReleaseFile),
    /** 已发布版本的固定清单；草稿为 null。 */
    manifest: Manifest.nullable(),
    /** 已发布版本的永久链接（指向网页的版本页）；草稿为 null。 */
    permalink: z.string().nullable(),
    /** 版本被撤下或下架时的记录；只对本人和管理员返回，其他人收到 410。 */
    removal: z
      .object({ by: z.enum(['owner', 'admin']), at: timestamp(), reason: z.string().nullable() })
      .nullable(),
    viewer: z.object({ canEdit: z.boolean() }),
  })
  .meta({ id: 'ReleaseDetail' });

export const CreateReleaseRequest = z
  .strictObject({
    version: z.string().min(1).max(64).optional(),
    license: LicenseId.optional(),
    /** 沿用上一个已发布版本的文件（引用同一份已校验内容，不重复占用配额）。 */
    copyFromLatest: z.boolean().optional(),
  })
  .meta({ id: 'CreateReleaseRequest' });

export const UpdateReleaseRequest = z
  .strictObject({
    version: z.string().min(1).max(64).nullable().optional(),
    license: LicenseId.nullable().optional(),
    /** 选择「其他许可证」时必填。 */
    licenseName: z.string().max(200).nullable().optional(),
    licenseUrl: z
      .string()
      .max(500)
      .refine(isHttpUrl, { error: '请填写以 http:// 或 https:// 开头的完整链接。' })
      .nullable()
      .optional(),
    card: Card.optional(),
  })
  .meta({ id: 'UpdateReleaseRequest' });

export const PublishRequest = z
  .strictObject({
    /**
     * 可选的并发保护：客户端认为的当前最新版本。与服务端不一致时返回 409，
     * 防止基于过期状态的发布覆盖更新的发布。尚无已发布版本时传 null。
     */
    expectedLatestReleaseId: uuid().nullable().optional(),
  })
  .meta({ id: 'PublishRequest' });

// ---------------------------------------------------------------------------
// 上传
// ---------------------------------------------------------------------------

export const UploadedPart = z
  .object({ partNumber: z.int().min(1), etag: z.string(), sizeBytes: byteCount() })
  .meta({ id: 'UploadedPart' });

export const UploadSession = z
  .object({
    id: uuid(),
    releaseId: uuid(),
    fileId: uuid(),
    path: z.string(),
    sizeBytes: byteCount(),
    /** 固定分片大小；末片可以更小。 */
    partSizeBytes: byteCount(),
    partCount: z.int().min(1),
    status: UploadStatus,
    /** 会话期限。继续签发分片会顺延，超过期限后由后台中止并释放配额。 */
    expiresAt: timestamp(),
    /**
     * 创建会话时声明的整文件 SHA-256（没有声明时为 null）。
     * 续传时客户端用它确认重新选择的是同一个文件，不必等到合并后才发现内容不同。
     */
    declaredSha256: sha256Hex().nullable(),
    /** 对象存储上已经存在的分片（以存储侧为准）；只在上传中返回。 */
    uploadedParts: z.array(UploadedPart),
    nextPartsCursor: z.string().nullable(),
    failure: FileFailure.nullable(),
  })
  .meta({ id: 'UploadSession' });

export const CreateUploadRequest = z
  .strictObject({
    path: z.string().min(1).max(1024),
    sizeBytes: z.int().min(1),
    /** 已知摘要时提供：仓库内已有相同内容则直接复用，不必重传。 */
    sha256: sha256Hex().optional(),
  })
  .meta({ id: 'CreateUploadRequest' });

export const CreateUploadResponse = z
  .object({
    /** true 表示复用了仓库内已校验的相同内容，没有创建上传会话。 */
    reused: z.boolean(),
    upload: UploadSession.nullable(),
    file: ReleaseFile,
  })
  .meta({ id: 'CreateUploadResponse' });

export const SignPartsRequest = z
  .strictObject({
    partNumbers: z
      .array(z.int().min(1).max(MULTIPART_LIMITS.maxParts))
      .min(1)
      .max(MAX_PARTS_PER_SIGN_REQUEST),
  })
  .meta({ id: 'SignPartsRequest' });

export const SignedPart = z
  .object({
    partNumber: z.int().min(1),
    /** 短时有效，只能向这个对象、这次会话的这一片写入。请求时不要附带 Cookie。 */
    url: z.string(),
    method: z.literal('PUT'),
    /** 这一片必须恰好是这么多字节；长度已绑定在签名里。 */
    sizeBytes: byteCount(),
    expiresAt: timestamp(),
  })
  .meta({ id: 'SignedPart' });

export const SignPartsResponse = z
  .object({ parts: z.array(SignedPart) })
  .meta({ id: 'SignPartsResponse' });

export const CompleteUploadRequest = z
  .strictObject({
    /** 客户端对整个文件计算的 SHA-256；服务端独立重算并比对。 */
    sha256: sha256Hex(),
    /** 可选：客户端记录的分片 ETag，服务端与存储侧核对。 */
    parts: z
      .array(z.strictObject({ partNumber: z.int().min(1), etag: z.string().min(1).max(200) }))
      .max(MULTIPART_LIMITS.maxParts)
      .optional(),
    /**
     * 可选：这次上传里，客户端向对象存储传分片的次数和其中失败的次数（断网和用户暂停不算）。
     * 只用于统计分片失败率，不影响上传结果。
     */
    partStats: z
      .strictObject({ attempts: z.int().min(0).max(10_000_000), failures: z.int().min(0).max(10_000_000) })
      .optional(),
  })
  .meta({ id: 'CompleteUploadRequest' });

// ---------------------------------------------------------------------------
// 下载
// ---------------------------------------------------------------------------

export const DownloadGrant = z
  .object({
    /** 短期有效的下载地址，直接指向对象存储。不要长期保存或分享。 */
    url: z.string(),
    expiresAt: timestamp(),
    sizeBytes: byteCount(),
    sha256: sha256Hex(),
    path: z.string(),
    fileName: z.string(),
    /** 下载会话。续传时带回同一个会话，不会被重复计数。 */
    sessionId: uuid(),
  })
  .meta({ id: 'DownloadGrant' });

// ---------------------------------------------------------------------------
// 举报与处置
// ---------------------------------------------------------------------------

export const CreateReportRequest = z
  .strictObject({
    targetType: z.enum(['repo', 'release']),
    targetId: uuid(),
    category: ReportCategory,
    details: z.string().min(10).max(5000),
    /** 未登录时必填，用于回复处理结果。 */
    contactEmail: z.email().max(254).optional(),
    /** 是否以权利人或其代理人的身份提出。 */
    rightsHolder: z.boolean().optional(),
  })
  .meta({ id: 'CreateReportRequest' });

export const ReportReceipt = z
  .object({
    id: uuid(),
    status: ReportStatusValue,
    /** 查询处理进度的凭证，只在提交时返回一次。 */
    trackingCode: z.string(),
    createdAt: timestamp(),
  })
  .meta({ id: 'ReportReceipt' });

export const ReportStatus = z
  .object({
    id: uuid(),
    status: ReportStatusValue,
    category: ReportCategory,
    createdAt: timestamp(),
    decidedAt: timestamp().nullable(),
    /** 处置动作；尚未处理时为 null。 */
    action: ReportAction.nullable(),
    /** 处置理由。 */
    reason: z.string().nullable(),
  })
  .meta({ id: 'ReportStatus' });

export const AdminReport = z
  .object({
    id: uuid(),
    status: ReportStatusValue,
    category: ReportCategory,
    details: z.string(),
    targetType: z.enum(['repo', 'release']),
    target: z.object({
      repoId: uuid(),
      releaseId: uuid().nullable(),
      owner: z.string(),
      ownerId: uuid(),
      name: z.string(),
      slug: z.string(),
      version: z.string().nullable(),
      repoState: RepoState,
      releaseState: ReleaseState.nullable(),
    }),
    reporter: z.object({
      userId: uuid().nullable(),
      handle: z.string().nullable(),
      contactEmail: z.string().nullable(),
      rightsHolder: z.boolean(),
    }),
    createdAt: timestamp(),
    decision: z
      .object({
        action: ReportAction,
        reason: z.string(),
        decidedBy: z.string().nullable(),
        decidedAt: timestamp(),
      })
      .nullable(),
  })
  .meta({ id: 'AdminReport' });

export const AdminReportPage = page(AdminReport).meta({ id: 'AdminReportPage' });

export const ReportDecisionRequest = z
  .strictObject({
    action: ReportAction,
    reason: z.string().min(3).max(2000),
    /** 加急处置：跳过回收期，立即清除对象。清除后不能恢复。 */
    purge: z.boolean().optional(),
  })
  .meta({ id: 'ReportDecisionRequest' });

export const ModerationRequest = z
  .strictObject({
    reason: z.string().min(3).max(2000),
    /** 加急处置：跳过回收期，立即清除对象。清除后不能恢复。 */
    purge: z.boolean().optional(),
  })
  .meta({ id: 'ModerationRequest' });

export const ReasonRequest = z
  .strictObject({ reason: z.string().min(3).max(2000) })
  .meta({ id: 'ReasonRequest' });

export const AdminUser = z
  .object({
    id: uuid(),
    handle: z.string(),
    displayName: z.string(),
    role: UserRole,
    accountState: z.enum(['active', 'frozen', 'deleted']),
    frozenReason: z.string().nullable(),
    createdAt: timestamp(),
    repoCount: count(),
    quota: Quota.nullable(),
  })
  .meta({ id: 'AdminUser' });

export const AdminUserPage = page(AdminUser).meta({ id: 'AdminUserPage' });

export const UpdateQuotaRequest = z
  .strictObject({
    storageLimitBytes: byteCount().optional(),
    maxFileBytes: byteCount().optional(),
    maxReleaseBytes: byteCount().optional(),
    maxConcurrentUploads: z.int().min(0).max(64).optional(),
    reason: z.string().min(3).max(2000),
  })
  .meta({ id: 'UpdateQuotaRequest' });

export const AuditEvent = z
  .object({
    id: z.string(),
    actor: z.object({
      id: uuid().nullable(),
      handle: z.string().nullable(),
      kind: z.enum(['user', 'admin', 'system']),
    }),
    action: z.string(),
    objectType: z.string(),
    objectId: z.string(),
    reason: z.string().nullable(),
    metadata: z.record(z.string(), z.unknown()),
    requestId: z.string().nullable(),
    createdAt: timestamp(),
  })
  .meta({ id: 'AuditEvent', description: '审计记录：操作者、对象、理由与时间' });

export const AuditPage = page(AuditEvent).meta({ id: 'AuditPage' });

export const OpsStats = z
  .object({
    generatedAt: timestamp(),
    users: z.object({ total: count(), frozen: count() }),
    repos: z.object({ total: count(), published: count(), takenDown: count() }),
    storage: z.object({
      /** 已校验且仍被引用的字节数。 */
      liveBytes: byteCount(),
      /** 进行中的上传预留的字节数。 */
      reservedBytes: byteCount(),
      /** 引用归零、等待回收的字节数。 */
      pendingGcBytes: byteCount(),
      hardCapBytes: byteCount().nullable(),
      uploadsPaused: z.boolean(),
      /** 对象备份（另一个桶、另一套凭证）的进度。 */
      backup: z.object({
        /** 最近一轮备份结束的时间；从来没有运行过时为 null。 */
        lastRunAt: timestamp().nullable(),
        /** 应当有备份、还没有的内容。 */
        pendingObjects: count(),
        pendingBytes: byteCount(),
        /** 其中等得最久的一份已经等了多少秒。 */
        oldestPendingSeconds: z.int().nullable(),
      }),
    }),
    uploads: z.object({
      active: count(),
      verifying: count(),
      /** 等待校验最久的一个已经等了多少秒。 */
      oldestVerifyingSeconds: z.int().nullable(),
      failedLast24h: count(),
      /** 近 24 小时浏览器上报的分片上传次数（上传完成时上报）。 */
      partAttemptsLast24h: count(),
      partFailuresLast24h: count(),
      /** 分片失败率，0 到 1；近 24 小时没有上报时为 null。 */
      partFailureRate: z.number().min(0).max(1).nullable(),
    }),
    api: z.object({
      /** 近一段时间：巡检按这个窗口判断要不要告警。 */
      recent: z.object({
        windowMinutes: z.int(),
        requests: count(),
        /** 服务端出错（5xx）的次数；功能被主动停用或尚未接入时的 503 不算。 */
        serverErrors: count(),
        /** 错误率，0 到 1；窗口内没有请求时为 null。 */
        errorRate: z.number().min(0).max(1).nullable(),
      }),
      last24h: z.object({
        requests: count(),
        serverErrors: count(),
        errorRate: z.number().min(0).max(1).nullable(),
      }),
    }),
    jobs: z.object({
      queued: count(),
      running: count(),
      dead: count(),
      oldestQueuedSeconds: z.int().nullable(),
    }),
    reports: z.object({ open: count() }),
    cost: z.object({
      /** 统计月份，UTC，例如 2026-12。 */
      month: z.string(),
      classAOperations: count(),
      classBOperations: count(),
      /** 按公布单价估算的本月对象存储费用（美元），不含免费额度与其他服务。 */
      estimatedUsd: z.number(),
      budgetUsd: z.number().nullable(),
    }),
  })
  .meta({ id: 'OpsStats', description: '运行指标' });

// ---------------------------------------------------------------------------
// 查询参数与路径参数
// ---------------------------------------------------------------------------

export const ListReposQuery = z.object({
  /** 搜索词：匹配用户名、仓库名和用途。多个词用空格分隔，需全部命中。 */
  q: z.string().max(200).optional(),
  task: TaskId.optional(),
  format: WeightFormat.optional(),
  license: LicenseId.optional(),
  /** 只看某个用户名下的公开仓库。 */
  owner: z.string().max(39).optional(),
  sort: z.enum(['updated', 'stars']).default('updated'),
  cursor: cursor().optional(),
  limit: pageLimit(),
});

export const PageQuery = z.object({ cursor: cursor().optional(), limit: pageLimit() });

export const GetUploadQuery = z.object({
  /** 上一页返回的 nextPartsCursor。 */
  partsCursor: z.string().max(16).optional(),
  partsLimit: z.coerce.number().int().min(1).max(1000).default(1000),
});

export const DownloadQuery = z.object({
  /** 续传或重取失效签名时带上之前的下载会话，不重复计数。 */
  session: uuid().optional(),
});

export const ReportStatusQuery = z.object({ code: z.string().min(8).max(128) });

export const AdminListReportsQuery = z.object({
  status: ReportStatusValue.optional(),
  cursor: cursor().optional(),
  limit: pageLimit(),
});

export const AdminListReposQuery = z.object({
  state: RepoState.optional(),
  q: z.string().max(200).optional(),
  cursor: cursor().optional(),
  limit: pageLimit(),
});

export const AdminListUsersQuery = z.object({
  q: z.string().max(100).optional(),
  cursor: cursor().optional(),
  limit: pageLimit(),
});

export const AdminAuditQuery = z.object({
  objectType: z.string().max(40).optional(),
  objectId: z.string().max(80).optional(),
  action: z.string().max(80).optional(),
  cursor: cursor().optional(),
  limit: pageLimit(),
});

export const LoginQuery = z.object({
  /** 登录完成后回到的站内路径。 */
  returnTo: z.string().max(512).optional(),
});

export const CallbackQuery = z.object({
  code: z.string().max(2048).optional(),
  state: z.string().max(512).optional(),
  error: z.string().max(200).optional(),
  error_description: z.string().max(1000).optional(),
});

export const IdParams = z.object({ id: uuid() });
export const RepoPathParams = z.object({ owner: z.string().min(1).max(39), slug: z.string().min(1).max(100) });
export const RepoVersionParams = z.object({
  owner: z.string().min(1).max(39),
  slug: z.string().min(1).max(100),
  version: z.string().min(1).max(64),
});
export const ReleaseFileParams = z.object({ id: uuid(), fileId: uuid() });
export const ProviderParams = z.object({ provider: z.string().min(1).max(40) });
export const HandleParams = z.object({ handle: z.string().min(1).max(39) });
export const SessionIdParams = z.object({ sessionId: uuid() });
