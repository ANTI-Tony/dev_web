'use client';

import { useRouter } from 'next/navigation';
import { api, unwrap } from '@/lib/client/api';
import { ConfirmAction } from './confirm';
import { useToast } from './providers';

/** 发布者撤下自己的一个已发布版本。 */
export function RemoveReleaseButton({ releaseId, version }: { releaseId: string; version: string }) {
  const router = useRouter();
  const toast = useToast();
  return (
    <ConfirmAction
      label="撤下这个版本"
      icon="trash"
      className="btn btn-sm btn-danger"
      title={`撤下版本 ${version}？`}
      confirmLabel="撤下"
      danger
      expectedText={version}
      expectedTextLabel={`输入版本号 ${version} 以确认`}
      onConfirm={async () => {
        await unwrap(api.DELETE('/releases/{id}', { params: { path: { id: releaseId } } }));
        toast(`版本 ${version} 已撤下。`, 'ok');
        router.refresh();
      }}
    >
      <p>撤下后其他人不能再浏览和下载这个版本，版本号也不能再次使用。</p>
      <p>不再被任何版本引用的文件，占用的配额会立即释放，文件本身在回收期结束后从存储中删除。</p>
    </ConfirmAction>
  );
}
