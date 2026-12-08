/**
 * JSON 配套文件：校验编码与语法，给出顶层类型和键数。
 * `*.safetensors.index.json` 还要给出 weight_map 引用的分片文件。
 */
import { BaseInspector, Failure, type Details, type Verdict } from './base';
import { JsonDocument, unescapeJsonString, type JsonHandler } from './json-scanner';
import type { FileReference, InspectionContext } from './types';
import { MAX_REFERENCES, MIB, REFERENCE_RULE, displayText, referenceProblem } from './util';

const MAX_JSON_BYTES = 64 * MIB;
const INDEX_SUFFIX = '.safetensors.index.json';
/** `weight_map` 这个键即使每个字符都写成 \uXXXX 也不会超过这个长度。 */
const KEY_KEEP = 64;
/** 引用的文件名原文最多保留的字节数；仓库内路径的上限远小于它。 */
const PATH_KEEP = 4096;

type TopLevel = 'object' | 'array' | 'string' | 'number' | 'boolean' | 'null';

/** 统计顶层类型与键数；对分片索引文件，同时收集 weight_map 的值。 */
class Summary implements JsonHandler {
  topLevel: TopLevel | null = null;
  /** 顶层对象的成员数。 */
  keys = 0;
  mapSeen = false;
  /** weight_map 的问题先记下：同名键以最后一个为准，后面再出现一次时要重新算。 */
  mapProblem: string | null = null;
  readonly files = new Set<string>();
  /** files 里的字符总数。 */
  fileBytes = 0;

  private readonly index: boolean;
  private depth = 0;
  /** 刚读到顶层的 weight_map 键，下一个值就是它。 */
  private mapNext = false;
  private inMap = false;

  constructor(index: boolean) {
    this.index = index;
  }

  capture(isKey: boolean): number {
    if (!this.index) return 0;
    if (isKey) return this.depth === 1 ? KEY_KEEP : 0;
    return this.inMap && this.depth === 2 ? PATH_KEEP : 0;
  }

  startObject(): void {
    this.value('object');
    if (this.mapNext) {
      this.mapNext = false;
      this.inMap = true;
    }
    this.depth += 1;
  }

  endObject(): void {
    this.depth -= 1;
    if (this.depth === 1) this.inMap = false;
  }

  startArray(): void {
    this.value('array');
    this.depth += 1;
  }

  endArray(): void {
    this.depth -= 1;
  }

  key(raw: Uint8Array | null): void {
    if (this.depth !== 1) return;
    this.keys += 1;
    if (this.index && raw !== null && unescapeJsonString(raw) === 'weight_map') {
      this.mapNext = true;
      this.mapSeen = true;
      this.mapProblem = null;
      this.files.clear();
      this.fileBytes = 0;
    }
  }

  string(raw: Uint8Array | null): void {
    if (this.inMap && this.depth === 2) {
      this.addFile(raw);
      return;
    }
    this.value('string');
  }

  number(): void {
    this.value('number');
  }

  literal(value: boolean | null): void {
    this.value(value === null ? 'null' : 'boolean');
  }

  /** 字符串以外的值，以及不在 weight_map 里的字符串。 */
  private value(kind: TopLevel): void {
    if (this.depth === 0) {
      this.topLevel = kind;
    } else if (this.mapNext && kind !== 'object') {
      this.mapNext = false;
      this.mapProblem ??= 'weight_map 必须是一个对象。';
    } else if (this.inMap && this.depth === 2) {
      this.mapProblem ??= 'weight_map 的每个值都必须是字符串（分片文件名）。';
    }
  }

  private addFile(raw: Uint8Array | null): void {
    if (this.mapProblem !== null) return;
    if (raw === null) {
      this.mapProblem = `weight_map 里有文件名超过了 ${PATH_KEEP} 字节。`;
      return;
    }
    const path = unescapeJsonString(raw);
    const problem = referenceProblem(path);
    if (problem !== null) {
      this.mapProblem = `weight_map 引用的文件名「${displayText(path, 80)}」${problem}。${REFERENCE_RULE}`;
    } else if (!this.files.has(path)) {
      if (this.files.size === MAX_REFERENCES) {
        this.mapProblem = `weight_map 引用的文件超过了 ${MAX_REFERENCES} 个。`;
      } else {
        this.files.add(path);
        this.fileBytes += path.length;
      }
    }
  }
}

export class JsonInspector extends BaseInspector {
  private readonly tooLarge: boolean;
  private readonly index: boolean;
  private readonly summary: Summary;
  private readonly document: JsonDocument;

  constructor(ctx: InspectionContext) {
    super(ctx, 'JSON', false);
    this.tooLarge = ctx.sizeBytes > MAX_JSON_BYTES;
    const baseName = (ctx.path.split('/').pop() ?? '').toLowerCase();
    this.index = baseName.endsWith(INDEX_SUFFIX);
    this.summary = new Summary(this.index);
    this.document = new JsonDocument(this.summary, '文件', true);
  }

  protected override buffered(): number {
    return this.document.retained() + this.summary.fileBytes;
  }

  protected override consume(chunk: Uint8Array): void {
    if (!this.tooLarge) this.document.write(chunk);
  }

  protected override finish(): Verdict {
    if (this.tooLarge) {
      throw new Failure('too_large_to_inspect', `JSON 文件超过 ${MAX_JSON_BYTES / MIB} MiB，无法检查。`);
    }
    this.document.end();

    const summary = this.summary;
    const details: Details = { topLevel: summary.topLevel };
    if (summary.topLevel === 'object') details.keys = summary.keys;
    if (!this.index) return { details };

    if (summary.topLevel !== 'object' || !summary.mapSeen) {
      throw new Failure('invalid_structure', '分片索引文件必须是一个包含 weight_map 的 JSON 对象。');
    }
    if (summary.mapProblem !== null) throw new Failure('invalid_structure', `分片索引文件无效：${summary.mapProblem}`);
    const references: FileReference[] = [...summary.files].sort().map((path) => ({ path }));
    return { details, references };
  }
}
