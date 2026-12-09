/**
 * 接口文档页（/docs/api）的数据：把 OpenAPI 文档整理成适合排版的形状。
 *
 * 页面上的每个接口、参数、字段和状态码都出自那份文档（/api/v1/openapi.json），
 * 这里不另写一份：契约改了，文档页跟着变。
 */

type Json = Record<string, unknown>;

const SCHEMA_PREFIX = '#/components/schemas/';
const PARAMETER_PREFIX = '#/components/parameters/';

/** 类型写法里的一段；带 ref 的是具名数据结构，页面上做成链接。 */
export interface TypePart {
  text: string;
  ref?: string;
}

/** 字段的取值约束：一句话，或者一组要按原样显示的值（可选值、默认值、格式）。 */
export interface DocNote {
  label?: string;
  text?: string;
  codes?: string[];
}

export interface DocField {
  /** 带层级的完整名字，例如 viewer.canEdit、files[].sha256。 */
  path: string;
  depth: number;
  type: TypePart[];
  /** 请求里：必须提供。响应里：一定会出现。 */
  required: boolean;
  description: string;
  notes: DocNote[];
}

export interface DocParam {
  name: string;
  in: 'path' | 'query' | 'header';
  required: boolean;
  type: TypePart[];
  description: string;
  notes: DocNote[];
}

/** public 不读取会话；optional 登录与否都能调用；user 需要登录；admin 需要管理员。 */
export type DocAuth = 'public' | 'optional' | 'user' | 'admin';

export interface DocResponse {
  status: string;
  description: string;
  body: TypePart[] | null;
}

export interface DocOperation {
  id: string;
  method: string;
  path: string;
  summary: string;
  description: string | null;
  auth: DocAuth;
  pathParams: DocParam[];
  queryParams: DocParam[];
  headerParams: DocParam[];
  body: { type: TypePart[]; fields: DocField[] } | null;
  success: DocResponse[];
  errors: Array<{ status: string; description: string }>;
}

export interface DocTag {
  name: string;
  /** 页面内锚点用的名字。 */
  slug: string;
  description: string;
  operations: DocOperation[];
}

export interface DocUsage {
  operationId: string;
  label: string;
  role: 'request' | 'response';
}

export interface DocSchema {
  name: string;
  description: string;
  type: TypePart[];
  fields: DocField[];
  notes: DocNote[];
  /** 直接把它当请求体或响应体的接口。 */
  usedBy: DocUsage[];
}

export interface ApiDocs {
  title: string;
  /** 契约版本。 */
  version: string;
  openapi: string;
  sessionCookie: string | null;
  tags: DocTag[];
  schemas: DocSchema[];
  /** 各错误状态码的统一含义。 */
  errorStatuses: Array<{ status: string; description: string }>;
  operationCount: number;
  /** 列表接口的每页条数：取自 limit 参数的定义。 */
  pageSize: { min: number; max: number; default: number } | null;
}

const TAG_SLUGS: Record<string, string> = {
  元信息: 'meta',
  登录: 'auth',
  用户: 'users',
  仓库: 'repos',
  版本: 'releases',
  上传: 'uploads',
  下载: 'downloads',
  举报: 'reports',
  管理: 'admin',
};

const METHOD_ORDER = ['get', 'post', 'put', 'patch', 'delete'];

function isObject(value: unknown): value is Json {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function refName(schema: Json): string | null {
  const ref = schema.$ref;
  return typeof ref === 'string' && ref.startsWith(SCHEMA_PREFIX) ? ref.slice(SCHEMA_PREFIX.length) : null;
}

/** 值按 JSON 的写法显示：字符串不带引号，其余原样。 */
function literal(value: unknown): string {
  return typeof value === 'string' ? value : JSON.stringify(value);
}

function range(min: number | undefined, max: number | undefined, unit: string): string | null {
  if (min !== undefined && max !== undefined) return min === max ? `${min}${unit}` : `${min}–${max}${unit}`;
  if (max !== undefined) return `最多 ${max}${unit}`;
  if (min !== undefined && min > 0) return `至少 ${min}${unit}`;
  return null;
}

const num = (value: unknown): number | undefined => (typeof value === 'number' ? value : undefined);

interface Shape {
  type: TypePart[];
  notes: DocNote[];
  /** 需要在下面逐个列出的内层字段：内联的对象，或者元素是内联对象的数组。 */
  children: { schema: Json; suffix: string } | null;
}

function scalarType(schema: Json, type: string): string {
  const format = text(schema.format);
  return format ? `${type} <${format}>` : type;
}

/** 把一个类型定义读成「类型写法 + 取值约束 + 要不要展开内层」。 */
export function shapeOf(schema: Json): Shape {
  const notes: DocNote[] = [];
  const named = refName(schema);
  if (named) return { type: [{ text: named, ref: named }], notes, children: null };

  if (Array.isArray(schema.anyOf)) {
    const options = (schema.anyOf as unknown[]).filter(isObject);
    const rest = options.filter((option) => option.type !== 'null');
    const nullable = rest.length < options.length;
    const shapes = rest.map(shapeOf);
    const type: TypePart[] = [];
    shapes.forEach((shape, index) => {
      if (index > 0) type.push({ text: ' | ' });
      type.push(...shape.type);
    });
    if (nullable) type.push({ text: ' | null' });
    return {
      type,
      notes: shapes.flatMap((shape) => shape.notes),
      children: shapes.length === 1 ? shapes[0]!.children : null,
    };
  }

  const types = Array.isArray(schema.type) ? (schema.type as unknown[]).map(String) : schema.type ? [String(schema.type)] : [];
  const nullable = types.includes('null');
  const base = types.find((item) => item !== 'null');
  const suffix: TypePart[] = nullable ? [{ text: ' | null' }] : [];

  if ('const' in schema) notes.push({ label: '固定为', codes: [literal(schema.const)] });
  if (Array.isArray(schema.enum)) notes.push({ label: '可选值', codes: (schema.enum as unknown[]).map(literal) });
  if ('default' in schema) notes.push({ label: '默认', codes: [literal(schema.default)] });

  if (base === 'array') {
    const items = isObject(schema.items) ? schema.items : {};
    const inner = shapeOf(items);
    const count = range(num(schema.minItems), num(schema.maxItems), ' 项');
    if (count) notes.push({ text: count });
    // 元素的约束（每项的取值范围、可选值）一并列出，说明它讲的是每一项。
    for (const note of inner.notes) notes.push(note.label ? { ...note, label: `每项${note.label}` } : { text: `每项 ${note.text}` });
    const wrap = inner.type.length > 1;
    return {
      type: [...(wrap ? [{ text: '(' }] : []), ...inner.type, { text: wrap ? ')[]' : '[]' }, ...suffix],
      notes,
      children: inner.children ? { schema: inner.children.schema, suffix: `[]${inner.children.suffix}` } : null,
    };
  }

  if (base === 'object') {
    if (isObject(schema.properties)) return { type: [{ text: 'object' }, ...suffix], notes, children: { schema, suffix: '' } };
    notes.push({ text: '键和值不固定' });
    return { type: [{ text: 'object' }, ...suffix], notes, children: null };
  }

  if (base === 'string') {
    const length = range(num(schema.minLength), num(schema.maxLength), ' 个字符');
    if (length) notes.push({ text: length });
    if (typeof schema.pattern === 'string') notes.push({ label: '格式', codes: [schema.pattern] });
    return { type: [{ text: scalarType(schema, 'string') }, ...suffix], notes, children: null };
  }

  if (base === 'integer' || base === 'number') {
    const min = num(schema.minimum);
    const max = num(schema.maximum);
    if (min !== undefined && max !== undefined) notes.push({ text: `${min}–${max}` });
    else if (max !== undefined) notes.push({ text: `不超过 ${max}` });
    else if (min !== undefined && min > 0) notes.push({ text: `不小于 ${min}` });
    return { type: [{ text: scalarType(schema, base) }, ...suffix], notes, children: null };
  }

  if (base === 'boolean') return { type: [{ text: 'boolean' }, ...suffix], notes, children: null };
  if (nullable && !base) return { type: [{ text: 'null' }], notes, children: null };
  return { type: [{ text: 'any' }], notes, children: null };
}

class Builder {
  private readonly schemas: Record<string, Json>;
  private readonly parameters: Record<string, Json>;

  constructor(private readonly document: Json) {
    const components = isObject(document.components) ? document.components : {};
    this.schemas = (isObject(components.schemas) ? components.schemas : {}) as Record<string, Json>;
    this.parameters = (isObject(components.parameters) ? components.parameters : {}) as Record<string, Json>;
  }

  /** 字段自己没有说明时，用它引用的数据结构的说明。 */
  private descriptionOf(schema: Json): string {
    const own = text(schema.description);
    if (own) return own;
    const named = refName(schema);
    return named ? text(this.schemas[named]?.description) : '';
  }

  fieldsOf(schema: Json, prefix = '', depth = 0): DocField[] {
    const properties = isObject(schema.properties) ? (schema.properties as Record<string, Json>) : {};
    const required = new Set(Array.isArray(schema.required) ? (schema.required as unknown[]).map(String) : []);
    const fields: DocField[] = [];
    for (const [name, property] of Object.entries(properties)) {
      const shape = shapeOf(property);
      const path = `${prefix}${name}`;
      fields.push({
        path,
        depth,
        type: shape.type,
        required: required.has(name),
        description: this.descriptionOf(property),
        notes: shape.notes,
      });
      if (shape.children) fields.push(...this.fieldsOf(shape.children.schema, `${path}${shape.children.suffix}.`, depth + 1));
    }
    return fields;
  }

  private param(raw: Json): DocParam | null {
    let parameter = raw;
    const ref = raw.$ref;
    if (typeof ref === 'string' && ref.startsWith(PARAMETER_PREFIX)) {
      const resolved = this.parameters[ref.slice(PARAMETER_PREFIX.length)];
      if (!resolved) return null;
      parameter = resolved;
    }
    const location = parameter.in;
    if (location !== 'path' && location !== 'query' && location !== 'header') return null;
    const schema = isObject(parameter.schema) ? parameter.schema : {};
    const shape = shapeOf(schema);
    return {
      name: text(parameter.name),
      in: location,
      required: parameter.required === true,
      type: shape.type,
      description: text(parameter.description) || this.descriptionOf(schema),
      notes: shape.notes,
    };
  }

  private bodySchema(container: unknown): Json | null {
    if (!isObject(container) || !isObject(container.content)) return null;
    const media = (container.content as Json)['application/json'];
    return isObject(media) && isObject(media.schema) ? media.schema : null;
  }

  private operation(method: string, path: string, raw: Json): DocOperation {
    const params = (Array.isArray(raw.parameters) ? raw.parameters : [])
      .filter(isObject)
      .map((item) => this.param(item))
      .filter((item): item is DocParam => item !== null);

    const security = Array.isArray(raw.security) ? (raw.security as unknown[]).filter(isObject) : [];
    const anonymousAllowed = security.length === 0 || security.some((entry) => Object.keys(entry).length === 0);
    const auth: DocAuth =
      raw['x-required-role'] === 'admin' ? 'admin' : security.length === 0 ? 'public' : anonymousAllowed ? 'optional' : 'user';

    const requestSchema = this.bodySchema(raw.requestBody);
    let body: DocOperation['body'] = null;
    if (requestSchema) {
      const named = refName(requestSchema);
      const target = named ? (this.schemas[named] ?? {}) : requestSchema;
      body = { type: shapeOf(requestSchema).type, fields: this.fieldsOf(target) };
    }

    const success: DocResponse[] = [];
    const errors: DocOperation['errors'] = [];
    const responses = isObject(raw.responses) ? (raw.responses as Record<string, Json>) : {};
    for (const status of Object.keys(responses).sort((a, b) => Number(a) - Number(b))) {
      const response = responses[status]!;
      if (Number(status) >= 400) {
        errors.push({ status, description: text(response.description) });
        continue;
      }
      const schema = this.bodySchema(response);
      success.push({ status, description: text(response.description), body: schema ? shapeOf(schema).type : null });
    }

    return {
      id: text(raw.operationId),
      method: method.toUpperCase(),
      path,
      summary: text(raw.summary),
      description: text(raw.description) || null,
      auth,
      pathParams: params.filter((item) => item.in === 'path'),
      queryParams: params.filter((item) => item.in === 'query'),
      headerParams: params.filter((item) => item.in === 'header'),
      body,
      success,
      errors,
    };
  }

  build(): ApiDocs {
    const info = isObject(this.document.info) ? this.document.info : {};
    const paths = isObject(this.document.paths) ? (this.document.paths as Record<string, Json>) : {};

    const byTag = new Map<string, DocOperation[]>();
    const usage = new Map<string, DocUsage[]>();
    const errorStatuses = new Map<string, string>();
    let operationCount = 0;
    let pageSize: ApiDocs['pageSize'] = null;

    for (const [path, item] of Object.entries(paths)) {
      for (const method of METHOD_ORDER) {
        const raw = item[method];
        if (!isObject(raw)) continue;
        const operation = this.operation(method, path, raw);
        operationCount += 1;
        const tag = Array.isArray(raw.tags) && typeof raw.tags[0] === 'string' ? raw.tags[0] : '其他';
        byTag.set(tag, [...(byTag.get(tag) ?? []), operation]);

        for (const error of operation.errors) if (!errorStatuses.has(error.status)) errorStatuses.set(error.status, error.description);

        const label = `${operation.method} ${operation.path}`;
        const note = (parts: TypePart[] | null | undefined, role: DocUsage['role']) => {
          for (const part of parts ?? []) {
            if (!part.ref) continue;
            const list = usage.get(part.ref) ?? [];
            if (!list.some((entry) => entry.operationId === operation.id && entry.role === role)) {
              list.push({ operationId: operation.id, label, role });
            }
            usage.set(part.ref, list);
          }
        };
        note(operation.body?.type, 'request');
        for (const response of operation.success) note(response.body, 'response');

        if (!pageSize) {
          const limit = (Array.isArray(raw.parameters) ? raw.parameters : []).filter(isObject).find((p) => p.name === 'limit');
          const schema = limit && isObject(limit.schema) ? limit.schema : null;
          const [min, max, fallback] = [num(schema?.minimum), num(schema?.maximum), num(schema?.default)];
          if (min !== undefined && max !== undefined && fallback !== undefined) pageSize = { min, max, default: fallback };
        }
      }
    }

    const declared = (Array.isArray(this.document.tags) ? this.document.tags : []).filter(isObject);
    const names = [...declared.map((tag) => text(tag.name)), ...[...byTag.keys()].filter((name) => !declared.some((tag) => tag.name === name))];
    const tags: DocTag[] = names
      .filter((name) => (byTag.get(name) ?? []).length > 0)
      .map((name, index) => ({
        name,
        slug: TAG_SLUGS[name] ?? `tag-${index + 1}`,
        description: text(declared.find((tag) => tag.name === name)?.description),
        operations: byTag.get(name) ?? [],
      }));

    const schemas: DocSchema[] = Object.keys(this.schemas)
      .sort((a, b) => a.localeCompare(b, 'en'))
      .map((name) => {
        const schema = this.schemas[name]!;
        const shape = shapeOf(schema);
        return {
          name,
          description: text(schema.description),
          type: shape.type,
          fields: this.fieldsOf(schema),
          notes: shape.notes,
          usedBy: usage.get(name) ?? [],
        };
      });

    const components = isObject(this.document.components) ? this.document.components : {};
    const securitySchemes = isObject(components.securitySchemes) ? components.securitySchemes : {};
    const cookie = isObject(securitySchemes.sessionCookie) ? text(securitySchemes.sessionCookie.name) : '';

    return {
      title: text(info.title),
      version: text(info.version),
      openapi: text(this.document.openapi),
      sessionCookie: cookie || null,
      tags,
      schemas,
      errorStatuses: [...errorStatuses.entries()]
        .sort((a, b) => Number(a[0]) - Number(b[0]))
        .map(([status, description]) => ({ status, description })),
      operationCount,
      pageSize,
    };
  }
}

export function buildApiDocs(document: Record<string, unknown>): ApiDocs {
  return new Builder(document).build();
}

/** 页面内的锚点。接口用 operationId，数据结构用名字，写法固定，可以从别处链接过来。 */
/**
 * 内层字段缩进到第几层为止。样式表（globals.css）里按层写了缩进：站点的内容安全策略不允许内联样式，
 * 所以页面上用属性标出层级、由样式表决定缩进，不能写 style。
 */
export const MAX_FIELD_DEPTH = 4;

export const operationAnchor = (id: string): string => `op-${id}`;
export const schemaAnchor = (name: string): string => `schema-${name}`;
export const tagAnchor = (slug: string): string => `tag-${slug}`;
