import { afterEach, describe, expect, it } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import App from './App';
import { AppStore } from './store';
import { memoryDriver } from './db';

afterEach(() => localStorage.removeItem('gkd-openrouter-key'));

describe('OpenRouter 本机密钥', () => {
  it('保存到本机，重启后保留但默认不启用，清空输入即可删除', async () => {
    const view = render(<App store={new AppStore(memoryDriver())} />);
    fireEvent.click(await screen.findByRole('button', { name: '更多：密封罐、休眠任务与设置' }));
    fireEvent.click(await screen.findByRole('button', { name: '设置' }));
    const input = await screen.findByLabelText('你的 OpenRouter API 密钥（保存在本机）');
    fireEvent.change(input, { target: { value: 'synthetic-test-key' } });
    expect(localStorage.getItem('gkd-openrouter-key')).toBe('synthetic-test-key');
    view.unmount();
    render(<App store={new AppStore(memoryDriver())} />);
    fireEvent.click(await screen.findByRole('button', { name: '更多：密封罐、休眠任务与设置' }));
    fireEvent.click(await screen.findByRole('button', { name: '设置' }));
    const restored = await screen.findByLabelText<HTMLInputElement>('你的 OpenRouter API 密钥（保存在本机）');
    expect(restored.value).toBe('synthetic-test-key');
    expect((screen.getByRole('checkbox', { name: '启用可选 Jev 判断' }) as HTMLInputElement).checked).toBe(false);
    fireEvent.change(restored, { target: { value: '' } });
    expect(localStorage.getItem('gkd-openrouter-key')).toBeNull();
  });
});
