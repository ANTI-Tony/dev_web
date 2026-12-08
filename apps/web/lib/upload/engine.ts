/**
 * 分片上传引擎：一个文件一个任务。
 *
 * 流程：计算 SHA-256 → 向接口声明文件（预留配额，内容已存在则直接复用）→
 * 向对象存储直传各分片 → 请求合并 → 等服务端独立校验。
 *
 * 可以随时暂停和继续；继续时以对象存储上实际存在的分片为准，并与本地续传记录逐片核对，只补传缺的。
 * 网络抖动自动重试，断网时等待恢复，签名过期时重新签发；分片反复失败时临时减少同时上传的片数。
 * 不依赖浏览器接口：网络、计时和哈希都由外部注入，便于在测试里模拟各种故障。
 */
import { MAX_PARTS_PER_SIGN_REQUEST, partSizeFor } from '@damox/contracts';
import { ApiError, toApiError } from '../api-error';
import type { CreateUploadResponse, SignedPart, UploadSession, UploadedPart } from '../types';
import { DESKTOP_PART_CONCURRENCY } from './concurrency';
import { fingerprintOf, normalizeEtag, type UploadJournal } from './journal';

export type UploadPhase =
  | 'queued'
  | 'hashing'
  | 'creating'
  | 'uploading'
  | 'paused'
  | 'offline'
  | 'completing'
  | 'verifying'
  | 'ready'
  | 'failed'
  | 'canceled';

export const TERMINAL_PHASES: readonly UploadPhase[] = ['ready', 'failed', 'canceled'];

export interface UploadProblem {
  code: string;
  message: string;
  /** 原样再试一次有没有意义。为 false 时需要先解决问题（腾出配额、换文件等）。 */
  retryable: boolean;
}

export interface UploadSnapshot {
  key: string;
  path: string;
  sizeBytes: number;
  phase: UploadPhase;
  hashedBytes: number;
  uploadedBytes: number;
  /** 最近一段时间的平均上传速度；还没有足够的数据时为 null。 */
  bytesPerSecond: number | null;
  etaSeconds: number | null;
  /** 正在等待什么（排队、限流等）的说明。 */
  note: string | null;
  error: UploadProblem | null;
  fileId: string | null;
  uploadId: string | null;
  /** 服务端已有相同内容，直接复用，没有重新上传。 */
  reused: boolean;
  sha256: string | null;
}

/** 向对象存储 PUT 一片时的失败。status 为 0 表示请求没有得到响应。 */
export class PartPutError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'PartPutError';
  }
}

export interface UploadTransport {
  createUpload(
    releaseId: string,
    input: { path: string; sizeBytes: number; sha256?: string },
    idempotencyKey: string,
  ): Promise<CreateUploadResponse>;
  getUpload(uploadId: string, partsCursor?: string): Promise<UploadSession>;
  signParts(uploadId: string, partNumbers: number[]): Promise<SignedPart[]>;
  completeUpload(
    uploadId: string,
    input: {
      sha256: string;
      parts?: Array<{ partNumber: number; etag: string }>;
      partStats?: { attempts: number; failures: number };
    },
  ): Promise<UploadSession>;
  putPart(
    part: SignedPart,
    body: Blob,
    options: { signal: AbortSignal; onProgress(loadedBytes: number): void },
  ): Promise<{ etag: string | null }>;
}

export interface UploadEnv {
  now(): number;
  sleep(ms: number, signal?: AbortSignal): Promise<void>;
  isOnline(): boolean;
  /** 恢复联网时兑现；已经在线则立即兑现。 */
  waitOnline(signal?: AbortSignal): Promise<void>;
  random(): number;
}

export type Hasher = (
  file: Blob,
  options: { signal: AbortSignal; onProgress(hashedBytes: number): void },
) => Promise<string>;

export interface UploadTaskOptions {
  key: string;
  releaseId: string;
  path: string;
  file: Blob;
  /** 接着一个已有的上传会话继续（刷新页面后重新选择了同一个文件）。 */
  existing?: { uploadId: string; fileId: string };
  /**
   * 同一个文件同时上传的分片数的上限。传函数时每次开始或继续上传都重新取值
   * （网络状况会变）。上传中分片反复失败时，引擎会在这个上限以内临时减少。
   */
  partConcurrency?: number | (() => number);
  /** 同一步骤连续失败多少次后放弃。断网等待的时间不计入。 */
  maxAttempts?: number;
  idempotencyKey: string;
}

export interface UploadDeps {
  transport: UploadTransport;
  hash: Hasher;
  env: UploadEnv;
  /** 本地续传记录。不提供时只依赖对象存储上的分片清单。 */
  journal?: UploadJournal;
}

const DEFAULT_PART_CONCURRENCY = DESKTOP_PART_CONCURRENCY;
/** 减少过并发之后，连续这么多片一次传成才恢复一档。 */
const RAISE_AFTER_SUCCESSES = 4;
const DEFAULT_MAX_ATTEMPTS = 6;
/** 签名剩余有效期少于这个值就重新签发，不拿快过期的地址去传。 */
const SIGN_MARGIN_MS = 60_000;
/** 拿到不到这么久的地址不可能已经过期：传失败时接着用，不重新签发。 */
const SIGN_FRESH_MS = 60_000;
/** 服务端建议的等待时间超过这个值时不再自动等待，交给用户决定。 */
const MAX_AUTO_WAIT_SECONDS = 180;

class Aborted extends Error {
  constructor() {
    super('aborted');
    this.name = 'AbortError';
  }
}

class Problem extends Error {
  constructor(readonly problem: UploadProblem) {
    super(problem.message);
    this.name = 'UploadProblem';
  }
}

function isAbort(error: unknown): boolean {
  return (
    error instanceof Aborted ||
    (typeof error === 'object' && error !== null && (error as { name?: unknown }).name === 'AbortError') ||
    (error instanceof ApiError && error.code === 'aborted')
  );
}

/** 第 n 次失败后的等待时间：1、2、4、8…秒，上限 30 秒，带 ±25% 的随机抖动。 */
export function retryDelayMs(attempt: number, random: () => number = Math.random): number {
  const base = Math.min(30_000, 1000 * 2 ** Math.max(0, attempt - 1));
  return Math.round(base * (0.75 + random() * 0.5));
}

/** 出现这些错误说明上传会话已经结束，本地的续传记录可以删掉。 */
const SESSION_GONE_CODES: Record<string, boolean> = {
  upload_expired: true,
  upload_not_active: true,
  not_draft: true,
};

/** 这些接口错误原样重试没有意义，需要用户先处理。 */
const FATAL_CODES: Record<string, boolean> = {
  quota_exceeded: true,
  file_too_large: true,
  release_too_large: true,
  too_many_files: true,
  unsupported_format: true,
  path_exists: true,
  not_draft: true,
  repo_taken_down: true,
  upload_expired: true,
  upload_not_active: true,
  sha256_changed: true,
  part_sign_limit: true,
  account_frozen: true,
};

function problemFromApi(error: ApiError): UploadProblem {
  if (error.status === 401) {
    return { code: error.code, message: '登录已过期。请重新登录后回到这里继续上传。', retryable: true };
  }
  const fatal = FATAL_CODES[error.code] === true || (error.status >= 400 && error.status < 500 && !error.transient);
  return { code: error.code, message: error.message, retryable: !fatal };
}

/** 估算上传速度：对最近几秒的进度做指数平滑。 */
class SpeedMeter {
  private lastAt: number | null = null;
  private lastBytes = 0;
  private rate: number | null = null;

  reset(): void {
    this.lastAt = null;
    this.rate = null;
  }

  sample(now: number, bytes: number): void {
    if (this.lastAt === null) {
      this.lastAt = now;
      this.lastBytes = bytes;
      return;
    }
    const elapsed = now - this.lastAt;
    if (elapsed < 500) return;
    const delta = bytes - this.lastBytes;
    this.lastAt = now;
    this.lastBytes = bytes;
    if (delta < 0) return;
    const instant = (delta * 1000) / elapsed;
    this.rate = this.rate === null ? instant : this.rate * 0.7 + instant * 0.3;
  }

  get bytesPerSecond(): number | null {
    return this.rate;
  }
}

export class UploadTask {
  readonly key: string;
  readonly path: string;
  readonly releaseId: string;
  readonly file: Blob;

  private phase: UploadPhase = 'queued';
  private note: string | null = null;
  private error: UploadProblem | null = null;
  private controller: AbortController | null = null;
  private running: Promise<void> | null = null;
  private intent: 'run' | 'pause' | 'cancel' = 'run';
  private sha256: string | null = null;
  private uploadId: string | null;
  private fileId: string | null;
  private reused = false;
  private hashedBytes = 0;
  private readonly confirmed = new Map<number, { sizeBytes: number; etag: string | null }>();
  private readonly inflight = new Map<number, number>();
  private readonly signed = new Map<number, SignedPart>();
  /** 每个地址是什么时候拿到的（本机时间）。只用来算过去了多久，所以不受本机时钟快慢的影响。 */
  private readonly signedAt = new Map<number, number>();
  /** 还没有上报给服务端的分片上传次数和其中失败的次数（断网和暂停不算）。 */
  private readonly partStats = { attempts: 0, failures: 0 };
  /** 已经被某个上传通道领走、正在等地址的分片。 */
  private readonly awaitingSignature = new Set<number>();
  private signChain: Promise<unknown> = Promise.resolve();
  private offlineWaiters = 0;
  private readonly listeners = new Set<(snapshot: UploadSnapshot) => void>();
  private readonly speed = new SpeedMeter();
  private readonly partConcurrencyOption: number | (() => number);
  /** 这一轮上传的并发上限，以及当前实际允许的并发（失败时临时下调）。 */
  private partLimitMax = DEFAULT_PART_CONCURRENCY;
  private partLimit = DEFAULT_PART_CONCURRENCY;
  private successStreak = 0;
  private limitChanged: (() => void) | null = null;
  private readonly maxAttempts: number;
  private readonly idempotencyKey: string;
  private cached: UploadSnapshot | null = null;

  constructor(
    options: UploadTaskOptions,
    private readonly deps: UploadDeps,
  ) {
    this.key = options.key;
    this.path = options.path;
    this.releaseId = options.releaseId;
    this.file = options.file;
    this.uploadId = options.existing?.uploadId ?? null;
    this.fileId = options.existing?.fileId ?? null;
    this.partConcurrencyOption = options.partConcurrency ?? DEFAULT_PART_CONCURRENCY;
    this.maxAttempts = Math.max(1, options.maxAttempts ?? DEFAULT_MAX_ATTEMPTS);
    this.idempotencyKey = options.idempotencyKey;
  }

  // -------------------------------------------------------------------------
  // 对外接口
  // -------------------------------------------------------------------------

  get snapshot(): UploadSnapshot {
    if (this.cached) return this.cached;
    const uploadedBytes = this.uploadedBytes();
    const rate = this.phase === 'uploading' ? this.speed.bytesPerSecond : null;
    const remaining = Math.max(0, this.file.size - uploadedBytes);
    this.cached = {
      key: this.key,
      path: this.path,
      sizeBytes: this.file.size,
      phase: this.phase,
      hashedBytes: this.hashedBytes,
      uploadedBytes,
      bytesPerSecond: rate,
      etaSeconds: rate && rate > 0 ? remaining / rate : null,
      note: this.note,
      error: this.error,
      fileId: this.fileId,
      uploadId: this.uploadId,
      reused: this.reused,
      sha256: this.sha256,
    };
    return this.cached;
  }

  get active(): boolean {
    return this.running !== null;
  }

  /** 当前允许同时上传的分片数（分片反复失败时会临时低于设定的上限）。 */
  get currentPartConcurrency(): number {
    return this.partLimit;
  }

  subscribe(listener: (snapshot: UploadSnapshot) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** 开始，或在暂停、失败之后继续。已在进行时什么也不做。 */
  start(): Promise<void> {
    if (this.running) return this.running;
    if (this.phase === 'ready' || this.phase === 'canceled') return Promise.resolve();
    this.intent = 'run';
    this.error = null;
    this.note = null;
    const controller = new AbortController();
    this.controller = controller;
    this.speed.reset();
    const run = this.run(controller.signal)
      .then(
        () => undefined,
        (error: unknown) => this.settleFailure(error),
      )
      .finally(() => {
        this.running = null;
        this.controller = null;
        this.inflight.clear();
        this.awaitingSignature.clear();
        this.emit();
      });
    this.running = run;
    return run;
  }

  /** 暂停。正在传的分片会中断，已经传完的分片保留在对象存储上。合并与校验阶段不能暂停。 */
  async pause(): Promise<void> {
    if (!this.running) {
      if (this.phase === 'queued') this.setPhase('paused');
      return;
    }
    if (this.phase === 'completing' || this.phase === 'verifying') return;
    this.intent = 'pause';
    this.controller?.abort();
    await this.running;
  }

  resume(): Promise<void> {
    return this.start();
  }

  /** 停止本地的一切工作。服务端的会话由调用方通过移除文件来结束。 */
  async cancel(): Promise<void> {
    this.intent = 'cancel';
    this.controller?.abort();
    if (this.running) await this.running;
    this.forgetJournal();
    this.setPhase('canceled');
  }

  /**
   * 放弃这一次本地尝试，但不动本地的续传记录（服务端的上传会话本来也不受影响）。
   * 用在「续传时选错了文件」：之前传到一半的进度仍然有效，换回原来的文件还能接着传。
   */
  async discard(): Promise<void> {
    this.intent = 'cancel';
    this.controller?.abort();
    if (this.running) await this.running;
    this.setPhase('canceled');
  }

  // -------------------------------------------------------------------------
  // 状态
  // -------------------------------------------------------------------------

  private uploadedBytes(): number {
    let total = 0;
    for (const part of this.confirmed.values()) total += part.sizeBytes;
    for (const loaded of this.inflight.values()) total += loaded;
    if (this.phase === 'ready' || this.phase === 'verifying' || this.phase === 'completing') return this.file.size;
    return Math.min(total, this.file.size);
  }

  private emit(): void {
    this.cached = null;
    const snapshot = this.snapshot;
    for (const listener of this.listeners) listener(snapshot);
  }

  private setPhase(phase: UploadPhase, note: string | null = null): void {
    this.phase = phase;
    this.note = note;
    this.emit();
  }

  private settleFailure(error: unknown): void {
    if (isAbort(error) || this.intent !== 'run') {
      if (this.intent === 'cancel') this.setPhase('canceled');
      else this.setPhase('paused');
      return;
    }
    if (error instanceof Problem) this.error = error.problem;
    else if (error instanceof ApiError) {
      this.error = problemFromApi(error);
      // 会话已经不在了：本地记录也没有用了。
      if (SESSION_GONE_CODES[error.code] === true || error.status === 404) this.forgetJournal();
    } else {
      this.error = {
        code: 'unexpected',
        message: error instanceof Error && error.message ? error.message : '上传时出现了未知错误。',
        retryable: true,
      };
    }
    this.setPhase('failed');
  }

  private check(signal: AbortSignal): void {
    if (signal.aborted) throw new Aborted();
  }

  // -------------------------------------------------------------------------
  // 本地续传记录
  // -------------------------------------------------------------------------

  private forgetJournal(): void {
    if (this.uploadId) this.deps.journal?.remove(this.uploadId);
  }

  /** 保证这个会话有一条本地记录（换了浏览器或清过数据之后续传时没有）。 */
  private ensureJournal(session: UploadSession): void {
    const journal = this.deps.journal;
    if (!journal || !this.sha256 || journal.get(session.id)) return;
    const now = this.deps.env.now();
    journal.put({
      uploadId: session.id,
      fileId: session.fileId,
      releaseId: this.releaseId,
      path: this.path,
      sizeBytes: this.file.size,
      sha256: this.sha256,
      fingerprint: fingerprintOf(this.file),
      partSizeBytes: session.partSizeBytes,
      parts: {},
      createdAt: now,
      updatedAt: now,
    });
  }

  // -------------------------------------------------------------------------
  // 并发
  // -------------------------------------------------------------------------

  private resolvePartConcurrency(): number {
    const option = this.partConcurrencyOption;
    const value = typeof option === 'function' ? option() : option;
    return Number.isFinite(value) ? Math.max(1, Math.floor(value)) : DEFAULT_PART_CONCURRENCY;
  }

  /** 一片传失败了（不是断网，也不是签名过期）：少开一路，给网络留余量。 */
  private lowerPartLimit(): void {
    this.successStreak = 0;
    if (this.partLimit > 1) this.partLimit -= 1;
  }

  private notePartSuccess(): void {
    if (this.partLimit >= this.partLimitMax) return;
    this.successStreak += 1;
    if (this.successStreak >= RAISE_AFTER_SUCCESSES) {
      this.successStreak = 0;
      this.partLimit += 1;
      this.limitChanged?.();
    }
  }

  // -------------------------------------------------------------------------
  // 主流程
  // -------------------------------------------------------------------------

  private async run(signal: AbortSignal): Promise<void> {
    const { transport, hash } = this.deps;

    if (!this.sha256) {
      this.hashedBytes = 0;
      this.setPhase('hashing');
      let digest: string;
      try {
        digest = await hash(this.file, {
          signal,
          onProgress: (bytes) => {
            this.hashedBytes = Math.min(bytes, this.file.size);
            this.emit();
          },
        });
      } catch (error) {
        if (isAbort(error) || signal.aborted) throw new Aborted();
        throw new Problem({
          code: 'file_unreadable',
          message: '读取文件失败：它可能已被移动、修改或删除。请重新选择文件。',
          retryable: false,
        });
      }
      this.check(signal);
      this.sha256 = digest;
      this.hashedBytes = this.file.size;
    }

    let session: UploadSession;
    if (!this.uploadId) {
      this.setPhase('creating');
      const created = await this.callApi(signal, () =>
        transport.createUpload(
          this.releaseId,
          { path: this.path, sizeBytes: this.file.size, sha256: this.sha256! },
          this.idempotencyKey,
        ),
      );
      this.fileId = created.file.id;
      if (created.reused || !created.upload) {
        this.reused = true;
        this.setPhase('ready');
        return;
      }
      session = created.upload;
      this.uploadId = session.id;
    } else {
      this.setPhase('creating');
      session = await this.callApi(signal, () => transport.getUpload(this.uploadId!));
      if (session.sizeBytes !== this.file.size) {
        throw new Problem({
          code: 'file_mismatch',
          message: '选择的文件与之前上传到一半的不是同一个（大小不同）。请选择原来的文件，或移除后重新上传。',
          retryable: false,
        });
      }
      // 大小相同、内容不同：现在就拦下，不等剩下的分片都传完、合并时才发现。
      const declared = session.declaredSha256 ?? this.deps.journal?.get(session.id)?.sha256 ?? null;
      if (session.status === 'uploading' && declared !== null && declared !== this.sha256) {
        throw new Problem({
          code: 'file_mismatch',
          message: '选择的文件与之前上传到一半的不是同一个（大小相同，但内容不同）。请选择原来的文件，或移除后重新上传。',
          retryable: false,
        });
      }
    }
    if (session.status === 'uploading') this.ensureJournal(session);

    // 合并时如果对象存储上的分片与预期不符，重新核对并补传，最多三轮。
    for (let round = 0; session.status === 'uploading'; round += 1) {
      if (round >= 3) {
        throw new Problem({
          code: 'parts_incomplete',
          message: '分片多次核对仍不完整。请稍后重试；如果一直如此，请移除后重新上传这个文件。',
          retryable: true,
        });
      }
      this.setPhase('uploading');
      await this.uploadMissingParts(session, signal);
      this.check(signal);
      // 从这里起不再响应暂停：合并请求一旦发出就让它完成。
      this.setPhase('completing');
      // 在重试之外取一次：同一个请求重发时内容不变。
      const reported = { ...this.partStats };
      const settleReport = () => {
        this.partStats.attempts -= reported.attempts;
        this.partStats.failures -= reported.failures;
      };
      try {
        session = await this.callApi(signal, () =>
          transport.completeUpload(this.uploadId!, {
            sha256: this.sha256!,
            parts: this.knownEtags(session.partCount),
            ...(reported.attempts > 0 ? { partStats: reported } : {}),
          }),
        );
        settleReport();
      } catch (error) {
        // 服务端答复了（哪怕是拒绝），这一份就算报过了；没有答复的留到下一次。
        if (error instanceof ApiError) settleReport();
        if (error instanceof ApiError && error.code === 'parts_incomplete') {
          this.confirmed.clear();
          session = await this.callApi(signal, () => transport.getUpload(this.uploadId!));
          continue;
        }
        throw error;
      }
    }

    // 分片已经合并（或会话已经结束）：本地的分片记录不再需要。
    this.forgetJournal();
    this.setPhase('verifying');
    session = await this.waitForVerification(session, signal);
    if (session.status === 'verified') {
      this.setPhase('ready');
      return;
    }
    const failure = session.failure;
    throw new Problem({
      code: failure?.code ?? `upload_${session.status}`,
      message:
        failure?.message ??
        (session.status === 'expired'
          ? '上传会话已过期。请移除这个文件后重新上传。'
          : session.status === 'aborted'
            ? '这个上传已被取消。'
            : '文件没有通过校验。'),
      retryable: false,
    });
  }

  private notePartFailure(): void {
    this.partStats.attempts += 1;
    this.partStats.failures += 1;
  }

  private knownEtags(partCount: number): Array<{ partNumber: number; etag: string }> | undefined {
    const parts: Array<{ partNumber: number; etag: string }> = [];
    for (let partNumber = 1; partNumber <= partCount; partNumber += 1) {
      const etag = this.confirmed.get(partNumber)?.etag;
      // 读不到 ETag（对象存储的跨域设置没有放开这个响应头）时不提交，由服务端按存储侧核对。
      if (!etag) return undefined;
      parts.push({ partNumber, etag });
    }
    return parts;
  }

  /** 读取对象存储上已有的全部分片（分页）。 */
  private async listUploadedParts(session: UploadSession, signal: AbortSignal): Promise<UploadedPart[]> {
    const parts = [...session.uploadedParts];
    let cursor = session.nextPartsCursor;
    while (cursor) {
      const page = await this.callApi(signal, () => this.deps.transport.getUpload(session.id, cursor!));
      parts.push(...page.uploadedParts);
      cursor = page.nextPartsCursor;
    }
    return parts;
  }

  private async uploadMissingParts(session: UploadSession, signal: AbortSignal): Promise<void> {
    const size = this.file.size;
    const { partSizeBytes, partCount } = session;
    const journal = this.deps.journal;

    // 以对象存储上实际存在的分片为准，再与本地记录逐片核对：
    // 大小不对的当作没传；本地记着 ETag、而存储上的不一样，说明那不是这个文件上次传上去的内容，重传。
    const uploaded = await this.listUploadedParts(session, signal);
    const recorded = journal?.get(session.id)?.parts ?? {};
    this.confirmed.clear();
    for (const part of uploaded) {
      if (part.partNumber < 1 || part.partNumber > partCount) continue;
      if (part.sizeBytes !== partSizeFor(size, partSizeBytes, part.partNumber)) continue;
      const local = recorded[String(part.partNumber)];
      if (typeof local === 'string' && part.etag && normalizeEtag(local) !== normalizeEtag(part.etag)) continue;
      this.confirmed.set(part.partNumber, { sizeBytes: part.sizeBytes, etag: part.etag || null });
    }
    if (journal) {
      const reconciled: Record<string, string | null> = {};
      for (const [partNumber, part] of this.confirmed) reconciled[String(partNumber)] = part.etag;
      journal.replaceParts(session.id, reconciled, this.deps.env.now());
    }
    const queue: number[] = [];
    for (let partNumber = 1; partNumber <= partCount; partNumber += 1) {
      if (!this.confirmed.has(partNumber)) queue.push(partNumber);
    }
    this.emit();
    if (queue.length === 0) return;

    this.partLimitMax = this.resolvePartConcurrency();
    this.partLimit = this.partLimitMax;
    this.successStreak = 0;

    const local = new AbortController();
    // 同时在传的片数不超过 partLimit；超出的通道在这里等有空位（或上限恢复）。
    let active = 0;
    const waiters = new Set<() => void>();
    const wake = () => {
      const pending = [...waiters];
      waiters.clear();
      for (const resolve of pending) resolve();
    };
    this.limitChanged = wake;
    const onAbort = () => {
      local.abort();
      wake();
    };
    signal.addEventListener('abort', onAbort, { once: true });
    if (signal.aborted) local.abort();
    let firstError: unknown = null;
    const worker = async () => {
      try {
        for (;;) {
          if (local.signal.aborted || queue.length === 0) return;
          if (active >= this.partLimit) {
            await new Promise<void>((resolve) => waiters.add(resolve));
            continue;
          }
          const partNumber = queue.shift()!;
          active += 1;
          try {
            await this.uploadPart(session, partNumber, queue, local.signal);
          } finally {
            active -= 1;
            wake();
          }
        }
      } catch (error) {
        if (firstError === null) firstError = error;
        local.abort();
        wake();
      }
    };
    try {
      await Promise.all(Array.from({ length: Math.min(this.partLimitMax, queue.length) }, worker));
    } finally {
      signal.removeEventListener('abort', onAbort);
      this.limitChanged = null;
    }
    if (signal.aborted) throw new Aborted();
    if (firstError !== null) throw firstError;
  }

  private signatureUsable(part: SignedPart | undefined): part is SignedPart {
    return part !== undefined && Date.parse(part.expiresAt) - this.deps.env.now() > SIGN_MARGIN_MS;
  }

  /**
   * 取得某一片的上传地址。同时在等地址的其他分片、以及队列里接下来的几片一起签发，减少请求次数。
   */
  private ensureSigned(partNumber: number, upcoming: readonly number[], signal: AbortSignal): Promise<SignedPart> {
    this.awaitingSignature.add(partNumber);
    const sign = async (): Promise<SignedPart> => {
      const cached = this.signed.get(partNumber);
      if (this.signatureUsable(cached)) {
        this.awaitingSignature.delete(partNumber);
        return cached;
      }
      const batchSize = Math.min(MAX_PARTS_PER_SIGN_REQUEST, this.partLimitMax * 2);
      const batch = [partNumber];
      for (const next of [...this.awaitingSignature, ...upcoming]) {
        if (batch.length >= batchSize) break;
        if (!batch.includes(next) && !this.signatureUsable(this.signed.get(next))) batch.push(next);
      }
      try {
        const parts = await this.callApi(signal, () => this.deps.transport.signParts(this.uploadId!, batch));
        const receivedAt = this.deps.env.now();
        for (const part of parts) {
          this.signed.set(part.partNumber, part);
          this.signedAt.set(part.partNumber, receivedAt);
        }
      } finally {
        this.awaitingSignature.delete(partNumber);
      }
      const mine = this.signed.get(partNumber);
      if (!mine) {
        throw new Problem({ code: 'sign_failed', message: `没有拿到第 ${partNumber} 片的上传地址。`, retryable: true });
      }
      return mine;
    };
    // 串行签发：多个分片同时来要地址时，后来的直接用前一次批量签好的。
    const result = this.signChain.then(sign, sign);
    this.signChain = result.catch(() => undefined);
    return result;
  }

  private async uploadPart(
    session: UploadSession,
    partNumber: number,
    queue: readonly number[],
    signal: AbortSignal,
  ): Promise<void> {
    const { transport, env } = this.deps;
    const expected = partSizeFor(this.file.size, session.partSizeBytes, partNumber);
    const start = (partNumber - 1) * session.partSizeBytes;
    const body = this.file.slice(start, start + expected);
    let attempt = 0;
    for (;;) {
      this.check(signal);
      const part = await this.ensureSigned(partNumber, queue, signal);
      this.check(signal);
      try {
        this.inflight.set(partNumber, 0);
        const { etag } = await transport.putPart(part, body, {
          signal,
          onProgress: (loaded) => {
            if (!this.inflight.has(partNumber)) return;
            this.inflight.set(partNumber, Math.max(0, Math.min(loaded, expected)));
            this.speed.sample(env.now(), this.uploadedBytes());
            this.emit();
          },
        });
        this.inflight.delete(partNumber);
        this.partStats.attempts += 1;
        this.confirmed.set(partNumber, { sizeBytes: expected, etag });
        this.deps.journal?.recordPart(session.id, partNumber, etag, env.now());
        if (attempt === 0) this.notePartSuccess();
        this.speed.sample(env.now(), this.uploadedBytes());
        this.emit();
        return;
      } catch (error) {
        this.inflight.delete(partNumber);
        this.emit();
        if (isAbort(error) || signal.aborted) throw new Aborted();
        const status = error instanceof PartPutError ? error.status : 0;
        // 存储给了答复的失败都计入；没有答复的（status 为 0）要先排除断网和本地文件读不出来，在下面计。
        if (status !== 0) this.notePartFailure();
        if (status === 401 || status === 403) {
          // 签名过期或失效：换一个新的地址再传。
          this.signed.delete(partNumber);
        } else if (status >= 400 && status < 500 && status !== 408 && status !== 429) {
          throw new Problem({
            code: 'part_rejected',
            message: `对象存储拒绝了第 ${partNumber} 片（状态码 ${status}）。请重试；如果一直如此，请移除后重新上传这个文件。`,
            retryable: true,
          });
        }
        if (status === 0) {
          if (!env.isOnline()) {
            await this.waitForNetwork(signal);
            continue;
          }
          // 不是断网：确认文件还读得出来，避免对一个已经不存在的文件反复重试。
          if (!(await this.readable(body))) {
            throw new Problem({
              code: 'file_unreadable',
              message: '读取文件失败：它可能已被移动、修改或删除。请重新选择文件。',
              retryable: false,
            });
          }
          this.notePartFailure();
          // 对象存储拒绝过期地址时的答复不带跨域头（Cloudflare R2 就是这样），页面脚本读不到状态码，
          // 看起来和网络错误一样。上面「快过期就重新签发」靠的是本机时钟，本机时钟慢的时候会把已经过期的
          // 地址当成还能用。所以这里只要地址不是刚拿到的，就换一个新的再传；刚拿到的接着用，
          // 免得网络差的时候白白消耗每一片有限的签发次数。
          if (env.now() - (this.signedAt.get(partNumber) ?? 0) >= SIGN_FRESH_MS) this.signed.delete(partNumber);
        }
        attempt += 1;
        // 签名过期与并发无关；其余的失败（超时、连接被重置、存储侧繁忙）先少开一路。
        if (status !== 401 && status !== 403) this.lowerPartLimit();
        if (attempt >= this.maxAttempts) {
          throw new Problem({
            code: 'part_failed',
            message: `第 ${partNumber} 片连续 ${attempt} 次没有传上去。已经传完的部分都还在，检查网络后点「重试」会从断点继续。`,
            retryable: true,
          });
        }
        await env.sleep(retryDelayMs(attempt, env.random), signal).catch(() => undefined);
      }
    }
  }

  private async readable(body: Blob): Promise<boolean> {
    try {
      await body.slice(0, 1).arrayBuffer();
      return true;
    } catch {
      return false;
    }
  }

  private async waitForNetwork(signal: AbortSignal): Promise<void> {
    this.offlineWaiters += 1;
    const previous = this.phase;
    if (this.phase !== 'offline') this.setPhase('offline', '网络已断开，联网后自动继续。');
    try {
      await this.deps.env.waitOnline(signal).catch(() => undefined);
    } finally {
      this.offlineWaiters -= 1;
    }
    this.check(signal);
    if (this.offlineWaiters === 0 && this.phase === 'offline') {
      this.speed.reset();
      this.setPhase(previous === 'offline' ? 'uploading' : previous);
    }
  }

  /** 调用接口；暂时性的失败（断网、限流、服务端抖动）自动重试。 */
  private async callApi<T>(signal: AbortSignal, call: () => Promise<T>): Promise<T> {
    const { env } = this.deps;
    let attempt = 0;
    for (;;) {
      this.check(signal);
      try {
        const result = await call();
        if (this.note !== null && this.phase !== 'offline') {
          this.note = null;
          this.emit();
        }
        return result;
      } catch (thrown) {
        if (isAbort(thrown) || signal.aborted) throw new Aborted();
        const error = thrown instanceof ApiError ? thrown : toApiError(thrown);
        if (!error.transient) throw error;
        if (error.status === 0 && !env.isOnline()) {
          await this.waitForNetwork(signal);
          continue;
        }
        const suggested = error.retryAfterSeconds;
        if (suggested !== undefined && suggested > MAX_AUTO_WAIT_SECONDS) throw error;
        if (error.code === 'uploads_paused' || error.code === 'storage_not_configured') throw error;
        attempt += 1;
        if (attempt >= this.maxAttempts) throw error;
        const waitMs = suggested !== undefined ? suggested * 1000 : retryDelayMs(attempt, env.random);
        if (error.status === 429) {
          this.note = `${error.message}（${Math.ceil(waitMs / 1000)} 秒后自动重试）`;
          this.emit();
        }
        await env.sleep(waitMs, signal).catch(() => undefined);
      }
    }
  }

  private async waitForVerification(session: UploadSession, signal: AbortSignal): Promise<UploadSession> {
    const { env, transport } = this.deps;
    let current = session;
    let delay = 1000;
    for (;;) {
      if (current.status !== 'completing' && current.status !== 'verifying') return current;
      await env.sleep(delay, signal).catch(() => undefined);
      this.check(signal);
      delay = Math.min(5000, delay + 500);
      current = await this.callApi(signal, () => transport.getUpload(this.uploadId!));
    }
  }
}
