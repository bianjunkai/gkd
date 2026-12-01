import { jarConditionOf } from '../store';
import { entryConditionText } from '../lib/jarText';
import { fmtNo } from '../lib/time';
import type { JarEntry, Todo } from '../types';
import { JarIllustration } from './JarIllustration';
import { MoreIcon } from './Icons';

// 密封罐界面：罐的样子 + 罐内心事。心事只以匿名编号与放下条件展示，不显示内容。
export function JarView({
  entries,
  todos,
  now,
  onPutDown,
  onPutDownAll,
  onManage,
}: {
  entries: JarEntry[];
  todos: Todo[];
  now: number;
  onPutDown: (entry: JarEntry) => void;
  onPutDownAll: (entries: JarEntry[]) => void;
  onManage: (entry: JarEntry) => void;
}) {
  const due = entries.filter((e) => e.releaseType === 'TIME' && jarConditionOf(e, todos, now) === 'ready');
  return (
    <div className="jar-view">
      <div className="jar-hero">
        <JarIllustration className="jar-figure" />
        <p className="jar-caption">
          {entries.length > 0 ? `${entries.length} 条心事封存中，内容不显示` : '罐是空的'}
        </p>
      </div>
      {due.length > 1 && (
        <button type="button" className="btn btn-soft btn-block" onClick={() => onPutDownAll(due)}>
          放下 {due.length} 条到期的心事
        </button>
      )}
      {entries.length === 0 ? (
        <p className="empty">没有封存中的心事</p>
      ) : (
        <ul className="entry-list">
          {entries.map((e) => {
            const cond = entryConditionText(e, todos, now);
            const no = fmtNo(e.no);
            return (
              <li key={e.id} className={`entry-row is-${cond.state}`}>
                <div className="entry-body">
                  <span className="entry-no">心事 {no}</span>
                  <span className={`entry-cond${cond.state === 'invalid' ? ' is-alert' : ''}`}>{cond.text}</span>
                </div>
                {cond.state === 'ready' && (
                  <button type="button" className="btn btn-sm btn-soft" onClick={() => onPutDown(e)}>
                    放下
                  </button>
                )}
                <button
                  type="button"
                  className="icon-btn"
                  aria-label={`心事 ${no}：调整放下条件`}
                  aria-haspopup="dialog"
                  onClick={() => onManage(e)}
                >
                  <MoreIcon />
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
