import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { isCoarsePointer } from '../lib/hooks';
import { ArrowUpIcon, PlusIcon } from './Icons';

// 首页底部的录入条。提交时先由上层落草稿，成功才清空输入（失败不丢字）。
export function Composer({
  onSubmit,
  disabled = false,
}: {
  onSubmit: (text: string) => Promise<boolean>;
  disabled?: boolean;
}) {
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const ref = useRef<HTMLTextAreaElement>(null);

  // 随内容长高，超过四行左右内部滚动
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 132)}px`;
  }, [text]);

  // 窗口尺寸或横竖屏变化后折行不同，重新量一次
  useEffect(() => {
    const measure = () => {
      const el = ref.current;
      if (!el) return;
      el.style.height = 'auto';
      el.style.height = `${Math.min(el.scrollHeight, 132)}px`;
    };
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, []);

  async function submit() {
    const value = text.trim();
    if (!value || sending) return;
    setSending(true);
    const ok = await onSubmit(value);
    setSending(false);
    if (ok) setText('');
  }

  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key !== 'Enter' || e.shiftKey) return;
    if (e.nativeEvent.isComposing || e.keyCode === 229) return; // 输入法选词
    if (isCoarsePointer()) return; // 触屏上回车换行，用按钮提交
    e.preventDefault();
    void submit();
  }

  return (
    <form
      className="composer"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <div className="composer-shell">
        <span className="composer-plus" aria-hidden="true">
          <PlusIcon />
        </span>
        <textarea
          ref={ref}
          rows={1}
          className="composer-input"
          aria-label="记一件事，或此刻的感受"
          placeholder="记一件事，或此刻的感受…"
          value={text}
          disabled={disabled}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={onKeyDown}
        />
        <button
          type="submit"
          className="composer-send"
          aria-label="放进来"
          disabled={!text.trim() || sending || disabled}
        >
          <ArrowUpIcon />
        </button>
      </div>
    </form>
  );
}
