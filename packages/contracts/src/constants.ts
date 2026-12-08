/**
 * 全站共用的常量：任务标签、文件格式、许可证、保留名与默认限额。
 * API、异步任务和网页都从这里读取，避免各处各写一份。
 */

export const KIB = 1024;
export const MIB = 1024 * KIB;
export const GIB = 1024 * MIB;

// ---------------------------------------------------------------------------
// 小模型任务标签
// ---------------------------------------------------------------------------

export const TASK_IDS = [
  'text-generation',
  'chat',
  'text-classification',
  'information-extraction',
  'summarization',
  'translation',
  'embedding',
  'reranking',
  'code',
  'speech-recognition',
  'text-to-speech',
  'image-classification',
  'object-detection',
  'image-segmentation',
  'ocr',
  'vision-language',
  'time-series',
  'other',
] as const;

export type TaskId = (typeof TASK_IDS)[number];

export const TASK_LABELS: Record<TaskId, { zh: string; en: string }> = {
  'text-generation': { zh: '文本生成', en: 'Text generation' },
  chat: { zh: '对话', en: 'Chat' },
  'text-classification': { zh: '文本分类', en: 'Text classification' },
  'information-extraction': { zh: '信息抽取', en: 'Information extraction' },
  summarization: { zh: '摘要', en: 'Summarization' },
  translation: { zh: '翻译', en: 'Translation' },
  embedding: { zh: '向量表示', en: 'Embedding' },
  reranking: { zh: '重排序', en: 'Reranking' },
  code: { zh: '代码', en: 'Code' },
  'speech-recognition': { zh: '语音识别', en: 'Speech recognition' },
  'text-to-speech': { zh: '语音合成', en: 'Text to speech' },
  'image-classification': { zh: '图像分类', en: 'Image classification' },
  'object-detection': { zh: '目标检测', en: 'Object detection' },
  'image-segmentation': { zh: '图像分割', en: 'Image segmentation' },
  ocr: { zh: '文字识别', en: 'OCR' },
  'vision-language': { zh: '图文理解', en: 'Vision-language' },
  'time-series': { zh: '时间序列', en: 'Time series' },
  other: { zh: '其他', en: 'Other' },
};

// ---------------------------------------------------------------------------
// 文件格式
// ---------------------------------------------------------------------------

/** 可作为模型权重发布的格式。 */
export const WEIGHT_FORMATS = ['gguf', 'safetensors', 'onnx', 'tflite'] as const;
export type WeightFormat = (typeof WEIGHT_FORMATS)[number];

/** 仓库里允许出现的全部文件格式：权重，加上必要的配套文件。 */
export const FILE_FORMATS = [...WEIGHT_FORMATS, 'onnx-data', 'json', 'text'] as const;
export type FileFormat = (typeof FILE_FORMATS)[number];

export const FORMAT_LABELS: Record<FileFormat, string> = {
  gguf: 'GGUF',
  safetensors: 'SafeTensors',
  onnx: 'ONNX',
  tflite: 'TFLite',
  'onnx-data': 'ONNX 外部数据',
  json: 'JSON',
  text: '文本',
};

export function isWeightFormat(format: string): format is WeightFormat {
  return (WEIGHT_FORMATS as readonly string[]).includes(format);
}

/** 没有扩展名、但按文本文件接收的文件名（不区分大小写）。 */
export const TEXT_BASENAMES = ['license', 'licence', 'notice', 'copying', 'readme', 'authors'] as const;

// ---------------------------------------------------------------------------
// 许可证
// ---------------------------------------------------------------------------

export const LICENSE_IDS = [
  'apache-2.0',
  'mit',
  'bsd-3-clause',
  'bsd-2-clause',
  'mpl-2.0',
  'lgpl-3.0',
  'gpl-3.0',
  'agpl-3.0',
  'cc0-1.0',
  'cc-by-4.0',
  'cc-by-sa-4.0',
  'cc-by-nc-4.0',
  'cc-by-nc-sa-4.0',
  'unlicense',
  'other',
] as const;

export type LicenseId = (typeof LICENSE_IDS)[number];

export interface LicenseInfo {
  /** 展示名称。 */
  name: string;
  /** SPDX 标识；`other` 没有。 */
  spdx: string | null;
  /** 许可证全文入口；`other` 由发布者在版本里提供。 */
  url: string | null;
  /** 一句话说明，帮助发布者选择。不构成法律意见。 */
  note: string;
}

export const LICENSES: Record<LicenseId, LicenseInfo> = {
  'apache-2.0': {
    name: 'Apache License 2.0',
    spdx: 'Apache-2.0',
    url: 'https://spdx.org/licenses/Apache-2.0.html',
    note: '允许商用、修改和再分发，需保留版权与许可声明，含专利授权条款。',
  },
  mit: {
    name: 'MIT License',
    spdx: 'MIT',
    url: 'https://spdx.org/licenses/MIT.html',
    note: '允许商用、修改和再分发，需保留版权与许可声明。',
  },
  'bsd-3-clause': {
    name: 'BSD 3-Clause License',
    spdx: 'BSD-3-Clause',
    url: 'https://spdx.org/licenses/BSD-3-Clause.html',
    note: '允许商用、修改和再分发，不得用作者名义背书。',
  },
  'bsd-2-clause': {
    name: 'BSD 2-Clause License',
    spdx: 'BSD-2-Clause',
    url: 'https://spdx.org/licenses/BSD-2-Clause.html',
    note: '允许商用、修改和再分发，需保留版权与许可声明。',
  },
  'mpl-2.0': {
    name: 'Mozilla Public License 2.0',
    spdx: 'MPL-2.0',
    url: 'https://spdx.org/licenses/MPL-2.0.html',
    note: '修改过的文件需以相同许可证公开，其余部分可另行授权。',
  },
  'lgpl-3.0': {
    name: 'GNU Lesser General Public License v3.0',
    spdx: 'LGPL-3.0-only',
    url: 'https://spdx.org/licenses/LGPL-3.0-only.html',
    note: '对本作品的修改需以相同许可证公开。',
  },
  'gpl-3.0': {
    name: 'GNU General Public License v3.0',
    spdx: 'GPL-3.0-only',
    url: 'https://spdx.org/licenses/GPL-3.0-only.html',
    note: '衍生作品分发时需以相同许可证公开。',
  },
  'agpl-3.0': {
    name: 'GNU Affero General Public License v3.0',
    spdx: 'AGPL-3.0-only',
    url: 'https://spdx.org/licenses/AGPL-3.0-only.html',
    note: '通过网络提供服务也视为分发，需以相同许可证公开。',
  },
  'cc0-1.0': {
    name: 'Creative Commons Zero v1.0 Universal',
    spdx: 'CC0-1.0',
    url: 'https://spdx.org/licenses/CC0-1.0.html',
    note: '在法律允许的范围内放弃权利，可自由使用。',
  },
  'cc-by-4.0': {
    name: 'Creative Commons Attribution 4.0',
    spdx: 'CC-BY-4.0',
    url: 'https://spdx.org/licenses/CC-BY-4.0.html',
    note: '允许商用、修改和再分发，需署名。',
  },
  'cc-by-sa-4.0': {
    name: 'Creative Commons Attribution-ShareAlike 4.0',
    spdx: 'CC-BY-SA-4.0',
    url: 'https://spdx.org/licenses/CC-BY-SA-4.0.html',
    note: '需署名，衍生作品需以相同方式共享。',
  },
  'cc-by-nc-4.0': {
    name: 'Creative Commons Attribution-NonCommercial 4.0',
    spdx: 'CC-BY-NC-4.0',
    url: 'https://spdx.org/licenses/CC-BY-NC-4.0.html',
    note: '需署名，不得商用。',
  },
  'cc-by-nc-sa-4.0': {
    name: 'Creative Commons Attribution-NonCommercial-ShareAlike 4.0',
    spdx: 'CC-BY-NC-SA-4.0',
    url: 'https://spdx.org/licenses/CC-BY-NC-SA-4.0.html',
    note: '需署名，不得商用，衍生作品需以相同方式共享。',
  },
  unlicense: {
    name: 'The Unlicense',
    spdx: 'Unlicense',
    url: 'https://spdx.org/licenses/Unlicense.html',
    note: '放入公有领域，可自由使用。',
  },
  other: {
    name: '其他许可证',
    spdx: null,
    url: null,
    note: '上面没有列出的许可证。发布时须写明许可证名称，并给出全文链接或在版本里附上 LICENSE 文件。',
  },
};

// ---------------------------------------------------------------------------
// 保留名
// ---------------------------------------------------------------------------

/**
 * 不能注册为用户名的名字：与系统路由冲突的，以及容易被用来冒充官方的。
 * 用户名占据网址的第一段（/:owner/:repo），所以新增顶级路由时要同步加到这里。
 */
export const RESERVED_HANDLES: readonly string[] = [
  // 系统路由
  'explore', 'new', 'u', 'stars', 'settings', 'admin', 'login', 'logout', 'welcome',
  'terms', 'privacy', 'licenses', 'report', 'reports', 'api', 'v1', 'v2', 'v3',
  'search', 'status', 'about', 'docs', 'help', 'blog', 'pricing', 'legal', 'security',
  'static', 'assets', 'public', 'images', 'img', 'css', 'js', 'fonts', 'favicon.ico',
  'robots.txt', 'sitemap.xml', 'manifest.json', 'opengraph-image', 'icon', 'apple-icon',
  '_next', 'healthz', 'readyz', 'internal', 'auth', 'oauth', 'callback', 'signup',
  'signin', 'signout', 'register', 'account', 'me', 'user', 'users', 'repo', 'repos',
  'model', 'models', 'release', 'releases', 'upload', 'uploads', 'download', 'downloads',
  'file', 'files', 'draft', 'drafts', 'org', 'orgs', 'team', 'teams', 'notifications',
  // 官方与易混淆名称
  'damox', 'damoxai', 'damox-ai', 'damox-dev', 'damoxdev', 'official', 'staff', 'support',
  'root', 'system', 'administrator', 'moderator', 'null', 'undefined', 'anonymous',
];

/** 不能用作版本号的名字（与版本页路由冲突）。 */
export const RESERVED_VERSIONS: readonly string[] = ['latest', 'new', 'draft'];

// ---------------------------------------------------------------------------
// 默认限额（开放测试期的设计值，均可通过环境变量覆盖）
// ---------------------------------------------------------------------------

export const DEFAULT_LIMITS = {
  /** 单文件上限。 */
  maxFileBytes: 8 * GIB,
  /** 单版本上限。 */
  maxReleaseBytes: 20 * GIB,
  /** 每账号存量上限。 */
  accountBytes: 50 * GIB,
  /** 每账号同时进行的上传任务数。 */
  maxConcurrentUploads: 2,
  /** 固定分片大小，末片可以更小。 */
  partSizeBytes: 64 * MIB,
  /** JSON 与文本配套文件的单文件上限。 */
  maxAuxFileBytes: 64 * MIB,
  /** 单个版本的文件数上限。 */
  maxFilesPerRelease: 200,
  /** 每账号仓库数上限。 */
  maxReposPerUser: 200,
} as const;

/** S3 分片协议的硬约束，用于校验配置。 */
export const MULTIPART_LIMITS = {
  minPartSizeBytes: 5 * MIB,
  maxPartSizeBytes: 5 * GIB,
  maxParts: 10_000,
} as const;

/** 一次最多签发的分片数。 */
export const MAX_PARTS_PER_SIGN_REQUEST = 32;

/** 运行状况的告警线：后台巡检和管理页的「运行状态」用同一组数字。 */
export const OPS_ALERT_THRESHOLDS = {
  /** API 错误率：近一段时间里请求不少于这么多次、其中服务端出错的占比达到这个比例。 */
  apiErrorMinRequests: 20,
  apiErrorRate: 0.05,
  /** 分片失败率：近 24 小时上报的分片上传不少于这么多次、其中失败的占比达到这个比例。 */
  partFailureMinAttempts: 50,
  partFailureRate: 0.2,
  /** 对象备份：启用之后，一份内容通过校验这么久还没有进备份。 */
  backupLagSeconds: 24 * 3600,
} as const;

/** 发布后的 manifest 结构版本。 */
export const MANIFEST_SCHEMA_VERSION = 1;

/** 当前服务条款与隐私说明的版本，注册时记录用户同意的是哪一版。 */
export const TERMS_VERSION = '2026-12-08';
