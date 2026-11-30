// 切片 A 管线：只做保守的规则预选，任何去向都由用户确认（两层手动兜底）。
// 边界：缺时点不造日期——时间词只给出"预计"提示，无时间词则留空。
// 形容词强度不参与判断；明确行动候选不会被担忧词丢弃。

export interface WakeHint {
  at: number;
  /** 结果卡展示用，如「周五」「明天」 */
  label: string;
  estimated: true;
}

export interface RouteHint {
  worry: boolean;
  wakeHint: WakeHint | null;
  wakeLabel: string | null;
}

const WORRY_RE = /烦|担心|怕|焦虑|不安|慌|紧张|愁|压力|睡不着|惦记/;

const WEEKDAY_MAP: Record<string, number> = {
  一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 日: 0, 天: 0,
};

function atHour(base: Date, dayOffset: number, hour = 9): number {
  const d = new Date(base);
  d.setDate(d.getDate() + dayOffset);
  d.setHours(hour, 0, 0, 0);
  return d.getTime();
}

function nextWeekday(base: Date, target: number): number {
  const diff = (target - base.getDay() + 7) % 7;
  return diff === 0 ? 7 : diff; // 同一天按下周算
}

export function analyzeInput(text: string, now: Date = new Date()): RouteHint {
  const worry = WORRY_RE.test(text);
  let hint: WakeHint | null = null;
  let label: string | null = null;

  const rules: Array<[RegExp, string, (b: Date) => number]> = [
    [/大后天/, '大后天', (b) => atHour(b, 3)],
    [/后天/, '后天', (b) => atHour(b, 2)],
    [/明天/, '明天', (b) => atHour(b, 1)],
    [/今天|今晚/, '今天', (b) => atHour(b, 0, 20)],
  ];
  for (const [re, lab, calc] of rules) {
    if (re.test(text)) {
      hint = { at: calc(now), label: lab, estimated: true };
      label = lab;
      break;
    }
  }
  if (!hint) {
    const m = text.match(/(?:周|星期|礼拜)([一二三四五六日天])/);
    if (m) {
      const day = WEEKDAY_MAP[m[1]];
      const offset = nextWeekday(now, day);
      hint = { at: atHour(now, offset), label: `周${m[1]}`, estimated: true };
      label = `周${m[1]}`;
    }
  }
  return { worry, wakeHint: hint, wakeLabel: label };
}

/** 从混合输入中预填行动标题：优先取含动作且不含担忧词的短句。 */
export function extractTitle(text: string): string {
  const segments = text
    .split(/[。；;！？\n，]/)
    .map((s) => s.trim())
    .filter(Boolean);
  const WORRY = /烦|担心|怕|焦虑|不安|慌|紧张|愁|惦记/;
  const ACTION = /查|发|问|买|约|写|交|订|修|打|回|取|办|看|整理|确认|提醒|联系|给|做/;
  const candidate = segments.find((s) => ACTION.test(s) && !WORRY.test(s)) ?? segments[0] ?? text;
  return candidate.length > 30 ? candidate.slice(0, 30) : candidate;
}
