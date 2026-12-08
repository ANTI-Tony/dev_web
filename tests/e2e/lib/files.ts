/**
 * 测试用的模型文件：结构合法的小权重，写到临时目录里供浏览器选择。
 * 生成器与任务服务的单元测试共用（services/jobs/src/inspect/testing.ts）。
 */
import { createHash, randomFillSync } from 'node:crypto';
import { closeSync, createReadStream, createWriteStream, existsSync, mkdirSync, mkdtempSync, openSync, readSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { buildGguf, buildOnnx, buildSafetensors, concatBytes, patternBytes, utf8 } from '../../../services/jobs/src/inspect/testing';

export const MIB = 1024 * 1024;

export interface TestFile {
  /** 磁盘上的绝对路径。 */
  path: string;
  /** 文件名（也就是上传后的路径）。 */
  name: string;
  sizeBytes: number;
  sha256: string;
  bytes: Uint8Array;
}

let root: string | null = null;
let counter = 0;

/** 每次调用给一个新的空目录：同名文件可以有不同内容。 */
export function scratchDir(): string {
  root ??= mkdtempSync(join(tmpdir(), 'damox-e2e-'));
  counter += 1;
  const dir = join(root, String(counter));
  mkdirSync(dir, { recursive: true });
  return dir;
}

export function sha256Hex(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

export async function sha256OfFile(path: string): Promise<string> {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer);
  return hash.digest('hex');
}

export function writeTestFile(name: string, bytes: Uint8Array): TestFile {
  const path = join(scratchDir(), name);
  writeFileSync(path, bytes);
  return { path, name, sizeBytes: bytes.length, sha256: sha256Hex(bytes), bytes };
}

/**
 * 一个合法的 GGUF 文件，大小约为 megabytes。label 写进文件的元数据：
 * 长度相同的不同 label 得到「大小相同、内容不同」的两个文件。
 */
export function ggufFile(name: string, options: { megabytes?: number; label?: string; split?: { no: number; count: number } } = {}): TestFile {
  const megabytes = options.megabytes ?? 0.0625;
  // F32 张量：每个元素 4 字节。
  const elements = Math.max(8, Math.round((megabytes * MIB) / 4));
  const rows = 256;
  const bytes = buildGguf({
    name: options.label ?? 'e2e-model',
    tensors: [{ name: 'token_embd.weight', dims: [rows, Math.max(1, Math.round(elements / rows))] }],
    ...(options.split ? { split: options.split } : {}),
  });
  return writeTestFile(name, bytes);
}

export function safetensorsFile(name: string, kilobytes = 16): TestFile {
  return writeTestFile(name, buildSafetensors([{ name: 'weight', dtype: 'F32', shape: [kilobytes * 256] }], { format: 'pt' }));
}

export function onnxFile(name: string): TestFile {
  return writeTestFile(name, buildOnnx());
}

/** 扩展名是模型格式、内容其实是 ZIP 压缩包的文件。 */
export function disguisedZip(name: string): TestFile {
  const header = Uint8Array.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x00, 0x00, 0x08, 0x00]);
  return writeTestFile(name, concatBytes(header, patternBytes(4096, 3)));
}

export function textFile(name: string, text: string): TestFile {
  return writeTestFile(name, utf8(text));
}

/** 只在磁盘上的文件（太大，不读进内存）。 */
export type DiskFile = Omit<TestFile, 'bytes'>;

/** 不进版本库的本地目录（.local/ 已被忽略）：放下载来的真实模型和大文件。 */
export const LOCAL_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '../../../.local');

/** 读出文件里的一段字节（用来核对 Range 下载的内容）。 */
export function readRange(path: string, start: number, length: number): Buffer {
  const buffer = Buffer.alloc(length);
  const fd = openSync(path, 'r');
  try {
    readSync(fd, buffer, 0, length, start);
  } finally {
    closeSync(fd);
  }
  return buffer;
}

/**
 * 一个合法的大 GGUF 文件，边写边算 SHA-256，不把内容放进内存。
 * 文件头声明一个 F32 张量，后面跟上同样大小的数据；每一段数据都不相同，
 * 分片要是传错了位置或者重复了，整个文件的摘要就对不上。
 */
export async function largeGgufFile(name: string, sizeBytes: number, dir = scratchDir()): Promise<DiskFile> {
  const rows = 4096;
  const columns = Math.ceil(sizeBytes / 4 / rows / 8) * 8; // 数据字节数是 32 的倍数，正好对齐
  const dataBytes = rows * columns * 4;
  const header = buildGguf({ name: 'e2e-large-model', tensors: [{ name: 'token_embd.weight', dims: [rows, columns], dataBytes: 0 }] });
  const path = join(dir, name);
  const hash = createHash('sha256');
  const out = createWriteStream(path);
  const write = (chunk: Uint8Array) =>
    new Promise<void>((done, fail) => {
      hash.update(chunk);
      out.write(chunk, (error) => (error ? fail(error) : done()));
    });
  await write(header);
  const block = Buffer.alloc(8 * MIB);
  randomFillSync(block);
  for (let written = 0, index = 0; written < dataBytes; index += 1) {
    block.writeBigUInt64LE(BigInt(index), 0);
    const length = Math.min(block.length, dataBytes - written);
    await write(length === block.length ? block : block.subarray(0, length));
    written += length;
  }
  await new Promise<void>((done, fail) => out.end((error?: Error | null) => (error ? fail(error) : done())));
  return { path, name, sizeBytes: header.length + dataBytes, sha256: hash.digest('hex') };
}

/**
 * 一个真实的、拆成多个分片的公开模型（llama.cpp 自己测试分片加载用的 stories15M，三个分片，共约 25 MiB）。
 * 第一次用时从 Hugging Face 下载到 .local/，之后直接用缓存；文件不进版本库。
 */
export const REAL_SPLIT_MODEL = {
  source: 'https://huggingface.co/ggml-org/models/resolve/main/tinyllamas/split',
  files: ['stories15M-q8_0-00001-of-00003.gguf', 'stories15M-q8_0-00002-of-00003.gguf', 'stories15M-q8_0-00003-of-00003.gguf'],
} as const;

export async function realSplitModel(): Promise<DiskFile[]> {
  const dir = join(LOCAL_DIR, 'e2e-cache/real-split-model');
  mkdirSync(dir, { recursive: true });
  const result: DiskFile[] = [];
  for (const name of REAL_SPLIT_MODEL.files) {
    const path = join(dir, name);
    if (!existsSync(path)) {
      const response = await fetch(`${REAL_SPLIT_MODEL.source}/${name}`, { redirect: 'follow' });
      if (!response.ok || !response.body) throw new Error(`下载真实模型分片失败：${name}（HTTP ${response.status}）`);
      const partial = `${path}.partial`;
      await pipeline(Readable.fromWeb(response.body as Parameters<typeof Readable.fromWeb>[0]), createWriteStream(partial));
      const expected = Number(response.headers.get('content-length') ?? '0');
      if (expected > 0 && statSync(partial).size !== expected) throw new Error(`真实模型分片没有下载完整：${name}`);
      renameSync(partial, path);
    }
    result.push({ path, name, sizeBytes: statSync(path).size, sha256: await sha256OfFile(path) });
  }
  return result;
}

