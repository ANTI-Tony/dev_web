import { redirect } from 'next/navigation';

/** 首页就是探索页。 */
export default function HomePage(): never {
  redirect('/explore');
}
