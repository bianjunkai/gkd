import { useEffect, useRef, useState, type ReactNode } from 'react';
import { judgeWithJev, suggestAssociationWithJev } from '../jev';
import { propose, proposeWithJev, type Proposals, type ReleaseChoice } from '../pipeline';
import type { AppStore, CommitPlan, CommitResult } from '../store';
import type { CaptureDraft } from '../types';
import { fmtWhen } from '../lib/time';
import { Sheet } from './Sheet';
import { CalendarIcon, CheckIcon, ClockIcon, CloseIcon, LeafIcon, LinkIcon, PencilIcon, QuestionIcon } from './Icons';
import {
  EMPTY_WAKE,
  ReleaseFields,
  Segmented,
  UNSET_RELEASE,
  WakeFields,
  type Candidate,
  type ReleaseValue,
  type WakeValue,
} from './editors';

// 整理结果：系统先给出结果，用户核对后一次确认。
// 每项本身就是要放入的提案（不用复选框），可编辑、可移除、可改去向；
// 确认前不创建任何任务、不封存任何心事。

interface Item {
  key: string;
  kind: 'task' | 'worry';
  text: string;
  /** 规则拿不准：需要用户补充后才可确认 */
  pending: boolean;
  pendingReason: string | null;
  /** 关联的事被移除等需要留意的说明 */
  notice: string | null;
  later: boolean;
  wake: WakeValue;
  release: ReleaseValue;
}

// 面板内任务的引用统一带前缀，与已有任务的 ID 区分开；提交时再去掉
const ITEM_REF = 'item:';
const refOf = (key: string) => `${ITEM_REF}${key}`;
const keyOf = (ref: string | null) => (ref && ref.startsWith(ITEM_REF) ? ref.slice(ITEM_REF.length) : ref);

function fromProposals(p: Proposals): Item[] {
  const items: Item[] = [];
  for (const t of p.tasks) {
    items.push({
      key: t.key,
      kind: 'task',
      text: t.title,
      pending: t.pending,
      pendingReason: t.pendingReason,
      notice: null,
      later: t.later,
      wake: { by: 'time', wakeAt: t.wakeAt, estimated: t.wakeEstimated, label: t.wakeLabel, dependsOn: null },
      release: { ...UNSET_RELEASE },
    });
  }
  for (const w of p.worries) {
    items.push({
      key: w.key,
      kind: 'worry',
      text: w.text,
      pending: w.pending,
      pendingReason: w.pendingReason,
      notice: null,
      later: false,
      wake: { ...EMPTY_WAKE },
      release: { type: w.release.type, dueAt: w.release.dueAt, taskKey: w.release.taskKey ? refOf(w.release.taskKey) : null },
    });
  }
  return items;
}

function problemOf(it: Item): string | null {
  if (it.pending) return '请先核对并确认此项';
  if (!it.text.trim()) return it.kind === 'task' ? '写下要做的事' : '写下担忧的内容';
  if (it.kind === 'task' && it.later) {
    if (it.wake.by === 'time' && it.wake.wakeAt === null) return '选一个唤醒时间，或改为等前置任务';
    if (it.wake.by === 'task' && it.wake.dependsOn === null) return '选一件前置任务，或改为按时间';
  }
  if (it.kind === 'worry') {
    if (it.release.type === 'UNSET') return '选一个放下条件';
    if (it.release.type === 'TASK_DONE' && it.release.taskKey === null) return '选一件关联的任务';
    if (it.release.type === 'TIME' && it.release.dueAt === null) return '选一个约定时间';
  }
  return null;
}

function toPlan(items: Item[]): CommitPlan {
  const todos = items
    .filter((i) => i.kind === 'task')
    .map((i) => ({
      key: i.key,
      title: i.text,
      later: i.later,
      wakeAt: i.wake.by === 'time' ? i.wake.wakeAt : null,
      wakeEstimated: i.wake.by === 'time' ? i.wake.estimated : false,
      dependsOnTaskId: i.later && i.wake.by === 'task' ? keyOf(i.wake.dependsOn) : null,
    }));
  const jars = items
    .filter((i) => i.kind === 'worry' && i.release.type !== 'UNSET')
    .map((i) => ({
      text: i.text.trim(),
      releaseType: i.release.type as Exclude<ReleaseChoice, 'UNSET'>,
      dueAt: i.release.dueAt,
      boundTaskKey: keyOf(i.release.taskKey),
    }));
  return { todos, jars };
}

export function ResultSheet({
  jevEnabled,
  jevKey,
  draft,
  existing,
  now,
  store,
  onClose,
  onCommitted,
  onKept,
}: {
  jevEnabled: boolean;
  jevKey: string;
  draft: CaptureDraft;
  /** 已在进行中的任务，可作为关联或前置 */
  existing: Candidate[];
  now: number;
  store: AppStore;
  onClose: () => void;
  onCommitted: (result: CommitResult, sealedCount: number) => Promise<void>;
  onKept: () => void;
}) {
  const [items, setItems] = useState<Item[]>(() => fromProposals(propose(draft.text, new Date(now))));
  const [editing, setEditing] = useState<string | null>(null);
  const [attempted, setAttempted] = useState(false);
  const [committing, setCommitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [footNote, setFootNote] = useState<string | null>(null);
  const [judgment, setJudgment] = useState<Awaited<ReturnType<typeof judgeWithJev>> | null>(null);
  const [jevStatus, setJevStatus] = useState<'idle' | 'loading' | 'failed' | 'done'>('idle');
  const edited = useRef(false);
  const request = useRef<AbortController | null>(null);
  const associationRequest = useRef<AbortController | null>(null);
  const [association, setAssociation] = useState<{ key: string; id: string | null; snapshot: string } | null>(null);
  const [associationLoading, setAssociationLoading] = useState<string | null>(null);
  const latest = useRef({ items, existing, jevEnabled, jevKey, draftId: draft.id });
  latest.current = { items, existing, jevEnabled, jevKey, draftId: draft.id };
  const revision = useRef({ signature: '', value: 0 });
  const signature = JSON.stringify({ items, existing, jevEnabled, jevKey, draftId: draft.id });
  if (revision.current.signature !== signature) revision.current = { signature, value: revision.current.value + 1 };
  const snapshotOf = (key: string) => JSON.stringify({ revision: revision.current.value, draftId: latest.current.draftId, enabled: latest.current.jevEnabled, credential: latest.current.jevKey, worry: latest.current.items.find(i => i.key === key), tasks: latest.current.items.filter(i => i.kind === 'task').map(i => [i.key, i.text]), existing: latest.current.existing });

  useEffect(() => () => {
    request.current?.abort();
    request.current = null;
    associationRequest.current?.abort();
    associationRequest.current = null;
  }, [draft.id, jevEnabled, jevKey]);

  useEffect(() => { setAssociationLoading(null); setAssociation(null); }, [draft.id, jevEnabled, jevKey]);

  async function checkWithJev() {
    if (!jevEnabled || !jevKey.trim()) return;
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    const startRevision = revision.current.value;
    setJudgment(null);
    setJevStatus('loading');
    try {
      const result = await judgeWithJev(draft.text, jevKey.trim(), controller.signal, undefined, new Date(now));
      if (request.current !== controller || controller.signal.aborted) return;
      setJudgment(result);
      if (!edited.current && startRevision === revision.current.value) setItems(fromProposals(proposeWithJev(draft.text, result, new Date(now))));
      else setFootNote('判断期间提案已修改，未覆盖你的编辑；请自行核对判断。');
      setJevStatus('done');
    } catch {
      if (request.current !== controller || controller.signal.aborted) return;
      setJevStatus('failed');
    } finally {
      if (request.current === controller) request.current = null;
    }
  }

  const update = (key: string, patch: Partial<Item>) => {
    edited.current = true;
    setItems((prev) => prev.map((i) => (i.key === key ? { ...i, ...patch } : i)));
  };

  function candidatesFor(selfKey: string): Candidate[] {
    const fromInput: Candidate[] = items
      .filter((i) => i.kind === 'task' && i.key !== selfKey && i.text.trim())
      .map((i) => ({ id: refOf(i.key), title: i.text.trim() }));
    return [...fromInput, ...existing];
  }

  async function suggestAssociation(it: Item) {
    if (!jevEnabled || !jevKey.trim() || it.release.type !== 'TASK_DONE' || it.release.taskKey !== null) return;
    associationRequest.current?.abort();
    const controller = new AbortController();
    associationRequest.current = controller;
    const snapshot = snapshotOf(it.key);
    setAssociation(null);
    setAssociationLoading(it.key);
    try {
      const id = await suggestAssociationWithJev(it.text, candidatesFor(it.key), jevKey, controller.signal);
      if (associationRequest.current !== controller || controller.signal.aborted || snapshot !== snapshotOf(it.key)) return;
      setAssociation({ key: it.key, id, snapshot });
    } catch { /* manual selection remains available */ }
    finally { if (associationRequest.current === controller) { associationRequest.current = null; setAssociationLoading(null); } }
  }
  function adoptAssociation(key: string, id: string, snapshot: string) {
    if (snapshot !== snapshotOf(key) || !candidatesFor(key).some(c => c.id === id)) return;
    setItems(prev => prev.map(i => i.key === key && i.kind === 'worry' && i.release.type === 'TASK_DONE' && i.release.taskKey === null ? { ...i, release: { ...i.release, taskKey: id }, notice: null } : i));
    setAssociation(null);
  }

  function titleOf(ref: string | null): string {
    if (!ref) return '';
    const key = keyOf(ref);
    if (ref.startsWith(ITEM_REF)) return items.find((i) => i.key === key)?.text.trim() ?? '';
    return existing.find((c) => c.id === key)?.title ?? '';
  }

  /** 一件任务被移除或改成担忧后，引用它的事必须重新选条件，不留失效关联。 */
  function forgetTask(key: string) {
    const ref = refOf(key);
    setItems((prev) =>
      prev.map((i) => {
        if (i.kind === 'worry' && i.release.type === 'TASK_DONE' && i.release.taskKey === ref) {
          return { ...i, release: { ...UNSET_RELEASE }, notice: '关联的事已移除，请重新选择放下条件' };
        }
        if (i.kind === 'task' && i.wake.by === 'task' && i.wake.dependsOn === ref) {
          return { ...i, wake: { ...i.wake, dependsOn: null }, notice: '作为前置的事已移除，请重新选择' };
        }
        return i;
      }),
    );
  }

  function remove(key: string) {
    edited.current = true;
    const target = items.find((i) => i.key === key);
    setItems((prev) => prev.filter((i) => i.key !== key));
    if (editing === key) setEditing(null);
    if (target?.kind === 'task') forgetTask(key);
  }

  function switchKind(key: string) {
    edited.current = true;
    const target = items.find((i) => i.key === key);
    setItems((prev) =>
      prev.map((i) =>
        i.key === key
          ? {
              ...i,
              kind: i.kind === 'task' ? 'worry' : 'task',
              later: false,
              wake: { ...EMPTY_WAKE },
              release: { ...UNSET_RELEASE },
              notice: null,
            }
          : i,
      ),
    );
    if (target?.kind === 'task') forgetTask(key);
  }

  async function confirm() {
    const problems = items.filter((i) => problemOf(i) !== null);
    if (problems.length > 0) {
      // 有待确认或缺失的项：指到第一处，不替用户选默认答案
      setAttempted(true);
      setEditing(problems[0].key);
      setFootNote(`还有 ${problems.length} 处需要你确认`);
      return;
    }
    setCommitting(true);
    setError(null);
    setFootNote(null);
    const plan = toPlan(items);
    try {
      const result = await store.commit(draft.id, plan);
      await onCommitted(result, plan.jars.length);
    } catch {
      // 草稿仍在，面板不关：可重试，或先保存草稿
      setError('没能保存。内容还在草稿里，可以重试，或先保存草稿。');
    } finally {
      setCommitting(false);
    }
  }

  function condLine(it: Item): { icon: ReactNode; text: string; tone: 'muted' | 'alert' } {
    // 拿不准的项先说明缺什么，不显示成已经确定的去向
    if (it.pending) {
      return { icon: <PencilIcon />, text: it.text.trim() ? '待你确认' : '内容待补充', tone: 'alert' };
    }
    if (it.kind === 'task') {
      if (!it.later) return { icon: <CheckIcon />, text: '放进当前列表', tone: 'muted' };
      if (it.wake.by === 'task') {
        return it.wake.dependsOn
          ? { icon: <LinkIcon />, text: `等「${titleOf(it.wake.dependsOn)}」完成后唤醒`, tone: 'muted' }
          : { icon: <LinkIcon />, text: '前置任务待选', tone: 'alert' };
      }
      if (it.wake.wakeAt === null) return { icon: <ClockIcon />, text: '唤醒时间待选', tone: 'alert' };
      // 时间词推导的时间一律标「预计」，不伪装成用户明确指定
      const prefix = it.wake.estimated ? '预计 ' : '';
      return { icon: <ClockIcon />, text: `${prefix}${fmtWhen(it.wake.wakeAt, now)} 回到现在能做`, tone: 'muted' };
    }
    switch (it.release.type) {
      case 'TASK_DONE':
        return it.release.taskKey
          ? { icon: <LinkIcon />, text: `完成「${titleOf(it.release.taskKey)}」后放下`, tone: 'muted' }
          : { icon: <LinkIcon />, text: '关联任务待选', tone: 'alert' };
      case 'TIME':
        return it.release.dueAt !== null
          ? { icon: <CalendarIcon />, text: `${fmtWhen(it.release.dueAt, now)} 后可以放下`, tone: 'muted' }
          : { icon: <CalendarIcon />, text: '约定时间待选', tone: 'alert' };
      case 'NONE':
        return { icon: <LeafIcon />, text: '不设期限，随时可以放下', tone: 'muted' };
      default:
        return { icon: <LeafIcon />, text: '放下条件待选择', tone: 'alert' };
    }
  }

  // 拿不准的项排在最前面的「待确认」组；补充或确认后自动归入各自的分组
  const groups: Array<{ id: string; title: string; icon: ReactNode; items: Item[] }> = [
    { id: 'pending', title: '待确认', icon: <QuestionIcon />, items: items.filter((i) => i.pending) },
    {
      id: 'now',
      title: '现在能做',
      icon: <CheckIcon />,
      items: items.filter((i) => !i.pending && i.kind === 'task' && !i.later),
    },
    {
      id: 'later',
      title: '晚点做',
      icon: <ClockIcon />,
      items: items.filter((i) => !i.pending && i.kind === 'task' && i.later),
    },
    {
      id: 'worry',
      title: '封存担忧',
      icon: <LeafIcon />,
      items: items.filter((i) => !i.pending && i.kind === 'worry'),
    },
  ].filter((g) => g.items.length > 0);

  const footer = (
    <>
      <div className="foot-row">
        <button type="button" className="btn btn-ghost" onClick={onKept} disabled={committing}>
          保存草稿
        </button>
        <button
          type="button"
          className="btn btn-primary"
          disabled={items.length === 0 || committing}
          onClick={() => void confirm()}
        >
          {committing ? '保存中…' : '确认'}
        </button>
      </div>
      {footNote && (
        <p className="foot-note" role="status">
          {footNote}
        </p>
      )}
      {error && (
        <p className="foot-note is-error" role="alert">
          {error}
        </p>
      )}
    </>
  );

  return (
    <Sheet title="整理结果" subtitle="按本地规则预选，核对后确认" onClose={onClose} footer={footer} tall>
      {jevEnabled && (
        <div className="jev-panel">
          <p className="muted">可选判断会将这条原始输入发送至 OpenRouter 和 TypeSafe。它不提取文字；返回后形成可编辑提案，并判断未来 48 小时是否该做；不会覆盖请求期间的编辑，保存仍需你确认。</p>
          <button type="button" className="btn btn-sm btn-ghost" disabled={!jevKey.trim() || jevStatus === 'loading'} onClick={() => void checkWithJev()}>
            {jevStatus === 'loading' ? '判断中…' : '发送此条并获取 Jev 判断'}
          </button>
          {!jevKey.trim() && <p className="field-hint">请先在设置中填写 OpenRouter 密钥。</p>}
          <div role="status" aria-live="polite">
            {jevStatus === 'failed' && <p className="field-hint is-error">Jev 判断失败，仍使用以下本地规则提案，请自行核对。</p>}
            {jevStatus === 'done' && judgment && judgment.action === 'uncertain' && judgment.worry === 'uncertain' && judgment.within48Hours === 'uncertain' && <p className="field-hint is-error">未获得明确判断：可能是服务失败、超时或模型不确定。仍使用以下本地规则提案，请自行核对。</p>}
            {jevStatus === 'done' && judgment && <p className="field-hint">Jev 判断（是／否／不确定）：行动 {judgment.action === 'yes' ? '是' : judgment.action === 'no' ? '否' : '不确定'}；担忧 {judgment.worry === 'yes' ? '是' : judgment.worry === 'no' ? '否' : '不确定'}；未来 48 小时该做 {judgment.within48Hours === 'yes' ? '是' : judgment.within48Hours === 'no' ? '否' : '不确定'}。请自行核对并编辑。</p>}
          </div>

        </div>
      )}
      {items.length === 0 ? (
        <p className="empty">没有要放入的内容。可以保存草稿，稍后再整理。</p>
      ) : (
        groups.map((g) => (
          <div key={g.id} className="group" role="group" aria-labelledby={`group-${g.id}`}>
            <h3 id={`group-${g.id}`} className="group-title">
              <span className="group-icon" aria-hidden="true">
                {g.icon}
              </span>
              {g.title}
            </h3>
            <ul className="group-items">
              {g.items.map((it) => {
                const open = editing === it.key;
                // 编辑器打开时，缺什么由编辑器里的提示说明，项上不再重复
                const problem = attempted && !open ? problemOf(it) : null;
                const cond = condLine(it);
                const label = it.text.trim() || '待填写';
                return (
                  <li key={it.key} className={`item${open ? ' is-open' : ''}`}>
                    <div className="item-row">
                      <button
                        type="button"
                        className="item-main"
                        aria-expanded={open}
                        onClick={() => setEditing(open ? null : it.key)}
                      >
                        <span className={`item-text${it.text.trim() ? '' : ' is-placeholder'}`}>{label}</span>
                        <span className={`item-cond${cond.tone === 'alert' ? ' is-alert' : ''}`}>
                          {cond.icon}
                          <span>{cond.text}</span>
                        </span>
                        {it.pending && it.pendingReason && (
                          <span className="item-note is-pending">待确认：{it.pendingReason}</span>
                        )}
                        {it.notice && <span className="item-note">{it.notice}</span>}
                        {problem && <span className="item-note is-error">{problem}</span>}
                      </button>
                      <div className="item-tools">
                        <button
                          type="button"
                          className="icon-btn"
                          aria-label={`编辑：${label}`}
                          aria-expanded={open}
                          onClick={() => setEditing(open ? null : it.key)}
                        >
                          <PencilIcon />
                        </button>
                        <button
                          type="button"
                          className="icon-btn"
                          aria-label={`移除：${label}`}
                          onClick={() => remove(it.key)}
                        >
                          <CloseIcon />
                        </button>
                      </div>
                    </div>
                    {open && (
                      <div className="item-editor">
                        <div className="field">
                          <label className="field-label" htmlFor={`text-${it.key}`}>
                            {it.kind === 'task' ? '要做的事' : '担忧的内容'}
                          </label>
                          <textarea
                            id={`text-${it.key}`}
                            className="field-input"
                            rows={2}
                            value={it.text}
                            onChange={(e) =>
                              update(it.key, { text: e.target.value })
                            }
                          />
                        </div>
                        {it.kind === 'task' ? (
                          <>
                            <Segmented
                              label="去向"
                              value={it.later ? 'later' : 'now'}
                              options={[
                                { value: 'now', label: '现在能做' },
                                { value: 'later', label: '晚点做' },
                              ]}
                              onChange={(v) => update(it.key, { later: v === 'later', notice: null })}
                            />
                            {it.later && (
                              <WakeFields
                                value={it.wake}
                                onChange={(wake) => update(it.key, { wake, notice: null })}
                                candidates={candidatesFor(it.key)}
                                now={now}
                              />
                            )}
                          </>
                        ) : (
                          <>
                          <ReleaseFields
                            value={it.release}
                            onChange={(release) => update(it.key, { release, notice: null })}
                            candidates={candidatesFor(it.key)}
                          />
                          {jevEnabled && it.release.type === 'TASK_DONE' && it.release.taskKey === null && (
                            <div>
                              <p className="field-hint">可选：发送此担忧和最多 10 个任务标题（每个最多 120 字）至 OpenRouter 和 TypeSafe，获取关联建议；不会自动关联或放下。超过 500 字的担忧不能发送。</p>
                              <button type="button" className="btn btn-sm btn-ghost" disabled={!jevKey.trim() || !it.text.trim() || it.text.length > 500 || !candidatesFor(it.key).length || associationLoading !== null} onClick={() => void suggestAssociation(it)}>{associationLoading === it.key ? '建议获取中…' : '发送并获取关联建议'}</button>
                              {association?.key === it.key && association.snapshot === snapshotOf(it.key) && (association.id
                                ? <p className="field-hint">建议：{titleOf(association.id)} <button type="button" className="btn-link" onClick={() => adoptAssociation(it.key, association.id!, association.snapshot)}>采用此关联</button></p>
                                : <p className="field-hint">没有明确建议（也可能是请求失败），请手动选择。</p>)}
                            </div>
                          )}
                          </>
                        )}
                        {it.pending && <button type="button" className="btn btn-sm btn-ghost" onClick={() => update(it.key, { pending: false, pendingReason: null })}>确认此项</button>}
                        <div className="item-editor-foot">
                          <button type="button" className="btn-link" onClick={() => switchKind(it.key)}>
                            {it.kind === 'task' ? '改为担忧' : '改为待办'}
                          </button>
                          <button type="button" className="btn btn-sm btn-ghost" onClick={() => setEditing(null)}>
                            完成
                          </button>
                        </div>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
        ))
      )}
    </Sheet>
  );
}
