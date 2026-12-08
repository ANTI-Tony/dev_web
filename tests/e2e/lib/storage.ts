/**
 * 观察并干预浏览器发往对象存储的分片上传请求：
 * 记录每一片传了几次、结果如何；按需把某些分片先扣住，或者让某一片的签名失效。
 */
import type { Page, Route } from '@playwright/test';

export interface PartAttempt {
  uploadId: string;
  part: number;
  /** HTTP 状态码；请求没有到达存储（断网、被页面取消）时为 'failed'。 */
  status: number | 'failed';
}

export class StorageTap {
  /** 已经有结果的分片请求，按完成顺序。 */
  readonly attempts: PartAttempt[] = [];
  /** 发起过的分片请求数（含还没有结果的）。 */
  started = 0;
  /** 返回 true 的分片先扣住不发，直到 release()。 */
  hold: ((part: number) => boolean) | null = null;
  /** 为 true 时所有分片请求立刻失败，一个字节也到不了存储（模拟浏览器被关掉、连接全部中断）。 */
  blocked = false;
  /** 这些分片的下一次请求会带着被改坏的签名到达存储，由存储真实地拒绝（403）。 */
  readonly breakSignatureOnce = new Set<number>();
  private waiters: Array<(action: 'send' | 'drop') => void> = [];

  static async attach(page: Page): Promise<StorageTap> {
    const tap = new StorageTap();
    await page.route(/[?&]partNumber=\d+/, (route) => tap.handle(route));
    page.on('response', (response) => {
      const request = response.request();
      if (request.method() !== 'PUT') return;
      const info = partOf(request.url());
      if (info) tap.attempts.push({ ...info, status: response.status() });
    });
    page.on('requestfailed', (request) => {
      if (request.method() !== 'PUT') return;
      const info = partOf(request.url());
      if (info) tap.attempts.push({ ...info, status: 'failed' });
    });
    return tap;
  }

  private async handle(route: Route): Promise<void> {
    const request = route.request();
    const info = request.method() === 'PUT' ? partOf(request.url()) : null;
    if (!info) {
      await route.continue();
      return;
    }
    this.started += 1;
    if (this.blocked) {
      await route.abort('connectionreset').catch(() => undefined);
      return;
    }
    const action = this.hold?.(info.part) ? await new Promise<'send' | 'drop'>((resolve) => this.waiters.push(resolve)) : 'send';
    try {
      if (action === 'drop') {
        await route.abort('aborted');
      } else if (this.breakSignatureOnce.delete(info.part)) {
        const url = new URL(request.url());
        const signature = url.searchParams.get('X-Amz-Signature') ?? '';
        url.searchParams.set('X-Amz-Signature', signature.replace(/^./, (first) => (first === '0' ? '1' : '0')));
        await route.continue({ url: url.toString() });
      } else {
        await route.continue();
      }
    } catch {
      // 页面已经刷新或关闭，这个请求不存在了。
    }
  }

  /** 放行被扣住的分片（照常发往存储），并不再扣新的。 */
  release(): void {
    this.hold = null;
    for (const resume of this.waiters.splice(0)) resume('send');
  }

  /**
   * 丢掉被扣住的分片（它们不会到达存储），并不再扣新的。
   * 页面已经放弃这些请求（暂停、刷新）之后用它：浏览器里被拦截的请求即使页面取消了，放行后仍会发出去。
   */
  drop(): void {
    this.hold = null;
    for (const resume of this.waiters.splice(0)) resume('drop');
  }

  /** 某个上传里，成功（200）传到存储的分片编号，按完成顺序。 */
  succeeded(uploadId?: string): number[] {
    return this.attempts.filter((attempt) => attempt.status === 200 && (!uploadId || attempt.uploadId === uploadId)).map((attempt) => attempt.part);
  }

  statusesOf(part: number): Array<number | 'failed'> {
    return this.attempts.filter((attempt) => attempt.part === part).map((attempt) => attempt.status);
  }
}

function partOf(raw: string): { uploadId: string; part: number } | null {
  const url = new URL(raw);
  const part = Number(url.searchParams.get('partNumber'));
  if (!Number.isInteger(part) || part < 1) return null;
  return { uploadId: url.searchParams.get('uploadId') ?? '', part };
}
