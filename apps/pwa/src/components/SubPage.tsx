import type { ReactNode } from 'react';
import { ChevronLeftIcon } from './Icons';

// 首页之外的页面统一外壳：返回 + 标题。标题是这一页的 h1。
export function SubPage({ title, onBack, children }: { title: string; onBack: () => void; children: ReactNode }) {
  return (
    <>
      <header className="topbar">
        <button type="button" className="icon-btn" aria-label="返回首页" onClick={onBack}>
          <ChevronLeftIcon />
        </button>
        <h1 className="page-title">{title}</h1>
        <span className="topbar-spacer" aria-hidden="true" />
      </header>
      <main className="content">{children}</main>
    </>
  );
}
