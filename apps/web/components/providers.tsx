'use client';

/**
 * 全站共享的浏览器端状态：当前登录状态、运行配置、提示消息与网络状态。
 */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import type { Me, Meta, SessionInfo } from '@/lib/types';
import { Icon } from './icons';

interface AppState {
  session: SessionInfo;
  user: Me | null;
  meta: Meta | null;
}

const AppContext = createContext<AppState>({
  session: { state: 'anonymous', user: null, signup: null },
  user: null,
  meta: null,
});

export function useSession(): AppState {
  return useContext(AppContext);
}

// ---------------------------------------------------------------------------
// 提示消息
// ---------------------------------------------------------------------------

export type ToastKind = 'info' | 'ok' | 'danger';

interface Toast {
  id: number;
  kind: ToastKind;
  message: string;
}

const ToastContext = createContext<(message: string, kind?: ToastKind) => void>(() => undefined);

/** 显示一条短暂的提示。出错的提示停留更久，并以 alert 的方式播报给读屏软件。 */
export function useToast(): (message: string, kind?: ToastKind) => void {
  return useContext(ToastContext);
}

// ---------------------------------------------------------------------------
// 网络状态
// ---------------------------------------------------------------------------

function subscribeOnline(callback: () => void): () => void {
  window.addEventListener('online', callback);
  window.addEventListener('offline', callback);
  return () => {
    window.removeEventListener('online', callback);
    window.removeEventListener('offline', callback);
  };
}

/** 浏览器是否认为自己在线。服务端渲染和首次水合时按在线处理。 */
export function useOnline(): boolean {
  return useSyncExternalStore(
    subscribeOnline,
    () => navigator.onLine,
    () => true,
  );
}

/**
 * 手机键盘弹出时，把被键盘占掉的高度写进 --kb-inset，
 * 让表单底部的操作栏和提示消息停在键盘上方。
 */
function useKeyboardInset(): void {
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    const update = () => {
      const inset = Math.max(0, Math.round(window.innerHeight - viewport.height - viewport.offsetTop));
      document.documentElement.style.setProperty('--kb-inset', `${inset}px`);
    };
    update();
    viewport.addEventListener('resize', update);
    viewport.addEventListener('scroll', update);
    return () => {
      viewport.removeEventListener('resize', update);
      viewport.removeEventListener('scroll', update);
    };
  }, []);
}

export function AppProviders({
  session,
  meta,
  children,
}: {
  session: SessionInfo;
  meta: Meta | null;
  children: ReactNode;
}) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const nextId = useRef(1);
  useKeyboardInset();

  const dismiss = useCallback((id: number) => {
    setToasts((current) => current.filter((toast) => toast.id !== id));
  }, []);

  const push = useCallback(
    (message: string, kind: ToastKind = 'info') => {
      const id = nextId.current++;
      setToasts((current) => [...current.slice(-3), { id, kind, message }]);
      window.setTimeout(() => dismiss(id), kind === 'danger' ? 10_000 : 5_000);
    },
    [dismiss],
  );

  const state = useMemo<AppState>(() => ({ session, user: session.user, meta }), [session, meta]);

  return (
    <AppContext.Provider value={state}>
      <ToastContext.Provider value={push}>
        {children}
        <div className="toasts" aria-live="polite" aria-atomic="false">
          {toasts.map((toast) => (
            <div
              key={toast.id}
              className={`toast ${toast.kind === 'danger' ? 'toast-danger' : toast.kind === 'ok' ? 'toast-ok' : ''}`}
              role={toast.kind === 'danger' ? 'alert' : 'status'}
            >
              <span className="grow">{toast.message}</span>
              <button type="button" className="btn btn-ghost btn-sm btn-icon" onClick={() => dismiss(toast.id)}>
                <Icon name="x" label="关闭提示" />
              </button>
            </div>
          ))}
        </div>
      </ToastContext.Provider>
    </AppContext.Provider>
  );
}

/** 断网时在页面顶部提示；恢复后自动消失。 */
export function OfflineBanner() {
  const online = useOnline();
  if (online) return null;
  return (
    <div className="banner banner-warn" role="status">
      <div className="container row row-nowrap">
        <Icon name="offline" />
        <span>网络已断开。已打开的内容仍可查看；进行中的上传会暂停，联网后自动继续。</span>
      </div>
    </div>
  );
}
