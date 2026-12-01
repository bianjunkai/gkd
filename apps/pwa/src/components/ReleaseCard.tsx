import { useEffect, useId, useRef, useState } from 'react';
import { useFocusTrap } from '../lib/hooks';
import type { ReleaseReason } from '../types';
import { JarIllustration } from './JarIllustration';

// 放下时的揭示卡：密封罐的样子 + 这一次放下的心事原文（只显示这一次）。
// 数据已在此之前提交；这张卡只是反馈，关掉或跳过都不影响状态。

const CAPTIONS: Record<string, string> = {
  TASK_DONE: '结果已确认。这段等待，可以放下了',
  TIME: '已按约定放下',
  MANUAL: '这段心事，放下了',
  CATCHUP: '已按约定放下',
};

export function ReleaseCard({
  texts,
  reason,
  undoUntil,
  onUndo,
  onDone,
}: {
  texts: string[];
  reason: ReleaseReason | null;
  /** 撤销窗截止时刻；过了就不再提供撤销 */
  undoUntil: number | null;
  onUndo: () => Promise<void>;
  onDone: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const doneRef = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const listId = useId();
  const [canUndo, setCanUndo] = useState(undoUntil !== null && undoUntil > Date.now());
  useFocusTrap(ref, onDone, () => doneRef.current);

  useEffect(() => {
    if (undoUntil === null) return;
    const left = undoUntil - Date.now();
    if (left <= 0) {
      setCanUndo(false);
      return;
    }
    const timer = window.setTimeout(() => setCanUndo(false), left);
    return () => window.clearTimeout(timer);
  }, [undoUntil]);

  return (
    <div className="reveal-mask">
      <div
        className="reveal"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={texts.length > 0 ? listId : undefined}
        ref={ref}
        tabIndex={-1}
      >
        <h2 id={titleId} className="reveal-title">
          已放下
        </h2>
        <JarIllustration className="reveal-jar" />
        {texts.length > 0 ? (
          <>
            <p className="reveal-lead">这次放下的心事</p>
            <ul id={listId} className="reveal-list">
              {texts.map((t, i) => (
                <li key={i}>{t}</li>
              ))}
            </ul>
          </>
        ) : (
          <p className="reveal-lead">内容已在放下时清理，这里不再显示。</p>
        )}
        <p className="reveal-caption">{(reason && CAPTIONS[reason]) ?? CAPTIONS.MANUAL}</p>
        <div className="reveal-actions">
          {canUndo && undoUntil !== null && (
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => {
                void onUndo();
              }}
            >
              撤销
            </button>
          )}
          <button
            ref={doneRef}
            type="button"
            className="btn btn-primary"
            onClick={() => {
              onDone();
            }}
          >
            好
          </button>
        </div>
      </div>
    </div>
  );
}
