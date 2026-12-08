import type { Metadata } from 'next';
import Link from 'next/link';
import { StatePage } from '@/components/ui';

export const metadata: Metadata = { title: '没有找到这个页面', robots: { index: false, follow: false } };

export default function NotFound() {
  return (
    <StatePage
      icon="search"
      title="没有找到这个页面"
      code="404"
      actions={
        <Link className="btn btn-primary" href="/explore">
          去探索页
        </Link>
      }
    >
      地址可能写错了，或者内容不存在、未公开、已被发布者删除。
    </StatePage>
  );
}
