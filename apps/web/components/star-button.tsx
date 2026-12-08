'use client';

import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { api, errorMessage, unwrap } from '@/lib/client/api';
import { formatCount } from '@/lib/format';
import type { StarState } from '@/lib/types';
import { loginPath } from '@/lib/urls';
import { Icon } from './icons';
import { useSession, useToast } from './providers';

/**
 * 星标按钮：点击后立刻改变界面（乐观更新），再向服务端提交；
 * 提交失败时恢复原样并说明原因。最终以服务端返回的状态与计数为准。
 */
export function StarButton({
  repoId,
  initialStarred,
  initialCount,
  disabled = false,
}: {
  repoId: string;
  initialStarred: boolean;
  initialCount: number;
  disabled?: boolean;
}) {
  const [state, setState] = useState({ starred: initialStarred, count: initialCount });
  const inFlight = useRef(false);
  const { user } = useSession();
  const router = useRouter();
  const pathname = usePathname();
  const toast = useToast();

  // 页面数据刷新后与服务端对齐。
  useEffect(() => {
    if (!inFlight.current) setState({ starred: initialStarred, count: initialCount });
  }, [initialStarred, initialCount]);

  async function toggle() {
    if (!user) {
      router.push(loginPath(pathname));
      return;
    }
    if (inFlight.current) return;
    inFlight.current = true;
    const previous = state;
    setState({
      starred: !previous.starred,
      count: Math.max(0, previous.count + (previous.starred ? -1 : 1)),
    });
    try {
      const params = { params: { path: { id: repoId } } };
      const result = await unwrap<StarState>(
        previous.starred ? api.DELETE('/repos/{id}/star', params) : api.PUT('/repos/{id}/star', params),
      );
      setState({ starred: result.starred, count: result.starCount });
    } catch (error) {
      setState(previous);
      toast(`${previous.starred ? '取消星标' : '加星标'}没有成功，已恢复原状。${errorMessage(error)}`, 'danger');
    } finally {
      inFlight.current = false;
    }
  }

  return (
    <div className="btn-group">
      <button
        type="button"
        className={`btn ${state.starred ? 'star-on' : ''}`}
        aria-pressed={state.starred}
        onClick={toggle}
        disabled={disabled}
        data-testid="star-button"
      >
        <Icon name="star" filled={state.starred} />
        {state.starred ? '已加星标' : 'Star'}
      </button>
      <span className="btn btn-count" aria-label={`${state.count} 个星标`} data-testid="star-count">
        {formatCount(state.count)}
      </span>
    </div>
  );
}
