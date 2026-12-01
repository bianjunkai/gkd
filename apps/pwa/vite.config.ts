import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// 归刻·认知卸载 P0 原型。纯端侧：无后端、无遥测。
export default defineConfig({
  plugins: [react()],
  server: { port: 5175 },
  preview: { port: 5175 },
  test: {
    environment: 'jsdom',
    include: ['src/**/*.test.ts', 'src/**/*.test.tsx'],
    setupFiles: ['./src/test/setup.ts'],
  },
} as never);
