/**
 * 各格式共用的小工具：小端整数、字符串解码、展示用文本与引用路径检查。
 */

export const KIB = 1024;
export const MIB = 1024 * KIB;

/** 一个文件最多引用多少个其他文件；超过即视为无效，避免引用表无限增长。 */
export const MAX_REFERENCES = 10_000;

export function u32le(bytes: Uint8Array, at: number): number {
  return (bytes[at] | (bytes[at + 1] << 8) | (bytes[at + 2] << 16) | (bytes[at + 3] << 24)) >>> 0;
}

/** 读无符号 64 位整数。超过 2^53-1 时返回 -1：这类大小一律按无效处理，不做有损转换。 */
export function u64le(bytes: Uint8Array, at: number): number {
  const high = u32le(bytes, at + 4);
  if (high > 0x1fffff) return -1;
  return high * 0x1_0000_0000 + u32le(bytes, at);
}

// ignoreBOM：字符串内容以 U+FEFF 开头时要原样保留。
const lenient = new TextDecoder('utf-8', { ignoreBOM: true });
const strict = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

/** 宽松解码：非法字节变成 U+FFFD。用于只做展示或比较的字符串。 */
export function decodeLenient(bytes: Uint8Array): string {
  return lenient.decode(bytes);
}

/** 严格解码；不是合法 UTF-8 时返回 null。 */
export function decodeStrict(bytes: Uint8Array): string | null {
  try {
    return strict.decode(bytes);
  } catch {
    return null;
  }
}

// 控制字符、零宽的 BOM，以及会改变文字方向的格式字符。
// eslint-disable-next-line no-control-regex
const UNSAFE_FOR_DISPLAY = /[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069\ufeff]/g;
// 落单的代理项：JSON 的 \uXXXX 转义写得出来，但它不是合法的文本，不少存储（例如 PostgreSQL 的 jsonb）不接受。
const LONE_SURROGATE = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/;
const LONE_SURROGATES = new RegExp(LONE_SURROGATE.source, 'g');
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f]/;

/** 单个展示字符串的长度上限（按字符计），保证整份摘要远小于 4 KB。 */
export const DISPLAY_CHARS = 120;

/** 文件里的字符串不可信：展示前去掉控制字符、换掉不成对的代理项并截断。 */
export function displayText(value: string, maxChars = DISPLAY_CHARS): string {
  const cleaned = value.replace(LONE_SURROGATES, '\ufffd').replace(UNSAFE_FOR_DISPLAY, '').trim();
  if (cleaned.length <= maxChars) return cleaned;
  const chars = Array.from(cleaned);
  return chars.length > maxChars ? `${chars.slice(0, maxChars).join('')}…` : cleaned;
}

/** 引用路径的字节数上限，与版本内文件路径的上限（contracts 包里的 MAX_PATH_BYTES）一致。 */
export const MAX_REFERENCE_BYTES = 1024;

/**
 * 引用只能指向版本内的文件。返回不合格的原因（接在「引用的文件名」之后成句）；合格时返回 null。
 * 是否真的存在由调用方去对，这里只挡掉不可能合法、或者会给后续处理带来麻烦的写法。
 */
export function referenceProblem(path: string): string | null {
  if (path.length === 0) return '是空的';
  if (path.startsWith('/') || /^[A-Za-z]:/.test(path)) return '是绝对路径';
  if (path.includes('\\')) return '含有反斜杠';
  if (path.split('/').includes('..')) return '含有 .. 这样的上级目录';
  if (CONTROL.test(path) || LONE_SURROGATE.test(path)) return '含有控制字符或无效的字符';
  if (Buffer.byteLength(path) > MAX_REFERENCE_BYTES) return `超过了 ${MAX_REFERENCE_BYTES} 字节`;
  return null;
}

/** 接在引用路径的问题之后，告诉用户什么样的引用才行。 */
export const REFERENCE_RULE = '引用只能是指向同一版本内文件的相对路径。';

/** 只含 0–9 的字节串转成整数；不是纯数字或超出安全整数范围时返回 -1。 */
export function parseDecimal(bytes: Uint8Array): number {
  if (bytes.length === 0 || bytes.length > 16) return -1;
  let value = 0;
  for (let i = 0; i < bytes.length; i += 1) {
    const digit = bytes[i] - 0x30;
    if (digit < 0 || digit > 9) return -1;
    value = value * 10 + digit;
  }
  return Number.isSafeInteger(value) ? value : -1;
}
