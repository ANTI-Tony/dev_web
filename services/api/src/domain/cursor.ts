import { errors } from '../lib/errors';

/** 游标对客户端是不透明的字符串，内容是排序键。 */
export function encodeCursor(values: Array<string | number>): string {
  return Buffer.from(JSON.stringify(values), 'utf8').toString('base64url');
}

export function decodeCursor(cursor: string | undefined, kinds: Array<'string' | 'number'>): Array<string | number> | null {
  if (cursor === undefined) return null;
  try {
    const parsed: unknown = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
    if (
      Array.isArray(parsed) &&
      parsed.length === kinds.length &&
      parsed.every((item, index) => typeof item === kinds[index] && (typeof item !== 'number' || Number.isFinite(item)))
    ) {
      return parsed as Array<string | number>;
    }
  } catch {
    // 落到下面统一报错
  }
  throw errors.invalid('invalid_cursor', '分页游标无效，请从第一页重新开始。');
}

const ISO_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** 最常见的排序键：时间 + ID。 */
export function decodeTimeCursor(cursor: string | undefined): { at: string; id: string } | null {
  const values = decodeCursor(cursor, ['string', 'string']);
  if (!values) return null;
  const [at, id] = values as [string, string];
  if (!ISO_PATTERN.test(at) || !UUID_PATTERN.test(id)) {
    throw errors.invalid('invalid_cursor', '分页游标无效，请从第一页重新开始。');
  }
  return { at, id };
}

export function isUuidText(value: string): boolean {
  return UUID_PATTERN.test(value);
}
