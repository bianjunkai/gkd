import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import { idbDriver } from './db';
import { analyzeInput, extractTitle } from './pipeline';
import { AppStore, UNDO_WINDOW_MS, uid } from './store';
import type { CaptureDraft, ReleaseEvent, SealedJar, Todo } from './types';

const store = new AppStore(idbDriver());

// ---------- 时间工具 ----------

function fmtDT(ts: number): string {
  const d = new Date(ts);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getMonth() + 1}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

function toInputValue(ts: number): string {
  const d = new Date(ts);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

function fromInputValue(v: string): number | null {
  if (!v) return null;
  const ts = new Date(v).getTime();
  return Number.isNaN(ts) ? null : ts;
}

function useReduceMotion(): [boolean, (v: boolean) => void] {
  const [val, setVal] = useState<boolean>(() => {
    const saved = localStorage.getItem('gkd-reduce-motion');
    if (saved !== null) return saved === '1';
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  });
  const set = useCallback((v: boolean) => {
    setVal(v);
    localStorage.setItem('gkd-reduce-motion', v ? '1' : '0');
  }, []);
  return [val, set];
}

// ---------- Toast ----------

interface Toast {
  id: string;
  text: string;
  action?: { label: string; run: () => void };
  ttl: number;
}

function Toasts({ toasts, dismiss }: { toasts: Toast[]; dismiss: (id: string) => void }) {
  return (
    <div className="toasts" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className="toast">
          <span>{t.text}</span>
          {t.action && (
            <button
              className="toast-action"
              onClick={() => {
                t.action!.run();
                dismiss(t.id);
              }}
            >
              {t.action.label}
            </button>
          )}
        </div>
      ))}
    </div>
  );
}

// ---------- 结果卡 ----------

interface Plan {
  todo: { on: boolean; title: string; later: boolean; wakeAt: number | null; wakeEstimated: boolean };
  jar: { on: boolean; releaseType: 'TIME' | 'NONE'; dueAt: number | null };
}

function planLines(plan: Plan, wakeLabel: string | null): string[] {
  const lines: string[] = [];
  if (plan.todo.on) {
    if (!plan.todo.later) lines.push(`现在做：${plan.todo.title}`);
    else if (plan.todo.wakeAt !== null) {
      const est = plan.todo.wakeEstimated && wakeLabel ? wakeLabel : fmtDT(plan.todo.wakeAt);
      lines.push(`${est}浮出：${plan.todo.title}`);
    } else lines.push(`晚点做：${plan.todo.title}（未设浮出时间）`);
  }
  if (plan.jar.on) {
    lines.push(
      plan.jar.releaseType === 'TIME' && plan.jar.dueAt !== null
        ? `已封存：${fmtDT(plan.jar.dueAt)} 释放`
        : '已封存：先存着，不设期限',
    );
  }
  return lines;
}

// ---------- 分流面板（两层手动兜底） ----------

function RouteSheet({
  draft,
  onDone,
  onKeep,
}: {
  draft: CaptureDraft;
  onDone: (result: CommitOutcome) => void;
  onKeep: () => void;
}) {
  const hint = useMemoHint(draft.text);
  const [committing, setCommitting] = useState(false);
  const [plan, setPlan] = useState<Plan>({
    todo: {
      // 只有存在不含担忧词的行动候选短句时才预选；标题留空要求用户填写
      on: extractTitle(draft.text) !== '',
      title: extractTitle(draft.text),
      later: hint.wakeHint !== null,
      wakeAt: hint.wakeHint?.at ?? null,
      wakeEstimated: hint.wakeHint !== null,
    },
    jar: { on: hint.worry, releaseType: 'NONE', dueAt: null },
  });

  const canCommit =
    !committing &&
    ((plan.todo.on && plan.todo.title.trim()) || plan.jar.on);
  const lines = planLines(plan, hint.wakeLabel);

  async function confirm() {
    if (!canCommit) return;
    setCommitting(true);
    try {
      const todos =
        plan.todo.on && plan.todo.title.trim()
          ? [{
              title: plan.todo.title.trim(),
              later: plan.todo.later,
              wakeAt: plan.todo.later ? plan.todo.wakeAt : null,
              wakeEstimated: plan.todo.later ? plan.todo.wakeEstimated : false,
            }]
          : [];
      const jars = plan.jar.on
        ? [{
            text: draft.text,
            summary: plan.jar.releaseType === 'TIME' && plan.jar.dueAt !== null
              ? `按时间 ${fmtDT(plan.jar.dueAt)} 释放`
              : '不设期限',
            releaseType: plan.jar.releaseType,
            dueAt: plan.jar.dueAt,
          }]
        : [];
      const result = await store.commit(draft.id, { todos, jars });
      onDone({ result, sealedText: plan.jar.on });
    } finally {
      setCommitting(false);
    }
  }

  return (
    <div className="sheet-mask">
      <div className="sheet" role="dialog" aria-label="分流">
        <div className="sheet-block">
          <label className="switch-row">
            <input
              type="checkbox"
              checked={plan.todo.on}
              onChange={(e) => setPlan((p) => ({ ...p, todo: { ...p.todo, on: e.target.checked } }))}
            />
            <span>里面有能做的事</span>
          </label>
          {plan.todo.on && (
            <div className="sheet-sub">
              <input
                className="title-input"
                value={plan.todo.title}
                placeholder={plan.todo.title ? undefined : '要做什么（一句可执行的话，需自行填写）'}
                onChange={(e) => setPlan((p) => ({ ...p, todo: { ...p.todo, title: e.target.value } }))}
              />
              {!plan.todo.title.trim() && (
                <p className="hint">输入里没有明确的行动，请写下要做的一步；担忧原文不会自动变成任务。</p>
              )}
              <div className="radio-row">
                <label>
                  <input
                    type="radio"
                    name="later"
                    checked={!plan.todo.later}
                    onChange={() => setPlan((p) => ({ ...p, todo: { ...p.todo, later: false } }))}
                  />
                  现在能做
                </label>
                <label>
                  <input
                    type="radio"
                    name="later"
                    checked={plan.todo.later}
                    onChange={() => setPlan((p) => ({ ...p, todo: { ...p.todo, later: true } }))}
                  />
                  晚点做
                </label>
              </div>
              {plan.todo.later && (
                <div className="wake-row">
                  <input
                    type="datetime-local"
                    value={plan.todo.wakeAt !== null ? toInputValue(plan.todo.wakeAt) : ''}
                    onChange={(e) =>
                      setPlan((p) => ({
                        ...p,
                        todo: { ...p.todo, wakeAt: fromInputValue(e.target.value), wakeEstimated: false },
                      }))
                    }
                  />
                  <button
                    className="ghost"
                    onClick={() => setPlan((p) => ({ ...p, todo: { ...p.todo, wakeAt: null, wakeEstimated: false } }))}
                  >
                    不设时间
                  </button>
                  {plan.todo.wakeEstimated && plan.todo.wakeAt !== null && (
                    <span className="hint">按「{hint.wakeLabel}」预计，可修改</span>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        <div className="sheet-block">
          <label className="switch-row">
            <input
              type="checkbox"
              checked={plan.jar.on}
              onChange={(e) => setPlan((p) => ({ ...p, jar: { ...p.jar, on: e.target.checked } }))}
            />
            <span>里面有放不下的担忧，先封存</span>
          </label>
          {plan.jar.on && (
            <div className="sheet-sub">
              <div className="radio-row">
                <label>
                  <input
                    type="radio"
                    name="rt"
                    checked={plan.jar.releaseType === 'NONE'}
                    onChange={() => setPlan((p) => ({ ...p, jar: { ...p.jar, releaseType: 'NONE', dueAt: null } }))}
                  />
                  不设期限
                </label>
                <label>
                  <input
                    type="radio"
                    name="rt"
                    checked={plan.jar.releaseType === 'TIME'}
                    onChange={() => setPlan((p) => ({ ...p, jar: { ...p.jar, releaseType: 'TIME', dueAt: p.jar.dueAt ?? Date.now() + 86400000 } }))}
                  />
                  按时间释放
                </label>
              </div>
              {plan.jar.releaseType === 'TIME' && (
                <input
                  type="datetime-local"
                  value={plan.jar.dueAt !== null ? toInputValue(plan.jar.dueAt) : ''}
                  onChange={(e) => setPlan((p) => ({ ...p, jar: { ...p.jar, dueAt: fromInputValue(e.target.value) } }))}
                />
              )}
              <p className="hint">封存后原文不再出现；入罐 10 秒内可撤销。</p>
            </div>
          )}
        </div>

        <div className="result-card">
          {lines.length === 0 ? <span className="hint">选择要放置的内容</span> : lines.map((l) => <div key={l}>{l}</div>)}
        </div>

        <div className="sheet-actions">
          <button className="ghost" onClick={onKeep}>
            先放着
          </button>
          <button disabled={!canCommit} onClick={confirm}>
            确认放置
          </button>
        </div>
      </div>
    </div>
  );
}

function useMemoHint(text: string) {
  // analyzeInput 是纯函数，直接调用即可（无需 memo）
  return analyzeInput(text);
}

// ---------- 释放反馈 ----------

function ReleaseOverlay({
  events,
  reduceMotion,
  onDone,
}: {
  events: ReleaseEvent[];
  reduceMotion: boolean;
  onDone: () => void;
}) {
  const [breaking, setBreaking] = useState(false);
  // onDone 与 reduceMotion 存 ref：计时器只在挂起时设置一次，
  // 不因父组件重渲染（如 toast 变化）重置或重复安排。
  const doneRef = useRef(onDone);
  doneRef.current = onDone;

  useEffect(() => {
    const t = window.setTimeout(() => setBreaking(true), 60);
    const close = window.setTimeout(() => doneRef.current(), reduceMotion ? 1600 : 3200);
    return () => {
      window.clearTimeout(t);
      window.clearTimeout(close);
    };
  }, []);

  const text =
    events[0].reasonCode === 'TIME' || events[0].reasonCode === 'CATCHUP'
      ? '已按约定释放'
      : '结果已确认。这段等待，可以放下了';

  return (
    <div className={`overlay ${reduceMotion ? 'calm' : ''}`} onClick={onDone}>
      <div className={`jar-wrap ${breaking ? 'break' : ''}`}>
        <span className="jar-body">🏺</span>
        {[0, 1, 2, 3, 4, 5].map((i) => (
          <span
            key={i}
            className="shard"
            style={{ '--tx': `${Math.cos((i / 6) * Math.PI * 2) * 70}px`, '--ty': `${Math.sin((i / 6) * Math.PI * 2) * 54 - 30}px`, '--rot': `${(i % 2 === 0 ? 1 : -1) * 160}deg` } as CSSProperties}
          />
        ))}
      </div>
      <p className="overlay-text">{text}</p>
      {events.length > 1 && <p className="hint">合并了 {events.length} 条到期提醒</p>}
      <button className="ghost skip" onClick={onDone}>
        跳过
      </button>
    </div>
  );
}

// ---------- 首页 ----------

function Home({
  todos,
  onCapture,
  onComplete,
  onReschedule,
  onEdit,
  onCancel,
}: {
  todos: Todo[];
  onCapture: (text: string) => Promise<boolean>;
  onComplete: (t: Todo) => void;
  onReschedule: (t: Todo) => void;
  onEdit: (t: Todo) => void;
  onCancel: (t: Todo) => void;
}) {
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  return (
    <div className="home">
      <form
        className="capture"
        onSubmit={async (e) => {
          e.preventDefault();
          if (!text.trim() || sending) return;
          setSending(true);
          // 先落本地草稿，成功才清空输入（失败不丢字）
          const ok = await onCapture(text.trim());
          setSending(false);
          if (ok) setText('');
        }}
      >
        <textarea
          value={text}
          placeholder="写下一句话"
          rows={2}
          onChange={(e) => setText(e.target.value)}
        />
        <button type="submit" disabled={!text.trim() || sending}>
          {sending ? '保存中…' : '放进来'}
        </button>
      </form>

      {todos.length === 0 ? (
        <p className="empty">现在没有需要做的事</p>
      ) : (
        <ul className="queue">
          {todos.map((t) => (
            <li key={t.id} className="queue-item">
              <button
                className="check"
                aria-label={`完成：${t.title}`}
                onClick={() => onComplete(t)}
              />
              <span className="title">{t.title}</span>
              <span className="ops">
                <button className="ghost sm" onClick={() => onEdit(t)}>
                  改
                </button>
                <button className="ghost sm" onClick={() => onReschedule(t)}>
                  休眠
                </button>
                <button className="ghost sm" onClick={() => onCancel(t)}>
                  取消
                </button>
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// ---------- 设置：休眠管理 / 封存规则管理 / 隐私 ----------

function Settings({
  dormant,
  jars,
  drafts,
  reduceMotion,
  setReduceMotion,
  onChanged,
  onWoken,
  onRelease,
  onToast,
  onOpenDraft,
}: {
  dormant: Todo[];
  jars: SealedJar[];
  drafts: CaptureDraft[];
  reduceMotion: boolean;
  setReduceMotion: (v: boolean) => void;
  onChanged: () => void;
  onWoken: (titles: string[]) => void;
  onRelease: (jar: SealedJar) => void;
  onToast: (text: string) => void;
  onOpenDraft: (d: CaptureDraft) => void;
}) {
  const [editing, setEditing] = useState<string | null>(null);
  const [confirmClear, setConfirmClear] = useState(0);

  async function jarOp(fn: () => Promise<unknown>, msg: string) {
    await fn();
    onToast(msg);
    onChanged();
  }

  return (
    <div className="settings">
      <h2>休眠任务</h2>
      {dormant.length === 0 ? (
        <p className="hint">没有休眠中的事项</p>
      ) : (
        <ul className="mgmt-list">
          {dormant.map((t) => (
            <li key={t.id}>
              <span className="title">{t.title}</span>
              <span className="hint">{t.wakeAt !== null ? `${t.wakeEstimated ? '预计 ' : ''}${fmtDT(t.wakeAt)} 浮出` : '未设时间'}</span>
              <span className="ops">
                <button
                  className="ghost sm"
                  onClick={async () => {
                    const r = await store.activateTodo(t.id);
                    if (r === 'active') {
                      onChanged();
                      onWoken([t.title]);
                    }
                  }}
                >
                  现在做
                </button>
                <button
                  className="ghost sm"
                  onClick={async () => {
                    const v = window.prompt('浮出时间（清空并确定 = 不设时间）', t.wakeAt !== null ? toInputValue(t.wakeAt) : '');
                    if (v === null) return;
                    if (v.trim() === '') {
                      await store.rescheduleTodo(t.id, null);
                    } else {
                      const ts = fromInputValue(v);
                      if (ts === null) {
                        onToast('时间格式不对，未修改');
                        return;
                      }
                      await store.rescheduleTodo(t.id, ts);
                    }
                    onChanged();
                  }}
                >
                  改时间
                </button>
                <button
                  className="ghost sm"
                  onClick={async () => {
                    await store.cancelTodo(t.id);
                    onChanged();
                  }}
                >
                  取消
                </button>
              </span>
            </li>
          ))}
        </ul>
      )}

      <h2>封存规则</h2>
      {jars.length === 0 ? (
        <p className="hint">没有进行中的封存</p>
      ) : (
        <ul className="mgmt-list">
          {jars.map((j) => (
            <li key={j.id}>
              <span className="title">已封存：{j.summary}</span>
              {editing === j.id ? (
                <span className="ops">
                  <input
                    type="datetime-local"
                    onChange={(e) => {
                      const ts = fromInputValue(e.target.value);
                      if (ts !== null) {
                        jarOp(() => store.updateJar(j.id, { releaseType: 'TIME', dueAt: ts, summary: `按时间 ${fmtDT(ts)} 释放` }), '条件已更新');
                      }
                      setEditing(null);
                    }}
                  />
                  <button className="ghost sm" onClick={() => setEditing(null)}>
                    收起
                  </button>
                </span>
              ) : (
                <span className="ops">
                  <button className="ghost sm" onClick={() => setEditing(j.id)}>
                    改条件
                  </button>
                  <button className="ghost sm" onClick={() => onRelease(j)}>
                    释放
                  </button>
                  <button
                    className="ghost sm"
                    onClick={() => {
                      if (window.confirm('删除这条封存？正文一并删除，不可恢复。')) {
                        jarOp(() => store.deleteJar(j.id), '已删除');
                      }
                    }}
                  >
                    删除
                  </button>
                </span>
              )}
            </li>
          ))}
        </ul>
      )}

      {drafts.length > 0 && (
        <>
          <h2>未放置的记录</h2>
          <ul className="mgmt-list">
            {drafts.map((d) => (
              <li key={d.id}>
                <span className="ops">
                  <button className="ghost sm" onClick={() => onOpenDraft(d)}>
                    继续放置
                  </button>
                  <button
                    className="ghost sm"
                    onClick={async () => {
                      if (window.confirm('删除这条未放置的记录？不可恢复。')) {
                        await store.deleteDraft(d.id);
                        onChanged();
                      }
                    }}
                  >
                    删除
                  </button>
                </span>
              </li>
            ))}
          </ul>
        </>
      )}

      <h2>偏好与隐私</h2>
      <label className="switch-row">
        <input type="checkbox" checked={reduceMotion} onChange={(e) => setReduceMotion(e.target.checked)} />
        <span>减少动态效果（释放改为淡出）</span>
      </label>
      <button
        className="danger"
        onClick={async () => {
          if (confirmClear === 0) {
            setConfirmClear(1);
            onToast('再点一次确认清空，全部本地资料将被删除');
            window.setTimeout(() => setConfirmClear(0), 5000);
            return;
          }
          await store.clearAll();
          setConfirmClear(0);
          onToast('已清空');
          onChanged();
        }}
      >
        {confirmClear === 0 ? '清空本地资料' : '确认清空？'}
      </button>
      <p className="hint">数据只存在本机浏览器；卸载应用或清除站点数据后无法找回。</p>
    </div>
  );
}

// ---------- 根组件 ----------

interface CommitOutcome {
  result: { jarIds: string[]; todoIds: string[]; replayed: boolean };
  sealedText: boolean;
}

export default function App() {
  const [view, setView] = useState<'home' | 'settings'>('home');
  const [active, setActive] = useState<Todo[]>([]);
  const [dormant, setDormant] = useState<Todo[]>([]);
  const [jars, setJars] = useState<SealedJar[]>([]);
  const [drafts, setDrafts] = useState<CaptureDraft[]>([]);
  const [sheet, setSheet] = useState<CaptureDraft | null>(null);
  const [overlayEvents, setOverlayEvents] = useState<ReleaseEvent[] | null>(null);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [storageError, setStorageError] = useState(false);
  const [reduceMotion, setReduceMotion] = useReduceMotion();

  const toast = useCallback((text: string, action?: Toast['action'], ttl = 4000) => {
    const t: Toast = { id: uid(), text, action, ttl };
    setToasts((prev) => [...prev, t]);
    window.setTimeout(() => setToasts((prev) => prev.filter((x) => x.id !== t.id)), ttl);
  }, []);

  const refresh = useCallback(async () => {
    const todos = await store.listTodos();
    const jarList = await store.listJars();
    setActive(store.activeTodos(todos));
    setDormant(store.dormantTodos(todos));
    setJars(store.sealedJars(jarList));
    setDrafts(await store.listDrafts());
  }, []);

  // 打开时即时处理：唤醒 + 到期补算 + 合批反馈；存储失败必须可见，不伪装成空首页
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        await store.tickWakeup();
        await store.releaseDueJars();
        const pending = await store.pendingEvents();
        if (!cancelled && pending.length > 0) setOverlayEvents(pending);
        await refresh();
        if (!cancelled) setStorageError(false);
      } catch {
        if (!cancelled) setStorageError(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [refresh]);

  async function capture(text: string): Promise<boolean> {
    try {
      const draft = await store.createDraft(text);
      setSheet(draft);
      await refresh();
      return true;
    } catch {
      toast('保存失败，内容还在输入框，请重试');
      return false;
    }
  }

  async function onCommitDone(outcome: CommitOutcome) {
    setSheet(null);
    await refresh();
    if (outcome.sealedText && outcome.result.jarIds.length > 0 && !outcome.result.replayed) {
      const jarId = outcome.result.jarIds[0];
      toast('已封存', {
        label: '撤销',
        run: async () => {
          const r = await store.undoSeal(jarId);
          if (r === 'undone') {
            toast('已撤销，内容回到输入框待放置');
            await refresh();
          } else {
            toast('已超过撤销时间');
          }
        },
      }, UNDO_WINDOW_MS + 800);
    }
  }

  const releaseAndShow = useCallback(
    async (ids: Array<{ id: string; }>, reason: 'MANUAL') => {
      const events: ReleaseEvent[] = [];
      for (const { id } of ids) {
        const r = await store.releaseJar(id, reason);
        if (r === 'released') {
          const evs = await store.pendingEvents();
          events.push(...evs.filter((e) => e.targetId === id));
        }
      }
      await refresh();
      if (events.length > 0) setOverlayEvents(events);
    },
    [refresh],
  );

  return (
    <div className="app">
      <header>
        <h1>归刻</h1>
        <button className="ghost" onClick={() => setView(view === 'home' ? 'settings' : 'home')}>
          {view === 'home' ? '设置' : '返回'}
        </button>
      </header>

      {view === 'home' ? (
        <>
          {storageError && (
            <div className="storage-error" role="alert">
              本地存储不可用，数据无法保存。
              <button
                className="ghost sm"
                onClick={() => {
                  setStorageError(false);
                  window.location.reload();
                }}
              >
                重试
              </button>
            </div>
          )}
          <Home
            todos={active}
            onCapture={capture}
            onComplete={async (t) => {
              const r = await store.completeTodo(t.id);
              if (r === 'done') {
                toast(`已完成：${t.title}`);
                await refresh();
              }
            }}
            onReschedule={async (t) => {
              const v = window.prompt('休眠到什么时候？（清空并确定 = 不设时间）', '');
              if (v === null) return;
              if (v.trim() === '') {
                await store.rescheduleTodo(t.id, null);
              } else {
                const ts = fromInputValue(v);
                if (ts === null) {
                  toast('时间格式不对，未修改');
                  return;
                }
                await store.rescheduleTodo(t.id, ts);
              }
              await refresh();
            }}
            onEdit={async (t) => {
              const v = window.prompt('修改任务', t.title);
              if (v === null || !v.trim()) return;
              await store.editTodoTitle(t.id, v.trim());
              await refresh();
            }}
            onCancel={async (t) => {
              if (!window.confirm(`取消「${t.title}」？`)) return;
              await store.cancelTodo(t.id);
              await refresh();
            }}
          />
        </>
      ) : (
        <Settings
          dormant={dormant}
          jars={jars}
          drafts={drafts}
          reduceMotion={reduceMotion}
          setReduceMotion={setReduceMotion}
          onChanged={refresh}
          onWoken={(titles) => toast(`现在可以做：${titles.join('、')}`)}
          onRelease={(j) => releaseAndShow([{ id: j.id }], 'MANUAL')}
          onToast={toast}
          onOpenDraft={(d) => setSheet(d)}
        />
      )}

      {sheet && (
        <RouteSheet draft={sheet} onDone={onCommitDone} onKeep={() => setSheet(null)} />
      )}

      {overlayEvents && (
        <ReleaseOverlay
          events={overlayEvents}
          reduceMotion={reduceMotion}
          onDone={async () => {
            const ids = overlayEvents.map((e) => e.id);
            setOverlayEvents(null);
            await store.consumeEvents(ids);
            await store.cleanupReleased(); // 最小留存：消费后删除事件与已释放罐
            await refresh();
          }}
        />
      )}

      <Toasts toasts={toasts} dismiss={(id) => setToasts((prev) => prev.filter((t) => t.id !== id))} />
    </div>
  );
}
