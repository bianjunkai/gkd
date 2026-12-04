import { describe, expect, it } from 'vitest';
import { analyzeInput, extractTitle, propose, proposeWithJev } from './pipeline';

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

  it('周五输入下周一，应指向紧接着的周一', () => {
    const friday = new Date(2026, 11, 4, 10, 0);
    const at = new Date(analyzeInput('下周一上午九点开会', friday).wakeHint!.at);
    expect(at.getDate()).toBe(7);
    expect(at.getHours()).toBe(9);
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

  it('「明晚8点」在本地提案和 Jev 提案里都指向次日 20:00', () => {
    const note = '明晚8点在医院开会';
    const expected = new Date(2026, 11, 1, 20, 0).getTime();
    expect(propose(note, monday).tasks[0]?.wakeAt).toBe(expected);
    const decision = { action: 'yes', worry: 'no', within48Hours: 'yes' } as const;
    expect(proposeWithJev(note, decision, monday).tasks[0]?.wakeAt).toBe(expected);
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

describe('propose（结果提案）', () => {
  const monday = new Date(2026, 10, 30, 10, 0); // 2026-11-30 周一（本地时区）

  it('场景 1 只有现在能做的事：一条待办，不晚点、不封存', () => {
    const p = propose('给小王发消息确认会议时间。', monday);
    expect(p.worries).toHaveLength(0);
    expect(p.tasks).toHaveLength(1);
    expect(p.tasks[0].title).toBe('给小王发消息确认会议时间。');
    expect(p.tasks[0].later).toBe(false);
    expect(p.tasks[0].pending).toBe(false);
  });

  it('场景 2 只有晚点做的事：按时间唤醒并标预计，标题去掉时间词', () => {
    const p = propose('下周一整理会议材料。', monday);
    const [t] = p.tasks;
    expect(p.worries).toHaveLength(0);
    expect(t.title).toBe('下周一整理会议材料。');
    expect(t.later).toBe(true);
    expect(t.wakeLabel).toBe('下周一');
    expect(t.wakeAt).toBeNull();
    expect(t.wakeEstimated).toBe(false);
    expect(t.pending).toBe(false);
  });

  it('场景 3 只有担忧：放下条件待选择，不编造任务', () => {
    const p = propose('我很担心这次结果不好。', monday);
    expect(p.tasks).toHaveLength(0);
    expect(p.worries).toHaveLength(1);
    expect(p.worries[0].text).toBe('担心这次结果不好');
    expect(p.worries[0].release.type).toBe('UNSET');
  });

  it('场景 4 同一句话有待办和担忧：不自动推断放下条件', () => {
    const p = propose('周五查投标结果，我担心这次没中。', monday);
    expect(p.tasks).toHaveLength(1);
    expect(p.worries).toHaveLength(1);
    expect(p.tasks[0].title).toBe('周五查投标结果');
    expect(p.tasks[0].wakeLabel).toBe('周五');
    expect(p.worries[0].text).toBe('担心这次没中');
    expect(p.worries[0].release).toEqual({
      type: 'UNSET',
      dueAt: null,
      taskKey: null,
      taskTitle: null,
    });
  });

  it('场景 5 判断不了：行动留待确认、不编造时间，担忧单独成条', () => {
    const p = propose('这件事要等他们回复，我一直很烦。', monday);
    expect(p.worries.map((w) => w.text)).toEqual(['一直很烦']);
    expect(p.worries[0].release.type).toBe('UNSET');
    expect(p.tasks).toHaveLength(1);
    expect(p.tasks[0].pending).toBe(true);
    expect(p.tasks[0].title).toBe('');
    expect(p.tasks[0].wakeAt).toBeNull();
    expect(p.tasks[0].pendingReason).toContain('等别人');
  });

  it('同一次输入有多件事时不猜关联，放下条件待选择', () => {
    const p = propose('周五查投标结果，明天交材料，我担心没中', monday);
    expect(p.tasks.map((t) => t.title)).toEqual(['周五查投标结果', '明天交材料']);
    expect(p.worries).toHaveLength(1);
    expect(p.worries[0].release.type).toBe('UNSET');
  });

  it('拿不准的事只提议一件时不关联', () => {
    const p = propose('这件事要等他们回复，我担心没中', monday);
    expect(p.tasks[0].pending).toBe(true);
    expect(p.worries[0].release.type).toBe('UNSET');
  });

  it('否定语气：有行动词也标为待确认，不预填时间', () => {
    const p = propose('不需要明天交材料', monday);
    expect(p.tasks[0].pending).toBe(true);
    expect(p.tasks[0].wakeAt).toBeNull();
    expect(p.tasks[0].pendingReason).toContain('否定');
  });

  it('「不用担心」不算担忧，也不算待办', () => {
    const p = propose('不用担心，明天交材料', monday);
    expect(p.worries).toHaveLength(0);
    expect(p.tasks.map((t) => t.title)).toEqual(['不用担心，明天交材料']);
  });

  it('担忧句在前也能拆出后面的事', () => {
    const p = propose('我很担心，明天要去交材料', monday);
    // 担忧内容只去掉开头的人称，保留原话里的程度词
    expect(p.worries.map((w) => w.text)).toEqual(['很担心']);
    expect(p.tasks.map((t) => t.title)).toEqual(['明天要去交材料']);
  });

  it('没有识别到行动的片段标为待确认，不静默丢弃', () => {
    const p = propose('最近总是睡不好', monday);
    expect(p.tasks[0].pending).toBe(true);
    // 句首的「最近总是」只是语气填充，不进标题
    expect(p.tasks[0].title).toBe('最近总是睡不好');
    // 「睡不好」没有担忧词，不误判为担忧；用户可在面板里改为担忧
    expect(p.worries).toHaveLength(0);
  });

  it('担忧句里提到可能要做的事时单独留一条待确认', () => {
    const p = propose('怕来不及提交材料', monday);
    expect(p.worries.map((w) => w.text)).toEqual(['怕来不及提交材料']);
    expect(p.tasks).toHaveLength(0);
  });

  it('已经有明确的事时，对那件事的担心不另生成任务', () => {
    const p = propose('订机票，我怕订错日期。', monday);
    expect(p.tasks.map((t) => t.title)).toEqual(['订机票']);
    expect(p.worries.map((w) => w.text)).toEqual(['怕订错日期']);
    expect(p.worries[0].release.type).toBe('UNSET');
  });

  it('不带逗号的混合句也能拆开', () => {
    const p = propose('周五查投标结果我担心这次没中', monday);
    expect(p.tasks.map((t) => t.title)).toEqual(['周五查投标结果']);
    expect(p.worries.map((w) => w.text)).toEqual(['担心这次没中']);
    expect(p.worries[0].release.type).toBe('UNSET');
  });

  it('无关的唯一任务不能成为担忧的放下条件', () => {
    const p = propose('买牛奶。我担心妈妈的身体。', monday);
    expect(p.tasks.map((t) => t.title)).toEqual(['买牛奶']);
    expect(p.worries[0].release).toEqual({ type: 'UNSET', dueAt: null, taskKey: null, taskTitle: null });
  });

  it('已有明确任务时仍保留担忧中的显式独立行动，且须确认', () => {
    const p = propose('买牛奶。我担心妈妈的身体需要联系医生。', monday);
    expect(p.tasks.map((t) => t.title)).toEqual(['买牛奶', '联系医生']);
    expect(p.tasks[1].pending).toBe(true);
    expect(p.worries.map((w) => w.text)).toEqual(['担心妈妈的身体需要联系医生']);
    expect(p.worries[0].release.type).toBe('UNSET');
  });

  it('嵌入行动候选不把其他担忧词复制进标题', () => {
    const p = propose('我担心很焦虑需要联系医生');
    expect(p.tasks.map((t) => t.title)).toEqual(['联系医生']);
    expect(p.tasks[0].pending).toBe(true);
    expect(p.worries[0].text).toBe('担心很焦虑需要联系医生');
  });

  it('纯担忧原文绝不成为任务标题', () => {
    const p = propose('害怕投标没中');
    expect(p.tasks).toHaveLength(0);
    expect(p.worries.map((w) => w.text)).toEqual(['害怕投标没中']);
  });
});

describe('Jev structured proposals', () => {
  const now = new Date(2026, 10, 30, 10);
  it('preserves the task verbatim and lets Jev decide rather than a timestamp', () => {
    const text = '明天15点交材料。';
    const yes = proposeWithJev(text, { action: 'yes', worry: 'no', within48Hours: 'yes' }, now).tasks[0];
    const no = proposeWithJev(text, { action: 'yes', worry: 'no', within48Hours: 'no' }, now).tasks[0];
    expect(yes.title).toBe(text); expect(yes.later).toBe(false); expect(yes.wakeAt).not.toBeNull();
    expect(no.later).toBe(true); expect(no.wakeAt).toBe(yes.wakeAt);
  });
  it('does not invent a clock time; uncertainty requires confirmation', () => {
    const t = proposeWithJev('明天交材料', { action: 'yes', worry: 'no', within48Hours: 'uncertain' }, now).tasks[0];
    expect(t.wakeAt).toBeNull(); expect(t.pending).toBe(true);
  });
  it('never copies concern into an unextractable task', () => {
    const p = proposeWithJev('担心来不及提交材料', { action: 'yes', worry: 'yes', within48Hours: 'yes' }, now);
    expect(p.tasks[0].title).toBe(''); expect(p.tasks[0].pending).toBe(true);
  });
});
