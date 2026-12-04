import { useId, type ReactNode } from 'react';
import type { ReleaseChoice } from '../pipeline';
import { ACTIVE_DEADLINE_MS } from '../store';
import { fromInputValue, toInputValue } from '../lib/time';

// 结果面板、任务安排、心事条件共用的编辑控件。
// 选择类控件用原生 radio 承载（键盘与读屏可用），外观由样式统一。

export function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: Array<{ value: T; label: string }>;
  onChange: (v: T) => void;
}) {
  const name = useId();
  return (
    <div className="segmented" role="radiogroup" aria-label={label}>
      {options.map((o) => {
        const on = o.value === value;
        return (
          <label key={o.value} className={`segmented-item${on ? ' is-on' : ''}`}>
            <input type="radio" name={name} value={o.value} checked={on} onChange={() => onChange(o.value)} />
            <span>{o.label}</span>
          </label>
        );
      })}
    </div>
  );
}

export function DateTimeField({
  label,
  value,
  onChange,
  hint,
}: {
  label: string;
  value: number | null;
  onChange: (ts: number | null) => void;
  hint?: ReactNode;
}) {
  const id = useId();
  const hintId = useId();
  return (
    <div className="field">
      <label className="field-label" htmlFor={id}>
        {label}
      </label>
      <input
        id={id}
        type="datetime-local"
        className="field-input"
        value={value !== null ? toInputValue(value) : ''}
        aria-describedby={hint ? hintId : undefined}
        onChange={(e) => onChange(fromInputValue(e.target.value))}
      />
      {hint && (
        <p id={hintId} className="field-hint">
          {hint}
        </p>
      )}
    </div>
  );
}

export interface Candidate {
  id: string;
  title: string;
}

/** 从若干任务里选一件：没有候选时明确说明，不为关联而创建任务。 */
export function TaskPicker({
  label,
  candidates,
  value,
  onChange,
  emptyText,
}: {
  label: string;
  candidates: Candidate[];
  value: string | null;
  onChange: (id: string | null) => void;
  emptyText: string;
}) {
  const name = useId();
  if (candidates.length === 0) return <p className="field-hint">{emptyText}</p>;
  return (
    <div className="picker" role="radiogroup" aria-label={label}>
      {candidates.map((c) => {
        const on = c.id === value;
        return (
          <label key={c.id} className={`picker-item${on ? ' is-on' : ''}`}>
            <input type="radio" name={name} value={c.id} checked={on} onChange={() => onChange(c.id)} />
            <span className="picker-title">{c.title}</span>
          </label>
        );
      })}
    </div>
  );
}

export interface WakeValue {
  by: 'time' | 'task';
  wakeAt: number | null;
  estimated: boolean;
  /** 时间词原文，如「周五」；仅用于「预计」提示 */
  label: string | null;
  dependsOn: string | null;
}

export const EMPTY_WAKE: WakeValue = { by: 'time', wakeAt: null, estimated: false, label: null, dependsOn: null };

export interface ReleaseValue {
  type: ReleaseChoice;
  dueAt: number | null;
  taskKey: string | null;
}

export const UNSET_RELEASE: ReleaseValue = { type: 'UNSET', dueAt: null, taskKey: null };

/** 晚点做的唤醒条件：按时间，或等前置任务完成。 */
export function WakeFields({
  value,
  onChange,
  candidates,
  now,
}: {
  value: WakeValue;
  onChange: (v: WakeValue) => void;
  candidates: Candidate[];
  now: number;
}) {
  let timeHint: ReactNode = '选一个时间';
  if (value.wakeAt !== null && value.wakeAt < now + ACTIVE_DEADLINE_MS) {
    timeHint = '按所选时间唤醒；不会因时间早于 48 小时而改变去向';
  } else if (value.estimated && value.label) {
    timeHint = `按「${value.label}」预计，可修改`;
  }
  return (
    <div className="field-group">
      <Segmented
        label="唤醒条件"
        value={value.by}
        options={[
          { value: 'time', label: '按时间' },
          { value: 'task', label: '等前置任务' },
        ]}
        onChange={(by) => onChange({ ...value, by })}
      />
      {value.by === 'time' ? (
        <DateTimeField
          label="什么时候回到现在能做"
          value={value.wakeAt}
          hint={timeHint}
          onChange={(ts) => onChange({ ...value, wakeAt: ts, estimated: false })}
        />
      ) : (
        <div className="field">
          <span className="field-label">哪件事完成后</span>
          <TaskPicker
            label="前置任务"
            candidates={candidates}
            value={value.dependsOn}
            onChange={(id) => onChange({ ...value, dependsOn: id })}
            emptyText="没有进行中的任务可以当前置。不会为了安排而新建任务。"
          />
          <p className="field-hint">前置任务被取消不会唤醒，到时需要重新安排。</p>
        </div>
      )}
    </div>
  );
}

/** 心事的放下条件：每条只绑定一种；待选择时不能确认。 */
export function ReleaseFields({
  value,
  onChange,
  candidates,
}: {
  value: ReleaseValue;
  onChange: (v: ReleaseValue) => void;
  candidates: Candidate[];
}) {
  return (
    <div className="field-group">
      <Segmented
        label="放下条件"
        value={value.type}
        options={[
          { value: 'TASK_DONE', label: '关联任务' },
          { value: 'TIME', label: '约定时间' },
          { value: 'NONE', label: '暂不设置' },
        ]}
        onChange={(type) =>
          onChange({
            type,
            dueAt: type === 'TIME' ? value.dueAt : null,
            taskKey: type === 'TASK_DONE' ? value.taskKey : null,
          })
        }
      />
      {value.type === 'UNSET' && <p className="field-hint is-alert">选一个放下条件</p>}
      {value.type === 'TASK_DONE' && (
        <>
          <TaskPicker
            label="关联的任务"
            candidates={candidates}
            value={value.taskKey}
            onChange={(taskKey) => onChange({ ...value, taskKey })}
            emptyText="没有进行中的任务可以关联。不会为了关联而新建任务。"
          />
          <p className="field-hint">完成这件事时，这条心事会按关联规则放下。</p>
        </>
      )}
      {value.type === 'TIME' && (
        <DateTimeField
          label="到了这个时间可以放下"
          value={value.dueAt}
          hint="到期只是可以放下，由你确认；不会自动放下。"
          onChange={(dueAt) => onChange({ ...value, dueAt })}
        />
      )}
      {value.type === 'NONE' && <p className="field-hint">不设期限，随时可以手动放下。</p>}
    </div>
  );
}
