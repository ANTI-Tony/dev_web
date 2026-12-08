'use client';

import { useSyncExternalStore } from 'react';
import { browserEnv, browserTransport } from '../upload/browser';
import { networkHints, recommendedPartConcurrency } from '../upload/concurrency';
import { createWorkerHasher } from '../upload/hash';
import { createJournal, type UploadJournal } from '../upload/journal';
import { UploadManager, type ManagedUpload } from '../upload/manager';
import { newIdempotencyKey } from './api';

let manager: UploadManager | null = null;
let journal: UploadJournal | null = null;

/**
 * 本地续传记录，存在这个浏览器的 localStorage 里。
 * 浏览器禁用了本地存储时访问 localStorage 会抛错，记录层会把它当作「没有存储」处理。
 */
export function getUploadJournal(): UploadJournal {
  if (!journal) {
    journal = createJournal(() => (typeof window === 'undefined' ? null : window.localStorage));
    journal.prune(Date.now());
  }
  return journal;
}

/** 浏览器里全站共用的上传管理器。 */
export function getUploadManager(): UploadManager {
  if (!manager) {
    manager = new UploadManager(
      { transport: browserTransport, env: browserEnv, hash: createWorkerHasher(), journal: getUploadJournal() },
      newIdempotencyKey,
      120,
      // 桌面默认 4 片、移动默认 2 片，网络差时更少；每次开始或继续上传时按当时的网络重新取值。
      () => recommendedPartConcurrency(networkHints(navigator)),
    );
  }
  return manager;
}

const EMPTY: readonly ManagedUpload[] = [];

export function useUploads(releaseId: string): readonly ManagedUpload[] {
  return useSyncExternalStore(
    (listener) => getUploadManager().subscribe(listener),
    () => getUploadManager().list(releaseId),
    () => EMPTY,
  );
}
