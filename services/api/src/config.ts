/**
 * 运行配置：全部来自环境变量，模板与说明见仓库根目录的 .env.example。
 *
 * 数据库、对象存储、登录方式都可以缺省：缺哪一项，对应的接口返回明确的
 * 「尚未接入」错误，其余功能照常工作。这样没有云凭证时也能部署并逐项验证。
 */
import { DEFAULT_LIMITS, GIB, MULTIPART_LIMITS } from '@damox/contracts';
import { sha256Hex } from './lib/crypto';
import type { LogLevel } from './lib/logger';

export type Environment = 'local' | 'test' | 'staging' | 'production';

export interface StorageConfig {
  /** 服务端访问对象存储用的地址。 */
  endpoint: string;
  /** 写进预签名地址、供浏览器直连的地址。R2 上与 endpoint 相同（S3 API 域）。 */
  publicEndpoint: string;
  region: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  /** 对象键前缀，用于在同一个桶里区分用途；生产与预发布应当使用不同的桶。 */
  keyPrefix: string;
}

/** 对象备份的去处：另一个桶，用另一套凭证。 */
export interface BackupConfig extends StorageConfig {
  /** 主桶里的对象删除之后，备份里的副本再留多少天。应当不短于数据库按时间点恢复能回到的最早时间。 */
  retentionDays: number;
}

export interface GithubAuthConfig {
  clientId: string;
  clientSecret: string;
  authorizeUrl: string;
  tokenUrl: string;
  apiUrl: string;
}

export interface OidcAuthConfig {
  /** 身份提供方在本系统里的标识，写入 identities.provider。 */
  id: string;
  /** 登录按钮上显示的名字。 */
  name: string;
  issuer: string;
  clientId: string;
  clientSecret: string;
  scopes: string;
}

export interface Config {
  env: Environment;
  /** 网页的对外地址，不带结尾斜杠。永久链接、登录回跳和来源校验都以它为准。 */
  publicBaseUrl: string;
  /** API 的对外地址（含 /v1），登录回调地址由它拼出。 */
  apiPublicUrl: string;
  /** 允许发起写请求的来源。 */
  allowedOrigins: string[];
  cookieSecure: boolean;
  /** 用于派生访客标识等内部用途的密钥。 */
  appSecret: string;
  database: { url: string | null; poolMax: number };
  storage: StorageConfig | null;
  /** 对象备份。只在执行备份的地方设置（worker 或运维用的机器），网页函数不需要、也不应该拿到这套凭证。 */
  backup: BackupConfig | null;
  auth: {
    registrationOpen: boolean;
    github: GithubAuthConfig | null;
    oidc: OidcAuthConfig | null;
    /** 登录时自动授予管理员角色的身份，形如 github:12345。 */
    adminIdentities: string[];
    sessionTtlSeconds: number;
  };
  limits: {
    maxFileBytes: number;
    maxReleaseBytes: number;
    accountBytes: number;
    maxConcurrentUploads: number;
    maxAuxFileBytes: number;
    maxFilesPerRelease: number;
    maxReposPerUser: number;
    partSizeBytes: number;
    /** 上传会话无活动多久后过期。 */
    uploadSessionTtlSeconds: number;
    /** 上传会话从创建起最长存活多久。 */
    uploadMaxLifetimeSeconds: number;
    partUrlTtlSeconds: number;
    downloadUrlTtlSeconds: number;
    /** 文件引用归零后的回收期。 */
    blobGcGraceSeconds: number;
    /** 同一分片最多签发多少次。 */
    maxSignsPerPart: number;
    /** 全站进行中的上传合计可以预留多少字节（临时存储预算）。 */
    tempStorageBudgetBytes: number;
    /** 全站存量的硬上限；达到后暂停新上传。null 表示不设。 */
    storageHardCapBytes: number | null;
    /** 对象存储的月度预算（美元）；80% 时通知，100% 时暂停新上传。null 表示不设。 */
    monthlyBudgetUsd: number | null;
  };
  rateLimits: {
    signPerMinute: number;
    uploadCreatePerHour: number;
    repoCreatePerHour: number;
    reportsPerHour: number;
    downloadGrantsPerHour: number;
    authStartsPerHour: number;
  };
  /** 保护内部定时接口的密钥。 */
  cronSecret: string | null;
  /** 预算与异常告警的通知地址（接收 JSON 的 Webhook）。 */
  alertWebhookUrl: string | null;
  /** 是否信任代理写入的 X-Forwarded-For。 */
  trustProxy: boolean;
  /** 用契约校验每个响应；只在测试里打开。 */
  validateResponses: boolean;
  logLevel: LogLevel;
  /** 配置上的提醒，例如缺少建议设置的变量。启动时写入日志。 */
  warnings: string[];
}

type Env = Record<string, string | undefined>;

class ConfigError extends Error {
  constructor(message: string) {
    super(`配置错误：${message}`);
    this.name = 'ConfigError';
  }
}

function text(env: Env, name: string): string | null {
  const value = env[name]?.trim();
  return value ? value : null;
}

function integer(env: Env, name: string, fallback: number): number {
  const raw = text(env, name);
  if (raw === null) return fallback;
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < 0) throw new ConfigError(`${name} 应为非负整数，实际是「${raw}」`);
  return value;
}

function optionalNumber(env: Env, name: string): number | null {
  const raw = text(env, name);
  if (raw === null) return null;
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 0) throw new ConfigError(`${name} 应为非负数，实际是「${raw}」`);
  return value;
}

function flag(env: Env, name: string, fallback: boolean): boolean {
  const raw = text(env, name)?.toLowerCase();
  if (raw === undefined || raw === null) return fallback;
  if (['1', 'true', 'yes', 'on'].includes(raw)) return true;
  if (['0', 'false', 'no', 'off'].includes(raw)) return false;
  throw new ConfigError(`${name} 应为 true 或 false，实际是「${raw}」`);
}

function list(env: Env, name: string): string[] {
  return (text(env, name) ?? '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

function origin(url: string, name: string): string {
  try {
    return new URL(url).origin;
  } catch {
    throw new ConfigError(`${name} 不是合法的网址：「${url}」`);
  }
}

function trimSlash(url: string): string {
  return url.replace(/\/+$/, '');
}

function resolveEnvironment(env: Env): Environment {
  const explicit = text(env, 'DAMOX_ENV');
  if (explicit) {
    if (!['local', 'test', 'staging', 'production'].includes(explicit)) {
      throw new ConfigError(`DAMOX_ENV 应为 local、test、staging 或 production，实际是「${explicit}」`);
    }
    return explicit as Environment;
  }
  const vercel = text(env, 'VERCEL_ENV');
  if (vercel === 'production') return 'production';
  if (vercel === 'preview') return 'staging';
  return 'local';
}

function resolvePublicBaseUrl(env: Env): string {
  const explicit = text(env, 'PUBLIC_BASE_URL');
  if (explicit) return trimSlash(explicit);
  const vercelEnv = text(env, 'VERCEL_ENV');
  const production = text(env, 'VERCEL_PROJECT_PRODUCTION_URL');
  if (vercelEnv === 'production' && production) return `https://${production}`;
  const deployment = text(env, 'VERCEL_BRANCH_URL') ?? text(env, 'VERCEL_URL');
  if (deployment) return `https://${deployment}`;
  return 'http://localhost:3000';
}

function loadStorage(env: Env): StorageConfig | null {
  const endpoint = text(env, 'S3_ENDPOINT');
  const bucket = text(env, 'S3_BUCKET');
  const accessKeyId = text(env, 'S3_ACCESS_KEY_ID');
  const secretAccessKey = text(env, 'S3_SECRET_ACCESS_KEY');
  const provided = [endpoint, bucket, accessKeyId, secretAccessKey].filter(Boolean).length;
  if (provided === 0) return null;
  if (provided < 4) {
    throw new ConfigError('对象存储需要同时设置 S3_ENDPOINT、S3_BUCKET、S3_ACCESS_KEY_ID 和 S3_SECRET_ACCESS_KEY');
  }
  const prefix = (text(env, 'S3_KEY_PREFIX') ?? '').replace(/^\/+|\/+$/g, '');
  return {
    endpoint: trimSlash(endpoint!),
    publicEndpoint: trimSlash(text(env, 'S3_PUBLIC_ENDPOINT') ?? endpoint!),
    region: text(env, 'S3_REGION') ?? 'auto',
    bucket: bucket!,
    accessKeyId: accessKeyId!,
    secretAccessKey: secretAccessKey!,
    keyPrefix: prefix ? `${prefix}/` : '',
  };
}

function loadBackup(env: Env, environment: Environment, storage: StorageConfig | null, warnings: string[]): BackupConfig | null {
  const endpoint = text(env, 'BACKUP_S3_ENDPOINT');
  const bucket = text(env, 'BACKUP_S3_BUCKET');
  const accessKeyId = text(env, 'BACKUP_S3_ACCESS_KEY_ID');
  const secretAccessKey = text(env, 'BACKUP_S3_SECRET_ACCESS_KEY');
  const provided = [endpoint, bucket, accessKeyId, secretAccessKey].filter(Boolean).length;
  if (provided === 0) return null;
  if (provided < 4) {
    throw new ConfigError(
      '对象备份需要同时设置 BACKUP_S3_ENDPOINT、BACKUP_S3_BUCKET、BACKUP_S3_ACCESS_KEY_ID 和 BACKUP_S3_SECRET_ACCESS_KEY',
    );
  }
  const prefix = (text(env, 'BACKUP_S3_KEY_PREFIX') ?? '').replace(/^\/+|\/+$/g, '');
  const backup: BackupConfig = {
    endpoint: trimSlash(endpoint!),
    publicEndpoint: trimSlash(endpoint!),
    region: text(env, 'BACKUP_S3_REGION') ?? 'auto',
    bucket: bucket!,
    accessKeyId: accessKeyId!,
    secretAccessKey: secretAccessKey!,
    keyPrefix: prefix ? `${prefix}/` : '',
    retentionDays: integer(env, 'BACKUP_RETENTION_DAYS', 35),
  };
  if (backup.retentionDays < 1) throw new ConfigError('BACKUP_RETENTION_DAYS 至少为 1');
  if (storage) {
    // 备份放在主桶的同一个位置等于没有备份：一次误删或者一个泄露的密钥会同时毁掉两份。
    if (storage.endpoint === backup.endpoint && storage.bucket === backup.bucket) {
      throw new ConfigError('BACKUP_S3_BUCKET 不能和 S3_BUCKET 是同一个桶');
    }
    if (storage.accessKeyId === backup.accessKeyId) {
      const message = '备份桶和主桶用的是同一个访问密钥：备份应当使用只对备份桶有效的单独密钥（BACKUP_S3_ACCESS_KEY_ID）。';
      if (environment === 'staging' || environment === 'production') throw new ConfigError(message);
      warnings.push(message);
    }
  }
  return backup;
}

export function loadConfig(env: Env = process.env): Config {
  const warnings: string[] = [];
  const environment = resolveEnvironment(env);
  const publicBaseUrl = resolvePublicBaseUrl(env);
  const publicOrigin = origin(publicBaseUrl, 'PUBLIC_BASE_URL');
  const apiPublicUrl = trimSlash(text(env, 'API_PUBLIC_URL') ?? `${publicBaseUrl}/api/v1`);
  // 同一次部署在 Vercel 上还有部署专属和分支专属的域名，它们指向的是同一份代码。
  const deploymentOrigins = [text(env, 'VERCEL_URL'), text(env, 'VERCEL_BRANCH_URL')]
    .filter((host): host is string => host !== null)
    .map((host) => `https://${host}`);
  const allowedOrigins = Array.from(
    new Set([
      publicOrigin,
      ...deploymentOrigins,
      ...list(env, 'ALLOWED_ORIGINS').map((item) => origin(item, 'ALLOWED_ORIGINS')),
    ]),
  );

  const databaseUrl = text(env, 'DATABASE_URL');
  if (!databaseUrl) warnings.push('未设置 DATABASE_URL：需要数据库的接口会返回 503。');

  let appSecret = text(env, 'APP_SECRET');
  if (!appSecret) {
    // 没有显式设置时由数据库地址派生：各实例一致，且不会出现在代码或日志里。
    appSecret = sha256Hex(`damox-app-secret:${databaseUrl ?? publicBaseUrl}`);
    if (environment === 'staging' || environment === 'production') {
      warnings.push('未设置 APP_SECRET：已由数据库地址派生。建议设置一个独立的随机值。');
    }
  }

  const storage = loadStorage(env);
  if (!storage) warnings.push('未设置对象存储（S3_*）：上传和下载接口会返回 503。');
  const backup = loadBackup(env, environment, storage, warnings);

  const githubId = text(env, 'GITHUB_CLIENT_ID');
  const githubSecret = text(env, 'GITHUB_CLIENT_SECRET');
  if (Boolean(githubId) !== Boolean(githubSecret)) {
    throw new ConfigError('GITHUB_CLIENT_ID 和 GITHUB_CLIENT_SECRET 需要同时设置');
  }
  const github: GithubAuthConfig | null =
    githubId && githubSecret
      ? {
          clientId: githubId,
          clientSecret: githubSecret,
          authorizeUrl: text(env, 'GITHUB_AUTHORIZE_URL') ?? 'https://github.com/login/oauth/authorize',
          tokenUrl: text(env, 'GITHUB_TOKEN_URL') ?? 'https://github.com/login/oauth/access_token',
          apiUrl: trimSlash(text(env, 'GITHUB_API_URL') ?? 'https://api.github.com'),
        }
      : null;

  const oidcIssuer = text(env, 'OIDC_ISSUER');
  const oidcClientId = text(env, 'OIDC_CLIENT_ID');
  const oidcClientSecret = text(env, 'OIDC_CLIENT_SECRET');
  const oidcProvided = [oidcIssuer, oidcClientId, oidcClientSecret].filter(Boolean).length;
  if (oidcProvided !== 0 && oidcProvided !== 3) {
    throw new ConfigError('OIDC 登录需要同时设置 OIDC_ISSUER、OIDC_CLIENT_ID 和 OIDC_CLIENT_SECRET');
  }
  const oidc: OidcAuthConfig | null =
    oidcProvided === 3
      ? {
          id: text(env, 'OIDC_PROVIDER_ID') ?? 'oidc',
          name: text(env, 'OIDC_PROVIDER_NAME') ?? '单点登录',
          issuer: trimSlash(oidcIssuer!),
          clientId: oidcClientId!,
          clientSecret: oidcClientSecret!,
          scopes: text(env, 'OIDC_SCOPES') ?? 'openid profile',
        }
      : null;
  if (oidc && !/^[a-z0-9-]{1,40}$/.test(oidc.id)) {
    throw new ConfigError('OIDC_PROVIDER_ID 只能使用小写字母、数字和连字符');
  }
  if (oidc?.id === 'github') throw new ConfigError('OIDC_PROVIDER_ID 不能是 github');

  // 预发布和生产环境里，登录凭证和会话只能走 HTTPS。本地测试用的身份服务（HTTP）因此不可能被接到线上。
  if (environment === 'staging' || environment === 'production') {
    const mustBeHttps: Array<[string, string | null | undefined]> = [
      ['PUBLIC_BASE_URL', publicBaseUrl],
      ['API_PUBLIC_URL', apiPublicUrl],
      ['OIDC_ISSUER', oidc?.issuer],
      ['GITHUB_AUTHORIZE_URL', github?.authorizeUrl],
      ['GITHUB_TOKEN_URL', github?.tokenUrl],
      ['GITHUB_API_URL', github?.apiUrl],
    ];
    for (const [name, value] of mustBeHttps) {
      if (value && !value.startsWith('https://')) {
        throw new ConfigError(`${name} 在预发布和生产环境必须是 https:// 地址，实际是「${value}」`);
      }
    }
  }
  if (!github && !oidc) warnings.push('未设置任何登录方式（GITHUB_* 或 OIDC_*）：无法登录。');

  const partSizeBytes = integer(env, 'UPLOAD_PART_SIZE_BYTES', DEFAULT_LIMITS.partSizeBytes);
  const maxFileBytes = integer(env, 'LIMIT_MAX_FILE_BYTES', DEFAULT_LIMITS.maxFileBytes);
  if (partSizeBytes < MULTIPART_LIMITS.minPartSizeBytes || partSizeBytes > MULTIPART_LIMITS.maxPartSizeBytes) {
    throw new ConfigError('UPLOAD_PART_SIZE_BYTES 必须在 5 MiB 到 5 GiB 之间（S3 分片协议的限制）');
  }
  if (Math.ceil(maxFileBytes / partSizeBytes) > MULTIPART_LIMITS.maxParts) {
    throw new ConfigError('LIMIT_MAX_FILE_BYTES 按当前分片大小会超过 10000 片，请调大 UPLOAD_PART_SIZE_BYTES');
  }

  const uploadSessionTtlSeconds = integer(env, 'UPLOAD_SESSION_TTL_SECONDS', 24 * 3600);
  const cronSecret = text(env, 'CRON_SECRET');

  return {
    env: environment,
    publicBaseUrl,
    apiPublicUrl,
    allowedOrigins,
    cookieSecure: flag(env, 'COOKIE_SECURE', publicBaseUrl.startsWith('https://')),
    appSecret,
    database: { url: databaseUrl, poolMax: integer(env, 'DATABASE_POOL_MAX', 5) },
    storage,
    backup,
    auth: {
      registrationOpen: flag(env, 'REGISTRATION_OPEN', environment === 'local' || environment === 'test'),
      github,
      oidc,
      adminIdentities: list(env, 'ADMIN_IDENTITIES'),
      sessionTtlSeconds: integer(env, 'SESSION_TTL_SECONDS', 30 * 24 * 3600),
    },
    limits: {
      maxFileBytes,
      maxReleaseBytes: integer(env, 'LIMIT_MAX_RELEASE_BYTES', DEFAULT_LIMITS.maxReleaseBytes),
      accountBytes: integer(env, 'LIMIT_ACCOUNT_BYTES', DEFAULT_LIMITS.accountBytes),
      maxConcurrentUploads: integer(env, 'LIMIT_CONCURRENT_UPLOADS', DEFAULT_LIMITS.maxConcurrentUploads),
      maxAuxFileBytes: integer(env, 'LIMIT_MAX_AUX_FILE_BYTES', DEFAULT_LIMITS.maxAuxFileBytes),
      maxFilesPerRelease: integer(env, 'LIMIT_MAX_FILES_PER_RELEASE', DEFAULT_LIMITS.maxFilesPerRelease),
      maxReposPerUser: integer(env, 'LIMIT_MAX_REPOS_PER_USER', DEFAULT_LIMITS.maxReposPerUser),
      partSizeBytes,
      uploadSessionTtlSeconds,
      uploadMaxLifetimeSeconds: integer(env, 'UPLOAD_MAX_LIFETIME_SECONDS', 7 * 24 * 3600),
      partUrlTtlSeconds: integer(env, 'PART_URL_TTL_SECONDS', 15 * 60),
      downloadUrlTtlSeconds: integer(env, 'DOWNLOAD_URL_TTL_SECONDS', 5 * 60),
      blobGcGraceSeconds: integer(env, 'BLOB_GC_GRACE_SECONDS', 7 * 24 * 3600),
      maxSignsPerPart: integer(env, 'LIMIT_SIGNS_PER_PART', 20),
      tempStorageBudgetBytes: integer(env, 'TEMP_STORAGE_BUDGET_BYTES', 200 * GIB),
      storageHardCapBytes: optionalNumber(env, 'STORAGE_HARD_CAP_BYTES'),
      monthlyBudgetUsd: optionalNumber(env, 'MONTHLY_BUDGET_USD'),
    },
    rateLimits: {
      signPerMinute: integer(env, 'RATE_SIGN_PER_MINUTE', 120),
      uploadCreatePerHour: integer(env, 'RATE_UPLOAD_CREATE_PER_HOUR', 600),
      repoCreatePerHour: integer(env, 'RATE_REPO_CREATE_PER_HOUR', 30),
      reportsPerHour: integer(env, 'RATE_REPORTS_PER_HOUR', 10),
      downloadGrantsPerHour: integer(env, 'RATE_DOWNLOAD_GRANTS_PER_HOUR', 600),
      authStartsPerHour: integer(env, 'RATE_AUTH_STARTS_PER_HOUR', 60),
    },
    cronSecret,
    alertWebhookUrl: text(env, 'ALERT_WEBHOOK_URL'),
    trustProxy: flag(env, 'TRUST_PROXY', Boolean(text(env, 'VERCEL'))),
    validateResponses: flag(env, 'VALIDATE_RESPONSES', environment === 'test'),
    logLevel: (text(env, 'LOG_LEVEL') as LogLevel | null) ?? (environment === 'test' ? 'silent' : 'info'),
    warnings,
  };
}

export { ConfigError };
