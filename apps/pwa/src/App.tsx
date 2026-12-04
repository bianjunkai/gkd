import { useCallback, useEffect, useRef, useState } from 'react';
import { idbDriver } from './db';
import { AppStore, UNDO_WINDOW_MS, uid, type CommitResult } from './store';
import type { CaptureDraft, JarEntry, ReleaseReason, Todo } from './types';
import { useNowTick, useReduceMotion } from './lib/hooks';
import { HomeView } from './components/HomeView';
import { SubPage } from './components/SubPage';
import { JarView } from './components/JarView';
import { DormantView } from './components/DormantView';
import { SettingsView } from './components/SettingsView';
import { ResultSheet } from './components/ResultSheet';
import { TaskSheet } from './components/TaskSheet';
import { EntrySheet } from './components/EntrySheet';
import { ReleaseCard } from './components/ReleaseCard';
import { ActionSheet, ConfirmDialog } from './components/Sheet';
import { Toasts, type ToastItem } from './components/Toasts';
import type { Candidate } from './components/editors';

const defaultStore = new AppStore(idbDriver());
const JEV_KEY_STORAGE = 'gkd-openrouter-key';
const JEV_ENABLED_STORAGE = 'gkd-jev-enabled';
function readJevSetting(name: string): string {
  try { return localStorage.getItem(name) ?? ''; } catch { return ''; }
}
function saveJevSetting(name: string, value: string): boolean {
  try {
    if (value) localStorage.setItem(name, value);
    else localStorage.removeItem(name);
    return true;
  } catch {
    return false;
  }
}

// 放下时交还的原文只在内存里留到揭示卡显示为止，不进事件、日志或存储。
const revealTexts = new Map<string, string>();

type View = 'home' | 'jar' | 'dormant' | 'settings';

type Overlay =
  | { type: 'result'; draft: CaptureDraft }
  | { type: 'task'; task: Todo; mode: 'edit' | 'sleep' }
  | { type: 'taskMenu'; task: Todo }
  | { type: 'nav' }
  | { type: 'entry'; entry: JarEntry }
  | { type: 'confirm'; title: string; message: string; confirmLabel: string; run: () => Promise<void> | void };

interface RevealState {
  texts: string[];
  reason: ReleaseReason | null;
  /** 揭示卡关闭时要消费的反馈事件 */
  eventIds: string[];
  undo: (() => Promise<void>) | null;
  undoUntil: number | null;
}

export default function App({ store = defaultStore }: { store?: AppStore }) {
  const now = useNowTick(30_000);
  const [todos, setTodos] = useState<Todo[]>([]);
  const [jars, setJars] = useState<JarEntry[]>([]);
  const [drafts, setDrafts] = useState<CaptureDraft[]>([]);
  const [ready, setReady] = useState(false);
  const [view, setView] = useState<View>('home');
  const [overlay, setOverlay] = useState<Overlay | null>(null);
  const [reveal, setReveal] = useState<RevealState | null>(null);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [storageError, setStorageError] = useState(false);
  const [jevEnabled, setJevEnabledState] = useState(() => readJevSetting(JEV_ENABLED_STORAGE) === '1');
  const [jevKey, setJevKeyState] = useState(() => readJevSetting(JEV_KEY_STORAGE));
  const [jevEnabledStorageError, setJevEnabledStorageError] = useState(false);
  const [jevKeyStorageError, setJevKeyStorageError] = useState(false);
  const setJevEnabled = (value: boolean) => {
    setJevEnabledState(value);
    setJevEnabledStorageError(!saveJevSetting(JEV_ENABLED_STORAGE, value ? '1' : ''));
  };
  const setJevKey = (value: string) => {
    setJevKeyState(value);
    setJevKeyStorageError(!saveJevSetting(JEV_KEY_STORAGE, value));
  };
  const [reduceMotion, setReduceMotion] = useReduceMotion();
  const appRef = useRef<HTMLDivElement>(null);

  const toast = useCallback(
    (text: string, action?: ToastItem['action'], ttl = 4000, tone: ToastItem['tone'] = 'info') => {
      setToasts((prev) => [...prev.slice(-2), { id: uid(), text, action, ttl, tone }]);
    },
    [],
  );
  const dismissToast = useCallback((id: string) => setToasts((prev) => prev.filter((t) => t.id !== id)), []);
  const closeOverlay = useCallback(() => setOverlay(null), []);

  const refresh = useCallback(async () => {
    const [t, j, d] = await Promise.all([store.listTodos(), store.listJars(), store.listDrafts()]);
    setTodos(t);
    setJars(j);
    setDrafts(d);
  }, [store]);

  // 打开时即时处理：唤醒、补做关闭期间错过撤销窗的放下、恢复未看完的揭示。
  // 存储失败必须可见，不伪装成空首页。
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        await store.tickWakeup();
        const revealed = await store.finalizeReleases();
        for (const r of revealed) revealTexts.set(r.id, r.text);
        const pending = await store.pendingEvents();
        await refresh();
        if (cancelled) return;
        setReady(true);
        setStorageError(false);
        if (revealed.length > 0 || pending.length > 0) {
          const texts = pending.map((e) => {
            const text = revealTexts.get(e.targetId) ?? '';
            revealTexts.delete(e.targetId);
            return text;
          }).filter(Boolean);
          setReveal({ texts, reason: pending[0]?.reasonCode ?? null, eventIds: pending.map((e) => e.id), undo: null, undoUntil: null });
        }
      } catch {
        if (!cancelled) {
          setStorageError(true);
          setReady(true);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [store, refresh]);

  // 定时与回到前台时再看一眼唤醒条件
  useEffect(() => {
    if (!ready) return;
    let cancelled = false;
    (async () => {
      try {
        const woken = await store.tickWakeup();
        if (cancelled) return;
        if (woken.length > 0) toast(`有 ${woken.length} 件事回到了现在能做`);
        await refresh();
      } catch {
        /* 存储异常在启动与写操作处报告 */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [now, ready, store, refresh, toast]);

  // 弹层打开时背景不可交互、不可聚焦；减少动态效果同时作用于弹层与提示条
  const modalOpen = overlay !== null || reveal !== null;
  useEffect(() => {
    if (appRef.current) appRef.current.inert = modalOpen;
  }, [modalOpen]);
  // 转到新的弹层或揭示卡时收掉旧提示：它说的已经是上一件事，留着会压住内容或与卡上的「撤销」混淆
  useEffect(() => {
    if (modalOpen) setToasts([]);
  }, [modalOpen]);
  useEffect(() => {
    document.documentElement.classList.toggle('reduce-motion', reduceMotion);
  }, [reduceMotion]);

  const capture = useCallback(
    async (text: string): Promise<boolean> => {
      try {
        const draft = await store.createDraft(text);
        await refresh();
        setOverlay({ type: 'result', draft });
        return true;
      } catch {
        toast('保存失败，内容还在输入框，请重试', undefined, 4000, 'error');
        return false;
      }
    },
    [store, refresh, toast],
  );

  const undoSeal = useCallback(
    async (jarIds: string[]) => {
      const r = await store.undoSeal(jarIds);
      if (r === 'undone') {
        toast('已撤销，内容回到没放好的记录');
        await refresh();
      } else if (r === 'window_passed') {
        toast('已超过撤销时间');
      }
    },
    [store, refresh, toast],
  );

  const onResultCommitted = useCallback(
    async (result: CommitResult, sealedCount: number) => {
      setOverlay(null);
      await refresh();
      if (result.activatedKeys.length > 0) toast('唤醒时间早于 48 小时，已放进现在能做');
      if (result.jarIds.length > 0 && !result.replayed) {
        toast(
          `已封存 ${sealedCount} 条心事`,
          { label: '撤销', run: () => void undoSeal(result.jarIds) },
          UNDO_WINDOW_MS + 800,
        );
      } else if (result.todoIds.length > 0) {
        toast('已放入');
      }
    },
    [refresh, toast, undoSeal],
  );

  const onResultKept = useCallback(() => {
    setOverlay(null);
    toast('已存为草稿，可以在设置的「没放好的记录」里继续整理');
  }, [toast]);

  /** 撤销窗结束后把「任务完成触发的放下」正式提交；页面关掉则下次打开补做。 */
  const finalizeQuietly = useCallback(async () => {
    try {
      const revealed = await store.finalizeReleases();
      if (revealed.length === 0) return;
      const pending = await store.pendingEvents();
      await store.consumeEvents(pending.map((e) => e.id));
      await store.cleanupReleased();
      await refresh();
    } catch {
      /* 下次打开补做 */
    }
  }, [store, refresh]);

  const completeTask = useCallback(
    async (t: Todo) => {
      try {
        const r = await store.completeTodo(t.id);
        if (r.status !== 'done') return;
        await refresh();
        const undoUntil = Date.now() + UNDO_WINDOW_MS;
        const undo = async () => {
          if (Date.now() > undoUntil) {
            toast('已超过撤销时间');
            return;
          }
          const u = await store.reopenTodo(t.id);
          if (u === 'reopened') {
            setReveal(null);
            toast(`已恢复「${t.title}」`);
            await refresh();
          }
        };
        if (r.revealed.length > 0) {
          // 关联的心事当场揭示一次；撤销窗内正文仍在，撤销可完整恢复
          setReveal({
            texts: r.revealed.map((x) => x.text),
            reason: 'TASK_DONE',
            eventIds: [],
            undo,
            undoUntil,
          });
        } else {
          toast(`已完成「${t.title}」`, { label: '撤销', run: () => void undo() }, UNDO_WINDOW_MS + 800);
        }
        window.setTimeout(() => void finalizeQuietly(), UNDO_WINDOW_MS + 300);
      } catch {
        toast('没能完成，请重试', undefined, 4000, 'error');
      }
    },
    [store, refresh, toast, finalizeQuietly],
  );

  const onRevealDone = useCallback(async () => {
    const ids = reveal?.eventIds ?? [];
    setReveal(null);
    try {
      if (ids.length > 0) await store.consumeEvents(ids);
      await store.cleanupReleased();
      await refresh();
    } catch {
      /* 未消费的事件下次打开会再提示 */
    }
  }, [reveal, store, refresh]);

  const putDown = useCallback(
    async (entries: JarEntry[]) => {
      if (entries.length === 0) return;
      const reason: ReleaseReason = entries[0].releaseType === 'TIME' ? 'TIME' : 'MANUAL';
      try {
        const timeIds = entries.filter((e) => e.releaseType === 'TIME').map((e) => e.id);
        const noneIds = entries.filter((e) => e.releaseType === 'NONE').map((e) => e.id);
        const a = timeIds.length > 0 ? await store.releaseJars(timeIds, 'TIME') : { released: [], skipped: 0 };
        const b = noneIds.length > 0 ? await store.releaseJars(noneIds, 'MANUAL') : { released: [], skipped: 0 };
        const released = [...a.released, ...b.released];
        await refresh();
        if (released.length === 0) {
          toast('现在还不能放下这条心事', undefined, 4000, 'error');
          return;
        }
        const pending = await store.pendingEvents();
        const ids = new Set(released.map((x) => x.id));
        setReveal({
          texts: released.map((x) => x.text),
          reason,
          eventIds: pending.filter((e) => ids.has(e.targetId)).map((e) => e.id),
          undo: null,
          undoUntil: null,
        });
      } catch {
        toast('没能放下，请重试', undefined, 4000, 'error');
      }
    },
    [store, refresh, toast],
  );

  const askCancel = useCallback(
    (t: Todo) => {
      const linked = jars.filter((j) => j.status === 'SEALED' && j.releaseType === 'TASK_DONE' && j.boundTaskId === t.id).length;
      const dependents = todos.filter((x) => x.status === 'DORMANT' && x.dependsOnTaskId === t.id).length;
      setOverlay({
        type: 'confirm',
        title: '取消这件事？',
        message: '取消后它不会再出现在列表里。',
        confirmLabel: '确认取消',
        run: async () => {
          await store.cancelTodo(t.id);
          await refresh();
          const parts: string[] = [];
          if (linked > 0) parts.push(`${linked} 条心事关联着它，需要重设放下条件`);
          if (dependents > 0) parts.push(`${dependents} 件事在等它，需要重新安排`);
          toast(parts.length > 0 ? `已取消。${parts.join('；')}。` : '已取消');
        },
      });
    },
    [jars, todos, store, refresh, toast],
  );

  const bindable: Candidate[] = todos
    .filter((t) => t.status === 'ACTIVE' || t.status === 'DORMANT')
    .map((t) => ({ id: t.id, title: t.title }));
  const active = store.activeTodos(todos);
  const sealed = store.sealedJars(jars);
  const unlocked = store.unlockedJars(jars, now);

  return (
    <>
      <div className="app" ref={appRef}>
        {view === 'home' && (
          <HomeView
            tasks={active}
            now={now}
            ready={ready}
            storageError={storageError}
            unlockedCount={unlocked.length}
            onRetry={() => window.location.reload()}
            onSubmit={capture}
            onComplete={(t) => void completeTask(t)}
            onTaskMenu={(task) => setOverlay({ type: 'taskMenu', task })}
            onNav={() => setOverlay({ type: 'nav' })}
            onBanner={() => setView('jar')}
          />
        )}

        {view === 'jar' && (
          <SubPage title="密封罐" onBack={() => setView('home')}>
            <JarView
              entries={sealed}
              todos={todos}
              now={now}
              onPutDown={(entry) => void putDown([entry])}
              onPutDownAll={(entries) => void putDown(entries)}
              onManage={(entry) => setOverlay({ type: 'entry', entry })}
            />
          </SubPage>
        )}

        {view === 'dormant' && (
          <SubPage title="休眠任务" onBack={() => setView('home')}>
            <DormantView
              tasks={store.dormantTodos(todos)}
              todos={todos}
              now={now}
              onSelect={(task) => setOverlay({ type: 'task', task, mode: 'sleep' })}
            />
          </SubPage>
        )}

        {view === 'settings' && (
          <SubPage title="设置" onBack={() => setView('home')}>
            <SettingsView
              jevEnabled={jevEnabled}
              setJevEnabled={setJevEnabled}
              jevEnabledStorageError={jevEnabledStorageError}
              jevKey={jevKey}
              setJevKey={setJevKey}
              jevKeyStorageError={jevKeyStorageError}
              drafts={drafts}
              now={now}
              reduceMotion={reduceMotion}
              setReduceMotion={setReduceMotion}
              onOpenDraft={(d) => setOverlay({ type: 'result', draft: d })}
              onDeleteDraft={(d) =>
                setOverlay({
                  type: 'confirm',
                  title: '删除这条记录？',
                  message: '删除后无法找回。',
                  confirmLabel: '删除',
                  run: async () => {
                    await store.deleteDraft(d.id);
                    await refresh();
                    toast('已删除');
                  },
                })
              }
              onClearAll={async () => {
                await store.clearAll();
                await refresh();
                toast('已清空');
              }}
            />
          </SubPage>
        )}
      </div>

      {overlay?.type === 'result' && (
        <ResultSheet
          key={overlay.draft.id}
          jevEnabled={jevEnabled}
          jevKey={jevKey}
          draft={overlay.draft}
          existing={bindable}
          now={now}
          store={store}
          onClose={closeOverlay}
          onCommitted={onResultCommitted}
          onKept={onResultKept}
        />
      )}

      {overlay?.type === 'task' && (
        <TaskSheet
          task={overlay.task}
          mode={overlay.mode}
          todos={todos}
          now={now}
          store={store}
          onClose={closeOverlay}
          onSaved={async (message) => {
            setOverlay(null);
            await refresh();
            toast(message);
          }}
          onCancel={() => askCancel(overlay.task)}
        />
      )}

      {overlay?.type === 'taskMenu' && (
        <ActionSheet
          title={overlay.task.title}
          onClose={closeOverlay}
          actions={[
            { label: '修改', onSelect: () => setOverlay({ type: 'task', task: overlay.task, mode: 'edit' }) },
            { label: '晚点做', onSelect: () => setOverlay({ type: 'task', task: overlay.task, mode: 'sleep' }) },
            { label: '取消这件事', danger: true, onSelect: () => askCancel(overlay.task) },
          ]}
        />
      )}

      {overlay?.type === 'nav' && (
        <ActionSheet
          title="更多"
          onClose={closeOverlay}
          actions={[
            { label: '密封罐', onSelect: () => setView('jar') },
            { label: '休眠任务', onSelect: () => setView('dormant') },
            { label: '设置', onSelect: () => setView('settings') },
          ]}
        />
      )}

      {overlay?.type === 'entry' && (
        <EntrySheet
          entry={overlay.entry}
          todos={todos}
          now={now}
          store={store}
          onClose={closeOverlay}
          onSaved={async (message) => {
            setOverlay(null);
            await refresh();
            toast(message);
          }}
          onDelete={(entry) =>
            setOverlay({
              type: 'confirm',
              title: '删除这条心事？',
              message: '直接删除，不显示内容，也无法找回。',
              confirmLabel: '删除',
              run: async () => {
                await store.deleteJar(entry.id);
                await refresh();
                toast('已删除');
              },
            })
          }
        />
      )}

      {overlay?.type === 'confirm' && (
        <ConfirmDialog
          title={overlay.title}
          message={overlay.message}
          confirmLabel={overlay.confirmLabel}
          danger
          onCancel={closeOverlay}
          onConfirm={() => void overlay.run()}
        />
      )}

      {reveal && (
        <ReleaseCard
          texts={reveal.texts}
          reason={reveal.reason}
          undoUntil={reveal.undoUntil}
          onUndo={async () => {
            if (reveal.undo) await reveal.undo();
          }}
          onDone={() => void onRevealDone()}
        />
      )}

      <Toasts toasts={toasts} onDismiss={dismissToast} />
    </>
  );
}
