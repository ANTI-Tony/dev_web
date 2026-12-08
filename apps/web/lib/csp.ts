/**
 * 内容安全策略。
 *
 * 脚本只允许带本次请求随机数的（以及由它们加载的）；样式只允许站内样式表；
 * 图片默认只允许站内，外链图片要先把来源加进 MARKDOWN_IMAGE_HOSTS；
 * 网络请求只允许站内接口和对象存储（分片直传）。页面不允许被嵌入其他站点。
 */
export interface CspInput {
  nonce: string;
  /** 开发模式下 React 需要 eval 来还原错误堆栈，开发工具还会注入行内样式。 */
  dev: boolean;
  /** 站点是否以 HTTPS 提供；本地的 HTTP 环境不能加「升级不安全请求」，否则连不上本地对象存储。 */
  secure: boolean;
  /** 浏览器直传分片、下载时访问的对象存储来源。 */
  storageOrigins: readonly string[];
  /** 允许在说明文字里显示图片的外部主机。 */
  imageHosts: readonly string[];
}

/**
 * 策略里的主机名只能由字母、数字、连字符和点组成。
 * 网址解析器允许主机名里出现分号、逗号、引号、星号等字符，而它们在策略头里分别是指令分隔符、
 * 策略分隔符、关键字的引号和通配符——出现了就整个来源不要，不能原样拼进响应头。
 */
const CSP_HOST = /^[a-z0-9-]+(?:\.[a-z0-9-]+)*\.?$/;
const IMAGE_HOST = /^(\*\.)?[a-z0-9-]+(\.[a-z0-9-]+)+$/;

export function originOf(url: string | undefined | null): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url.trim());
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    return CSP_HOST.test(parsed.hostname) ? parsed.origin : null;
  } catch {
    return null;
  }
}

/** 主机名白名单：只接受形如 example.com 或 *.example.com 的写法，其余忽略。 */
export function parseImageHosts(value: string | undefined | null): string[] {
  return (value ?? '')
    .split(',')
    .map((item) => item.trim().toLowerCase())
    .filter((item) => IMAGE_HOST.test(item));
}

export function buildCsp(input: CspInput): string {
  // 调用方应当已经用 originOf、parseImageHosts 处理过；这里再过一遍，保证不合规的来源不会进到响应头里。
  const storage = [...new Set(input.storageOrigins.filter((origin) => originOf(origin) === origin))];
  const images = [...new Set(parseImageHosts(input.imageHosts.join(',')))].map((host) => `https://${host}`);
  const directives: Array<[string, string[]]> = [
    ['default-src', ["'self'"]],
    ['script-src', ["'self'", `'nonce-${input.nonce}'`, "'strict-dynamic'", ...(input.dev ? ["'unsafe-eval'"] : [])]],
    ['style-src', ["'self'", ...(input.dev ? ["'unsafe-inline'"] : [`'nonce-${input.nonce}'`])]],
    ['img-src', ["'self'", 'data:', 'blob:', ...images]],
    ['font-src', ["'self'"]],
    ['connect-src', ["'self'", ...storage, ...(input.dev ? ['ws:', 'wss:'] : [])]],
    ['worker-src', ["'self'", 'blob:']],
    ['manifest-src', ["'self'"]],
    ['media-src', ["'none'"]],
    ['object-src', ["'none'"]],
    ['frame-src', ["'none'"]],
    ['frame-ancestors', ["'none'"]],
    ['base-uri', ["'self'"]],
    ['form-action', ["'self'"]],
  ];
  const parts = directives.map(([name, values]) => `${name} ${values.join(' ')}`);
  if (input.secure) parts.push('upgrade-insecure-requests');
  return parts.join('; ');
}
