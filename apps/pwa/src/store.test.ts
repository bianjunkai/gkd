import { describe, expect, it } from 'vitest';
import { AppStore, UNDO_WINDOW_MS } from './store';
import { memoryDriver } from './db';

function makeStore(now = () => 1_000_000_000_000) {
  return new AppStore(memoryDriver(), now);
}

describe('commit（确认与落盘）', () => {
  it('创建 Todo 与罐，删除原始草稿副本', async () => {
    const s = makeStore();
    const d = await s.createDraft('投标结果周五才出，一想到可能没中我就很烦');
    const r = await s.commit(d.id, {
      todos: [{ title: '查本轮投标结果', wakeAt: 1_000_000_500_000, wakeEstimated: true }],
      jars: [{ text: d.text, summary: '按时间释放', releaseType: 'TIME', dueAt: 1_000_000_600_000 }],
    });
    expect(r.replayed).toBe(false);
    expect(r.todoIds).toHaveLength(1);
    expect(r.jarIds).toHaveLength(1);
    expect(await s.listDrafts()).toHaveLength(0);
    const todos = await s.listTodos();
    expect(todos[0].status).toBe('DORMANT');
    const jars = await s.listJars();
    expect(jars[0].text).toBe(d.text);
    expect(jars[0].status).toBe('SEALED');
  });

  it('相同请求 ID 重放不重复创建', async () => {
    const s = makeStore();
    const d = await s.createDraft('明天交材料');
    const plan = { todos: [{ title: '交材料', wakeAt: null, wakeEstimated: false }], jars: [] };
    const r1 = await s.commit(d.id, plan);
    const r2 = await s.commit(d.id, plan);
    expect(r2.replayed).toBe(true);
    expect(r2.todoIds).toEqual(r1.todoIds);
    expect(await s.listTodos()).toHaveLength(1);
  });

  it('现在能做的 Todo 直接 ACTIVE 入队', async () => {
    const s = makeStore();
    const d = await s.createDraft('给同事发消息确认反馈时间');
    const r = await s.commit(d.id, { todos: [{ title: '发消息' }], jars: [] });
    const todos = await s.listTodos();
    expect(todos[0].status).toBe('ACTIVE');
    expect(s.activeTodos(todos)).toHaveLength(1);
    expect(r.jarIds).toHaveLength(0);
  });
});

describe('入罐短时撤销（10 秒窗口）', () => {
  it('窗口内撤销：删罐、正文回到草稿', async () => {
    const s = makeStore();
    const d = await s.createDraft('害怕投标没中');
    const r = await s.commit(d.id, { todos: [], jars: [{ text: d.text, summary: '不设期限', releaseType: 'NONE' }] });
    const outcome = await s.undoSeal(r.jarIds[0]);
    expect(outcome).toBe('undone');
    expect(await s.listJars()).toHaveLength(0);
    const drafts = await s.listDrafts();
    expect(drafts).toHaveLength(1);
    expect(drafts[0].text).toBe(d.text);
  });

  it('超过窗口拒绝撤销，罐保留', async () => {
    let now = 1_000_000_000_000;
    const s = makeStore(() => now);
    const d = await s.createDraft('害怕投标没中');
    const r = await s.commit(d.id, { todos: [], jars: [{ text: d.text, summary: '', releaseType: 'NONE' }] });
    now += UNDO_WINDOW_MS + 1;
    expect(await s.undoSeal(r.jarIds[0])).toBe('window_passed');
    expect(await s.listJars()).toHaveLength(1);
  });
});

describe('释放与事件幂等', () => {
  it('释放清正文、登记事件；重复释放不产生第二个事件', async () => {
    const s = makeStore();
    const d = await s.createDraft('害怕投标没中');
    const r = await s.commit(d.id, { todos: [], jars: [{ text: d.text, summary: '', releaseType: 'NONE' }] });
    const jarId = r.jarIds[0];
    expect(await s.releaseJar(jarId, 'MANUAL')).toBe('released');
    expect(await s.releaseJar(jarId, 'MANUAL')).toBe('already');
    const jars = await s.listJars();
    expect(jars[0].status).toBe('RELEASED');
    expect(jars[0].text).toBeNull();
    const pending = await s.pendingEvents();
    expect(pending).toHaveLength(1);
    expect(pending[0].targetId).toBe(jarId);
    expect(pending[0].reasonCode).toBe('MANUAL');
  });

  it('到期 TIME 罐打开时补算释放（CATCHUP），多次进入不重复', async () => {
    let now = 1_000_000_000_000;
    const s = makeStore(() => now);
    const d = await s.createDraft('害怕投标没中');
    const r = await s.commit(d.id, {
      todos: [],
      jars: [{ text: d.text, summary: '', releaseType: 'TIME', dueAt: now + 1000 }],
    });
    now += 2000;
    expect(await s.releaseDueJars()).toEqual(['CATCHUP']);
    expect(await s.releaseDueJars()).toEqual([]);
    const pending = await s.pendingEvents();
    expect(pending).toHaveLength(1);
    expect(pending[0].reasonCode).toBe('CATCHUP');
    expect((await s.listJars())[0].text).toBeNull();
    expect(r.jarIds).toHaveLength(1);
  });

  it('消费事件幂等，消费后不再出现在待处理列表', async () => {
    const s = makeStore();
    const d = await s.createDraft('担心结果');
    const r = await s.commit(d.id, { todos: [], jars: [{ text: d.text, summary: '', releaseType: 'NONE' }] });
    await s.releaseJar(r.jarIds[0], 'MANUAL');
    const pending = await s.pendingEvents();
    await s.consumeEvents(pending.map((e) => e.id));
    await s.consumeEvents(pending.map((e) => e.id));
    expect(await s.pendingEvents()).toHaveLength(0);
  });
});

describe('Todo 状态机', () => {
  it('到点唤醒：过期的 DORMANT 转 ACTIVE，未到期不动', async () => {
    let now = 1_000_000_000_000;
    const s = makeStore(() => now);
    const d = await s.createDraft('两件事');
    await s.commit(d.id, {
      todos: [
        { title: '已到期', wakeAt: now - 100 },
        { title: '未到期', wakeAt: now + 100_000 },
      ],
      jars: [],
    });
    const woken = await s.tickWakeup();
    expect(woken.map((t) => t.title)).toEqual(['已到期']);
    const todos = await s.listTodos();
    expect(todos.find((t) => t.title === '已到期')!.status).toBe('ACTIVE');
    expect(todos.find((t) => t.title === '未到期')!.status).toBe('DORMANT');
  });

  it('取消是终态：唤醒不会复活，完成/再取消被拒绝', async () => {
    let now = 1_000_000_000_000;
    const s = makeStore(() => now);
    const d = await s.createDraft('x');
    const r = await s.commit(d.id, { todos: [{ title: '任务', wakeAt: now + 1000 }], jars: [] });
    const id = r.todoIds[0];
    expect(await s.cancelTodo(id)).toBe('cancelled');
    now += 2000;
    await s.tickWakeup();
    expect((await s.listTodos())[0].status).toBe('CANCELLED');
    expect(await s.cancelTodo(id)).toBe('not_found');
    expect(await s.completeTodo(id)).toBe('not_found');
  });

  it('完成与重新休眠', async () => {
    const s = makeStore();
    const d = await s.createDraft('x');
    const r = await s.commit(d.id, { todos: [{ title: '任务' }], jars: [] });
    const id = r.todoIds[0];
    await s.rescheduleTodo(id, 2_000_000_000_000);
    expect((await s.listTodos())[0].status).toBe('DORMANT');
    await s.completeTodo(id);
    const t = (await s.listTodos())[0];
    expect(t.status).toBe('DONE');
    expect(t.completedAt).not.toBeNull();
  });
});

describe('清空本地资料', () => {
  it('清空后所有 store 为空', async () => {
    const s = makeStore();
    const d = await s.createDraft('隐私内容');
    await s.commit(d.id, { todos: [{ title: '任务' }], jars: [{ text: d.text, summary: '', releaseType: 'NONE' }] });
    await s.releaseJar((await s.listJars())[0].id, 'MANUAL');
    await s.clearAll();
    expect(await s.listTodos()).toHaveLength(0);
    expect(await s.listJars()).toHaveLength(0);
    expect(await s.pendingEvents()).toHaveLength(0);
    expect(await s.listDrafts()).toHaveLength(0);
  });
});
