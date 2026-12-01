import { useState } from 'react';
import type { AppStore } from '../store';
import { entryConditionText } from '../lib/jarText';
import { fmtNo } from '../lib/time';
import type { JarEntry, Todo } from '../types';
import { Sheet } from './Sheet';
import { ReleaseFields, type Candidate, type ReleaseValue } from './editors';
import { TrashIcon } from './Icons';

// 调整一条心事的放下条件。这里不显示内容，只改条件或删除。
export function EntrySheet({
  entry,
  todos,
  now,
  store,
  onClose,
  onSaved,
  onDelete,
}: {
  entry: JarEntry;
  todos: Todo[];
  now: number;
  store: AppStore;
  onClose: () => void;
  onSaved: (message: string) => Promise<void>;
  onDelete: (entry: JarEntry) => void;
}) {
  const [value, setValue] = useState<ReleaseValue>({
    type: entry.releaseType,
    dueAt: entry.dueAt,
    taskKey: entry.boundTaskId,
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const candidates: Candidate[] = todos
    .filter((t) => t.status === 'ACTIVE' || t.status === 'DORMANT')
    .map((t) => ({ id: t.id, title: t.title }));
  const cond = entryConditionText(entry, todos, now);

  async function save() {
    if (value.type === 'UNSET') return setError('选一个放下条件');
    if (value.type === 'TASK_DONE' && value.taskKey === null) return setError('选一件关联的任务');
    if (value.type === 'TIME' && value.dueAt === null) return setError('选一个约定时间');
    setSaving(true);
    setError(null);
    try {
      const r = await store.updateJar(
        entry.id,
        value.type === 'TIME'
          ? { releaseType: 'TIME', dueAt: value.dueAt }
          : value.type === 'TASK_DONE'
            ? { releaseType: 'TASK_DONE', boundTaskId: value.taskKey }
            : { releaseType: 'NONE' },
      );
      if (r === 'invalid') {
        setError('关联的任务已取消或不在进行中，换一个条件');
        setSaving(false);
        return;
      }
      await onSaved('放下条件已更新');
    } catch {
      setError('没能保存，请重试');
      setSaving(false);
    }
  }

  const footer = (
    <div className="foot-row">
      <button type="button" className="btn-link is-danger" onClick={() => onDelete(entry)}>
        删除这条心事
      </button>
      <button type="button" className="btn btn-primary" disabled={saving} onClick={() => void save()}>
        {saving ? '保存中…' : '保存'}
      </button>
    </div>
  );

  return (
    <Sheet
      title={`心事 ${fmtNo(entry.no)}`}
      subtitle={`现在的条件：${cond.text}`}
      onClose={onClose}
      footer={footer}
    >
      <ReleaseFields value={value} onChange={setValue} candidates={candidates} />
      {error && (
        <p className="field-hint is-error" role="alert">
          {error}
        </p>
      )}
      <p className="field-hint">
        <TrashIcon size={14} /> 删除会直接移除这条心事，不显示内容，也无法找回。
      </p>
    </Sheet>
  );
}
