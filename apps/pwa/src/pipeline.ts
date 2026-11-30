// 切片 A 管线：只做保守的规则预选，任何去向都由用户确认（两层手动兜底）。
// 边界：缺时点不造日期；时间词只在无否定、无歧义时给出"预计"提示；
// 行动候选独立判断；担忧原文绝不作为行动标题兜底。

export interface WakeHint {
  at: number;
  /** 结果卡展示用，如「周五」「明天」 */
  label: string;
  estimated: true;
}

export interface RouteHint {
  worry: boolean;
  /** 是否存在不含担忧词的行动候选短句 */
  action: boolean;
  wakeHint: WakeHint | null;
  wakeLabel: string | null;
}

const WORRY_RE = /烦|担心|怕|焦虑|不安|慌|紧张|愁|压力|睡不着|惦记|反复|想着|想起|放不下/;
const NEGATION_RE = /不需要|不必|不用|无需|不用了|并不是|不是不/;
const ACTION_RE = /查|发|问|买|约|写|交|订|修|打|回|取|办|看|整理|确认|提醒|联系|给|做|提交/;

const WEEKDAY_MAP: Record<string, number> = {
  一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 日: 0, 天: 0,
};

function splitSegments(text: string): string[] {
  return text
    .split(/[。；;！？\n，]/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function atTime(base: Date, dayOffset: number, hour: number, minute = 0): number {
  const d = new Date(base);
  d.setDate(d.getDate() + dayOffset);
  d.setHours(hour, minute, 0, 0);
  return d.getTime();
}

function nextWeekdayDiff(base: Date, target: number): number {
  const diff = (target - base.getDay() + 7) % 7;
  return diff === 0 ? 7 : diff; // 同一天按下周算
}

const CN_NUM: Record<string, number> = {
  一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10,
};

function cnToNum(s: string): number | null {
  if (/^\d+$/.test(s)) return Number(s);
  if (s.length === 1 && s in CN_NUM) return CN_NUM[s];
  if (s === '十一') return 11;
  if (s === '十二') return 12;
  if (/^十([一二三四五六七八九])$/.test(s)) return 10 + CN_NUM[s[1]];
  if (/^([一二三四五六七八九])十$/.test(s)) return CN_NUM[s[0]] * 10;
  if (/^([一二三四五六七八九])十([一二三四五六七八九])$/.test(s)) return CN_NUM[s[0]] * 10 + CN_NUM[s[1]];
  return null;
}

/** 显式钟点：「下午三点」「9点半」「14:20」→ [hour, minute]；解析不了返回 null。 */
function parseClockTime(text: string): [number, number] | null {
  const colon = text.match(/(\d{1,2}):(\d{2})/);
  if (colon) {
    const h = Number(colon[1]);
    const m = Number(colon[2]);
    if (h >= 0 && h < 24 && m >= 0 && m < 60) return [h, m];
  }
  const m2 = text.match(/(上午|下午|晚上|中午)?\s*([一二两三四五六七八九十\d]{1,3})[点时](半|([一二两三四五六七八九十\d]{1,3})分)?/);
  if (m2) {
    const h = cnToNum(m2[2]);
    if (h === null || h > 24) return null;
    let hour = h;
    let mins = 0;
    if (m2[3] === '半') mins = 30;
    else if (m2[4]) {
      const mv = cnToNum(m2[4]);
      if (mv === null || mv > 59) return null;
      mins = mv;
    }
    if (m2[1] === '下午' && hour < 12) hour += 12;
    if (m2[1] === '晚上' && hour < 12) hour += 12;
    if (m2[1] === '中午' && hour === 12) hour = 12;
    if (hour >= 0 && hour < 24 && mins >= 0 && mins < 60) return [hour, mins];
  }
  return null;
}

export function analyzeInput(text: string, now: Date = new Date()): RouteHint {
  const worry = WORRY_RE.test(text);
  const segments = splitSegments(text);
  const action = segments.some((s) => ACTION_RE.test(s) && !WORRY_RE.test(s));

  let wakeHint: WakeHint | null = null;
  let wakeLabel: string | null = null;

  // 否定语境不预填日期（「不需要明天交材料」）
  if (!NEGATION_RE.test(text)) {
    // 收集所有日期指向；多于一个不同指向视为歧义，不预填
    const found: Array<{ offset: number; label: string }> = [];

    const nextWeek = text.match(/下周(?:周|星期|礼拜)?([一二三四五六日天])/);
    const thisWeek = text.match(/(?:周|星期|礼拜)([一二三四五六日天])/);
    if (nextWeek) {
      const day = WEEKDAY_MAP[nextWeek[1]];
      found.push({ offset: 7 + nextWeekdayDiff(now, day), label: `下周${nextWeek[1]}` });
    } else if (thisWeek) {
      const day = WEEKDAY_MAP[thisWeek[1]];
      found.push({ offset: nextWeekdayDiff(now, day), label: `周${thisWeek[1]}` });
    } else if (/下周/.test(text)) {
      // 裸「下周」：按 7 天后处理，同样参与歧义判定
      found.push({ offset: 7, label: '下周' });
    }

    const relRules: Array<[RegExp, number, string]> = [
      [/大后天/, 3, '大后天'],
      [/后天/, 2, '后天'],
      [/明天/, 1, '明天'],
      [/今天|今晚/, 0, '今天'],
    ];
    for (const [re, offset, label] of relRules) {
      if (re.test(text)) found.push({ offset, label });
    }

    const distinct = new Set(found.map((f) => f.offset));
    if (found.length === 1 || (found.length > 1 && distinct.size === 1)) {
      const f = found[0];
      const clock = parseClockTime(text) ?? (f.offset === 0 ? [20, 0] : [9, 0]);
      wakeHint = { at: atTime(now, f.offset, clock[0], clock[1]), label: f.label, estimated: true };
      wakeLabel = f.label;
    }
    // found.length > 1 且指向不同 → 歧义，不预填（交给人工确认）
  }

  return { worry, action, wakeHint, wakeLabel };
}

/**
 * 行动标题预填：优先取不含担忧词的短句。
 * 找不到不含担忧词的候选时返回空串——要求用户填写，绝不用担忧原文兜底。
 */
export function extractTitle(text: string): string {
  const segments = splitSegments(text);
  const clean = segments.find((s) => !WORRY_RE.test(s));
  if (!clean) return '';
  return clean.length > 30 ? clean.slice(0, 30) : clean;
}
