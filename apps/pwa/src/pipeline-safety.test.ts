import { describe, it, expect } from 'vitest';
import { proposeWithJev } from './pipeline';

describe('Jev 和本地规则冲突时保护内容', () => {
  it('模型否定不能静默丢弃本地发现的任务或担忧', () => {
    const p = proposeWithJev('查投标结果，我担心没中。', { action: 'no', worry: 'no', within48Hours: 'uncertain' });
    expect(p.tasks.length).toBeGreaterThan(0);
    expect(p.worries.length).toBeGreaterThan(0);
    expect(p.tasks.every(x => x.pending)).toBe(true);
    expect(p.worries.every(x => x.pending)).toBe(true);
  });
});
