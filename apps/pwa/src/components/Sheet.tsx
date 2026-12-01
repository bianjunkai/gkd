import { useId, useRef, type ReactNode } from 'react';
import { useFocusTrap } from '../lib/hooks';
import { CloseIcon } from './Icons';

// 弹层统一在这里：底部抽屉、操作列表、确认对话框。
// 都带焦点陷阱与 Escape 关闭，背景内容在弹层打开时不可交互（由 App 设 inert）。

export function Sheet({
  title,
  subtitle,
  onClose,
  children,
  footer,
  tall = false,
}: {
  title: string;
  subtitle?: ReactNode;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  tall?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const titleId = useId();
  useFocusTrap(ref, onClose);
  return (
    <div
      className="sheet-mask"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className={`sheet${tall ? ' sheet-tall' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        ref={ref}
        tabIndex={-1}
      >
        <div className="sheet-grab" aria-hidden="true" />
        <div className="sheet-head">
          <div className="sheet-heading">
            <h2 id={titleId} className="sheet-title">
              {title}
            </h2>
            {subtitle && <p className="sheet-subtitle">{subtitle}</p>}
          </div>
          <button type="button" className="icon-btn" aria-label="关闭" onClick={onClose}>
            <CloseIcon />
          </button>
        </div>
        <div className="sheet-body">{children}</div>
        {footer && <div className="sheet-foot">{footer}</div>}
      </div>
    </div>
  );
}

export interface SheetAction {
  label: string;
  onSelect: () => void;
  danger?: boolean;
}

/** 轻量操作列表：次级操作收在这里，不依赖手势。 */
export function ActionSheet({
  title,
  onClose,
  actions,
}: {
  title: string;
  onClose: () => void;
  actions: SheetAction[];
}) {
  return (
    <Sheet title={title} onClose={onClose}>
      <ul className="action-list">
        {actions.map((a) => (
          <li key={a.label}>
            <button
              type="button"
              className={`action-btn${a.danger ? ' is-danger' : ''}`}
              onClick={() => {
                onClose();
                a.onSelect();
              }}
            >
              {a.label}
            </button>
          </li>
        ))}
      </ul>
    </Sheet>
  );
}

/** 应用内确认：取代 window.confirm；破坏性操作初始焦点落在「返回」上。 */
export function ConfirmDialog({
  title,
  message,
  confirmLabel,
  danger = false,
  onConfirm,
  onCancel,
}: {
  title: string;
  message: string;
  confirmLabel: string;
  danger?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const backRef = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const messageId = useId();
  useFocusTrap(ref, onCancel, () => backRef.current);
  return (
    <div
      className="dialog-mask"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onCancel();
      }}
    >
      <div
        className="dialog"
        role={danger ? 'alertdialog' : 'dialog'}
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={messageId}
        ref={ref}
        tabIndex={-1}
      >
        <h2 id={titleId} className="dialog-title">
          {title}
        </h2>
        <p id={messageId} className="dialog-message">
          {message}
        </p>
        <div className="dialog-actions">
          <button ref={backRef} type="button" className="btn btn-ghost" onClick={onCancel}>
            返回
          </button>
          <button
            type="button"
            className={`btn ${danger ? 'btn-danger' : 'btn-primary'}`}
            onClick={() => {
              onCancel();
              onConfirm();
            }}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
