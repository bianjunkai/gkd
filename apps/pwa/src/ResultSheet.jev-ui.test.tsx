import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { StrictMode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ResultSheet } from './components/ResultSheet';
import { judgeWithJev, suggestAssociationWithJev } from './jev';
import { AppStore } from './store';
import { memoryDriver } from './db';

vi.mock('./jev', () => ({ judgeWithJev: vi.fn(), suggestAssociationWithJev: vi.fn() }));
const judge = vi.mocked(judgeWithJev);
const associate = vi.mocked(suggestAssociationWithJev);
const draft = { id: 'one', text: '给小王发消息确认会议时间。', status: 'DRAFT' as const, createdAt: 1 };
const common = { draft, existing: [], now: Date.now(), store: new AppStore(memoryDriver()), onClose: vi.fn(), onCommitted: vi.fn(async () => {}), onKept: vi.fn() };

beforeEach(() => { judge.mockReset(); associate.mockReset(); });

describe('Jev 自动判断', () => {
  it('关闭时即使保存了密钥也走本地；启用但缺少密钥时提示降级', async () => {
    const { rerender } = render(<ResultSheet {...common} jevEnabled={false} jevKey="test-key" />);
    expect(screen.getByRole('status').textContent).toBe('这次在本机整理。');
    expect(judge).not.toHaveBeenCalled();
    rerender(<ResultSheet {...common} jevEnabled jevKey="" />);
    expect(await screen.findByText('还没填 OpenRouter 密钥，这次在本机整理。')).toBeTruthy();
    expect(judge).not.toHaveBeenCalled();
  });

  it('自动判断一次，时钟刷新不重发，用户确认前不提交', async () => {
    judge.mockResolvedValue({ action: 'yes', worry: 'no', within48Hours: 'yes' });
    const sheet = (now: number) => <StrictMode><ResultSheet {...common} now={now} jevEnabled jevKey="test-key" /></StrictMode>;
    const { rerender } = render(sheet(common.now));
    expect(screen.getByRole('status').textContent).toBe('正在帮你整理…');
    expect(screen.getByRole<HTMLButtonElement>('button', { name: '确认' }).disabled).toBe(true);
    expect(screen.queryByRole('button', { name: /发送此条/ })).toBeNull();
    await waitFor(() => expect(screen.getByRole<HTMLButtonElement>('button', { name: '确认' }).disabled).toBe(false));
    rerender(sheet(common.now + 30_000));
    expect(judge).toHaveBeenCalledTimes(1);
    expect(judge).toHaveBeenCalledWith(draft.text, 'test-key', expect.any(AbortSignal), undefined, new Date(common.now));
    expect(within(screen.getByRole('group', { name: '现在能做' })).getByText(draft.text)).toBeTruthy();
    expect(screen.queryByRole('status')).toBeNull();
    expect(screen.queryByText(/Jev 判断|担忧 否|放进当前列表/)).toBeNull();
    expect(common.onCommitted).not.toHaveBeenCalled();
  });

  it('全不确定时提示降级并保留可确认的本地提案', async () => {
    judge.mockResolvedValue({ action: 'uncertain', worry: 'uncertain', within48Hours: 'uncertain' });
    render(<ResultSheet {...common} jevEnabled jevKey="test-key" />);
    expect(await screen.findByText('云端没给出结果，先在本机整理。')).toBeTruthy();
    expect(screen.getByText(draft.text)).toBeTruthy();
    expect(screen.queryByText('待你确认')).toBeNull();
    expect(screen.getByRole<HTMLButtonElement>('button', { name: '确认' }).disabled).toBe(false);
  });

  it('关闭时中止请求并忽略迟到结果', async () => {
    let resolve!: (v: { action: 'yes'; worry: 'no'; within48Hours: 'yes' }) => void;
    judge.mockImplementation(() => new Promise((r) => { resolve = r; }));
    const { unmount } = render(<ResultSheet {...common} jevEnabled jevKey="test-key" />);
    await waitFor(() => expect(judge).toHaveBeenCalledTimes(1));
    const signal = judge.mock.calls[0][2]!;
    unmount();
    expect(signal.aborted).toBe(true);
    await act(async () => resolve({ action: 'yes', worry: 'no', within48Hours: 'yes' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('请求期间的编辑不会被迟到判断覆盖', async () => {
    let resolve!: (v: { action: 'yes'; worry: 'no'; within48Hours: 'no' }) => void;
    judge.mockImplementation(() => new Promise(r => { resolve = r; }));
    render(<ResultSheet {...common} jevEnabled jevKey="test-key" />);
    await waitFor(() => expect(judge).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole('button', { name: `编辑：${draft.text}` }));
    fireEvent.change(screen.getByLabelText('要做的事'), { target: { value: '手动编辑' } });
    await act(async () => resolve({ action: 'yes', worry: 'no', within48Hours: 'no' }));
    expect(screen.getByText('保留了你刚才的编辑。')).toBeTruthy();
    expect((screen.getByLabelText('要做的事') as HTMLTextAreaElement).value).toBe('手动编辑');
  });

  it('不确定的去向必须先人工确认才可保存', async () => {
    judge.mockResolvedValue({ action: 'yes', worry: 'no', within48Hours: 'uncertain' });
    const commit = vi.spyOn(common.store, 'commit');
    render(<ResultSheet {...common} jevEnabled jevKey="test-key" />);
    await screen.findByText(/未来 48 小时是否该做/);
    fireEvent.click(screen.getByRole('button', { name: '确认' }));
    expect(commit).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: '确认此项' })).toBeTruthy();
    commit.mockRestore();
  });

  it('关联建议需主动发送并再次确认采用', async () => {
    judge.mockResolvedValue({ action: 'no', worry: 'yes', within48Hours: 'uncertain' });
    associate.mockResolvedValue('existing-id');
    const worryDraft = { ...draft, text: '担心本轮投标没中' };
    render(<ResultSheet {...common} draft={worryDraft} existing={[{ id: 'existing-id', title: '查本轮投标结果' }]} jevEnabled jevKey="test-key" />);
    await waitFor(() => expect(screen.queryByText('正在帮你整理…')).toBeNull());
    fireEvent.click(screen.getByRole('button', { name: '编辑：担心本轮投标没中' }));
    fireEvent.click(screen.getByRole('radio', { name: '关联任务' }));
    expect(associate).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '发送并获取关联建议' }));
    expect(await screen.findByText(/建议：/)).toBeTruthy();
    expect((screen.getByRole('radio', { name: '查本轮投标结果' }) as HTMLInputElement).checked).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: '采用此关联' }));
    expect((screen.getByRole('radio', { name: '查本轮投标结果' }) as HTMLInputElement).checked).toBe(true);
    expect(common.onCommitted).not.toHaveBeenCalled();
  });

  it('无主语的会议判断为48小时内时保持原文及原始时间节点', async () => {
    const now = new Date(2026, 11, 4, 10, 0).getTime();
    const store = new AppStore(memoryDriver(), () => now);
    const tomorrow = { ...draft, id: 'tomorrow', text: '明天晚上八点到医院开会', createdAt: now };
    judge.mockResolvedValue({ action: 'yes', worry: 'no', within48Hours: 'yes' });
    render(<ResultSheet {...common} draft={tomorrow} now={now} store={store} jevEnabled jevKey="test-key" />);
    const currentGroup = await screen.findByRole('group', { name: '现在能做' });
    expect(within(currentGroup).getByText('明天 20:00')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '确认' }));
    await waitFor(async () => expect(await store.listTodos()).toHaveLength(1));
    const task = (await store.listTodos())[0];
    expect(task.title).toBe(tomorrow.text);
    expect(task.status).toBe('ACTIVE');
    expect(task.deadlineAt).toBe(new Date(2026, 11, 5, 20, 0).getTime());
  });
});
