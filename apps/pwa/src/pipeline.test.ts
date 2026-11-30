import { describe, expect, it } from 'vitest';
import { analyzeInput, extractTitle } from './pipeline';

// 以下样例全部为虚构合成文本（与 PRD 示例同源），禁止替换为真实用户输入。
// 基准时间用本地时间构造，断言也用本地字段，保证时区无关。

describe('analyzeInput', () => {
  const monday = new Date(2026, 10, 30, 10, 0); // 2026-11-30 周一（本地时区）

  it('纯担忧：无行动候选、无时间词则不造日期', () => {
    const h = analyzeInput('害怕投标没中，很焦虑');
    expect(h.worry).toBe(true);
    expect(h.action).toBe(false);
    expect(h.wakeHint).toBeNull();
  });

  it('混合输入：识别担忧与周五时间词（周一 → 本周五）', () => {
    const h = analyzeInput('投标结果周五才出，一想到可能没中我就很烦', monday);
    expect(h.worry).toBe(true);
    expect(h.wakeHint).not.toBeNull();
    expect(h.wakeLabel).toBe('周五');
    expect(new Date(h.wakeHint!.at).getDay()).toBe(5);
    expect(new Date(h.wakeHint!.at).getDate()).toBe(4); // 12-04
  });

  it('下周五（周一输入）→ 下周五而非本周五', () => {
    const h = analyzeInput('下周五查结果', monday);
    expect(h.wakeLabel).toBe('下周五');
    expect(new Date(h.wakeHint!.at).getDate()).toBe(11); // 12-11
  });

  it('明天 → 明天 09:00（预计标记）', () => {
    const h = analyzeInput('明天交材料', monday);
    expect(h.wakeLabel).toBe('明天');
    const at = new Date(h.wakeHint!.at);
    expect(at.getDate()).toBe(1);
    expect(at.getHours()).toBe(9);
    expect(h.wakeHint!.estimated).toBe(true);
  });

  it('否定语境不预填日期', () => {
    const h = analyzeInput('不需要明天交材料', monday);
    expect(h.wakeHint).toBeNull();
  });

  it('明确钟点优先于默认时刻', () => {
    const h = analyzeInput('今天下午三点前提交材料', monday);
    const at = new Date(h.wakeHint!.at);
    expect(at.getHours()).toBe(15);
    expect(at.getMinutes()).toBe(0);
  });

  it('多个不同时间指向视为歧义，不预填', () => {
    const h = analyzeInput('今天处理，但下周再提交', monday);
    expect(h.wakeHint).toBeNull();
  });

  it('行动输入无担忧词：worry=false', () => {
    const h = analyzeInput('给同事发消息确认反馈时间');
    expect(h.worry).toBe(false);
    expect(h.action).toBe(true);
    expect(h.wakeHint).toBeNull();
  });

  it('行动与担忧混合：行动候选独立存在', () => {
    const h = analyzeInput('现在给医生打电话确认复诊，我很担心', monday);
    expect(h.worry).toBe(true);
    expect(h.action).toBe(true);
  });
});

describe('extractTitle', () => {
  it('混合输入取不含担忧词的短句', () => {
    const t = extractTitle('投标结果周五才出，一想到可能没中我就很烦');
    expect(t).toBe('投标结果周五才出');
  });

  it('放行门槛：纯担忧输入返回空串，绝不用担忧原文当标题', () => {
    expect(extractTitle('害怕投标没中')).toBe('');
    expect(extractTitle('担心周五投标失败')).toBe('');
  });

  it('担忧句在前也不选它', () => {
    const t = extractTitle('我很担心，明天要去交材料');
    expect(t).toBe('明天要去交材料');
  });

  it('超长截断到 30 字', () => {
    const long = '查'.repeat(40);
    expect(extractTitle(long)).toHaveLength(30);
  });
});
