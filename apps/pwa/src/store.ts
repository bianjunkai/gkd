// 归刻·认知卸载 业务逻辑（切片 A）。
// 边界：模型不直接修改状态；释放先落状态清正文，反馈只是事后播一次。

import { memoryDriver, type Driver } from './db';
import type {
  CaptureDraft,
  CommitRecord,
  ReleaseEvent,
  ReleaseReason,
  SealedJar,
  Todo,
} from './types';

/** 缺口#3 决策：入罐短时撤销窗定为 10 秒（仅设置入口可后续调整，P0 常量）。 */
export const UNDO_WINDOW_MS = 10_000;

export function uid(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  return `id-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export interface CommitPlanTodo {
  title: string;
  /** 有时间 → 直接以 DORMANT 入库（晚点做）；无时间 → ACTIVE（现在做） */
  wakeAt?: number | null;
  wakeEstimated?: boolean;
}

export interface CommitPlanJar {
  text: string;
  summary: string;
  releaseType: 'TIME' | 'NONE';
  dueAt?: number | null;
}

export interface CommitResult {
  requestId: string;
  todoIds: string[];
  jarIds: string[];
  /** 相同请求重放时为 true，不重复创建 */
  replayed: boolean;
}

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

  // ---------- 确认与落盘（幂等） ----------

  async commit(requestId: string, plan: { todos: CommitPlanTodo[]; jars: CommitPlanJar[] }): Promise<CommitResult> {
    const existing = await this.driver.get<CommitRecord>('commits', requestId);
    if (existing) {
      return { requestId, todoIds: existing.todoIds, jarIds: existing.jarIds, replayed: true };
    }
    const n = this.now();
    return this.driver.transact(['drafts', 'todos', 'jars', 'commits'], async (tx) => {
      const todoIds: string[] = [];
      const jarIds: string[] = [];
      for (const t of plan.todos) {
        const todo: Todo = {
          id: uid(),
          title: t.title,
          status: t.wakeAt ? 'DORMANT' : 'ACTIVE',
          wakeAt: t.wakeAt ?? null,
          wakeEstimated: t.wakeEstimated ?? false,
          dependsOnTaskId: null,
          completedAt: null,
          revision: 1,
          createdAt: n,
        };
        await tx.put('todos', todo);
        todoIds.push(todo.id);
      }
      for (const j of plan.jars) {
        const jar: SealedJar = {
          id: uid(),
          draftId: requestId,
          text: j.text,
          summary: j.summary,
          releaseType: j.releaseType,
          dueAt: j.dueAt ?? null,
          boundTaskId: null,
          status: 'SEALED',
          revision: 1,
          sealedAt: n,
          releasedAt: null,
          releaseReason: null,
        };
        await tx.put('jars', jar);
        jarIds.push(jar.id);
      }
      await tx.put('commits', { id: requestId, todoIds, jarIds, at: n } satisfies CommitRecord);
      // 提交成功后删除原始混合草稿副本，只留下各对象所需数据
      await tx.delete('drafts', requestId);
      return { requestId, todoIds, jarIds, replayed: false };
    });
  }

  // ---------- 入罐短时撤销 ----------

  async undoSeal(jarId: string): Promise<'undone' | 'window_passed' | 'not_found'> {
    const jar = await this.driver.get<SealedJar>('jars', jarId);
    if (!jar || jar.status !== 'SEALED') return 'not_found';
    if (this.now() - jar.sealedAt > UNDO_WINDOW_MS) return 'window_passed';
    return this.driver.transact(['jars', 'drafts'], async (tx) => {
      const j = await tx.get<SealedJar>('jars', jarId);
      if (!j || j.status !== 'SEALED') return 'not_found';
      if (this.now() - j.sealedAt > UNDO_WINDOW_MS) return 'window_passed';
      await tx.delete('jars', jarId);
      // 从罐内正文恢复草稿（正文在撤销窗内保留，正是为这一步）
      const draft: CaptureDraft = {
        id: uid(),
        text: j.text ?? '',
        status: 'DRAFT',
        createdAt: this.now(),
      };
      await tx.put('drafts', draft);
      return 'undone';
    });
  }

  // ---------- Todo ----------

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

  /** 到点唤醒：仅处理时间条件；已知条件不全的继续等待（切片 B 接入依赖判断）。 */
  async tickWakeup(): Promise<Todo[]> {
    const todos = await this.listTodos();
    const n = this.now();
    const woken: Todo[] = [];
    for (const t of todos) {
      if (t.status === 'DORMANT' && t.wakeAt !== null && t.wakeAt <= n) {
        const updated: Todo = { ...t, status: 'ACTIVE', wakeAt: null, wakeEstimated: false, revision: t.revision + 1 };
        await this.driver.put('todos', updated);
        woken.push(updated);
      }
    }
    return woken;
  }

  async completeTodo(id: string): Promise<'done' | 'not_found'> {
    const t = await this.driver.get<Todo>('todos', id);
    if (!t || t.status === 'DONE' || t.status === 'CANCELLED') return 'not_found';
    const updated: Todo = { ...t, status: 'DONE', completedAt: this.now(), revision: t.revision + 1 };
    await this.driver.put('todos', updated);
    // 切片 B：在此触发关联罐的 TASK_DONE 结算
    return 'done';
  }

  async editTodoTitle(id: string, title: string): Promise<void> {
    const t = await this.driver.get<Todo>('todos', id);
    if (!t) return;
    await this.driver.put('todos', { ...t, title, revision: t.revision + 1 });
  }

  /** 重新休眠：wakeAt 传 null 表示休眠但不设时间。 */
  async rescheduleTodo(id: string, wakeAt: number | null, estimated = false): Promise<void> {
    const t = await this.driver.get<Todo>('todos', id);
    if (!t || t.status === 'DONE' || t.status === 'CANCELLED') return;
    await this.driver.put('todos', {
      ...t,
      status: 'DORMANT',
      wakeAt,
      wakeEstimated: estimated,
      revision: t.revision + 1,
    });
  }

  /** 取消：终态。依赖它的休眠项由休眠管理提示重新安排（切片 A 无依赖链）。 */
  async cancelTodo(id: string): Promise<'cancelled' | 'not_found'> {
    const t = await this.driver.get<Todo>('todos', id);
    if (!t || t.status === 'DONE' || t.status === 'CANCELLED') return 'not_found';
    await this.driver.put('todos', { ...t, status: 'CANCELLED', revision: t.revision + 1 });
    return 'cancelled';
  }

  // ---------- 密封罐 ----------

  async listJars(): Promise<SealedJar[]> {
    return this.driver.getAll<SealedJar>('jars');
  }

  sealedJars(jars: SealedJar[]): SealedJar[] {
    return jars
      .filter((j) => j.status === 'SEALED')
      .sort((a, b) => a.sealedAt - b.sealedAt);
  }

  async updateJar(id: string, patch: { releaseType?: 'TIME' | 'NONE'; dueAt?: number | null; summary?: string }): Promise<void> {
    const j = await this.driver.get<SealedJar>('jars', id);
    if (!j || j.status !== 'SEALED') return;
    await this.driver.put('jars', { ...j, ...patch, revision: j.revision + 1 });
  }

  /** 释放：同一端侧事务里更新罐、清正文并登记事件；重复调用幂等。 */
  async releaseJar(id: string, reasonCode: ReleaseReason): Promise<'released' | 'already' | 'not_found'> {
    const jar = await this.driver.get<SealedJar>('jars', id);
    if (!jar) return 'not_found';
    if (jar.status === 'RELEASED') return 'already';
    const n = this.now();
    return this.driver.transact(['jars', 'events'], async (tx) => {
      const j = await tx.get<SealedJar>('jars', id);
      if (!j || j.status === 'RELEASED') return 'already';
      const revision = j.revision + 1;
      const dup = await tx.getAll<ReleaseEvent>('events');
      if (dup.some((e) => e.type === 'JAR_RELEASED' && e.targetId === id && e.triggerRevision === revision)) {
        return 'already';
      }
      await tx.put('jars', {
        ...j,
        status: 'RELEASED',
        releasedAt: n,
        text: null, // 结算时清理正文
        releaseReason: reasonCode,
        revision,
      });
      await tx.put('events', {
        id: uid(),
        type: 'JAR_RELEASED',
        targetId: id,
        triggerRevision: revision,
        reasonCode,
        handleAt: n,
        consumedAt: null,
      } satisfies ReleaseEvent);
      return 'released';
    });
  }

  async deleteJar(id: string): Promise<void> {
    await this.driver.delete('jars', id);
  }

  /** 到期补算：打开时处理关闭期间到期的 TIME 罐；多次进入不产生重复事件。 */
  async releaseDueJars(): Promise<ReleaseReason[]> {
    const jars = await this.listJars();
    const n = this.now();
    const released: ReleaseReason[] = [];
    for (const j of jars) {
      if (j.status === 'SEALED' && j.releaseType === 'TIME' && j.dueAt !== null && j.dueAt <= n) {
        const r = await this.releaseJar(j.id, 'CATCHUP');
        if (r === 'released') released.push('CATCHUP');
      }
    }
    return released;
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

  // ---------- 清空本地资料 ----------

  async clearAll(): Promise<void> {
    for (const store of ['drafts', 'todos', 'jars', 'events', 'commits'] as const) {
      const all = await this.driver.getAll<{ id: string }>(store);
      for (const item of all) await this.driver.delete(store, item.id);
    }
  }
}
