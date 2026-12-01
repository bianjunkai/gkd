import { fmtWhen } from '../lib/time';
import type { Todo } from '../types';
import { MoreIcon } from './Icons';

// 休眠管理：只看条件，不催促。前置任务被取消的只提示重新安排。
export function DormantView({ tasks, todos, now, onSelect }: { tasks: Todo[]; now: number; todos: Todo[]; onSelect: (t: Todo) => void }) {
  if (tasks.length === 0) return <p className="empty">没有休眠中的事项</p>;
  return (
    <ul className="task-list">
      {tasks.map((t) => {
        const cond = wakeText(t, todos, now);
        return (
          <li key={t.id} className="task-row">
            <button type="button" className="task-open" aria-label={`安排：${t.title}`} onClick={() => onSelect(t)}>
              <span className="task-title">{t.title}</span>
              <span className={`task-meta${cond.alert ? ' is-alert' : ''}`}>{cond.text}</span>
            </button>
            <button
              type="button"
              className="icon-btn"
              aria-label={`安排：${t.title}`}
              aria-haspopup="dialog"
              onClick={() => onSelect(t)}
            >
              <MoreIcon />
            </button>
          </li>
        );
      })}
    </ul>
  );
}

function wakeText(t: Todo, todos: Todo[], now: number): { text: string; alert: boolean } {
  if (t.dependsOnTaskId) {
    const dep = todos.find((x) => x.id === t.dependsOnTaskId);
    if (!dep || dep.status === 'CANCELLED') return { text: '前置任务已取消，需要重新安排', alert: true };
    return { text: `等「${dep.title}」完成后唤醒`, alert: false };
  }
  if (t.wakeAt === null) return { text: '未设唤醒条件', alert: true };
  return { text: `${t.wakeEstimated ? '预计 ' : ''}${fmtWhen(t.wakeAt, now)} 回到现在能做`, alert: false };
}
