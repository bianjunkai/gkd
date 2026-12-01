import { useEffect, useRef, useState } from 'react';

// 提示条：普通提示放进常驻的礼貌播报容器（内容后注入才会被播报）；
// 错误提示自带 role="alert"，插入即播报。每条自带计时，悬停或聚焦时暂停（WCAG 2.2.1）。
export interface ToastItem {
  id: string;
  text: string;
  action?: { label: string; run: () => void };
  ttl: number;
  tone: 'info' | 'error';
}

function ToastView({ toast, onDismiss }: { toast: ToastItem; onDismiss: (id: string) => void }) {
  const [paused, setPaused] = useState(false);
  const left = useRef(toast.ttl);
  const startedAt = useRef(0);

  useEffect(() => {
    if (paused) {
      left.current -= Date.now() - startedAt.current;
      return;
    }
    startedAt.current = Date.now();
    if (left.current <= 0) {
      onDismiss(toast.id);
      return;
    }
    const timer = window.setTimeout(() => onDismiss(toast.id), left.current);
    return () => window.clearTimeout(timer);
  }, [paused, toast.id, onDismiss]);

  return (
    <div
      className={`toast${toast.tone === 'error' ? ' is-error' : ''}`}
      role={toast.tone === 'error' ? 'alert' : undefined}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
    >
      <span className="toast-text">{toast.text}</span>
      {toast.action && (
        <button
          type="button"
          className="toast-action"
          onClick={() => {
            toast.action!.run();
            onDismiss(toast.id);
          }}
        >
          {toast.action.label}
        </button>
      )}
    </div>
  );
}

export function Toasts({ toasts, onDismiss }: { toasts: ToastItem[]; onDismiss: (id: string) => void }) {
  const info = toasts.filter((t) => t.tone !== 'error');
  const errors = toasts.filter((t) => t.tone === 'error');
  return (
    <div className="toasts-wrap">
      <div className="toasts" role="status" aria-live="polite">
        {info.map((t) => (
          <ToastView key={t.id} toast={t} onDismiss={onDismiss} />
        ))}
      </div>
      <div className="toasts">
        {errors.map((t) => (
          <ToastView key={t.id} toast={t} onDismiss={onDismiss} />
        ))}
      </div>
    </div>
  );
}
