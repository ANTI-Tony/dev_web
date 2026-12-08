/**
 * 上传管理器：管理一批文件的上传任务，控制同时进行的文件数，并向界面提供稳定的快照。
 * 浏览器里是全站唯一的一个实例：在站内换页时上传不会中断。
 */
import { TERMINAL_PHASES, UploadTask, type UploadDeps, type UploadPhase, type UploadSnapshot } from './engine';

/** 占用「同时上传」名额的阶段。等待服务端校验时不占名额，可以开始下一个文件。 */
const BUSY_PHASES: readonly UploadPhase[] = ['hashing', 'creating', 'uploading', 'offline', 'completing'];

export interface ManagedUpload extends UploadSnapshot {
  releaseId: string;
}

interface Entry {
  task: UploadTask;
  releaseId: string;
  unsubscribe: () => void;
}

export interface AddUploadInput {
  releaseId: string;
  path: string;
  file: Blob;
  existing?: { uploadId: string; fileId: string };
}

export class UploadManager {
  private readonly entries = new Map<string, Entry>();
  private readonly listeners = new Set<() => void>();
  private readonly settledListeners = new Set<(upload: ManagedUpload) => void>();
  private readonly snapshots = new Map<string, readonly ManagedUpload[]>();
  private maxConcurrentFiles = 2;
  private counter = 0;
  private flushTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly lastPhase = new Map<string, UploadPhase>();

  constructor(
    private readonly deps: UploadDeps,
    private readonly newIdempotencyKey: () => string,
    /** 进度变化时最多多久通知一次界面；阶段变化立即通知。 */
    private readonly throttleMs = 120,
    /** 每个文件同时上传的分片数；传函数时每次开始或继续上传都重新取值。 */
    private readonly partConcurrency?: number | (() => number),
  ) {}

  setMaxConcurrentFiles(value: number): void {
    this.maxConcurrentFiles = Math.max(1, Math.floor(value));
    this.pump();
  }

  add(input: AddUploadInput): string {
    const key = `u${(this.counter += 1)}`;
    const task = new UploadTask(
      {
        key,
        releaseId: input.releaseId,
        path: input.path,
        file: input.file,
        existing: input.existing,
        partConcurrency: this.partConcurrency,
        idempotencyKey: this.newIdempotencyKey(),
      },
      this.deps,
    );
    const unsubscribe = task.subscribe((snapshot) => this.onTaskChange(key, snapshot));
    this.entries.set(key, { task, releaseId: input.releaseId, unsubscribe });
    this.lastPhase.set(key, 'queued');
    this.invalidate(input.releaseId, true);
    this.pump();
    return key;
  }

  pause(key: string): void {
    void this.entries.get(key)?.task.pause();
  }

  resume(key: string): void {
    void this.entries.get(key)?.task.resume();
  }

  /** 停止并从列表里拿掉。服务端的文件条目由调用方另行移除。 */
  async remove(key: string): Promise<void> {
    await this.drop(key, (task) => task.cancel());
  }

  /**
   * 只撤掉这一次本地尝试：续传记录留着，服务端传到一半的文件也不受影响。
   * 续传时选错了文件之后用它，让用户可以重新选择。
   */
  async dismiss(key: string): Promise<void> {
    await this.drop(key, (task) => task.discard());
  }

  private async drop(key: string, stop: (task: UploadTask) => Promise<void>): Promise<void> {
    const entry = this.entries.get(key);
    if (!entry) return;
    await stop(entry.task);
    entry.unsubscribe();
    this.entries.delete(key);
    this.lastPhase.delete(key);
    this.invalidate(entry.releaseId, true);
    this.pump();
  }

  /** 清掉某个版本下已经结束的任务（成功的会由服务端的文件列表接替显示）。 */
  clearSettled(releaseId: string, phases: readonly UploadPhase[] = ['ready', 'canceled']): void {
    let changed = false;
    for (const [key, entry] of this.entries) {
      if (entry.releaseId === releaseId && phases.includes(entry.task.snapshot.phase)) {
        entry.unsubscribe();
        this.entries.delete(key);
        this.lastPhase.delete(key);
        changed = true;
      }
    }
    if (changed) this.invalidate(releaseId, true);
  }

  list(releaseId: string): readonly ManagedUpload[] {
    let cached = this.snapshots.get(releaseId);
    if (!cached) {
      cached = [...this.entries.values()]
        .filter((entry) => entry.releaseId === releaseId)
        .map((entry) => ({ ...entry.task.snapshot, releaseId }));
      this.snapshots.set(releaseId, cached);
    }
    return cached;
  }

  /** 有没有尚未结束的上传（用于离开页面前的提醒）。 */
  hasUnfinished(): boolean {
    for (const entry of this.entries.values()) {
      const phase = entry.task.snapshot.phase;
      if (!TERMINAL_PHASES.includes(phase) && phase !== 'verifying') return true;
    }
    return false;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** 某个文件的上传结束（成功、失败或取消）时通知。 */
  onSettled(listener: (upload: ManagedUpload) => void): () => void {
    this.settledListeners.add(listener);
    return () => this.settledListeners.delete(listener);
  }

  private onTaskChange(key: string, snapshot: UploadSnapshot): void {
    const entry = this.entries.get(key);
    if (!entry) return;
    const previous = this.lastPhase.get(key);
    const phaseChanged = previous !== snapshot.phase;
    this.lastPhase.set(key, snapshot.phase);
    this.invalidate(entry.releaseId, phaseChanged);
    if (phaseChanged) {
      if (TERMINAL_PHASES.includes(snapshot.phase) || snapshot.phase === 'verifying') {
        const upload = { ...snapshot, releaseId: entry.releaseId };
        for (const listener of this.settledListeners) listener(upload);
      }
      this.pump();
    }
  }

  private invalidate(releaseId: string, immediate: boolean): void {
    this.snapshots.delete(releaseId);
    if (immediate || this.throttleMs <= 0) {
      if (this.flushTimer) {
        clearTimeout(this.flushTimer);
        this.flushTimer = null;
      }
      this.notify();
      return;
    }
    if (this.flushTimer) return;
    this.flushTimer = setTimeout(() => {
      this.flushTimer = null;
      this.notify();
    }, this.throttleMs);
  }

  private notify(): void {
    for (const listener of this.listeners) listener();
  }

  /** 有空名额时，按加入的先后开始排队中的文件。 */
  private pump(): void {
    let busy = 0;
    for (const entry of this.entries.values()) {
      if (BUSY_PHASES.includes(entry.task.snapshot.phase)) busy += 1;
    }
    for (const entry of this.entries.values()) {
      if (busy >= this.maxConcurrentFiles) break;
      if (entry.task.snapshot.phase === 'queued' && !entry.task.active) {
        busy += 1;
        void entry.task.start();
      }
    }
  }
}
