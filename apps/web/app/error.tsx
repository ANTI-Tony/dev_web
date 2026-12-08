'use client';

import Link from 'next/link';
import { useEffect } from 'react';
import { StatePage } from '@/components/ui';

/** 页面渲染出错时的兜底：说明情况并提供重试。 */
export default function ErrorPage({ error, retry }: { error: Error & { digest?: string }; retry: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);
  return (
    <StatePage
      title="页面出错了"
      code={error.digest ? `错误编号 ${error.digest}` : null}
      actions={
        <>
          <button type="button" className="btn btn-primary" onClick={() => retry()}>
            重试
          </button>
          <Link className="btn" href="/explore">
            去探索页
          </Link>
        </>
      }
    >
      这个页面暂时没能显示出来。可以重试一次；如果一直出现，请稍后再来。
    </StatePage>
  );
}
