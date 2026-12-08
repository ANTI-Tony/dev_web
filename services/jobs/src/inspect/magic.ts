/**
 * 按开头字节识别常见的可执行文件、压缩包和 pickle。
 * 只在权重文件自身的格式检查失败时使用，用来区分「损坏」和「伪装」。
 */

interface Signature {
  label: string;
  bytes: readonly number[];
  offset?: number;
}

const SIGNATURES: readonly Signature[] = [
  // PyTorch 的 .pt/.bin 也是 ZIP 容器。
  { label: 'ZIP 压缩包（含 PyTorch .pt/.bin 权重）', bytes: [0x50, 0x4b, 0x03, 0x04] },
  { label: 'ZIP 压缩包（含 PyTorch .pt/.bin 权重）', bytes: [0x50, 0x4b, 0x05, 0x06] },
  { label: 'ZIP 压缩包（含 PyTorch .pt/.bin 权重）', bytes: [0x50, 0x4b, 0x07, 0x08] },
  { label: 'gzip 压缩文件', bytes: [0x1f, 0x8b] },
  { label: 'ELF 可执行文件', bytes: [0x7f, 0x45, 0x4c, 0x46] },
  { label: 'Windows 可执行文件（PE/DOS）', bytes: [0x4d, 0x5a] },
  { label: 'Mach-O 可执行文件', bytes: [0xfe, 0xed, 0xfa, 0xce] },
  { label: 'Mach-O 可执行文件', bytes: [0xfe, 0xed, 0xfa, 0xcf] },
  { label: 'Mach-O 可执行文件', bytes: [0xce, 0xfa, 0xed, 0xfe] },
  { label: 'Mach-O 可执行文件', bytes: [0xcf, 0xfa, 0xed, 0xfe] },
  { label: 'Mach-O 通用二进制或 Java class 文件', bytes: [0xca, 0xfe, 0xba, 0xbe] },
  { label: '脚本（以 #! 开头）', bytes: [0x23, 0x21] },
  { label: '7z 压缩包', bytes: [0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c] },
  { label: 'RAR 压缩包', bytes: [0x52, 0x61, 0x72, 0x21, 0x1a, 0x07] },
  { label: 'xz 压缩文件', bytes: [0xfd, 0x37, 0x7a, 0x58, 0x5a, 0x00] },
  { label: 'bzip2 压缩文件', bytes: [0x42, 0x5a, 0x68] },
  { label: 'Zstandard 压缩文件', bytes: [0x28, 0xb5, 0x2f, 0xfd] },
  { label: 'HDF5 文件', bytes: [0x89, 0x48, 0x44, 0x46, 0x0d, 0x0a, 0x1a, 0x0a] },
  { label: 'NumPy 数组文件', bytes: [0x93, 0x4e, 0x55, 0x4d, 0x50, 0x59] },
  { label: 'tar 归档', bytes: [0x75, 0x73, 0x74, 0x61, 0x72], offset: 257 },
];

/** 识别 tar 需要读到的字节数（`ustar` 位于偏移 257）；留存开头字节时不应少于它。 */
export const SNIFF_BYTES = 512;

function matches(data: Uint8Array, signature: Signature): boolean {
  const offset = signature.offset ?? 0;
  if (data.length < offset + signature.bytes.length) return false;
  for (let i = 0; i < signature.bytes.length; i += 1) {
    if (data[offset + i] !== signature.bytes[i]) return false;
  }
  return true;
}

/** 返回开头字节对应的文件类型（简短的中文说明）；认不出来时返回 null。 */
export function sniffMagic(firstBytes: Uint8Array): string | null {
  // pickle 协议 2–5：PROTO 操作码后跟协议号。
  if (firstBytes.length >= 2 && firstBytes[0] === 0x80 && firstBytes[1] >= 2 && firstBytes[1] <= 5) {
    return 'Python pickle 数据';
  }
  for (const signature of SIGNATURES) {
    if (matches(firstBytes, signature)) return signature.label;
  }
  return null;
}

function startsWith(data: Uint8Array, bytes: readonly number[], offset = 0): boolean {
  return matches(data, { label: '', bytes, offset });
}

/**
 * 只认「长特征」：至少 4 个字节相符，或者较短的特征再加上该格式自身的约束。
 *
 * 用在内容没有固定结构、无法做格式检查的文件上（ONNX 外部数据就是一段原始张量字节）。
 * 这类文件开头的两个字节碰巧是 MZ、#! 或 1f 8b 并不稀奇，不能据此判定；
 * 而随机内容与下面任何一条相符的概率都低于千万分之一。
 */
export function sniffStrongMagic(firstBytes: Uint8Array): string | null {
  for (const signature of SIGNATURES) {
    if (signature.bytes.length >= 4 && matches(firstBytes, signature)) return signature.label;
  }
  // gzip：压缩方法只有 08（deflate），标志位的高三位保留为 0。
  if (firstBytes.length >= 4 && startsWith(firstBytes, [0x1f, 0x8b, 0x08]) && (firstBytes[3]! & 0xe0) === 0) {
    return 'gzip 压缩文件';
  }
  // bzip2：BZh 加压缩级别 1–9，随后是块标识（圆周率）或流结束标识（空文件）。
  if (
    firstBytes.length >= 10 &&
    startsWith(firstBytes, [0x42, 0x5a, 0x68]) &&
    firstBytes[3]! >= 0x31 &&
    firstBytes[3]! <= 0x39 &&
    (startsWith(firstBytes, [0x31, 0x41, 0x59, 0x26, 0x53, 0x59], 4) || startsWith(firstBytes, [0x17, 0x72, 0x45, 0x38, 0x50, 0x90], 4))
  ) {
    return 'bzip2 压缩文件';
  }
  // Windows 可执行文件：DOS 头的 e_lfanew 指向 PE\0\0。
  if (firstBytes.length >= 0x40 && startsWith(firstBytes, [0x4d, 0x5a])) {
    const peOffset = firstBytes[0x3c]! | (firstBytes[0x3d]! << 8) | (firstBytes[0x3e]! << 16) | (firstBytes[0x3f]! << 24);
    if (peOffset >= 0x40 && startsWith(firstBytes, [0x50, 0x45, 0x00, 0x00], peOffset)) return 'Windows 可执行文件（PE/DOS）';
  }
  // 脚本：#!/bin/… 或 #!/usr/…
  if (startsWith(firstBytes, [0x23, 0x21, 0x2f, 0x62, 0x69, 0x6e, 0x2f]) || startsWith(firstBytes, [0x23, 0x21, 0x2f, 0x75, 0x73, 0x72, 0x2f])) {
    return '脚本（以 #! 开头）';
  }
  // pickle 协议 4/5：PROTO 之后紧跟 FRAME 和 8 字节的帧长度（小于 1 TiB，所以高三个字节为 0）。
  if (
    firstBytes.length >= 11 &&
    firstBytes[0] === 0x80 &&
    (firstBytes[1] === 4 || firstBytes[1] === 5) &&
    firstBytes[2] === 0x95 &&
    firstBytes[8] === 0 &&
    firstBytes[9] === 0 &&
    firstBytes[10] === 0
  ) {
    return 'Python pickle 数据';
  }
  return null;
}
