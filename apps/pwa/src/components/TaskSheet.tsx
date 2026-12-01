import { useId, useState } from 'react';
import type { AppStore } from '../store';
import type { Todo } from '../types';
import { Sheet } from './Sheet';
import { Segmented, WakeFields, type Candidate, type WakeValue } from './editors';

// 已有任务的安排：改内容、现在做 / 晚点做、唤醒条件。取代原来的 window.prompt。
export function TaskSheet({
  task,
  mode,
  todos,
  now,
  store,
  onClose,
  onSaved,
  onCancel,
}: {
  task: Todo;
  mode: 'edit' | 'sleep';
  todos: Todo[];
  now: number;
  store: AppStore;
  onClose: () => void;
  onSaved: (message: string) => Promise<void>;
  onCancel: () => void;
}) {
  const id = useId();
  const [title, setTitle] = useState(task.title);
  // 从菜单选「晚点做」进来时直接预选晚点做
  const [later, setLater] = useState(mode === 'sleep' || task.status === 'DORMANT');
  const [wake, setWake] = useState<WakeValue>({
    by: task.dependsOnTaskId ? 'task' : 'time',
    wakeAt: task.wakeAt,
    estimated: task.wakeEstimated,
    label: null,
    dependsOn: task.dependsOnTaskId,
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const candidates: Candidate[] = todos
    .filter((t) => t.id !== task.id && (t.status === 'ACTIVE' || t.status === 'DORMANT'))
    .map((t) => ({ id: t.id, title: t.title }));
  const cancellable = task.status === 'ACTIVE' || task.status === 'DORMANT';

  async function save() {
    if (!title.trim()) return setError('写下要做的事');
    if (later && wake.by === 'time' && wake.wakeAt === null) return setError('选一个唤醒时间，或改为等前置任务');
    if (later && wake.by === 'task' && wake.dependsOn === null) return setError('选一件前置任务，或改为按时间');
    setSaving(true);
    setError(null);
    try {
      let message = '已更新';
      if (later) {
        const r = await store.rescheduleTodo(
          task.id,
          wake.by === 'task'
            ? { dependsOnTaskId: wake.dependsOn }
            : { wakeAt: wake.wakeAt, wakeEstimated: wake.estimated },
        );
        if (r === 'invalid_dependency') {
          setError('前置任务已不在进行中，换一件');
          setSaving(false);
          return;
        }
        message = r === 'active' ? '唤醒时间早于 48 小时，已放进现在能做' : '已安排晚点做';
      } else if (task.status === 'DORMANT') {
        await store.activateTodo(task.id);
        message = '已放进现在能做';
      }
      if (title.trim() !== task.title) await store.editTodoTitle(task.id, title.trim());
      await onSaved(message);
    } catch {
      setError('没能保存，请重试');
      setSaving(false);
    }
  }

  const footer = (
    <div className="foot-row">
      {cancellable ? (
        <button type="button" className="btn-link is-danger" onClick={onCancel}>
          取消这件事
        </button>
      ) : (
        <span />
      )}
      <button type="button" className="btn btn-primary" disabled={saving} onClick={() => void save()}>
        {saving ? '保存中…' : '保存'}
      </button>
    </div>
  );

  return (
    <Sheet title={mode === 'sleep' ? '晚点做' : '修改'} onClose={onClose} footer={footer}>
      <div className="field">
        <label className="field-label" htmlFor={id}>
          要做的事
        </label>
        <input id={id} className="field-input" value={title} onChange={(e) => setTitle(e.target.value)} />
      </div>
      <Segmented
        label="去向"
        value={later ? 'later' : 'now'}
        options={[
          { value: 'now', label: '现在能做' },
          { value: 'later', label: '晚点做' },
        ]}
        onChange={(v) => setLater(v === 'later')}
      />
      {later ? (
        <WakeFields value={wake} onChange={setWake} candidates={candidates} now={now} />
      ) : (
        <p className="field-hint">现在能做的事固定 48 小时截止，不可修改。</p>
      )}
      {error && (
        <p className="field-hint is-error" role="alert">
          {error}
        </p>
      )}
    </Sheet>
  );
}
