import { fireEvent, render, screen, waitFor } from '@testing-library/react';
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

describe('可选 Jev 判断', () => {
  it('默认不调用；启用但没有密钥也不能发送', () => {
    const { rerender } = render(<ResultSheet {...common} jevEnabled={false} jevKey="" />);
    expect(judge).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: /发送此条/ })).toBeNull();
    rerender(<ResultSheet {...common} jevEnabled jevKey="" />);
    expect((screen.getByRole('button', { name: /发送此条/ }) as HTMLButtonElement).disabled).toBe(true);
    expect(judge).not.toHaveBeenCalled();
  });

  it('发送后应用判断但不会自动提交', async () => {
    judge.mockResolvedValue({ action: 'yes', worry: 'no', within48Hours: 'yes' });
    render(<ResultSheet {...common} jevEnabled jevKey="test-key" />);
    fireEvent.click(screen.getByRole('button', { name: /发送此条/ }));
    await screen.findByText(/Jev 判断（是/);
    expect(judge).toHaveBeenCalledWith(draft.text, 'test-key', expect.any(AbortSignal), undefined, new Date(common.now));
    expect(screen.getByText(draft.text)).toBeTruthy();
    expect(common.onCommitted).not.toHaveBeenCalled();
  });

  it('全不确定时提示可能失败并保留本地提案', async () => {
    judge.mockResolvedValue({ action: 'uncertain', worry: 'uncertain', within48Hours: 'uncertain' });
    render(<ResultSheet {...common} jevEnabled jevKey="test-key" />);
    fireEvent.click(screen.getByRole('button', { name: /发送此条/ }));
    expect(await screen.findByText(/可能是服务失败/)).toBeTruthy();
    expect(screen.getByText(draft.text)).toBeTruthy();
  });

  it('关闭时中止请求并忽略迟到结果', async () => {
    let resolve!: (v: { action: 'yes'; worry: 'no'; within48Hours: 'yes' }) => void;
    judge.mockImplementation(() => new Promise((r) => { resolve = r; }));
    const { unmount } = render(<ResultSheet {...common} jevEnabled jevKey="test-key" />);
    fireEvent.click(screen.getByRole('button', { name: /发送此条/ }));
    const signal = judge.mock.calls[0][2]!;
    unmount();
    expect(signal.aborted).toBe(true);
    resolve({ action: 'yes', worry: 'no', within48Hours: 'yes' });
    await waitFor(() => expect(screen.queryByText(/Jev 判断（是/)).toBeNull());
  });

  it('请求期间的编辑不会被迟到判断覆盖', async () => {
    let resolve!: (v: { action: 'yes'; worry: 'no'; within48Hours: 'no' }) => void;
    judge.mockImplementation(() => new Promise(r => { resolve = r; }));
    render(<ResultSheet {...common} jevEnabled jevKey="test-key" />);
    fireEvent.click(screen.getByRole('button', { name: /发送此条/ }));
    fireEvent.click(screen.getByRole('button', { name: `编辑：${draft.text}` }));
    fireEvent.change(screen.getByLabelText('要做的事'), { target: { value: '手动编辑' } });
    resolve({ action: 'yes', worry: 'no', within48Hours: 'no' });
    expect(await screen.findByText(/未覆盖你的编辑/)).toBeTruthy();
    expect((screen.getByLabelText('要做的事') as HTMLTextAreaElement).value).toBe('手动编辑');
  });

  it('不确定的去向必须先人工确认才可保存', async () => {
    judge.mockResolvedValue({ action: 'yes', worry: 'no', within48Hours: 'uncertain' });
    const commit = vi.spyOn(common.store, 'commit');
    render(<ResultSheet {...common} jevEnabled jevKey="test-key" />);
    fireEvent.click(screen.getByRole('button', { name: /发送此条/ }));
    await screen.findByText(/未来 48 小时是否该做/);
    fireEvent.click(screen.getByRole('button', { name: '确认' }));
    expect(commit).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: '确认此项' })).toBeTruthy();
    commit.mockRestore();
  });

  it('关联建议需主动发送并再次确认采用', async () => {
    associate.mockResolvedValue('existing-id');
    const worryDraft = { ...draft, text: '担心本轮投标没中' };
    render(<ResultSheet {...common} draft={worryDraft} existing={[{ id: 'existing-id', title: '查本轮投标结果' }]} jevEnabled jevKey="test-key" />);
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

  it('明天九点判断为48小时内时保持原文及原始时间节点', async () => {
    const now = new Date(2026, 11, 4, 10, 0).getTime();
    const store = new AppStore(memoryDriver(), () => now);
    const tomorrow = { ...draft, id: 'tomorrow', text: '明天上午9点给小王发会议材料', createdAt: now };
    judge.mockResolvedValue({ action: 'yes', worry: 'no', within48Hours: 'yes' });
    render(<ResultSheet {...common} draft={tomorrow} now={now} store={store} jevEnabled jevKey="test-key" />);
    fireEvent.click(screen.getByRole('button', { name: /发送此条/ }));
    await screen.findByText(/Jev 判断（是/);
    fireEvent.click(screen.getByRole('button', { name: '确认' }));
    await waitFor(async () => expect(await store.listTodos()).toHaveLength(1));
    const task = (await store.listTodos())[0];
    expect(task.title).toBe(tomorrow.text);
    expect(task.status).toBe('ACTIVE');
    expect(task.deadlineAt).toBe(new Date(2026, 11, 5, 9, 0).getTime());
  });
});
