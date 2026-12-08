/**
 * 存储探测：在一个真实的桶上，把应用会发出的每一种请求走一遍，核对它依赖的行为。
 *
 * 接入一个新的桶、换了令牌或者换了存储服务商之后执行一次。只在 `<前缀>probe/<时间戳>-<随机数>/` 下面读写，
 * 结束时把自己建的对象和分片上传全部清掉，桶里已有的内容不碰。
 *
 * 为什么需要它：自动化测试对着的是本地的 MinIO，和线上的对象存储并不完全一样。比如 Cloudflare R2
 * 每次列出分片上传时给的编号都是另一个字符串（对账任务曾经因此误判），过期的预签名地址返回的 403 不带
 * 跨域头。这些只有对着真实的桶才看得出来。
 */
import { createHash, randomBytes } from 'node:crypto';
import { StorageError, type ObjectStore } from '@damox/api';

export interface ProbeCheck {
  name: string;
  ok: boolean;
  detail?: string;
}

export interface ProbeResult {
  ok: boolean;
  checks: ProbeCheck[];
  /** 不算对错、但值得知道的行为差异。 */
  notes: string[];
  /** 探测结束后它自己的前缀下还剩下的东西；应当都是 0。 */
  leftover: { objects: number; multipartUploads: number };
}

export interface ProbeOptions {
  /** 浏览器直传时页面的来源（站点地址）。给了就核对跨域头；备份桶不经过浏览器，不给。 */
  origin?: string;
  /** 要求别的来源的预检被拒绝。本机直接启动的 MinIO 放行所有来源，所以本地和测试环境不要求。 */
  expectForeignOriginBlocked?: boolean;
  /** 凭预签名地址发请求用的函数，默认是全局的 fetch。测试用它模拟跨域配置不对的存储。 */
  fetch?: typeof fetch;
}

const MIB = 1024 * 1024;
const FOREIGN_ORIGIN = 'https://storage-probe.invalid';

const sha256 = (data: Uint8Array): string => createHash('sha256').update(data).digest('hex');
const normalizeEtag = (etag: string): string => etag.replace(/^W\//, '').replace(/"/g, '');
// 类型断言：带浏览器类型库编译时，Uint8Array 的宽类型不被接受为请求体。
const asBody = (data: Uint8Array): RequestInit['body'] => data as unknown as RequestInit['body'];

async function bytesOf(response: Response): Promise<Buffer> {
  return Buffer.from(await response.arrayBuffer());
}

/** 失败响应里的错误码；读不出来时给出开头的一段正文。 */
async function errorCodeOf(response: Response): Promise<string> {
  const text = await response.text();
  return /<Code>([^<]+)<\/Code>/.exec(text)?.[1] ?? text.slice(0, 80);
}

/** 执行一个存储操作，返回 `ok` 或者「状态码 错误码」。 */
async function outcomeOf(action: () => Promise<unknown>): Promise<string> {
  try {
    await action();
    return 'ok';
  } catch (error) {
    return error instanceof StorageError ? `${error.status} ${error.code}` : String(error);
  }
}

export async function runStorageProbe(store: ObjectStore, options: ProbeOptions = {}): Promise<ProbeResult> {
  const checks: ProbeCheck[] = [];
  const notes: string[] = [];
  const check = (name: string, ok: boolean, detail?: string): void => {
    checks.push(detail === undefined ? { name, ok } : { name, ok, detail });
  };
  const origin = options.origin;
  const withOrigin: Record<string, string> = origin ? { origin } : {};
  const request = options.fetch ?? fetch;

  const stamp = `${Date.now()}-${randomBytes(4).toString('hex')}`;
  const prefix = store.objectKey(`probe/${stamp}/`);
  const key = `${prefix}weights.bin`;
  const part1 = randomBytes(5 * MIB);
  const part2 = randomBytes(MIB + 123);
  const whole = Buffer.concat([part1, part2]);
  const cleanup: Array<() => Promise<unknown>> = [];

  try {
    // ---- 分片上传：浏览器凭预签名地址直传 ------------------------------------------
    const uploadId = await store.createMultipartUpload(key);
    cleanup.push(() => store.abortMultipartUpload(key, uploadId));
    check('创建分片上传', uploadId.length > 0);

    const now = new Date();
    const url1 = store.presignUploadPart({ key, uploadId, partNumber: 1, contentLength: part1.length, expiresInSeconds: 900, now });
    const put1 = await request(url1, { method: 'PUT', body: asBody(part1), headers: withOrigin });
    const etag1 = put1.headers.get('etag') ?? '';
    await put1.arrayBuffer();
    check('凭预签名地址上传分片', put1.status === 200 && etag1.length > 0, String(put1.status));
    if (origin) {
      check('分片的响应允许本站来源', put1.headers.get('access-control-allow-origin') === origin, String(put1.headers.get('access-control-allow-origin')));
      check('分片的响应把 ETag 暴露给页面脚本', /etag/i.test(put1.headers.get('access-control-expose-headers') ?? ''), String(put1.headers.get('access-control-expose-headers')));
    }

    const url2 = store.presignUploadPart({ key, uploadId, partNumber: 2, contentLength: part2.length, expiresInSeconds: 900, now });
    if (origin) {
      const preflightHeaders = { origin, 'access-control-request-method': 'PUT', 'access-control-request-headers': 'content-type' };
      const preflight = await request(url2, { method: 'OPTIONS', headers: preflightHeaders });
      await preflight.arrayBuffer();
      check('本站来源的预检被放行', preflight.status < 300 && preflight.headers.get('access-control-allow-origin') === origin, String(preflight.status));
      const foreign = await request(url2, { method: 'OPTIONS', headers: { ...preflightHeaders, origin: FOREIGN_ORIGIN } });
      await foreign.arrayBuffer();
      const foreignAllowed = foreign.headers.get('access-control-allow-origin');
      const blocked = foreignAllowed !== FOREIGN_ORIGIN && foreignAllowed !== '*';
      if (options.expectForeignOriginBlocked) check('别的来源的预检被拒绝', blocked, `${foreign.status}，允许的来源：${foreignAllowed ?? '没有'}`);
      else notes.push(`别的来源的预检${blocked ? '被拒绝' : '被放行'}（${foreign.status}）。`);
    }

    const wrongLength = await request(url2, { method: 'PUT', body: asBody(part2.subarray(0, part2.length - 1)), headers: withOrigin });
    check('请求体长度和签名里的不一致时被拒绝', wrongLength.status === 403, `${wrongLength.status} ${await errorCodeOf(wrongLength)}`);
    const tampered = url2.replace(/X-Amz-Signature=([0-9a-f])/, (_match, first: string) => `X-Amz-Signature=${first === '0' ? '1' : '0'}`);
    const badSignature = await request(tampered, { method: 'PUT', body: asBody(part2), headers: withOrigin });
    check('改动签名后被拒绝', badSignature.status === 403, `${badSignature.status} ${await errorCodeOf(badSignature)}`);
    const otherPart = await request(url2.replace('partNumber=2', 'partNumber=3'), { method: 'PUT', body: asBody(part2), headers: withOrigin });
    check('改动签名覆盖的参数后被拒绝', otherPart.status === 403, `${otherPart.status} ${await errorCodeOf(otherPart)}`);
    const expiredUrl = store.presignUploadPart({
      key,
      uploadId,
      partNumber: 2,
      contentLength: part2.length,
      expiresInSeconds: 900,
      now: new Date(Date.now() - 20 * 60_000),
    });
    const expired = await request(expiredUrl, { method: 'PUT', body: asBody(part2), headers: withOrigin });
    const expiredAllowed = expired.headers.get('access-control-allow-origin');
    check('过期的上传地址被拒绝', expired.status === 403, `${expired.status} ${await errorCodeOf(expired)}`);
    if (origin && !expiredAllowed) {
      notes.push('过期的上传地址返回的 403 不带跨域头：浏览器里的脚本读不到状态码，只看得到一次失败的请求。');
    }

    const put2 = await request(url2, { method: 'PUT', body: asBody(part2), headers: withOrigin });
    const etag2 = put2.headers.get('etag') ?? '';
    await put2.arrayBuffer();
    check('最后一个分片可以小于 5 MiB', put2.status === 200 && etag2.length > 0, String(put2.status));

    const parts = await store.listAllParts(key, uploadId);
    check(
      '列出的分片大小正确',
      parts.length === 2 && parts[0]?.sizeBytes === part1.length && parts[1]?.sizeBytes === part2.length,
      JSON.stringify(parts.map((part) => [part.partNumber, part.sizeBytes])),
    );
    check(
      '列出的 ETag 与上传时拿到的一致（完成上传时靠它核对）',
      normalizeEtag(parts[0]?.etag ?? '') === normalizeEtag(etag1) && normalizeEtag(parts[1]?.etag ?? '') === normalizeEtag(etag2),
    );

    const pending = (await store.listMultipartUploads({ limit: 1000 })).uploads.filter((upload) => upload.key === key);
    check('按对象键列得出进行中的分片上传', pending.length === 1, `同一个键上有 ${pending.length} 个`);
    if (pending[0] && pending[0].uploadId !== uploadId) {
      notes.push('列出来的上传编号和创建时返回的不是同一个字符串：不能按编号是否相等来判断是不是同一个上传。');
    }

    const wrongEtag = await outcomeOf(() =>
      store.completeMultipartUpload(key, uploadId, [
        { partNumber: 1, etag: etag1 },
        { partNumber: 2, etag: '"00000000000000000000000000000000"' },
      ]),
    );
    check('ETag 不对时合并被拒绝，分片还在', wrongEtag !== 'ok' && (await store.listAllParts(key, uploadId)).length === 2, wrongEtag);

    await store.completeMultipartUpload(key, uploadId, [
      { partNumber: 1, etag: etag1 },
      { partNumber: 2, etag: etag2 },
    ]);
    cleanup.push(() => store.deleteObject(key));
    const head = await store.headObject(key);
    check('合并后对象的大小正确', head?.sizeBytes === whole.length, `${head?.sizeBytes} / ${whole.length}`);

    // 「上一次已经合并、但没来得及写回数据库」的恢复路径靠下面两条。
    const partsAfter = await outcomeOf(() => store.listAllParts(key, uploadId));
    check('合并之后再列分片返回 NoSuchUpload', partsAfter === '404 NoSuchUpload', partsAfter);
    const abortAfter = await outcomeOf(() => store.abortMultipartUpload(key, uploadId));
    check('合并之后再中止不报错，对象还在', abortAfter === 'ok' && (await store.headObject(key))?.sizeBytes === whole.length, abortAfter);
    const completeAgain = await outcomeOf(() =>
      store.completeMultipartUpload(key, uploadId, [
        { partNumber: 1, etag: etag1 },
        { partNumber: 2, etag: etag2 },
      ]),
    );
    if (completeAgain !== '404 NoSuchUpload') notes.push(`对已经合并的上传再次合并，返回的是 ${completeAgain}，不是 NoSuchUpload。`);

    // ---- 服务端读取：校验任务的做法 ------------------------------------------------
    const full = await store.getObject(key);
    const fullBytes = Buffer.from(await new Response(full.body).arrayBuffer());
    check('整个读回来，SHA-256 一致', sha256(fullBytes) === sha256(whole));
    const ranged = await store.getObject(key, { start: part1.length - 10, end: part1.length + 9 });
    const rangedBytes = Buffer.from(await new Response(ranged.body).arrayBuffer());
    check('按范围读取（跨分片边界）', ranged.status === 206 && rangedBytes.equals(whole.subarray(part1.length - 10, part1.length + 10)), String(ranged.status));
    const missing = await outcomeOf(() => store.getObject(`${prefix}missing`));
    check('读不存在的对象返回 NoSuchKey', /^404 (NoSuchKey|NotFound)$/.test(missing), missing);
    check('查不存在的对象返回空', (await store.headObject(`${prefix}missing`)) === null);

    // ---- 下载：浏览器凭预签名地址 ----------------------------------------------------
    const fileName = '模型 v1 "final".gguf';
    const getUrl = store.presignGetObject({ key, fileName, expiresInSeconds: 300, now: new Date() });
    const download = await request(getUrl);
    const downloaded = await bytesOf(download);
    check('凭预签名地址下载，SHA-256 一致', download.status === 200 && sha256(downloaded) === sha256(whole), String(download.status));
    const disposition = download.headers.get('content-disposition') ?? '';
    check('下载的响应是附件并带文件名', /^attachment/.test(disposition) && disposition.includes(encodeURIComponent(fileName)), disposition.slice(0, 80));
    check('下载的响应类型是 application/octet-stream', download.headers.get('content-type') === 'application/octet-stream', String(download.headers.get('content-type')));
    const partial = await request(getUrl, { headers: { range: 'bytes=100-199' } });
    const partialBytes = await bytesOf(partial);
    check('下载支持按范围续传', partial.status === 206 && partialBytes.equals(whole.subarray(100, 200)), String(partial.status));
    const expiredGet = await request(store.presignGetObject({ key, fileName, expiresInSeconds: 300, now: new Date(Date.now() - 10 * 60_000) }));
    check('过期的下载地址被拒绝', expiredGet.status === 403, `${expiredGet.status} ${await errorCodeOf(expiredGet)}`);
    const anonymous = await request(getUrl.split('?')[0]!);
    check('不带签名访问对象被拒绝（桶不是公开的）', [400, 401, 403].includes(anonymous.status), `${anonymous.status} ${await errorCodeOf(anonymous)}`);

    // ---- 其余操作 --------------------------------------------------------------------
    const listed = await store.listObjects({ prefix });
    check('按前缀列出对象', listed.objects.length === 1 && listed.objects[0]?.sizeBytes === whole.length);

    const abortKey = `${prefix}aborted.bin`;
    const abortId = await store.createMultipartUpload(abortKey);
    cleanup.push(() => store.abortMultipartUpload(abortKey, abortId));
    const serverEtag = await store.uploadPart(abortKey, abortId, 1, part2);
    check('服务端自己上传分片（备份与取回用）', serverEtag.length > 0);
    const listedAbort = (await store.listMultipartUploads({ limit: 1000 })).uploads.find((upload) => upload.key === abortKey);
    // 对账任务中止的是「列出来的」那个编号。
    await store.abortMultipartUpload(abortKey, listedAbort?.uploadId ?? abortId);
    const stillListed = (await store.listMultipartUploads({ limit: 1000 })).uploads.some((upload) => upload.key === abortKey);
    check('用列出来的编号中止之后不再列出', listedAbort !== undefined && !stillListed);
    const partsOfAborted = await outcomeOf(() => store.listAllParts(abortKey, abortId));
    check('对已中止的上传列分片返回 NoSuchUpload', partsOfAborted === '404 NoSuchUpload', partsOfAborted);
    const abortTwice = await outcomeOf(() => store.abortMultipartUpload(abortKey, abortId));
    check('对已中止的上传再中止不报错', abortTwice === 'ok', abortTwice);

    // 模型卡、配置文件这类小文件走的也是分片上传：只有一个很小的分片。
    const tinyKey = `${prefix}tiny.json`;
    const tinyBody = Buffer.from('{"a":1}\n');
    const tinyId = await store.createMultipartUpload(tinyKey);
    cleanup.push(() => store.abortMultipartUpload(tinyKey, tinyId));
    const tinyUrl = store.presignUploadPart({ key: tinyKey, uploadId: tinyId, partNumber: 1, contentLength: tinyBody.length, expiresInSeconds: 900, now: new Date() });
    const tinyPut = await request(tinyUrl, { method: 'PUT', body: asBody(tinyBody), headers: withOrigin });
    const tinyEtag = tinyPut.headers.get('etag') ?? '';
    await tinyPut.arrayBuffer();
    await store.completeMultipartUpload(tinyKey, tinyId, [{ partNumber: 1, etag: tinyEtag }]);
    cleanup.push(() => store.deleteObject(tinyKey));
    check('只有一个 8 字节分片的上传可以合并', (await store.headObject(tinyKey))?.sizeBytes === tinyBody.length, String(tinyPut.status));

    const smallKey = `${prefix}small.txt`;
    await store.putObject(smallKey, Buffer.from('damox probe\n'), 'text/plain');
    cleanup.push(() => store.deleteObject(smallKey));
    check('直接写入小对象', (await store.headObject(smallKey))?.sizeBytes === 12);
    await store.deleteObject(smallKey);
    check('删除之后查不到', (await store.headObject(smallKey)) === null);
  } catch (error) {
    check('探测中途出错', false, error instanceof Error ? error.message : String(error));
  }

  // 收尾：不管上面走到哪一步，把自己建的东西清掉。
  for (const step of cleanup.reverse()) await step().catch(() => undefined);
  const leftover = { objects: 0, multipartUploads: 0 };
  try {
    leftover.objects = (await store.listObjects({ prefix })).objects.length;
    leftover.multipartUploads = (await store.listMultipartUploads({ limit: 1000 })).uploads.filter((upload) => upload.key.startsWith(prefix)).length;
    check('探测用的对象和分片上传已经清干净', leftover.objects === 0 && leftover.multipartUploads === 0, JSON.stringify(leftover));
  } catch (error) {
    check('探测用的对象和分片上传已经清干净', false, error instanceof Error ? error.message : String(error));
  }

  return { ok: checks.every((item) => item.ok), checks, notes, leftover };
}
