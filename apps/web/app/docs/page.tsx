import { redirect } from 'next/navigation';

/** 目前文档只有接口这一份；以后有了别的，再把这里做成目录。 */
export default function DocsIndexPage(): never {
  redirect('/docs/api');
}
