import { afterEach } from 'vitest';
import { cleanup } from '@testing-library/react';

// RTL 的自动清理依赖全局 afterEach；vitest 未开 globals，这里显式注册。
afterEach(cleanup);

// jsdom 定义了 window.matchMedia 但不实现（调用返回 undefined）：换成可链式调用的最小实现。
// 用普通函数而不是 vi.fn()，免得被 vi.restoreAllMocks() 清掉实现。
Object.defineProperty(window, 'matchMedia', {
  writable: true,
  configurable: true,
  value: (query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false,
  }),
});
