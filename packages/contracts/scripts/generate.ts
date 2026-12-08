/**
 * 生成契约产物：
 *   openapi/v1.json            版本化的 OpenAPI 文档，供外部客户端和契约测试使用
 *   src/generated/openapi.ts   同一份文档的 TypeScript 模块，供 API 对外提供 /openapi.json
 *   src/generated/api.d.ts     网页使用的请求与响应类型
 *
 * 三个文件都纳入版本管理；CI 里重新生成后比对，防止契约和产物不一致。
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import openapiTS, { astToString } from 'openapi-typescript';
import { buildOpenApiDocument } from '../src/openapi';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const document = buildOpenApiDocument();
const json = `${JSON.stringify(document, null, 2)}\n`;

const banner = '// 由 packages/contracts/scripts/generate.ts 生成，不要手改。运行 npm run contracts:generate 更新。\n';

await mkdir(resolve(root, 'openapi'), { recursive: true });
await mkdir(resolve(root, 'src/generated'), { recursive: true });

await writeFile(resolve(root, 'openapi/v1.json'), json);

await writeFile(
  resolve(root, 'src/generated/openapi.ts'),
  `${banner}\nexport const openapiDocument: Record<string, unknown> = ${JSON.stringify(document, null, 2)};\n`,
);

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const ast = await openapiTS(document as any, { alphabetize: false });
await writeFile(resolve(root, 'src/generated/api.d.ts'), `${banner}\n${astToString(ast)}`);

const operations = Object.values(document.paths as Record<string, Record<string, unknown>>).reduce(
  (total, item) => total + Object.keys(item).length,
  0,
);
console.log(`已生成：${operations} 个接口，${Object.keys((document.components as { schemas: object }).schemas).length} 个数据结构`);
