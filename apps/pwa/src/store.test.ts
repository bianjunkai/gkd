import { describe, expect, it } from 'vitest';
import { memoryDriver } from './db';
import { ACTIVE_DEADLINE_MS, AppStore, UNDO_WINDOW_MS } from './store';
import type { JarEntry, Todo } from './types';

// 以下样例全部为虚构合成文本（与 PRD 示例同源），禁止替换为真实用户输入。
const T0 = 1_000_000_000_000;
const HOUR = 3600_000;

function makeStore(now: () => number = () => T0) {
  return new AppStore(memoryDriver(), now);
}

async function seedLink(s: AppStore) {
  // 一件当下的事 + 一条随它放下的心事
  const d = await s.createDraft('周五查投标结果，我担心这次没中');
  const r = await s.commit(d.id, {
    todos: [{ key: 't', title: '查投标结果', later: false }],
    jars: [{ text: '担心这次没中', releaseType: 'TASK_DONE', boundTaskKey: 't' }],
  });
  return { taskId: r.todoIds[0], jarId: r.jarIds[0] };
}

describe('commit（确认与落盘）', () => {
  it('创建多个任务与心事，心事按任务 ID 绑定，删除原始草稿副本', async () => {
    const s = makeStore();
    const d = await s.createDraft('周五查投标结果，我担心这次没中');
    const r = await s.commit(d.id, {
      todos: [{ key: 't1', title: '查投标结果', later: true, wakeAt: T0 + 72 * HOUR, wakeEstimated: true }],
      jars: [
        { text: '担心这次没中', releaseType: 'TASK_DONE', boundTaskKey: 't1' },
        { text: '怕答辩被问倒', releaseType: 'NONE' },
      ],
    });
    expect(r.replayed).toBe(false);
    const todos = await s.listTodos();
    expect(todos[0].status).toBe('DORMANT');
    const jars = await s.listJars();
    expect(jars.find((j) => j.releaseType === 'TASK_DONE')!.boundTaskId).toBe(todos[0].id);
    expect(jars.find((j) => j.releaseType === 'NONE')!.boundTaskId).toBeNull();
    expect(jars.map((j) => j.no).sort((a, b) => a! - b!)).toEqual([1, 2]);
    expect(await s.listDrafts()).toHaveLength(0);
  });

  it('相同请求 ID 重放不重复创建', async () => {
    const s = makeStore();
    const d = await s.createDraft('明天交材料');
    const plan = { todos: [{ key: 'a', title: '交材料', later: false }], jars: [] };
    const r1 = await s.commit(d.id, plan);
    const r2 = await s.commit(d.id, plan);
    expect(r2.replayed).toBe(true);
    expect(r2.todoIds).toEqual(r1.todoIds);
    expect(await s.listTodos()).toHaveLength(1);
  });

  it('放行门槛：并发 commit 同请求只创建一次', async () => {
    const s = makeStore();
    const d = await s.createDraft('明天交材料');
    const plan = { todos: [{ key: 'a', title: '交材料', later: false }], jars: [] };
    const results = await Promise.all([s.commit(d.id, plan), s.commit(d.id, plan)]);
    expect(results.filter((r) => !r.replayed)).toHaveLength(1);
    expect(await s.listTodos()).toHaveLength(1);
    expect(await s.listDrafts()).toHaveLength(0);
  });

  it('现在能做 → ACTIVE 且带 48 小时截止；晚点做但无时间 → DORMANT 且不被唤醒', async () => {
    const s = makeStore();
    const d = await s.createDraft('两件事');
    await s.commit(d.id, {
      todos: [
        { key: 'a', title: '马上做', later: false },
        { key: 'b', title: '以后做但没定时间', later: true, wakeAt: null },
      ],
      jars: [],
    });
    const todos = await s.listTodos();
    const active = todos.find((t) => t.title === '马上做')!;
    expect(active.status).toBe('ACTIVE');
    expect(active.deadlineAt).toBe(T0 + ACTIVE_DEADLINE_MS);
    const later = todos.find((t) => t.title === '以后做但没定时间')!;
    expect(later.status).toBe('DORMANT');
    expect(later.wakeAt).toBeNull();
    expect(later.deadlineAt).toBeNull();
    expect(await s.tickWakeup()).toHaveLength(0);
  });

  it('48 小时内明确晚点做保持休眠，时间和估计标记不丢失', async () => {
    const s = makeStore();
    const d = await s.createDraft('周五查结果');
    const r = await s.commit(d.id, {
      todos: [{ key: 'a', title: '查结果', later: true, wakeAt: T0 + 24 * HOUR, wakeEstimated: true }],
      jars: [],
    });
    expect(r.activatedKeys).toEqual([]);
    const t = (await s.listTodos())[0];
    expect(t.status).toBe('DORMANT');
    expect(t.wakeAt).toBe(T0 + 24 * HOUR);
    expect(t.wakeEstimated).toBe(true);
    expect(t.deadlineAt).toBeNull();
  });

  it('当下任务的指定时间原样作为截止，跨 48 小时边界也不改写', async () => {
    const s = makeStore();
    const times = [T0 - 1, T0, T0 + 1, T0 + ACTIVE_DEADLINE_MS - 1, T0 + ACTIVE_DEADLINE_MS, T0 + ACTIVE_DEADLINE_MS + 1];
    const r = await s.commit('active-times', {
      todos: times.map((wakeAt, i) => ({ key: String(i), title: String(i), later: false, wakeAt })), jars: [],
    });
    expect(r.activatedKeys).toEqual([]);
    const todos = await s.listTodos();
    for (const [i, time] of times.entries()) {
      expect(todos[i]).toMatchObject({ status: 'ACTIVE', wakeAt: null, deadlineAt: time });
    }
  });

  it('休眠时间在 48 小时边界两侧均保留，到点后才唤醒', async () => {
    let now = T0;
    const s = makeStore(() => now);
    const times = [T0 + 1, T0 + ACTIVE_DEADLINE_MS - 1, T0 + ACTIVE_DEADLINE_MS, T0 + ACTIVE_DEADLINE_MS + 1];
    await s.commit('dormant-times', {
      todos: times.map((wakeAt, i) => ({ key: String(i), title: String(i), later: true, wakeAt })), jars: [],
    });
    const todos = await s.listTodos();
    for (const [i, time] of times.entries()) {
      expect(todos[i]).toMatchObject({ status: 'DORMANT', wakeAt: time, deadlineAt: null });
    }
    expect(await s.tickWakeup()).toEqual([]);
    now += 1;
    expect((await s.tickWakeup()).map((t) => t.title)).toEqual(['0']);
  });

  it('唤醒时间不早于 48 小时的保持休眠', async () => {
    const s = makeStore();
    const d = await s.createDraft('下周一整理材料');
    await s.commit(d.id, { todos: [{ key: 'a', title: '整理材料', later: true, wakeAt: T0 + 48 * HOUR }], jars: [] });
    const t = (await s.listTodos())[0];
    expect(t.status).toBe('DORMANT');
    expect(t.wakeAt).toBe(T0 + 48 * HOUR);
  });

  it('放行门槛：前置任务无效时整次提交不落盘，草稿保留', async () => {
    const s = makeStore();
    const d0 = await s.createDraft('x');
    const r0 = await s.commit(d0.id, { todos: [{ key: 'a', title: '已取消的任务', later: false }], jars: [] });
    await s.cancelTodo(r0.todoIds[0]);
    const d = await s.createDraft('y');
    await expect(
      s.commit(d.id, { todos: [{ key: 'b', title: '依赖任务', later: true, dependsOnTaskId: r0.todoIds[0] }], jars: [] }),
    ).rejects.toThrow('invalid_dependency');
    expect((await s.listTodos()).map((t) => t.title)).toEqual(['已取消的任务']);
    expect((await s.listDrafts()).map((x) => x.id)).toEqual([d.id]);
  });

  it('放行门槛：心事关联不存在或已完成的任务时整次提交不落盘', async () => {
    const s = makeStore();
    const d0 = await s.createDraft('x');
    const r0 = await s.commit(d0.id, { todos: [{ key: 'a', title: '已完成任务', later: false }], jars: [] });
    await s.completeTodo(r0.todoIds[0]);
    const d = await s.createDraft('y');
    for (const boundTaskKey of ['nope', r0.todoIds[0]]) {
      await expect(
        s.commit(d.id, { todos: [], jars: [{ text: '担心', releaseType: 'TASK_DONE', boundTaskKey }] }),
      ).rejects.toThrow('invalid_binding');
    }
    expect(await s.listJars()).toHaveLength(0);
    expect((await s.listDrafts()).map((x) => x.id)).toEqual([d.id]);
  });
});

describe('入罐短时撤销（10 秒窗口）', () => {
  it('窗口内撤销：删心事、正文回到草稿', async () => {
    const s = makeStore();
    const d = await s.createDraft('害怕投标没中');
    const r = await s.commit(d.id, { todos: [], jars: [{ text: d.text, releaseType: 'NONE' }] });
    expect(await s.undoSeal(r.jarIds)).toBe('undone');
    expect(await s.listJars()).toHaveLength(0);
    const drafts = await s.listDrafts();
    expect(drafts).toHaveLength(1);
    expect(drafts[0].text).toBe(d.text);
  });

  it('超过窗口拒绝撤销，心事保留', async () => {
    let now = T0;
    const s = makeStore(() => now);
    const d = await s.createDraft('害怕投标没中');
    const r = await s.commit(d.id, { todos: [], jars: [{ text: d.text, releaseType: 'NONE' }] });
    now += UNDO_WINDOW_MS + 1;
    expect(await s.undoSeal(r.jarIds)).toBe('window_passed');
    expect(await s.listJars()).toHaveLength(1);
  });

  it('一次封存多条时可一并撤销', async () => {
    const s = makeStore();
    const d = await s.createDraft('担心甲，也怕乙');
    const r = await s.commit(d.id, {
      todos: [],
      jars: [{ text: '担心甲', releaseType: 'NONE' }, { text: '怕乙', releaseType: 'NONE' }],
    });
    expect(await s.undoSeal(r.jarIds)).toBe('undone');
    expect(await s.listJars()).toHaveLength(0);
    expect((await s.listDrafts()).map((x) => x.text).sort()).toEqual(['怕乙', '担心甲']);
  });
});

describe('前置任务唤醒', () => {
  it('前置任务完成后唤醒依赖任务；未完成前不唤醒', async () => {
    let now = T0;
    const s = makeStore(() => now);
    const d = await s.createDraft('x');
    const r = await s.commit(d.id, {
      todos: [
        { key: 'a', title: '提交投标文件', later: false },
        { key: 'b', title: '查结果', later: true, dependsOnTaskId: 'a' },
      ],
      jars: [],
    });
    const [a, b] = r.todoIds;
    now += 72 * HOUR;
    expect(await s.tickWakeup()).toEqual([]);
    expect((await s.listTodos()).find((t) => t.id === b)!.status).toBe('DORMANT');
    await s.completeTodo(a);
    const woken = await s.tickWakeup();
    expect(woken.map((t) => t.id)).toEqual([b]);
    const tb = (await s.listTodos()).find((t) => t.id === b)!;
    expect(tb.status).toBe('ACTIVE');
    expect(tb.dependsOnTaskId).toBeNull();
    expect(tb.deadlineAt).toBe(now + ACTIVE_DEADLINE_MS);
  });

  it('放行门槛：前置任务被取消不唤醒依赖任务，条件显示失效', async () => {
    let now = T0;
    const s = makeStore(() => now);
    const d = await s.createDraft('x');
    const r = await s.commit(d.id, {
      todos: [
        { key: 'a', title: '提交投标文件', later: false },
        { key: 'b', title: '查结果', later: true, dependsOnTaskId: 'a' },
      ],
      jars: [],
    });
    await s.cancelTodo(r.todoIds[0]);
    now += 72 * HOUR;
    expect(await s.tickWakeup()).toEqual([]);
    const todos = await s.listTodos();
    const tb = todos.find((t) => t.id === r.todoIds[1])!;
    expect(tb.status).toBe('DORMANT');
    expect(s.dependencyInvalid(tb, todos)).toBe(true);
  });

  it('到点唤醒：生成 48 小时截止的当下任务卡，未到期不动', async () => {
    let now = T0;
    const s = makeStore(() => now);
    const d = await s.createDraft('两件事');
    await s.commit(d.id, {
      todos: [
        { key: 'a', title: '已到期', later: true, wakeAt: T0 + 48 * HOUR + 1000 },
        { key: 'b', title: '未到期', later: true, wakeAt: T0 + 100 * HOUR },
      ],
      jars: [],
    });
    now = T0 + 48 * HOUR + 2000;
    const woken = await s.tickWakeup();
    expect(woken.map((t) => t.title)).toEqual(['已到期']);
    const todos = await s.listTodos();
    const ta = todos.find((t) => t.title === '已到期')!;
    expect(ta.status).toBe('ACTIVE');
    expect(ta.deadlineAt).toBe(now + ACTIVE_DEADLINE_MS);
    expect(todos.find((t) => t.title === '未到期')!.status).toBe('DORMANT');
  });

  it('取消是终态：唤醒不会复活，完成/再取消/激活被拒绝', async () => {
    let now = T0;
    const s = makeStore(() => now);
    const d = await s.createDraft('x');
    const r = await s.commit(d.id, { todos: [{ key: 'a', title: '任务', later: true, wakeAt: T0 + 72 * HOUR }], jars: [] });
    const id = r.todoIds[0];
    expect(await s.cancelTodo(id)).toBe('cancelled');
    now += 100 * HOUR;
    await s.tickWakeup();
    expect((await s.listTodos())[0].status).toBe('CANCELLED');
    expect(await s.cancelTodo(id)).toBe('not_found');
    expect(await s.completeTodo(id)).toEqual({ status: 'not_found', revealed: [] });
    expect(await s.activateTodo(id)).toBe('not_found');
  });

  it('完成仅限 ACTIVE（DORMANT 需先唤醒）；重新休眠后再激活可完成', async () => {
    const s = makeStore();
    const d = await s.createDraft('x');
    const r = await s.commit(d.id, { todos: [{ key: 'a', title: '任务', later: false }], jars: [] });
    const id = r.todoIds[0];
    expect(await s.rescheduleTodo(id, { wakeAt: T0 + 72 * HOUR })).toBe('dormant');
    expect((await s.completeTodo(id)).status).toBe('not_found');
    expect((await s.listTodos())[0].status).toBe('DORMANT');
    expect(await s.activateTodo(id)).toBe('active');
    expect((await s.completeTodo(id)).status).toBe('done');
    const t = (await s.listTodos())[0];
    expect(t.status).toBe('DONE');
    expect(t.completedAt).not.toBeNull();
  });

  it('重新安排：48 小时内仍可休眠；前置无效则不改', async () => {
    const s = makeStore();
    const d = await s.createDraft('x');
    const r = await s.commit(d.id, { todos: [{ key: 'a', title: '任务', later: true, wakeAt: T0 + 72 * HOUR }], jars: [] });
    const id = r.todoIds[0];
    expect(await s.rescheduleTodo(id, { wakeAt: T0 + 12 * HOUR, wakeEstimated: true })).toBe('dormant');
    expect((await s.listTodos())[0]).toMatchObject({ status: 'DORMANT', wakeAt: T0 + 12 * HOUR, wakeEstimated: true, deadlineAt: null });
    expect(await s.rescheduleTodo(id, { dependsOnTaskId: 'nope' })).toBe('invalid_dependency');
    expect(await s.rescheduleTodo(id, { dependsOnTaskId: id })).toBe('invalid_dependency');
    expect((await s.listTodos())[0]).toMatchObject({ status: 'DORMANT', wakeAt: T0 + 12 * HOUR, wakeEstimated: true });
  });
});

describe('任务完成触发的放下', () => {
  it('完成关联任务：心事进入待放下并返回原文，撤销窗内正文保留', async () => {
    const s = makeStore();
    const { taskId, jarId } = await seedLink(s);
    const out = await s.completeTodo(taskId);
    expect(out.status).toBe('done');
    expect(out.revealed).toEqual([{ id: jarId, text: '担心这次没中' }]);
    const e = (await s.listJars())[0];
    expect(e.status).toBe('RELEASING');
    expect(e.text).toBe('担心这次没中');
    expect(await s.pendingEvents()).toHaveLength(0);
  });

  it('撤销窗内撤销完成：任务恢复为当前，心事回到封存', async () => {
    const s = makeStore();
    const { taskId, jarId } = await seedLink(s);
    await s.completeTodo(taskId);
    expect(await s.reopenTodo(taskId)).toBe('reopened');
    const t = (await s.listTodos())[0];
    expect(t.status).toBe('ACTIVE');
    expect(t.completedAt).toBeNull();
    const e = (await s.listJars()).find((j) => j.id === jarId)!;
    expect(e.status).toBe('SEALED');
    expect(e.text).toBe('担心这次没中');
    expect(e.pendingSince).toBeNull();
  });

  it('撤销窗结束后正式提交：清正文、登记事件；重复补做不产生第二个事件', async () => {
    let now = T0;
    const s = makeStore(() => now);
    const { taskId, jarId } = await seedLink(s);
    await s.completeTodo(taskId);
    now += UNDO_WINDOW_MS - 1;
    expect(await s.finalizeReleases()).toEqual([]);
    now += 2;
    expect(await s.finalizeReleases()).toEqual([{ id: jarId, text: '担心这次没中' }]);
    const e = (await s.listJars())[0];
    expect(e.status).toBe('RELEASED');
    expect(e.text).toBeNull();
    const pending = await s.pendingEvents();
    expect(pending).toHaveLength(1);
    expect(pending[0].reasonCode).toBe('TASK_DONE');
    expect(await s.finalizeReleases()).toEqual([]);
    expect(await s.pendingEvents()).toHaveLength(1);
  });

  it('放行门槛：完成无关任务不放下心事；重新休眠关联任务不放下', async () => {
    const s = makeStore();
    const { taskId, jarId } = await seedLink(s);
    const d = await s.createDraft('另一件事');
    const r = await s.commit(d.id, { todos: [{ key: 'o', title: '无关任务', later: false }], jars: [] });
    expect((await s.completeTodo(r.todoIds[0])).revealed).toEqual([]);
    expect((await s.listJars()).find((j) => j.id === jarId)!.status).toBe('SEALED');
    await s.rescheduleTodo(taskId, { wakeAt: T0 + 72 * HOUR });
    expect((await s.listJars()).find((j) => j.id === jarId)!.status).toBe('SEALED');
    expect(await s.pendingEvents()).toHaveLength(0);
  });

  it('取消关联任务：心事保持封存、条件失效、不可手动放下', async () => {
    const s = makeStore();
    const { taskId, jarId } = await seedLink(s);
    await s.cancelTodo(taskId);
    const todos = await s.listTodos();
    const e = (await s.listJars()).find((j) => j.id === jarId)!;
    expect(e.status).toBe('SEALED');
    expect(e.text).toBe('担心这次没中');
    expect(s.jarCondition(e, todos)).toBe('invalid');
    expect(await s.releaseJars([jarId], 'MANUAL')).toEqual({ released: [], skipped: 1 });
    expect(await s.releaseJars([jarId], 'TIME')).toEqual({ released: [], skipped: 1 });
  });

  it('改条件：可改绑到另一件进行中的事，不能绑到已取消的事', async () => {
    const s = makeStore();
    const { taskId, jarId } = await seedLink(s);
    const d = await s.createDraft('另一件事');
    const r = await s.commit(d.id, { todos: [{ key: 'o', title: '另一件事', later: false }], jars: [] });
    await s.cancelTodo(taskId);
    expect(await s.updateJar(jarId, { releaseType: 'TASK_DONE', boundTaskId: r.todoIds[0] })).toBe('updated');
    await s.completeTodo(r.todoIds[0]);
    expect((await s.listJars())[0].status).toBe('RELEASING');
  });
});

describe('按时间与不设期限的心事', () => {
  function seedTime(s: AppStore) {
    return s.commit('req-time', {
      todos: [],
      jars: [{ text: '怕答辩被问倒', releaseType: 'TIME', dueAt: T0 + 1000 }],
    });
  }

  it('按时间的心事到期只是可放下，不会自动释放', async () => {
    let now = T0;
    const s = makeStore(() => now);
    const r = await seedTime(s);
    now += 2000;
    const jars = await s.listJars();
    expect(jars[0].status).toBe('SEALED');
    expect(jars[0].text).toBe('怕答辩被问倒');
    expect(s.jarCondition(jars[0], [], now)).toBe('ready');
    expect((await s.unlockedJars(jars, now)).map((j) => j.id)).toEqual(r.jarIds);
    expect(await s.pendingEvents()).toHaveLength(0);
  });

  it('放行门槛：到期前不能放下；到期后放下清正文并登记事件，重复不产生第二个事件', async () => {
    let now = T0;
    const s = makeStore(() => now);
    const r = await seedTime(s);
    expect(await s.releaseJars(r.jarIds, 'TIME')).toEqual({ released: [], skipped: 1 });
    now += 2000;
    expect(await s.releaseJars(r.jarIds, 'TIME')).toEqual({
      released: [{ id: r.jarIds[0], text: '怕答辩被问倒' }],
      skipped: 0,
    });
    expect((await s.listJars())[0].text).toBeNull();
    const pending = await s.pendingEvents();
    expect(pending).toHaveLength(1);
    expect(pending[0].reasonCode).toBe('TIME');
    expect(await s.releaseJars(r.jarIds, 'TIME')).toEqual({ released: [], skipped: 1 });
    expect(await s.pendingEvents()).toHaveLength(1);
  });

  it('不设期限的心事随时可手动放下', async () => {
    const s = makeStore();
    const r = await s.commit('req-none', { todos: [], jars: [{ text: '怕答辩被问倒', releaseType: 'NONE' }] });
    const out = await s.releaseJars(r.jarIds, 'MANUAL');
    expect(out.released.map((x) => x.text)).toEqual(['怕答辩被问倒']);
    expect((await s.pendingEvents())[0].reasonCode).toBe('MANUAL');
  });

  it('放行门槛：已放下的心事不能再改条件或恢复正文', async () => {
    const s = makeStore();
    const r = await s.commit('req-none', { todos: [], jars: [{ text: '怕答辩被问倒', releaseType: 'NONE' }] });
    await s.releaseJars(r.jarIds, 'MANUAL');
    expect(await s.updateJar(r.jarIds[0], { releaseType: 'TIME', dueAt: 9_999_999_999_999 })).toBe('already');
    const e = (await s.listJars())[0];
    expect(e.status).toBe('RELEASED');
    expect(e.text).toBeNull();
    expect(await s.deleteJar(r.jarIds[0])).toBe('not_found');
  });

  it('改条件：延期后不再可放下', async () => {
    const s = makeStore();
    const r = await seedTime(s);
    expect(s.jarCondition((await s.listJars())[0], [], T0 + 2000)).toBe('ready');
    await s.updateJar(r.jarIds[0], { releaseType: 'TIME', dueAt: T0 + 5000 });
    expect(s.jarCondition((await s.listJars())[0], [], T0 + 2000)).toBe('waiting');
  });

  it('主动删除心事：直接删除，不留下事件', async () => {
    const s = makeStore();
    const r = await s.commit('req-none', { todos: [], jars: [{ text: '怕答辩被问倒', releaseType: 'NONE' }] });
    expect(await s.deleteJar(r.jarIds[0])).toBe('deleted');
    expect(await s.listJars()).toHaveLength(0);
    expect(await s.pendingEvents()).toHaveLength(0);
  });
});

describe('隐私与留存', () => {
  it('放行门槛：事件不含正文；消费后最小留存清理', async () => {
    const s = makeStore();
    const r = await s.commit('req-x', { todos: [], jars: [{ text: '害怕投标没中的秘密正文', releaseType: 'NONE' }] });
    await s.releaseJars(r.jarIds, 'MANUAL');
    const pending = await s.pendingEvents();
    // 事件只含元数据，无任何正文字段
    for (const e of pending) {
      expect(JSON.stringify(e)).not.toContain('秘密正文');
    }
    await s.consumeEvents(pending.map((e) => e.id));
    const removed = await s.cleanupReleased();
    expect(removed).toBe(2); // 1 条已放下心事 + 1 个已消费事件
    expect(await s.pendingEvents()).toHaveLength(0);
    expect(await s.listJars()).toHaveLength(0);
  });

  it('放行门槛：待放下的心事在撤销窗内不被清理', async () => {
    const s = makeStore();
    const { taskId } = await seedLink(s);
    await s.completeTodo(taskId);
    expect(await s.cleanupReleased()).toBe(0);
    expect((await s.listJars())[0].status).toBe('RELEASING');
  });

  it('旧结构记录（无新字段）可正常读取与流转', async () => {
    // 模拟切片 A 写入的记录：没有 deadlineAt / pendingSince / no
    const driver = memoryDriver();
    const s = new AppStore(driver, () => T0);
    await driver.put('todos', {
      id: 'old-todo', title: '旧任务', status: 'ACTIVE', wakeAt: null, wakeEstimated: false,
      dependsOnTaskId: null, completedAt: null, revision: 1, createdAt: T0 - 1000,
    } as Todo);
    await driver.put('jars', {
      id: 'old-jar', draftId: 'x', text: '旧心事', summary: '不设期限', releaseType: 'NONE', dueAt: null,
      boundTaskId: null, status: 'SEALED', revision: 1, sealedAt: T0 - 1000, releasedAt: null, releaseReason: null,
    } as JarEntry);
    const todos = await s.listTodos();
    const jars = await s.listJars();
    expect(todos[0].deadlineAt).toBeUndefined();
    expect(s.jarCondition(jars[0], todos)).toBe('ready');
    expect((await s.releaseJars(['old-jar'], 'MANUAL')).released.map((x) => x.text)).toEqual(['旧心事']);
    expect((await s.completeTodo('old-todo')).status).toBe('done');
  });

  it('清空后所有 store 为空', async () => {
    const s = makeStore();
    const d = await s.createDraft('隐私内容');
    await s.commit(d.id, {
      todos: [{ key: 'a', title: '任务', later: false }],
      jars: [{ text: d.text, releaseType: 'NONE' }],
    });
    await s.releaseJars((await s.listJars()).map((j) => j.id), 'MANUAL');
    await s.clearAll();
    expect(await s.listTodos()).toHaveLength(0);
    expect(await s.listJars()).toHaveLength(0);
    expect(await s.pendingEvents()).toHaveLength(0);
    expect(await s.listDrafts()).toHaveLength(0);
  });
});
