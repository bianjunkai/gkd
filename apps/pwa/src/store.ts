// 归刻·认知卸载 业务逻辑。
// 边界：模型不直接修改状态；放下先落状态再给反馈，反馈与动效都不是提交条件；
// 到期只解锁放下入口，不自动提交；任务完成触发的放下有短撤销窗，窗内正文保留。
// 并发约定：所有读改写都在事务内复核最新状态，不信任事务外读到的快照。

import { memoryDriver, type Driver } from './db';
import type {
  ActiveReleaseReason,
  CaptureDraft,
  CommitRecord,
  JarEntry,
  JarReleaseType,
  ReleaseEvent,
  Todo,
} from './types';

/** 入罐撤销窗与「任务完成触发的放下」撤销窗，均为 10 秒。 */
export const UNDO_WINDOW_MS = 10_000;

/** 当下任务卡的固定截止（PRD v1.2 FR-03/04）：入队起 48 小时，不可修改。 */
export const ACTIVE_DEADLINE_MS = 48 * 3600_000;

const EVENT_TYPE = 'JAR_ENTRY_RELEASED';

export function uid(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  return `id-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/** 可被关联为前置或放下条件的任务：仍在进行中（当前或休眠）。 */
export function isBindable(status: Todo['status'] | undefined): boolean {
  return status === 'ACTIVE' || status === 'DORMANT';
}

export interface CommitPlanTodo {
  /** 提案内稳定键，供本次心事关联或前置引用 */
  key: string;
  title: string;
  /** true=晚点做；唤醒时间早于 48 小时时转为当下任务卡 */
  later: boolean;
  wakeAt?: number | null;
  wakeEstimated?: boolean;
  /** 前置任务：已有任务 ID，或本次计划内任务的 key */
  dependsOnTaskId?: string | null;
}

export interface CommitPlanJar {
  text: string;
  releaseType: JarReleaseType;
  dueAt?: number | null;
  /** 绑定任务：已有任务 ID，或本次计划内任务的 key（仅 TASK_DONE） */
  boundTaskKey?: string | null;
}

export interface CommitPlan {
  todos: CommitPlanTodo[];
  jars: CommitPlanJar[];
}

export interface CommitResult {
  requestId: string;
  todoIds: string[];
  jarIds: string[];
  /** 相同请求重放时为 true，不重复创建 */
  replayed: boolean;
  /** 因唤醒时间早于 48 小时而转为当下任务卡的任务 key */
  activatedKeys: string[];
}

/** 放下时交还给界面揭示一次的原文；只在返回值里出现，不进事件与日志。 */
export interface Revealed {
  id: string;
  text: string;
}

export type JarCondition = 'ready' | 'waiting' | 'invalid';

export class AppStore {
  constructor(
    private driver: Driver = memoryDriver(),
    private now: () => number = () => Date.now(),
  ) {}

  // ---------- 草稿 ----------

  async createDraft(text: string): Promise<CaptureDraft> {
    const draft: CaptureDraft = { id: uid(), text, status: 'DRAFT', createdAt: this.now() };
    await this.driver.put('drafts', draft);
    return draft;
  }

  async listDrafts(): Promise<CaptureDraft[]> {
    const all = await this.driver.getAll<CaptureDraft>('drafts');
    return all.sort((a, b) => a.createdAt - b.createdAt);
  }

  async deleteDraft(id: string): Promise<void> {
    await this.driver.delete('drafts', id);
  }

  // ---------- 确认与落盘（幂等：查索引、建对象、删草稿、写索引同一事务） ----------

  /**
   * 任何一项关联无效时整次提交不落盘（抛错），草稿保留待修正。
   * 晚点做且按时间唤醒的，唤醒时间早于 48 小时即转为当下任务卡（截止重置）。
   */
  async commit(requestId: string, plan: CommitPlan): Promise<CommitResult> {
    const n = this.now();
    return this.driver.transact(['drafts', 'todos', 'jars', 'commits'], async (tx) => {
      const existing = await tx.get<CommitRecord>('commits', requestId);
      if (existing) {
        return { requestId, todoIds: existing.todoIds, jarIds: existing.jarIds, replayed: true, activatedKeys: [] };
      }
      if (plan.todos.length === 0 && plan.jars.length === 0) throw new Error('empty_plan');

      const known = await tx.getAll<Todo>('todos');
      const ids = plan.todos.map(() => uid());
      const keyToId = new Map(plan.todos.map((t, i) => [t.key, ids[i]]));
      const created: Todo[] = [];
      const activatedKeys: string[] = [];

      for (const [i, t] of plan.todos.entries()) {
        const depRef = t.later ? (t.dependsOnTaskId ?? null) : null;
        const depId = depRef ? (keyToId.get(depRef) ?? depRef) : null;
        const wakeAt = t.later ? (t.wakeAt ?? null) : null;
        const asActive = !t.later || (!depId && wakeAt !== null && wakeAt < n + ACTIVE_DEADLINE_MS);
        if (t.later && asActive) activatedKeys.push(t.key);
        created.push({
          id: ids[i],
          title: t.title,
          status: asActive ? 'ACTIVE' : 'DORMANT',
          wakeAt: asActive ? null : wakeAt,
          wakeEstimated: asActive ? false : (t.wakeEstimated ?? false),
          dependsOnTaskId: asActive ? null : depId,
          completedAt: null,
          revision: 1,
          createdAt: n,
          deadlineAt: asActive ? n + ACTIVE_DEADLINE_MS : null,
        });
      }

      const findTask = (id: string) => created.find((x) => x.id === id) ?? known.find((x) => x.id === id);
      for (const todo of created) {
        if (!todo.dependsOnTaskId) continue;
        const dep = findTask(todo.dependsOnTaskId);
        if (!dep || dep.id === todo.id || !isBindable(dep.status)) throw new Error('invalid_dependency');
      }

      const jarIds: string[] = [];
      let nextNo = (await tx.getAll<JarEntry>('jars')).reduce((m, e) => Math.max(m, e.no ?? 0), 0);
      for (const j of plan.jars) {
        let boundTaskId: string | null = null;
        let dueAt: number | null = null;
        if (j.releaseType === 'TASK_DONE') {
          boundTaskId = j.boundTaskKey ? (keyToId.get(j.boundTaskKey) ?? j.boundTaskKey) : null;
          const target = boundTaskId ? findTask(boundTaskId) : undefined;
          // 没有合适任务就不绑定：不为关联伪造任务，也不指向已完成或已取消的任务
          if (!target || !isBindable(target.status)) throw new Error('invalid_binding');
        } else if (j.releaseType === 'TIME') {
          dueAt = j.dueAt ?? null;
          if (dueAt === null) throw new Error('invalid_due');
        }
        nextNo += 1;
        const entry: JarEntry = {
          id: uid(),
          draftId: requestId,
          text: j.text,
          releaseType: j.releaseType,
          dueAt,
          boundTaskId,
          status: 'SEALED',
          revision: 1,
          sealedAt: n,
          releasedAt: null,
          releaseReason: null,
          pendingSince: null,
          no: nextNo,
        };
        await tx.put('jars', entry);
        jarIds.push(entry.id);
      }

      const todoIds: string[] = [];
      for (const todo of created) {
        await tx.put('todos', todo);
        todoIds.push(todo.id);
      }
      await tx.put('commits', { id: requestId, todoIds, jarIds, at: n } satisfies CommitRecord);
      // 提交成功后删除原始混合草稿副本，只留下各对象所需数据
      await tx.delete('drafts', requestId);
      return { requestId, todoIds, jarIds, replayed: false, activatedKeys };
    });
  }

  // ---------- 入罐短时撤销 ----------

  /** 一次封存的心事一并撤销：全部仍在窗内才撤销，正文各自回到草稿。 */
  async undoSeal(jarIds: string[]): Promise<'undone' | 'window_passed' | 'not_found'> {
    if (jarIds.length === 0) return 'not_found';
    const n = this.now();
    return this.driver.transact(['jars', 'drafts'], async (tx) => {
      const entries: JarEntry[] = [];
      for (const id of jarIds) {
        const e = await tx.get<JarEntry>('jars', id);
        if (!e || e.status !== 'SEALED') return 'not_found';
        if (n - e.sealedAt > UNDO_WINDOW_MS) return 'window_passed';
        entries.push(e);
      }
      for (const e of entries) {
        await tx.delete('jars', e.id);
        // 从罐内正文恢复草稿（正文在撤销窗内保留，正是为这一步）
        const draft: CaptureDraft = { id: uid(), text: e.text ?? '', status: 'DRAFT', createdAt: n };
        await tx.put('drafts', draft);
      }
      return 'undone';
    });
  }

  // ---------- Todo（全部事务内读改写） ----------

  async listTodos(): Promise<Todo[]> {
    return this.driver.getAll<Todo>('todos');
  }

  activeTodos(todos: Todo[]): Todo[] {
    return todos
      .filter((t) => t.status === 'ACTIVE')
      .sort((a, b) => a.createdAt - b.createdAt);
  }

  dormantTodos(todos: Todo[]): Todo[] {
    return todos
      .filter((t) => t.status === 'DORMANT')
      .sort((a, b) => (a.wakeAt ?? Infinity) - (b.wakeAt ?? Infinity));
  }

  /**
   * 唤醒：有前置任务时只看前置是否明确完成（被取消不唤醒）；
   * 没有前置任务时看到点时间。唤醒后生成 48 小时截止的当下任务卡。
   */
  async tickWakeup(): Promise<Todo[]> {
    const todos = await this.listTodos();
    const woken: Todo[] = [];
    for (const t of todos) {
      if (t.status !== 'DORMANT') continue;
      const updated = await this.wakeIfReady(t.id);
      if (updated) woken.push(updated);
    }
    return woken;
  }

  /** 前置任务是否已失效（被取消或不存在）。 */
  dependencyInvalid(todo: Todo, todos: Todo[]): boolean {
    if (!todo.dependsOnTaskId) return false;
    const dep = todos.find((t) => t.id === todo.dependsOnTaskId);
    return !dep || dep.status === 'CANCELLED';
  }

  private wakeIfReady(id: string): Promise<Todo | null> {
    const n = this.now();
    return this.driver.transact(['todos'], async (tx) => {
      const cur = await tx.get<Todo>('todos', id);
      if (!cur || cur.status !== 'DORMANT') return null;
      let ready = false;
      if (cur.dependsOnTaskId) {
        const dep = await tx.get<Todo>('todos', cur.dependsOnTaskId);
        ready = dep?.status === 'DONE';
      } else {
        ready = cur.wakeAt !== null && cur.wakeAt <= n;
      }
      if (!ready) return null;
      const updated: Todo = {
        ...cur,
        status: 'ACTIVE',
        wakeAt: null,
        wakeEstimated: false,
        dependsOnTaskId: null,
        deadlineAt: n + ACTIVE_DEADLINE_MS,
        revision: cur.revision + 1,
      };
      await tx.put('todos', updated);
      return updated;
    });
  }

  /** 手动把休眠事项转为现在做；入队即有 48 小时截止。 */
  async activateTodo(id: string): Promise<'active' | 'not_found'> {
    const n = this.now();
    const updated = await this.transitionTodo(id, (cur) =>
      cur.status === 'DORMANT'
        ? { ...cur, status: 'ACTIVE', wakeAt: null, wakeEstimated: false, dependsOnTaskId: null, deadlineAt: n + ACTIVE_DEADLINE_MS }
        : null,
    );
    return updated ? 'active' : 'not_found';
  }

  /** 事务内复核的通用状态流转；apply 返回 null 表示当前状态不允许该流转。 */
  private async transitionTodo(
    id: string,
    apply: (cur: Todo) => Todo | null,
  ): Promise<Todo | null> {
    return this.driver.transact(['todos'], async (tx) => {
      const cur = await tx.get<Todo>('todos', id);
      if (!cur) return null;
      const next = apply(cur);
      if (!next) return null;
      const updated: Todo = { ...next, revision: cur.revision + 1 };
      await tx.put('todos', updated);
      return updated;
    });
  }

  /**
   * 完成：仅 ACTIVE → DONE。以该任务为放下条件的心事同事务进入待放下（RELEASING），
   * 正文保留到撤销窗结束；返回原文供界面当场揭示一次。
   */
  async completeTodo(id: string): Promise<{ status: 'done' | 'not_found'; revealed: Revealed[] }> {
    const n = this.now();
    return this.driver.transact(['todos', 'jars'], async (tx) => {
      const cur = await tx.get<Todo>('todos', id);
      if (!cur || cur.status !== 'ACTIVE') return { status: 'not_found', revealed: [] };
      await tx.put('todos', { ...cur, status: 'DONE', completedAt: n, revision: cur.revision + 1 });
      const revealed: Revealed[] = [];
      for (const e of await tx.getAll<JarEntry>('jars')) {
        if (e.status !== 'SEALED' || e.releaseType !== 'TASK_DONE' || e.boundTaskId !== id) continue;
        await tx.put('jars', { ...e, status: 'RELEASING', pendingSince: n, revision: e.revision + 1 });
        revealed.push({ id: e.id, text: e.text ?? '' });
      }
      return { status: 'done', revealed };
    });
  }

  /** 撤销完成：任务回到当前列表，待放下的心事回到封存（正文未清理，可完整恢复）。 */
  async reopenTodo(id: string): Promise<'reopened' | 'not_found'> {
    return this.driver.transact(['todos', 'jars'], async (tx) => {
      const cur = await tx.get<Todo>('todos', id);
      if (!cur || cur.status !== 'DONE') return 'not_found';
      await tx.put('todos', { ...cur, status: 'ACTIVE', completedAt: null, revision: cur.revision + 1 });
      for (const e of await tx.getAll<JarEntry>('jars')) {
        if (e.status !== 'RELEASING' || e.boundTaskId !== id) continue;
        await tx.put('jars', { ...e, status: 'SEALED', pendingSince: null, revision: e.revision + 1 });
      }
      return 'reopened';
    });
  }

  async editTodoTitle(id: string, title: string): Promise<void> {
    await this.transitionTodo(id, (cur) =>
      cur.status === 'ACTIVE' || cur.status === 'DORMANT' ? { ...cur, title } : null,
    );
  }

  /**
   * 重新安排：按时间唤醒、等前置任务、或不设条件休眠。
   * 按时间的唤醒早于 48 小时 → 转为当下任务卡（截止重置）。前置无效则不改并返回 invalid_dependency。
   */
  async rescheduleTodo(
    id: string,
    opts: { wakeAt?: number | null; wakeEstimated?: boolean; dependsOnTaskId?: string | null },
  ): Promise<'dormant' | 'active' | 'invalid_dependency' | 'not_found'> {
    const n = this.now();
    return this.driver.transact(['todos'], async (tx) => {
      const cur = await tx.get<Todo>('todos', id);
      if (!cur || (cur.status !== 'ACTIVE' && cur.status !== 'DORMANT')) return 'not_found';
      const depId = opts.dependsOnTaskId ?? null;
      if (depId) {
        const dep = depId === id ? null : await tx.get<Todo>('todos', depId);
        if (!dep || !isBindable(dep.status)) return 'invalid_dependency';
      }
      const wakeAt = opts.wakeAt ?? null;
      const asActive = !depId && wakeAt !== null && wakeAt < n + ACTIVE_DEADLINE_MS;
      await tx.put('todos', {
        ...cur,
        status: asActive ? 'ACTIVE' : 'DORMANT',
        wakeAt: asActive ? null : wakeAt,
        wakeEstimated: asActive ? false : (opts.wakeEstimated ?? false),
        dependsOnTaskId: asActive ? null : depId,
        deadlineAt: asActive ? n + ACTIVE_DEADLINE_MS : null,
        revision: cur.revision + 1,
      });
      return asActive ? 'active' : 'dormant';
    });
  }

  /** 取消：ACTIVE/DORMANT → CANCELLED（终态）。关联的心事与依赖任务保持原状，条件按失效处理。 */
  async cancelTodo(id: string): Promise<'cancelled' | 'not_found'> {
    const updated = await this.transitionTodo(id, (cur) =>
      cur.status === 'ACTIVE' || cur.status === 'DORMANT' ? { ...cur, status: 'CANCELLED' } : null,
    );
    return updated ? 'cancelled' : 'not_found';
  }

  // ---------- 密封罐（全局唯一，心事逐条存放） ----------

  async listJars(): Promise<JarEntry[]> {
    return this.driver.getAll<JarEntry>('jars');
  }

  /** 罐内有效封存的心事（不含正在放下与已放下的）。 */
  sealedJars(jars: JarEntry[]): JarEntry[] {
    return jars
      .filter((j) => j.status === 'SEALED')
      .sort((a, b) => a.sealedAt - b.sealedAt);
  }

  /** 到了约定时间、可以放下的心事。状态由时间推导，不落盘，打开时即补算。 */
  unlockedJars(jars: JarEntry[], now: number = this.now()): JarEntry[] {
    return this.sealedJars(jars).filter((j) => j.releaseType === 'TIME' && j.dueAt !== null && j.dueAt <= now);
  }

  /**
   * 放下条件的状态：ready 现在可放下；waiting 条件未满足；
   * invalid 关联任务已取消或不存在（保持封存、停用条件、不可放下）。
   */
  jarCondition(jar: JarEntry, todos: Todo[], now: number = this.now()): JarCondition {
    return jarConditionOf(jar, todos, now);
  }

  /** 修改放下条件：仅封存中的心事；绑定无效则不改。 */
  async updateJar(
    id: string,
    patch: { releaseType: JarReleaseType; dueAt?: number | null; boundTaskId?: string | null },
  ): Promise<'updated' | 'invalid' | 'already' | 'not_found'> {
    return this.driver.transact(['jars', 'todos'], async (tx) => {
      const cur = await tx.get<JarEntry>('jars', id);
      if (!cur) return 'not_found';
      if (cur.status !== 'SEALED') return 'already';
      const next = normalizeRelease(patch);
      if (next.releaseType === 'TASK_DONE') {
        const task = next.boundTaskId ? await tx.get<Todo>('todos', next.boundTaskId) : undefined;
        if (!task || !isBindable(task.status)) return 'invalid';
      } else if (next.releaseType === 'TIME' && next.dueAt === null) {
        return 'invalid';
      }
      await tx.put('jars', { ...cur, ...next, revision: cur.revision + 1 });
      return 'updated';
    });
  }

  /**
   * 手动放下，条件须已满足：不设期限的随时可放（MANUAL），按时间的须已到约定时间（TIME）。
   * 同一事务复核状态、更新心事、清正文并登记事件；返回原文供界面揭示一次。
   */
  async releaseJars(
    ids: string[],
    reason: 'TIME' | 'MANUAL',
  ): Promise<{ released: Revealed[]; skipped: number }> {
    const n = this.now();
    return this.driver.transact(['jars', 'events'], async (tx) => {
      const released: Revealed[] = [];
      let skipped = 0;
      for (const id of ids) {
        const e = await tx.get<JarEntry>('jars', id);
        const satisfied =
          !!e &&
          e.status === 'SEALED' &&
          (reason === 'MANUAL' ? e.releaseType === 'NONE' : e.releaseType === 'TIME' && e.dueAt !== null && e.dueAt <= n);
        if (!e || !satisfied) {
          skipped += 1;
          continue;
        }
        released.push({ id, text: e.text ?? '' });
        await this.putReleased(tx, e, reason, n);
      }
      return { released, skipped };
    });
  }

  /**
   * 撤销窗结束后，把「任务完成触发的放下」正式提交：清正文、登记事件。
   * 关闭期间错过的，下次打开补做；返回原文让界面补一次揭示。重复补做不产生第二个事件。
   */
  async finalizeReleases(): Promise<Revealed[]> {
    const n = this.now();
    return this.driver.transact(['jars', 'events'], async (tx) => {
      const revealed: Revealed[] = [];
      for (const e of await tx.getAll<JarEntry>('jars')) {
        if (e.status !== 'RELEASING') continue;
        if ((e.pendingSince ?? 0) + UNDO_WINDOW_MS > n) continue;
        revealed.push({ id: e.id, text: e.text ?? '' });
        await this.putReleased(tx, e, 'TASK_DONE', n);
      }
      return revealed;
    });
  }

  private async putReleased(
    tx: Driver,
    entry: JarEntry,
    reason: ActiveReleaseReason,
    n: number,
  ): Promise<void> {
    const revision = entry.revision + 1;
    const dup = (await tx.getAll<ReleaseEvent>('events')).some(
      (ev) => ev.targetId === entry.id && ev.triggerRevision === revision,
    );
    if (dup) return;
    await tx.put('jars', {
      ...entry,
      status: 'RELEASED',
      releasedAt: n,
      text: null, // 放下提交时清理正文
      releaseReason: reason,
      pendingSince: null,
      revision,
    });
    await tx.put('events', {
      id: uid(),
      type: EVENT_TYPE,
      targetId: entry.id,
      triggerRevision: revision,
      reasonCode: reason,
      handleAt: n,
      consumedAt: null,
    } satisfies ReleaseEvent);
  }

  /** 主动删除心事：直接删除、不揭示内容；仅封存中的可删。 */
  async deleteJar(id: string): Promise<'deleted' | 'not_found'> {
    return this.driver.transact(['jars'], async (tx) => {
      const cur = await tx.get<JarEntry>('jars', id);
      if (!cur || cur.status !== 'SEALED') return 'not_found';
      await tx.delete('jars', id);
      return 'deleted';
    });
  }

  // ---------- 反馈事件 ----------

  async pendingEvents(): Promise<ReleaseEvent[]> {
    const all = await this.driver.getAll<ReleaseEvent>('events');
    return all
      .filter((e) => e.consumedAt === null)
      .sort((a, b) => a.handleAt - b.handleAt);
  }

  /** 消费反馈事件：合批一次反馈后统一标记；幂等。 */
  async consumeEvents(ids: string[]): Promise<void> {
    const n = this.now();
    await this.driver.transact(['events'], async (tx) => {
      for (const id of ids) {
        const e = await tx.get<ReleaseEvent>('events', id);
        if (!e || e.consumedAt !== null) continue;
        await tx.put('events', { ...e, consumedAt: n });
      }
    });
  }

  /**
   * 最小留存清理：删除已放下的心事与已消费事件
   * （正文与匹配元数据在放下时已清理，消费后记录无保留价值，不做历史战绩）。
   */
  async cleanupReleased(): Promise<number> {
    return this.driver.transact(['jars', 'events'], async (tx) => {
      let removed = 0;
      for (const j of await tx.getAll<JarEntry>('jars')) {
        if (j.status === 'RELEASED') {
          await tx.delete('jars', j.id);
          removed += 1;
        }
      }
      for (const e of await tx.getAll<ReleaseEvent>('events')) {
        if (e.consumedAt !== null) {
          await tx.delete('events', e.id);
          removed += 1;
        }
      }
      return removed;
    });
  }

  // ---------- 清空本地资料（单事务覆盖全部 store） ----------

  async clearAll(): Promise<void> {
    await this.driver.transact(['drafts', 'todos', 'jars', 'events', 'commits'], async (tx) => {
      for (const store of ['drafts', 'todos', 'jars', 'events', 'commits'] as const) {
        for (const item of await tx.getAll<{ id: string }>(store)) {
          await tx.delete(store, item.id);
        }
      }
    });
  }
}

/** 把界面选择归一成一种放下条件：每条心事只绑定一种。 */
function normalizeRelease(patch: {
  releaseType: JarReleaseType;
  dueAt?: number | null;
  boundTaskId?: string | null;
}): Pick<JarEntry, 'releaseType' | 'dueAt' | 'boundTaskId'> {
  if (patch.releaseType === 'TIME') return { releaseType: 'TIME', dueAt: patch.dueAt ?? null, boundTaskId: null };
  if (patch.releaseType === 'TASK_DONE') return { releaseType: 'TASK_DONE', dueAt: null, boundTaskId: patch.boundTaskId ?? null };
  return { releaseType: 'NONE', dueAt: null, boundTaskId: null };
}

/** 放下条件的状态（纯函数，界面与 store 共用）。 */
export function jarConditionOf(jar: JarEntry, todos: Todo[], now: number): JarCondition {
  if (jar.status !== 'SEALED') return 'invalid';
  switch (jar.releaseType) {
    case 'NONE':
      return 'ready';
    case 'TIME':
      if (jar.dueAt === null) return 'invalid';
      return jar.dueAt <= now ? 'ready' : 'waiting';
    case 'TASK_DONE': {
      const task = todos.find((t) => t.id === jar.boundTaskId);
      if (!task || task.status === 'CANCELLED') return 'invalid';
      return 'waiting';
    }
  }
}
