/**
 * 测试辅助：在内存里构造各格式的最小有效文件，以及把数据分块喂给检查器的工具。
 * 其他模块的测试也会用到；全部在内存里完成，不写磁盘。
 */
import assert from 'node:assert/strict';
import type { FileFormat } from '@damox/contracts';
import { BaseInspector } from './base';
import { createInspector } from './index';
import type { InspectionResult, Inspector } from './types';

// ---------------------------------------------------------------------------
// 字节工具
// ---------------------------------------------------------------------------

const encoder = new TextEncoder();

export function utf8(text: string): Uint8Array {
  return encoder.encode(text);
}

export function concatBytes(...parts: Array<Uint8Array | readonly number[]>): Uint8Array {
  let total = 0;
  for (const part of parts) total += part.length;
  const out = new Uint8Array(total);
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

/** 可重复的填充内容。 */
export function patternBytes(length: number, seed = 0): Uint8Array {
  const out = new Uint8Array(length);
  for (let i = 0; i < length; i += 1) out[i] = (i * 31 + seed * 17 + 7) & 0xff;
  return out;
}

/** 固定种子的伪随机数（mulberry32），返回 [0, 1)。测试里的随机分块和变异都用它，保证可重复。 */
export function prng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 小端写入器，按需增长。 */
export class ByteWriter {
  private buffer = new Uint8Array(256);
  private view = new DataView(this.buffer.buffer);
  private size = 0;

  get length(): number {
    return this.size;
  }

  private reserve(extra: number): number {
    const at = this.size;
    if (at + extra > this.buffer.length) {
      const grown = new Uint8Array(Math.max(this.buffer.length * 2, at + extra));
      grown.set(this.buffer.subarray(0, at));
      this.buffer = grown;
      this.view = new DataView(grown.buffer);
    }
    this.size = at + extra;
    return at;
  }

  // 注意：reserve 可能换掉缓冲，所以要先取位置，再去拿 buffer / view。
  bytes(data: Uint8Array | readonly number[]): this {
    const at = this.reserve(data.length);
    this.buffer.set(data, at);
    return this;
  }

  u8(value: number): this {
    const at = this.reserve(1);
    this.view.setUint8(at, value);
    return this;
  }

  u16(value: number): this {
    const at = this.reserve(2);
    this.view.setUint16(at, value, true);
    return this;
  }

  u32(value: number): this {
    const at = this.reserve(4);
    this.view.setUint32(at, value, true);
    return this;
  }

  i32(value: number): this {
    const at = this.reserve(4);
    this.view.setInt32(at, value, true);
    return this;
  }

  u64(value: number | bigint): this {
    const at = this.reserve(8);
    this.view.setBigUint64(at, BigInt.asUintN(64, BigInt(value)), true);
    return this;
  }

  f32(value: number): this {
    const at = this.reserve(4);
    this.view.setFloat32(at, value, true);
    return this;
  }

  /** 补零到 alignment 的整数倍（缓冲里没写过的部分本来就是 0）。 */
  align(alignment: number): this {
    this.reserve((alignment - (this.size % alignment)) % alignment);
    return this;
  }

  finish(): Uint8Array {
    return this.buffer.slice(0, this.size);
  }
}

export function u32le(value: number): Uint8Array {
  return new ByteWriter().u32(value).finish();
}

export function u64le(value: number | bigint): Uint8Array {
  return new ByteWriter().u64(value).finish();
}

// ---------------------------------------------------------------------------
// GGUF
// ---------------------------------------------------------------------------

export const GGUF_ALIGNMENT = 32;

/** GGUF 元数据值类型的编号。 */
export const GGUF_TYPE = {
  UINT8: 0,
  INT8: 1,
  UINT16: 2,
  INT16: 3,
  UINT32: 4,
  INT32: 5,
  FLOAT32: 6,
  BOOL: 7,
  STRING: 8,
  ARRAY: 9,
  UINT64: 10,
  INT64: 11,
  FLOAT64: 12,
} as const;

/** 每个元素字节数固定的 ggml 张量类型：F32、F16、I8、I16、I32、I64、F64、BF16。 */
const GGML_TYPE_BYTES: Readonly<Record<number, number>> = { 0: 4, 1: 2, 24: 1, 25: 2, 26: 4, 27: 8, 28: 8, 30: 2 };

export type GgufMetadataValue = string | number | boolean | string[];

export interface GgufTensorSpec {
  name: string;
  dims: number[];
  /** ggml 类型编号，默认 0（F32）。 */
  type?: number;
  /** 数据字节数；类型的元素大小固定时可以省略。 */
  dataBytes?: number;
}

export interface GgufOptions {
  version?: number;
  metadata?: Record<string, GgufMetadataValue>;
  tensors?: GgufTensorSpec[];
  split?: { no: number; count: number };
  architecture?: string;
  name?: string;
}

/** GGUF 字符串：u64 长度加 UTF-8 字节。 */
export function ggufString(text: string): Uint8Array {
  const bytes = utf8(text);
  return new ByteWriter().u64(bytes.length).bytes(bytes).finish();
}

function writeGgufString(out: ByteWriter, text: string): void {
  const bytes = utf8(text);
  out.u64(bytes.length).bytes(bytes);
}

function writeGgufValue(out: ByteWriter, value: GgufMetadataValue): void {
  if (typeof value === 'string') {
    out.u32(GGUF_TYPE.STRING);
    writeGgufString(out, value);
  } else if (typeof value === 'boolean') {
    out.u32(GGUF_TYPE.BOOL).u8(value ? 1 : 0);
  } else if (Array.isArray(value)) {
    out.u32(GGUF_TYPE.ARRAY).u32(GGUF_TYPE.STRING).u64(value.length);
    for (const item of value) writeGgufString(out, item);
  } else if (!Number.isInteger(value)) {
    out.u32(GGUF_TYPE.FLOAT32).f32(value);
  } else if (value >= 0 && value <= 0xffffffff) {
    out.u32(GGUF_TYPE.UINT32).u32(value);
  } else if (value < 0 && value >= -0x80000000) {
    out.u32(GGUF_TYPE.INT32).i32(value);
  } else {
    out.u32(value >= 0 ? GGUF_TYPE.UINT64 : GGUF_TYPE.INT64).u64(value);
  }
}

/**
 * 构造一个结构完整的 GGUF：头部、元数据、张量信息，以及按 32 字节
 * （或 metadata 里给出的 general.alignment）对齐的张量数据。
 * 默认带 general.architecture、general.name 和一个很小的 F32 张量。
 */
export function buildGguf(options: GgufOptions = {}): Uint8Array {
  const tensors = options.tensors ?? [{ name: 'token_embd.weight', dims: [4, 2] }];
  const metadata = new Map<string, GgufMetadataValue>([
    ['general.architecture', options.architecture ?? 'llama'],
    ['general.name', options.name ?? 'Tiny Test Model'],
  ]);
  for (const [key, value] of Object.entries(options.metadata ?? {})) metadata.set(key, value);

  const out = new ByteWriter();
  out.bytes(utf8('GGUF')).u32(options.version ?? 3);
  out.u64(tensors.length).u64(metadata.size + (options.split ? 3 : 0));
  for (const [key, value] of metadata) {
    writeGgufString(out, key);
    writeGgufValue(out, value);
  }
  if (options.split) {
    // llama.cpp 的写法：编号和总数是 u16，张量总数是 i32。
    writeGgufString(out, 'split.no');
    out.u32(GGUF_TYPE.UINT16).u16(options.split.no);
    writeGgufString(out, 'split.count');
    out.u32(GGUF_TYPE.UINT16).u16(options.split.count);
    writeGgufString(out, 'split.tensors.count');
    out.u32(GGUF_TYPE.INT32).i32(tensors.length);
  }

  const declared = options.metadata?.['general.alignment'];
  const alignment = typeof declared === 'number' ? declared : GGUF_ALIGNMENT;
  const sizes: number[] = [];
  let offset = 0;
  for (const tensor of tensors) {
    const type = tensor.type ?? 0;
    const width = GGML_TYPE_BYTES[type];
    if (tensor.dataBytes === undefined && width === undefined) {
      throw new Error(`buildGguf: tensor "${tensor.name}" of type ${type} needs dataBytes`);
    }
    const bytes = tensor.dataBytes ?? tensor.dims.reduce((a, b) => a * b, 1) * width!;
    writeGgufString(out, tensor.name);
    out.u32(tensor.dims.length);
    for (const dim of tensor.dims) out.u64(dim);
    out.u32(type).u64(offset);
    sizes.push(bytes);
    offset += Math.ceil(bytes / alignment) * alignment;
  }

  out.align(alignment);
  sizes.forEach((bytes, index) => {
    out.bytes(patternBytes(bytes, index)).align(alignment);
  });
  return out.finish();
}

// ---------------------------------------------------------------------------
// SafeTensors
// ---------------------------------------------------------------------------

const SAFETENSORS_DTYPE_BYTES: Readonly<Record<string, number>> = {
  BOOL: 1, U8: 1, I8: 1,
  I16: 2, U16: 2, F16: 2, BF16: 2,
  I32: 4, U32: 4, F32: 4,
  I64: 8, U64: 8, F64: 8,
};

export interface SafetensorsTensorSpec {
  name: string;
  dtype: string;
  shape: number[];
}

/** 把头部 JSON 和数据拼成 SafeTensors 文件；头部照官方实现用空格补齐到 8 字节的整数倍。 */
export function packSafetensors(headerJson: string, data: Uint8Array): Uint8Array {
  const raw = utf8(headerJson);
  const header = new Uint8Array(Math.ceil(raw.length / 8) * 8).fill(0x20);
  header.set(raw);
  return concatBytes(u64le(header.length), header, data);
}

/**
 * 构造 SafeTensors 文件：张量按给定顺序首尾相接，数据用固定图案填充。
 * 不认识的 dtype 按每个元素 1 字节计。
 */
export function buildSafetensors(tensors: SafetensorsTensorSpec[], metadata?: Record<string, string>): Uint8Array {
  const entries: string[] = [];
  if (metadata !== undefined) entries.push(`"__metadata__":${JSON.stringify(metadata)}`);
  let offset = 0;
  for (const tensor of tensors) {
    const elements = tensor.shape.reduce((a, b) => a * b, 1);
    const bytes = elements * (SAFETENSORS_DTYPE_BYTES[tensor.dtype] ?? 1);
    const info = { dtype: tensor.dtype, shape: tensor.shape, data_offsets: [offset, offset + bytes] };
    entries.push(`${JSON.stringify(tensor.name)}:${JSON.stringify(info)}`);
    offset += bytes;
  }
  return packSafetensors(`{${entries.join(',')}}`, patternBytes(offset));
}

// ---------------------------------------------------------------------------
// ONNX（protobuf）
// ---------------------------------------------------------------------------

function varint(value: number | bigint): Uint8Array {
  let rest = BigInt.asUintN(64, BigInt(value));
  const out: number[] = [];
  do {
    const bits = Number(rest & 0x7fn);
    rest >>= 7n;
    out.push(rest === 0n ? bits : bits | 0x80);
  } while (rest !== 0n);
  return Uint8Array.from(out);
}

/** 手工拼 protobuf 的最小工具，测试用它构造各种正常和畸形的消息。 */
export const pb = {
  varint,
  tag(field: number, wire: number): Uint8Array {
    return varint(field * 8 + wire);
  },
  /** varint 字段。 */
  int(field: number, value: number | bigint): Uint8Array {
    return concatBytes(pb.tag(field, 0), varint(value));
  },
  /** 长度前缀字段：字符串、字节串或子消息。 */
  bytes(field: number, payload: Uint8Array | string): Uint8Array {
    const body = typeof payload === 'string' ? utf8(payload) : payload;
    return concatBytes(pb.tag(field, 2), varint(body.length), body);
  },
  fixed32(field: number, value: number): Uint8Array {
    return concatBytes(pb.tag(field, 5), u32le(value));
  },
  fixed64(field: number, value: number | bigint): Uint8Array {
    return concatBytes(pb.tag(field, 1), u64le(value));
  },
};

export interface OnnxInitializerSpec {
  name: string;
  /** 内嵌的 raw_data 字节数；没有 external 时默认 4。 */
  rawBytes?: number;
  external?: { location: string; offset?: number; length?: number };
}

export interface OnnxOptions {
  irVersion?: number;
  producerName?: string;
  opset?: number;
  graphName?: string;
  /** 顶层计算图里的普通节点数，默认 1。 */
  nodes?: number;
  initializers?: OnnxInitializerSpec[];
  /** 放进一个 If 节点的子图（属性 then_branch）里的权重。 */
  subgraphInitializers?: OnnxInitializerSpec[];
}

const ONNX_UINT8 = 2;
const ONNX_ATTRIBUTE_GRAPH = 5;

/** TensorProto：dims=1、data_type=2、name=8、raw_data=9、external_data=13、data_location=14。 */
export function onnxTensor(spec: OnnxInitializerSpec): Uint8Array {
  if (spec.external === undefined) {
    const bytes = spec.rawBytes ?? 4;
    return concatBytes(pb.int(1, bytes), pb.int(2, ONNX_UINT8), pb.bytes(8, spec.name), pb.bytes(9, patternBytes(bytes)));
  }
  const { location, offset, length } = spec.external;
  const entry = (key: string, value: string): Uint8Array => pb.bytes(13, concatBytes(pb.bytes(1, key), pb.bytes(2, value)));
  return concatBytes(
    pb.int(1, length ?? 1),
    pb.int(2, ONNX_UINT8),
    pb.bytes(8, spec.name),
    entry('location', location),
    offset === undefined ? [] : entry('offset', String(offset)),
    length === undefined ? [] : entry('length', String(length)),
    pb.int(14, 1),
  );
}

/**
 * 构造一个结构完整的 ONNX 模型：ir_version、producer、默认域的 opset，
 * 以及带若干节点和权重的计算图。
 */
export function buildOnnx(options: OnnxOptions = {}): Uint8Array {
  const graphParts: Uint8Array[] = [];
  // NodeProto：input=1、output=2、name=3、op_type=4、attribute=5。
  for (let i = 0; i < (options.nodes ?? 1); i += 1) {
    const node = concatBytes(pb.bytes(1, 'x'), pb.bytes(2, `y${i}`), pb.bytes(3, `node_${i}`), pb.bytes(4, 'Identity'));
    graphParts.push(pb.bytes(1, node));
  }
  if (options.subgraphInitializers !== undefined) {
    const subgraph = concatBytes(
      pb.bytes(2, 'then'),
      ...options.subgraphInitializers.map((spec) => pb.bytes(5, onnxTensor(spec))),
    );
    // AttributeProto：name=1、g=6、type=20。
    const attribute = concatBytes(pb.bytes(1, 'then_branch'), pb.bytes(6, subgraph), pb.int(20, ONNX_ATTRIBUTE_GRAPH));
    const node = concatBytes(pb.bytes(1, 'cond'), pb.bytes(2, 'branch_out'), pb.bytes(4, 'If'), pb.bytes(5, attribute));
    graphParts.push(pb.bytes(1, node));
  }
  graphParts.push(pb.bytes(2, options.graphName ?? 'main'));
  for (const spec of options.initializers ?? []) graphParts.push(pb.bytes(5, onnxTensor(spec)));
  // 计算图的输入输出（ValueInfoProto，只写名字）。
  graphParts.push(pb.bytes(11, pb.bytes(1, 'x')), pb.bytes(12, pb.bytes(1, 'y0')));

  // ModelProto：ir_version=1、producer_name=2、producer_version=3、graph=7、opset_import=8。
  return concatBytes(
    pb.int(1, options.irVersion ?? 8),
    pb.bytes(2, options.producerName ?? 'damox-test'),
    pb.bytes(3, '1.0'),
    pb.bytes(7, concatBytes(...graphParts)),
    pb.bytes(8, pb.int(2, options.opset ?? 17)),
  );
}

// ---------------------------------------------------------------------------
// TFLite
// ---------------------------------------------------------------------------

/** 最小的带标识 FlatBuffers（16 字节），后面可以再补 extraBytes 字节。 */
export function buildTflite(extraBytes = 0): Uint8Array {
  const minimal = [
    12, 0, 0, 0, // 根表偏移
    0x54, 0x46, 0x4c, 0x33, // TFL3
    4, 0, 4, 0, // vtable：自身 4 字节，表 4 字节，没有字段
    4, 0, 0, 0, // 根表：指回 vtable 的偏移
  ];
  return concatBytes(minimal, patternBytes(extraBytes));
}

export interface TfliteModelOptions {
  /** 各缓冲区的数据字节数，0 表示没有数据的缓冲区。默认 [0, 64, 256]。 */
  buffers?: number[];
  /** 算子表的张数，默认 3。 */
  operatorCodes?: number;
  /** 子图的个数，默认 1。 */
  subgraphs?: number;
  /** 元数据条目的个数，默认 0（不写这个字段）。 */
  metadata?: number;
  /** 签名的个数，默认 0（不写这个字段）。 */
  signatureDefs?: number;
  /** 描述，默认 'damox-test'；传 null 表示不写这个字段。 */
  description?: string | null;
  /** metadata_buffer 里的整数，默认不写这个字段。 */
  metadataBuffer?: number[];
  /** 接在 FlatBuffers 后面的字节数：带元数据的模型会在后面附一个 zip。 */
  trailingBytes?: number;
}

/** buildTfliteModel 写出的文件里，最后一张表（第一张算子表）占 12 字节，检查器只要求它的前 4 字节在文件里。 */
export const TFLITE_UNGUARDED_TAIL = 8;

/**
 * 构造一个结构上合法的 TFLite 模型，排法和转换工具写出来的一样：根表在最前面，
 * 后面依次是签名、元数据、缓冲区（表和数据交替）、描述、子图，算子表在文件末尾，
 * 而且编号小的对象排在后面。子图、元数据和签名用的是没有字段的空表。
 */
export function buildTfliteModel(options: TfliteModelOptions = {}): Uint8Array {
  const buffers = options.buffers ?? [0, 64, 256];
  const operatorCodes = options.operatorCodes ?? 3;
  const subgraphs = options.subgraphs ?? 1;
  const metadata = options.metadata ?? 0;
  const signatureDefs = options.signatureDefs ?? 0;
  const description = options.description === undefined ? 'damox-test' : options.description;
  const descriptionBytes = description === null ? null : utf8(description);
  const metadataBuffer = options.metadataBuffer;
  const trailingBytes = options.trailingBytes ?? 0;

  const tables = buffers.length + operatorCodes + subgraphs + metadata + signatureDefs;
  const capacity =
    512 + 16 * tables + buffers.reduce((sum, bytes) => sum + bytes + 8, 0) + (descriptionBytes?.length ?? 0) + 4 * (metadataBuffer?.length ?? 0);
  const bytes = new Uint8Array(capacity);
  const view = new DataView(bytes.buffer);
  let pos = 0;
  const u16 = (value: number): void => {
    view.setUint16(pos, value, true);
    pos += 2;
  };
  const u32 = (value: number): void => {
    view.setUint32(pos, value, true);
    pos += 4;
  };
  const align4 = (): void => {
    pos = Math.ceil(pos / 4) * 4;
  };
  /** 字段里存的是从字段自己的位置到目标的距离。 */
  const pointTo = (slot: number, target: number): void => view.setUint32(slot, target - slot, true);
  /** 表的开头存的是「表的位置减去 vtable 的位置」，vtable 在后面时是负数。 */
  const useVtable = (table: number, vtable: number): void => view.setInt32(table, table - vtable, true);

  // 文件头、Model 的 vtable（8 个字段）和 Model 表。
  const present = [true, operatorCodes > 0, subgraphs > 0, descriptionBytes !== null, buffers.length > 0, metadataBuffer !== undefined, metadata > 0, signatureDefs > 0];
  u32(28);
  bytes.set(utf8('TFL3'), pos);
  pos += 4;
  u16(4 + 2 * present.length);
  u16(4 + 4 * present.length);
  present.forEach((has, id) => u16(has ? 4 + 4 * id : 0));
  const root = pos;
  useVtable(root, 8);
  view.setUint32(root + 4, 3, true); // version
  pos = root + 4 + 4 * present.length;
  const slotOf = (id: number): number => root + 4 + 4 * id;

  /** 写一个元素是表的数组，返回各元素所在的位置；表由调用方随后写出并用 pointTo 接上。 */
  const tableVector = (id: number, count: number): number[] => {
    pointTo(slotOf(id), pos);
    u32(count);
    const slots = Array.from({ length: count }, (_, i) => pos + 4 * i);
    pos += 4 * count;
    return slots;
  };
  /** 没有字段的空表：共用一个 4 字节的 vtable。 */
  const emptyTables = (id: number, count: number): void => {
    const slots = tableVector(id, count);
    const vtable = pos;
    u16(4);
    u16(4);
    for (let i = count - 1; i >= 0; i -= 1) {
      pointTo(slots[i]!, pos);
      useVtable(pos, vtable);
      pos += 4;
    }
  };

  if (signatureDefs > 0) emptyTables(7, signatureDefs);
  if (metadata > 0) emptyTables(6, metadata);
  if (metadataBuffer !== undefined) {
    pointTo(slotOf(5), pos);
    u32(metadataBuffer.length);
    for (const value of metadataBuffer) u32(value);
  }
  if (buffers.length > 0) {
    // 表和它的数据挨在一起，vtable 在所有缓冲区之后（真实文件里大多数表的 vtable 也在表的后面）。
    const slots = tableVector(4, buffers.length);
    const placed: Array<{ table: number; hasData: boolean }> = [];
    for (let i = buffers.length - 1; i >= 0; i -= 1) {
      const size = buffers[i]!;
      const table = pos;
      pointTo(slots[i]!, table);
      pos += 4;
      if (size > 0) {
        pointTo(pos, pos + 4);
        pos += 4;
        u32(size);
        bytes.set(patternBytes(size, i), pos);
        pos += size;
        align4();
      }
      placed.push({ table, hasData: size > 0 });
    }
    const withData = pos;
    u16(6);
    u16(8);
    u16(4);
    align4();
    const withoutData = pos;
    u16(4);
    u16(4);
    for (const { table, hasData } of placed) useVtable(table, hasData ? withData : withoutData);
  }
  if (descriptionBytes !== null) {
    pointTo(slotOf(3), pos);
    u32(descriptionBytes.length);
    bytes.set(descriptionBytes, pos);
    pos += descriptionBytes.length + 1; // 末尾的 NUL
    align4();
  }
  if (subgraphs > 0) emptyTables(2, subgraphs);
  if (operatorCodes > 0) {
    // 算子表有两个整数字段（version、builtin_code），每张 12 字节；第一张排在文件末尾。
    const slots = tableVector(1, operatorCodes);
    const vtable = pos;
    for (const value of [12, 12, 0, 0, 4, 8]) u16(value);
    for (let i = operatorCodes - 1; i >= 0; i -= 1) {
      pointTo(slots[i]!, pos);
      useVtable(pos, vtable);
      view.setUint32(pos + 4, 1, true);
      view.setUint32(pos + 8, i, true);
      pos += 12;
    }
  }
  return concatBytes(bytes.subarray(0, pos), patternBytes(trailingBytes, 3));
}

// ---------------------------------------------------------------------------
// 运行检查器
// ---------------------------------------------------------------------------

/** 按固定大小切块（最后一块可以更短）。 */
export function chunked(data: Uint8Array, chunkSize: number): Uint8Array[] {
  if (!Number.isInteger(chunkSize) || chunkSize < 1) throw new RangeError(`chunked: invalid chunk size ${chunkSize}`);
  const chunks: Uint8Array[] = [];
  for (let at = 0; at < data.length; at += chunkSize) chunks.push(data.subarray(at, at + chunkSize));
  return chunks;
}

/**
 * 把各块依次写进检查器。和真实调用方一样复用同一块缓冲，写完立刻涂掉：
 * 检查器要是还留着对 chunk 的引用，结果就会不对。
 */
export function feed(inspector: Inspector, chunks: Iterable<Uint8Array>): void {
  let scratch = new Uint8Array(0);
  for (const chunk of chunks) {
    if (chunk.length > scratch.length) scratch = new Uint8Array(chunk.length);
    scratch.set(chunk);
    inspector.write(scratch.subarray(0, chunk.length));
    scratch.fill(0xa5, 0, chunk.length);
  }
}

/**
 * 用检查器检查一份完整的数据并返回结论。
 * chunkSize 省略时整份一次写入；sizeBytes 省略时取数据的实际长度。
 */
export function inspectAll(
  format: FileFormat,
  path: string,
  data: Uint8Array,
  chunkSize?: number,
  sizeBytes: number = data.length,
): InspectionResult {
  const inspector = createInspector(format, { path, sizeBytes });
  feed(inspector, chunked(data, chunkSize ?? Math.max(1, data.length)));
  return inspector.end();
}

/** 除了整份一次写入之外，还要各试一遍的分块大小。 */
export const CHUNK_SIZES = [1, 7, 4096] as const;

/** 整份一次写入，再按 1、7、4096 字节分块各检查一遍，确认结论完全一致后返回。 */
export function inspectConsistently(
  format: FileFormat,
  path: string,
  data: Uint8Array,
  sizeBytes: number = data.length,
): InspectionResult {
  const whole = inspectAll(format, path, data, undefined, sizeBytes);
  for (const size of CHUNK_SIZES) {
    assert.deepEqual(inspectAll(format, path, data, size, sizeBytes), whole, `分块大小为 ${size} 时结论不同`);
  }
  return whole;
}

/** 按随机长度切块（每块 1 到 maxChunk 字节）。 */
export function randomChunks(data: Uint8Array, random: () => number, maxChunk = 64): Uint8Array[] {
  const chunks: Uint8Array[] = [];
  for (let at = 0; at < data.length; ) {
    const size = 1 + Math.floor(random() * maxChunk);
    chunks.push(data.subarray(at, at + size));
    at += size;
  }
  return chunks;
}

/** 检查器内部缓冲当前占用的字节数。 */
export function retainedBytes(inspector: Inspector): number {
  if (!(inspector instanceof BaseInspector)) throw new TypeError('retainedBytes: not an inspector from createInspector');
  return inspector.retainedBytes();
}

// ---------------------------------------------------------------------------
// 伪装成权重的其他文件
// ---------------------------------------------------------------------------

export interface Disguise {
  name: string;
  /** sniffMagic 给出的说明里应当出现的字样。 */
  label: RegExp;
  /** 这类文件的开头（600 字节）。 */
  bytes: Uint8Array;
}

function disguise(name: string, label: RegExp, head: readonly number[] | Uint8Array): Disguise {
  const bytes = patternBytes(600, name.length);
  bytes.set(head);
  return { name, label, bytes };
}

/** tar 没有开头的魔数：前 100 字节是文件名，`ustar` 在偏移 257。 */
function tarDisguise(): Disguise {
  const bytes = new Uint8Array(600);
  bytes.set(utf8('weights/model.bin'));
  bytes.set(utf8('ustar\u000000'), 257);
  return { name: 'tar', label: /tar/, bytes };
}

/** 每种要识别的文件类型各一份样本。 */
export const DISGUISES: readonly Disguise[] = [
  disguise('zip', /ZIP/, [0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x00, 0x00, 0x08, 0x00]),
  disguise('zip-empty', /ZIP/, [0x50, 0x4b, 0x05, 0x06]),
  disguise('zip-spanned', /ZIP/, [0x50, 0x4b, 0x07, 0x08]),
  disguise('gzip', /gzip/, [0x1f, 0x8b, 0x08, 0x00]),
  disguise('pickle-2', /pickle/, [0x80, 0x02, 0x8a, 0x0a]),
  disguise('pickle-3', /pickle/, [0x80, 0x03, 0x7d, 0x71]),
  disguise('pickle-4', /pickle/, [0x80, 0x04, 0x95, 0x10]),
  disguise('pickle-5', /pickle/, [0x80, 0x05, 0x95, 0x10]),
  disguise('elf', /ELF/, [0x7f, 0x45, 0x4c, 0x46, 0x02, 0x01, 0x01, 0x00]),
  disguise('pe', /Windows/, [0x4d, 0x5a, 0x90, 0x00, 0x03, 0x00, 0x00, 0x00]),
  disguise('macho-32-be', /Mach-O/, [0xfe, 0xed, 0xfa, 0xce]),
  disguise('macho-64-be', /Mach-O/, [0xfe, 0xed, 0xfa, 0xcf]),
  disguise('macho-32-le', /Mach-O/, [0xce, 0xfa, 0xed, 0xfe]),
  disguise('macho-64-le', /Mach-O/, [0xcf, 0xfa, 0xed, 0xfe, 0x07, 0x00, 0x00, 0x01]),
  disguise('macho-fat', /Mach-O/, [0xca, 0xfe, 0xba, 0xbe, 0x00, 0x00, 0x00, 0x02]),
  disguise('shebang', /脚本/, utf8('#!/bin/sh\necho hi\n')),
  disguise('7z', /7z/, [0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c, 0x00, 0x04]),
  disguise('rar', /RAR/, [0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 0x01, 0x00]),
  disguise('xz', /xz/, [0xfd, 0x37, 0x7a, 0x58, 0x5a, 0x00, 0x00, 0x04]),
  disguise('bzip2', /bzip2/, utf8('BZh91AY&SY')),
  disguise('zstd', /Zstandard/, [0x28, 0xb5, 0x2f, 0xfd, 0x24, 0x00]),
  disguise('hdf5', /HDF5/, [0x89, 0x48, 0x44, 0x46, 0x0d, 0x0a, 0x1a, 0x0a]),
  disguise('numpy', /NumPy/, [0x93, 0x4e, 0x55, 0x4d, 0x50, 0x59, 0x01, 0x00]),
  tarDisguise(),
];
