import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import App from './App';
import { memoryDriver } from './db';
import { AppStore } from './store';

// 以下样例全部为虚构合成文本（与 PRD 示例同源），禁止替换为真实用户输入。

function makeStore(now: number = Date.now()) {
  return new AppStore(memoryDriver(), () => now);
}

async function typeAndSubmit(text: string) {
  const input = await screen.findByLabelText('记一件事，或此刻的感受');
  fireEvent.change(input, { target: { value: text } });
  fireEvent.click(screen.getByRole('button', { name: '放进来' }));
  return screen.findByRole('dialog', { name: '整理结果' });
}

async function seedLinked(store: AppStore) {
  // 一件当下的事 + 一条随它放下的心事
  const d = await store.createDraft('x');
  const r = await store.commit(d.id, {
    todos: [{ key: 't', title: '查投标结果', later: false }],
    jars: [{ text: '担心这次没中', releaseType: 'TASK_DONE', boundTaskKey: 't' }],
  });
  return r;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('首页', () => {
  it('首次打开：空状态，没有通知入口，也没有底部导航', async () => {
    render(<App store={makeStore()} />);
    expect(await screen.findByText('现在没有需要做的事')).toBeTruthy();
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(screen.queryByRole('button', { name: /通知|提醒|铃/ })).toBeNull();
    expect(screen.queryByRole('navigation')).toBeNull();
    expect(screen.queryByText(/密封罐|休眠任务/)).toBeNull();
  });

  it('录入入口是常驻的输入框，首页只列出现在能做的事', async () => {
    const store = makeStore();
    const d = await store.createDraft('x');
    await store.commit(d.id, {
      todos: [
        { key: 'a', title: '回一封重要的邮件', later: false },
        { key: 'b', title: '两周后做的事', later: true, wakeAt: Date.now() + 14 * 24 * 3600_000 },
      ],
      jars: [{ text: '怕答辩被问倒', releaseType: 'NONE' }],
    });
    render(<App store={store} />);
    expect(await screen.findByText('回一封重要的邮件')).toBeTruthy();
    expect(screen.queryByText('两周后做的事')).toBeNull();
    expect(screen.queryByText('怕答辩被问倒')).toBeNull();
    expect(screen.getByLabelText('记一件事，或此刻的感受')).toBeTruthy();
  });
});

describe('整理结果', () => {
  it('场景 1：只有现在能做的事，确认后进入首页任务列表', async () => {
    render(<App store={makeStore()} />);
    const dialog = await typeAndSubmit('给小王发消息确认会议时间。');
    expect(within(dialog).getByRole('heading', { name: '现在能做' })).toBeTruthy();
    expect(within(dialog).getByText('给小王发消息确认会议时间。')).toBeTruthy();
    // 结果项本身就是提案：没有复选框
    expect(within(dialog).queryByRole('checkbox')).toBeNull();
    fireEvent.click(within(dialog).getByRole('button', { name: '确认' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.getByText('给小王发消息确认会议时间。')).toBeTruthy();
  });

  it('场景 3：只有担忧；放下条件待选择时不能直接确认，由用户来选', async () => {
    const store = makeStore();
    render(<App store={store} />);
    const dialog = await typeAndSubmit('我很担心这次结果不好。');
    expect(within(dialog).getByText('担心这次结果不好')).toBeTruthy();
    expect(within(dialog).getByText('放下条件待选择')).toBeTruthy();
    expect(within(dialog).queryByRole('heading', { name: '现在能做' })).toBeNull();

    fireEvent.click(within(dialog).getByRole('button', { name: '确认' }));
    expect(screen.getByRole('dialog', { name: '整理结果' })).toBeTruthy();
    expect(within(dialog).getByText('还有 1 处需要你确认')).toBeTruthy();

    fireEvent.click(within(dialog).getByRole('radio', { name: '暂不设置' }));
    fireEvent.click(within(dialog).getByRole('button', { name: '确认' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(await screen.findByText('已封存 1 条心事')).toBeTruthy();
    // 封存后担忧原文不出现在首页
    expect(screen.queryByText('担心这次结果不好')).toBeNull();
    const jars = await store.listJars();
    expect(jars[0].releaseType).toBe('NONE');
  });

  it('确认前编辑担忧内容，以改后的内容封存', async () => {
    const store = makeStore();
    render(<App store={store} />);
    const dialog = await typeAndSubmit('我很担心这次结果不好。');
    fireEvent.click(within(dialog).getByRole('button', { name: '编辑：担心这次结果不好' }));
    fireEvent.change(within(dialog).getByLabelText('担忧的内容'), { target: { value: '担心答辩环节' } });
    fireEvent.click(within(dialog).getByRole('radio', { name: '暂不设置' }));
    fireEvent.click(within(dialog).getByRole('button', { name: '确认' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect((await store.listJars())[0].text).toBe('担心答辩环节');
  });

  it('场景 4：同一句话有待办和担忧；移除待办后心事要重新选条件', async () => {
    render(<App store={makeStore()} />);
    const dialog = await typeAndSubmit('周五查投标结果，我担心这次没中。');
    const later = within(dialog).getByRole('heading', { name: '晚点做' });
    expect(later).toBeTruthy();
    expect(within(dialog).getByText('周五查投标结果')).toBeTruthy();
    expect(within(dialog).getByText('唤醒时间待选')).toBeTruthy();
    expect(within(dialog).getByText('担心这次没中')).toBeTruthy();
    expect(within(dialog).getByText('放下条件待选择')).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: '编辑：担心这次没中' }));
    fireEvent.click(within(dialog).getByRole('radio', { name: '关联任务' }));
    fireEvent.click(within(dialog).getByRole('radio', { name: '周五查投标结果' }));

    fireEvent.click(within(dialog).getByRole('button', { name: '移除：周五查投标结果' }));
    expect(within(dialog).queryByText('周五查投标结果')).toBeNull();
    expect(within(dialog).getByText('放下条件待选择')).toBeTruthy();
    expect(within(dialog).getByText('关联的事已移除，请重新选择放下条件')).toBeTruthy();
  });

  it('场景 5：判断不了时留待确认，可以保存草稿且不创建任何东西', async () => {
    const store = makeStore();
    render(<App store={store} />);
    const dialog = await typeAndSubmit('这件事要等他们回复，我一直很烦。');
    // 拿不准的项单独成组，不混在确定的分组里
    expect(within(dialog).getByRole('group', { name: '待确认' })).toBeTruthy();
    expect(within(dialog).getByText(/待确认：这句像是在等别人回应/)).toBeTruthy();
    expect(within(dialog).queryByRole('heading', { name: '晚点做' })).toBeNull();
    expect(within(dialog).queryByText(/预计/)).toBeNull();

    fireEvent.click(within(dialog).getByRole('button', { name: '保存草稿' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(await screen.findByText(/已存为草稿/)).toBeTruthy();
    expect(await store.listTodos()).toHaveLength(0);
    expect(await store.listJars()).toHaveLength(0);
    expect((await store.listDrafts())[0].text).toBe('这件事要等他们回复，我一直很烦。');
  });

  it('确认失败时面板不关并给出提示，草稿保留', async () => {
    const store = makeStore();
    vi.spyOn(store, 'commit').mockRejectedValue(new Error('boom'));
    render(<App store={store} />);
    const dialog = await typeAndSubmit('给小王发消息确认会议时间。');
    fireEvent.click(within(dialog).getByRole('button', { name: '确认' }));
    expect((await within(dialog).findByRole('alert')).textContent).toContain('没能保存');
    expect(screen.getByRole('dialog', { name: '整理结果' })).toBeTruthy();
    expect(await store.listDrafts()).toHaveLength(1);
  });

  it('保存草稿失败时输入内容不丢', async () => {
    const store = makeStore();
    vi.spyOn(store, 'createDraft').mockRejectedValue(new Error('boom'));
    render(<App store={store} />);
    const input = await screen.findByLabelText('记一件事，或此刻的感受');
    fireEvent.change(input, { target: { value: '给小王发消息确认会议时间' } });
    fireEvent.click(screen.getByRole('button', { name: '放进来' }));
    expect((await screen.findByRole('alert')).textContent).toContain('保存失败，内容还在输入框');
    expect((input as HTMLTextAreaElement).value).toBe('给小王发消息确认会议时间');
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('任务', () => {
  it('完成后提示可撤销，全程不用浏览器弹窗', async () => {
    const confirmSpy = vi.spyOn(window, 'confirm');
    const promptSpy = vi.spyOn(window, 'prompt');
    const store = makeStore();
    render(<App store={store} />);
    const dialog = await typeAndSubmit('给小王发消息确认会议时间。');
    fireEvent.click(within(dialog).getByRole('button', { name: '确认' }));
    const done = await screen.findByRole('button', { name: '完成：给小王发消息确认会议时间。' });
    fireEvent.click(done);
    await waitFor(() => expect(screen.queryByRole('button', { name: '完成：给小王发消息确认会议时间。' })).toBeNull());
    expect(screen.getByText('已完成「给小王发消息确认会议时间。」')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '撤销' }));
    expect(await screen.findByRole('button', { name: '完成：给小王发消息确认会议时间。' })).toBeTruthy();
    expect(confirmSpy).not.toHaveBeenCalled();
    expect(promptSpy).not.toHaveBeenCalled();
  });

  it('完成关联的事：不回显心事原文，撤销后两者都恢复', async () => {
    const store = makeStore();
    await seedLinked(store);
    render(<App store={store} />);
    fireEvent.click(await screen.findByRole('button', { name: '完成：查投标结果' }));
    const reveal = await screen.findByRole('dialog', { name: '已放下' });
    expect(within(reveal).queryByText('担心这次没中')).toBeNull();
    fireEvent.click(within(reveal).getByRole('button', { name: '撤销' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(await screen.findByRole('button', { name: '完成：查投标结果' })).toBeTruthy();
    const jars = await store.listJars();
    expect(jars[0].status).toBe('SEALED');
    expect(jars[0].text).toBe('担心这次没中');
  });

  it('取消任务走应用内确认；被它关联的心事保持封存并提示重设', async () => {
    const confirmSpy = vi.spyOn(window, 'confirm');
    const store = makeStore();
    await seedLinked(store);
    render(<App store={store} />);
    fireEvent.click(await screen.findByRole('button', { name: '更多操作：查投标结果' }));
    const menu = await screen.findByRole('dialog', { name: '查投标结果' });
    fireEvent.click(within(menu).getByRole('button', { name: '取消这件事' }));
    const confirm = await screen.findByRole('alertdialog', { name: '取消这件事？' });
    fireEvent.click(within(confirm).getByRole('button', { name: '确认取消' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.getByText(/已取消。1 条心事关联着它/)).toBeTruthy();
    expect(confirmSpy).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: '更多：密封罐、休眠任务与设置' }));
    fireEvent.click(within(await screen.findByRole('dialog', { name: '更多' })).getByRole('button', { name: '密封罐' }));
    expect(await screen.findByText('心事 #01')).toBeTruthy();
    expect(screen.getByText('关联的任务已取消，需要重设放下条件')).toBeTruthy();
    expect(screen.queryByRole('button', { name: '放下' })).toBeNull();
    // 取消不等于完成：心事没有放下，原文也没有出现在界面上
    expect(screen.queryByText('担心这次没中')).toBeNull();
    expect((await store.listJars())[0].status).toBe('SEALED');
  });

  it('改成晚点做：早于 48 小时仍保留晚点做', async () => {
    const store = makeStore();
    render(<App store={store} />);
    const dialog = await typeAndSubmit('给小王发消息确认会议时间。');
    fireEvent.click(within(dialog).getByRole('button', { name: '确认' }));
    fireEvent.click(await screen.findByRole('button', { name: '更多操作：给小王发消息确认会议时间。' }));
    const menu = await screen.findByRole('dialog', { name: '给小王发消息确认会议时间。' });
    fireEvent.click(within(menu).getByRole('button', { name: '晚点做' }));
    const sheet = await screen.findByRole('dialog', { name: '晚点做' });
    fireEvent.change(within(sheet).getByLabelText('什么时候回到现在能做'), {
      target: { value: toLocalInput(Date.now() + 3600_000) },
    });
    expect(within(sheet).getByText('按所选时间唤醒；不会因时间早于 48 小时而改变去向')).toBeTruthy();
    fireEvent.click(within(sheet).getByRole('button', { name: '保存' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(await screen.findByText('已安排晚点做')).toBeTruthy();
    const t = (await store.listTodos())[0];
    expect(t.status).toBe('DORMANT');
    expect(t.wakeAt).not.toBeNull();
  });
});

describe('密封罐与放下', () => {
  it('到期的心事由用户放下，释放反馈不回显原文', async () => {
    const now = Date.now();
    const store = makeStore(now);
    await store.commit('req-time', {
      todos: [],
      jars: [{ text: '怕答辩被问倒', releaseType: 'TIME', dueAt: now - 1000 }],
    });
    render(<App store={store} />);
    const banner = await screen.findByRole('button', { name: /有 1 条心事到了约定时间，可以放下了/ });
    // 到期只是解锁：没有自动放下，也没有泄露内容
    expect((await store.listJars())[0].status).toBe('SEALED');
    expect(screen.queryByText('怕答辩被问倒')).toBeNull();

    fireEvent.click(banner);
    expect(await screen.findByRole('heading', { level: 1, name: '密封罐' })).toBeTruthy();
    expect(screen.getByText('心事 #01')).toBeTruthy();
    expect(screen.queryByText('怕答辩被问倒')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '放下' }));
    const reveal = await screen.findByRole('dialog', { name: '已放下' });
    expect(within(reveal).queryByText('怕答辩被问倒')).toBeNull();
    expect(within(reveal).getByText('已按约定放下')).toBeTruthy();
    fireEvent.click(within(reveal).getByRole('button', { name: '好' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.queryByText('怕答辩被问倒')).toBeNull();
    expect(await store.listJars()).toHaveLength(0);
  });

  it('入罐后短时内可以撤销，内容回到没放好的记录', async () => {
    const store = makeStore();
    render(<App store={store} />);
    const dialog = await typeAndSubmit('我很担心这次结果不好。');
    fireEvent.click(within(dialog).getByRole('button', { name: '编辑：担心这次结果不好' }));
    fireEvent.click(within(dialog).getByRole('radio', { name: '暂不设置' }));
    fireEvent.click(within(dialog).getByRole('button', { name: '确认' }));
    fireEvent.click(await screen.findByRole('button', { name: '撤销' }));
    expect(await screen.findByText(/已撤销，内容回到没放好的记录/)).toBeTruthy();
    expect(await store.listJars()).toHaveLength(0);
    expect((await store.listDrafts())[0].text).toBe('担心这次结果不好');
  });
});

describe('入口与焦点', () => {
  it('从「更多」能到达密封罐、休眠任务和设置，并能返回首页', async () => {
    render(<App store={makeStore()} />);
    fireEvent.click(await screen.findByRole('button', { name: '更多：密封罐、休眠任务与设置' }));
    const menu = await screen.findByRole('dialog', { name: '更多' });
    fireEvent.click(within(menu).getByRole('button', { name: '休眠任务' }));
    expect(await screen.findByRole('heading', { level: 1, name: '休眠任务' })).toBeTruthy();
    expect(screen.getByText('没有休眠中的事项')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '返回首页' }));
    expect(await screen.findByRole('heading', { level: 1, name: '归刻' })).toBeTruthy();
  });

  it('弹层打开后 Escape 关闭，焦点回到触发的按钮', async () => {
    render(<App store={makeStore()} />);
    const more = await screen.findByRole('button', { name: '更多：密封罐、休眠任务与设置' });
    fireEvent.click(more);
    const menu = await screen.findByRole('dialog', { name: '更多' });
    expect(menu.contains(document.activeElement)).toBe(true);
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(document.activeElement).toBe(more);
  });
});

function toLocalInput(ts: number): string {
  const d = new Date(ts);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}
