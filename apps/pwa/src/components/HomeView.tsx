import { ChevronRightIcon, LeafMark, MoreIcon } from './Icons';
import { Composer } from './Composer';
import { fmtWhen } from '../lib/time';
import type { Todo } from '../types';

// 首页只有两块：现在能做、录入。其余入口收在右上角的「更多」里。
// 到期放下的提示是条件触发的横幅，允许出现；不显示罐数、休眠与任何进度。
export function HomeView({
  tasks,
  now,
  ready,
  storageError,
  unlockedCount,
  onRetry,
  onSubmit,
  onComplete,
  onTaskMenu,
  onNav,
  onBanner,
}: {
  tasks: Todo[];
  now: number;
  ready: boolean;
  storageError: boolean;
  unlockedCount: number;
  onRetry: () => void;
  onSubmit: (text: string) => Promise<boolean>;
  onComplete: (t: Todo) => void;
  onTaskMenu: (t: Todo) => void;
  onNav: () => void;
  onBanner: () => void;
}) {
  return (
    <>
      <header className="topbar">
        <h1 className="brand">
          归刻
          <LeafMark className="brand-mark" />
        </h1>
        <button
          type="button"
          className="icon-btn"
          aria-label="更多：密封罐、休眠任务与设置"
          aria-haspopup="dialog"
          onClick={onNav}
        >
          <MoreIcon />
        </button>
      </header>

      {storageError && (
        <div className="notice notice-error" role="alert">
          <span>本地存储不可用，数据暂时无法保存。</span>
          <button type="button" className="btn btn-sm btn-ghost" onClick={onRetry}>
            重试
          </button>
        </div>
      )}

      {unlockedCount > 0 && (
        <div className="notice-wrap" role="status">
          <button type="button" className="banner" onClick={onBanner}>
            <span>有 {unlockedCount} 条心事到了约定时间，可以放下了</span>
            <ChevronRightIcon />
          </button>
        </div>
      )}

      <main className="content">
        <section className="now" aria-labelledby="now-title">
          <h2 id="now-title" className="section-title">
            现在能做
          </h2>
          {!ready ? (
            <p className="empty">正在读取…</p>
          ) : tasks.length === 0 ? (
            <p className="empty">现在没有需要做的事</p>
          ) : (
            <ul className="task-list">
              {tasks.map((t) => (
                <li key={t.id} className="task-row">
                  <button
                    type="button"
                    className="check"
                    aria-label={`完成：${t.title}`}
                    onClick={() => onComplete(t)}
                  >
                    <span className="check-ring" aria-hidden="true" />
                  </button>
                  <div className="task-body">
                    <span className="task-title">{t.title}</span>
                    {t.deadlineAt ? <span className="task-meta">截止 {fmtWhen(t.deadlineAt, now)}</span> : null}
                  </div>
                  <button
                    type="button"
                    className="icon-btn"
                    aria-label={`更多操作：${t.title}`}
                    aria-haspopup="dialog"
                    onClick={() => onTaskMenu(t)}
                  >
                    <MoreIcon />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      </main>

      <div className="composer-dock">
        <Composer onSubmit={onSubmit} disabled={storageError} />
      </div>
    </>
  );
}
