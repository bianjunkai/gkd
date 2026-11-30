import { describe, expect, it } from 'vitest';
import { analyzeInput, extractTitle } from './pipeline';

describe('analyzeInput', () => {
  it('纯担忧：worry=true，无时间词则不造日期', () => {
    const h = analyzeInput('害怕投标没中，很焦虑');
    expect(h.worry).toBe(true);
    expect(h.wakeHint).toBeNull();
  });

  it('混合输入：识别担忧与周五时间词', () => {
    const now = new Date('2026-11-30T10:00:00+08:00'); // 周一
    const h = analyzeInput('投标结果周五才出，一想到可能没中我就很烦', now);
    expect(h.worry).toBe(true);
    expect(h.wakeHint).not.toBeNull();
    expect(h.wakeLabel).toBe('周五');
    // 周一 → 本周五
    const at = new Date(h.wakeHint!.at);
    expect(at.getDay()).toBe(5);
  });

  it('明天 → 明天 09:00（预计标记）', () => {
    const now = new Date('2026-11-30T23:00:00+08:00');
    const h = analyzeInput('明天交材料', now);
    expect(h.wakeLabel).toBe('明天');
    const at = new Date(h.wakeHint!.at);
    expect(at.getDate()).toBe(1);
    expect(at.getHours()).toBe(9);
    expect(h.wakeHint!.estimated).toBe(true);
  });

  it('行动输入无担忧词：worry=false', () => {
    const h = analyzeInput('给同事发消息确认反馈时间');
    expect(h.worry).toBe(false);
    expect(h.wakeHint).toBeNull();
  });
});

describe('extractTitle', () => {
  it('混合输入取行动短句，不取担忧短句', () => {
    const t = extractTitle('投标结果周五才出，一想到可能没中我就很烦');
    expect(t).toContain('投标结果');
    expect(t).not.toContain('烦');
  });

  it('纯担忧输入退化为第一短句', () => {
    const t = extractTitle('害怕投标没中');
    expect(t).toBe('害怕投标没中');
  });

  it('超长截断到 30 字', () => {
    const long = '查'.repeat(40);
    expect(extractTitle(long)).toHaveLength(30);
  });
});
