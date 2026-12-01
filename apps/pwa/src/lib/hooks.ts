import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

// 多层弹层叠放时，只有最上层响应 Escape 与 Tab
const trapStack: object[] = [];

// 部分浏览器（如 Safari）点击按钮不会让按钮获得焦点；
// 记下最近一次点按的控件，弹层关闭时把焦点还给它。
let lastPointerTarget: HTMLElement | null = null;
let pointerTrackingInstalled = false;
function installPointerTracking() {
  if (pointerTrackingInstalled || typeof document === 'undefined') return;
  pointerTrackingInstalled = true;
  const record = (e: Event) => {
    const t = e.target;
    if (t instanceof HTMLElement) {
      lastPointerTarget = t.closest<HTMLElement>('button, a[href], input, textarea, select, [tabindex]') ?? t;
    }
  };
  document.addEventListener('pointerdown', record, true);
  document.addEventListener('click', record, true);
}

/**
 * 弹层焦点管理：打开时聚焦弹层（或指定元素），Tab 不逃出，Escape 关闭，关闭后焦点回到原处。
 */
export function useFocusTrap(
  ref: RefObject<HTMLElement | null>,
  onClose: () => void,
  initial?: () => HTMLElement | null,
) {
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    installPointerTracking();
    const active = document.activeElement;
    const prev =
      active instanceof HTMLElement && active !== document.body ? active : lastPointerTarget;
    const token = {};
    trapStack.push(token);
    const focusables = () => Array.from(el.querySelectorAll<HTMLElement>(FOCUSABLE));
    (initial?.() ?? el).focus({ preventScroll: true });

    const onKey = (e: KeyboardEvent) => {
      if (trapStack[trapStack.length - 1] !== token) return;
      if (e.isComposing || e.keyCode === 229) return; // 输入法选词中的按键不处理
      if (e.key === 'Escape') {
        e.preventDefault();
        closeRef.current();
        return;
      }
      if (e.key !== 'Tab') return;
      const list = focusables();
      if (list.length === 0) {
        e.preventDefault();
        return;
      }
      const first = list[0];
      const last = list[list.length - 1];
      const active = document.activeElement;
      const outside = !el.contains(active);
      if (e.shiftKey && (active === first || active === el || outside)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (active === last || active === el || outside)) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      const i = trapStack.indexOf(token);
      if (i >= 0) trapStack.splice(i, 1);
      if (prev && document.contains(prev)) prev.focus({ preventScroll: true });
    };
  }, [ref]);
}

/** 当前时间：定时刷新，回到前台时立即刷新。用于解锁提示等由时间推导的状态。 */
export function useNowTick(intervalMs = 30_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), intervalMs);
    const onVisible = () => {
      if (document.visibilityState === 'visible') setNow(Date.now());
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [intervalMs]);
  return now;
}

const REDUCE_MOTION_KEY = 'gkd-reduce-motion';

function prefersReducedMotion(): boolean {
  return typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/** 减少动态效果：跟随系统设置，可手动覆盖并记住。 */
export function useReduceMotion(): [boolean, (v: boolean) => void] {
  const [val, setVal] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem(REDUCE_MOTION_KEY);
      if (saved !== null) return saved === '1';
    } catch {
      /* 存储不可用时跟随系统设置 */
    }
    return prefersReducedMotion();
  });
  const set = useCallback((v: boolean) => {
    setVal(v);
    try {
      localStorage.setItem(REDUCE_MOTION_KEY, v ? '1' : '0');
    } catch {
      /* 记不住也不影响本次使用 */
    }
  }, []);
  return [val, set];
}

/** 触屏设备上回车用于换行，桌面端回车提交。 */
export function isCoarsePointer(): boolean {
  return typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;
}
