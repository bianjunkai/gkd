import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import App from './App';
import { AppStore } from './store';
import { memoryDriver } from './db';

async function openSettings() {
  fireEvent.click(await screen.findByRole('button', { name: '更多：密封罐、休眠任务与设置' }));
  fireEvent.click(await screen.findByRole('button', { name: '设置' }));
  return screen.findByRole<HTMLInputElement>('checkbox', { name: '启用 Jev 自动判断' });
}

afterEach(() => {
  localStorage.removeItem('gkd-openrouter-key');
  localStorage.removeItem('gkd-jev-enabled');
  vi.unstubAllGlobals();
});

describe('OpenRouter 本机密钥', () => {
  it('保存到本机，重启后保留但默认不启用，清空输入即可删除', async () => {
    const view = render(<App store={new AppStore(memoryDriver())} />);
    await openSettings();
    const input = await screen.findByLabelText('你的 OpenRouter API 密钥（保存在本机）');
    fireEvent.change(input, { target: { value: 'synthetic-test-key' } });
    expect(localStorage.getItem('gkd-openrouter-key')).toBe('synthetic-test-key');
    view.unmount();
    render(<App store={new AppStore(memoryDriver())} />);
    const enabled = await openSettings();
    const restored = await screen.findByLabelText<HTMLInputElement>('你的 OpenRouter API 密钥（保存在本机）');
    expect(restored.value).toBe('synthetic-test-key');
    expect(enabled.checked).toBe(false);
    fireEvent.change(restored, { target: { value: '' } });
    expect(localStorage.getItem('gkd-openrouter-key')).toBeNull();
  });

  it('重启保留开关，提交输入自动判断，关闭后重启也保持关闭', async () => {
    const fetcher = vi.fn(async () => Response.json({ answers: {
      action: { type: 'noul', noul: 0.95 },
      worry: { type: 'noul', noul: 0.02 },
      within48Hours: { type: 'choice', choice: 'yes', probabilities: { yes: 0.95, no: 0.02, uncertain: 0.03 } },
    } }));
    vi.stubGlobal('fetch', fetcher);
    const first = render(<App store={new AppStore(memoryDriver())} />);
    const enabled = await openSettings();
    fireEvent.change(screen.getByLabelText('你的 OpenRouter API 密钥（保存在本机）'), { target: { value: 'synthetic-test-key' } });
    fireEvent.click(enabled);
    first.unmount();

    const second = render(<App store={new AppStore(memoryDriver())} />);
    expect((await openSettings()).checked).toBe(true);
    expect(fetcher).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '返回首页' }));
    const note = '明晚八点在医院开会';
    fireEvent.change(await screen.findByRole('textbox', { name: '记一件事，或此刻的感受' }), { target: { value: note } });
    fireEvent.click(screen.getByRole('button', { name: '放进来' }));
    expect(await screen.findByRole('group', { name: '现在能做' })).toBeTruthy();
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(fetcher).toHaveBeenCalledWith('https://openrouter.ai/api/v1/systemone', expect.objectContaining({ body: expect.stringContaining(note) }));

    fireEvent.click(screen.getByRole('button', { name: '保存草稿' }));
    fireEvent.click(await openSettings());
    second.unmount();
    render(<App store={new AppStore(memoryDriver())} />);
    expect((await openSettings()).checked).toBe(false);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
});
