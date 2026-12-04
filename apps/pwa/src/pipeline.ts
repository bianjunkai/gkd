import type { JevJudgment } from './jev';
// 本地规则管线：只做保守的提案，任何去向都由用户确认。
// 边界：缺时点不造日期；时间词只在无否定、无歧义时给出「预计」提示；
// 行动与担忧按句内片段拆分，可同时产生多条；担忧原文绝不作为行动标题兜底；
// 判断不了时保留「待确认」，不静默丢弃，也不静默选定。
// 这不是模型：界面必须标明是本地规则预选。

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

export type ReleaseChoice = 'UNSET' | 'TIME' | 'NONE' | 'TASK_DONE';

export interface ProposalBase {
  /** 提案内稳定键，供关联引用 */
  key: string;
  /** 来源片段 */
  source: string;
  /** 规则拿不准，需要用户补充或确认后才可落盘 */
  pending: boolean;
  pendingReason: string | null;
}

export interface TaskProposal extends ProposalBase {
  kind: 'task';
  title: string;
  /** true=晚点做 */
  later: boolean;
  wakeAt: number | null;
  wakeEstimated: boolean;
  wakeLabel: string | null;
  /** 前置任务：已有任务 ID；提案阶段不自动填 */
  dependsOnTaskId: string | null;
}

export interface WorryProposal extends ProposalBase {
  kind: 'worry';
  /** 担忧内容（可编辑），绝不复制到任务标题 */
  text: string;
  /** 放下条件由用户选择，不根据任务数量推断关联 */
  release: { type: ReleaseChoice; dueAt: number | null; taskKey: string | null; taskTitle: string | null };
}

export interface Proposals {
  tasks: TaskProposal[];
  worries: WorryProposal[];
}

const WORRY_RE = /烦|担心|怕|焦虑|不安|慌|紧张|愁|压力|睡不着|惦记|反复|想着|想起|放不下/;
const WORRY_CUE_RE = new RegExp(WORRY_RE.source, 'g');
/** 「不用担心」「别怕」是否定，不算担忧 */
const NEGATED_WORRY_RE = /(?:不|别|无需|不用|不必)(?:太|用|再|总是)?\s*(?:担心|怕|慌|紧张|焦虑|不安|愁)/;
const NEGATION_RE = /不需要|不必|不用|无需|不用了|并不是|不是不/;
const ACTION_RE = /查|发|问|买|约|写|交|订|修|打|回|取|办|看|整理|确认|提醒|联系|给|做|提交/;
/** 被动等待：「等他们回复」本身不是确定可执行的行动 */
const WAIT_RE = /(等|等待|盼|期待)[^，。；;！？\n]{0,14}(回复|答复|回话|回电|回消息|通知|消息|电话|结果|钱|款|审批|确认)/;
/** 句首的主语与语气填充词 */
const LEAD_FILLER_RE = /^(?:我|我们|自己|心里|心里头|总是|一直|老是|最近|这几天|这两天|很|也|都|又|还|真的?|实在?)+/;
/** 担忧内容只去掉开头的人称，保留「一直」「很」这类程度词 */
const WORRY_LEAD_RE = /^(?:我|我们|自己)+/;
/** 担忧词前面的主语与程度词（「…我」「…我就很」） */
const TRAIL_FILLER_RE = /(?:我|我们|自己|心里|心里头|就|都|也|还是|总是|一直|很|真的?|实在|特别|有点|有些|越来越)+$/;
/** 句首的任务引导词（「我要」「记得」） */
const LEAD_TASK_RE = /^(?:我(?:们)?(?:要|得|需要|想去?|打算|准备|会|应该|可以|能)|要|得|需要|记得|别忘了?|记得要|帮忙|帮我|请|麻烦|准备|打算|计划)+/;
/** 句首被否定的担忧（「不用担心明天交材料」里的「不用担心」） */
const LEAD_NEGWORRY_RE = /^(?:不|别|无需|不用|不必)(?:太|用|再|总是)?\s*(?:担心|怕|慌|紧张|焦虑|不安|愁)[，,、\s]*/;
const WEEKDAY_MAP: Record<string, number> = {
  一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 日: 0, 天: 0,
};

export function splitSegments(text: string): string[] {
  return text
    .split(/[。；;！？\n，,]/)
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
  const m2 = text.match(/(上午|下午|晚上|中午|明晚)?\s*([一二两三四五六七八九十\d]{1,3})[点时](半|([一二两三四五六七八九十\d]{1,3})分)?/);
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
    if ((m2[1] === '晚上' || m2[1] === '明晚') && hour < 12) hour += 12;
    if (m2[1] === '中午' && hour === 12) hour = 12;
    if (hour >= 0 && hour < 24 && mins >= 0 && mins < 60) return [hour, mins];
  }
  return null;
}

/**
 * 一段文字里的时间指向。否定语境不预填；多于一个不同指向视为歧义，不预填。
 * 时间词推导的时间一律标记 estimated；无时间词不造日期。
 */
function detectWake(text: string, now: Date): { wakeHint: WakeHint | null; wakeLabel: string | null } {
  if (NEGATION_RE.test(text)) return { wakeHint: null, wakeLabel: null };

  const found: Array<{ offset: number; label: string }> = [];
  const nextWeek = text.match(/下周(?:周|星期|礼拜)?([一二三四五六日天])/);
  const thisWeek = text.match(/(?:周|星期|礼拜)([一二三四五六日天])/);
  if (nextWeek) {
    const day = WEEKDAY_MAP[nextWeek[1]];
    const todayFromMonday = (now.getDay() + 6) % 7;
    const targetFromMonday = (day + 6) % 7;
    found.push({ offset: 7 - todayFromMonday + targetFromMonday, label: `下周${nextWeek[1]}` });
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
    [/明晚/, 1, '明晚'],
    [/明天/, 1, '明天'],
    [/今天|今晚/, 0, '今天'],
  ];
  for (const [re, offset, label] of relRules) {
    if (re.test(text)) found.push({ offset, label });
  }

  const distinct = new Set(found.map((f) => f.offset));
  if (found.length === 1 || (found.length > 1 && distinct.size === 1)) {
    const f = found[0];
    const clock = parseClockTime(text) ?? (f.offset === 0 || f.label === '明晚' ? [20, 0] : [9, 0]);
    return { wakeHint: { at: atTime(now, f.offset, clock[0], clock[1]), label: f.label, estimated: true }, wakeLabel: f.label };
  }
  // found.length > 1 且指向不同 → 歧义，不预填（交给人工确认）
  return { wakeHint: null, wakeLabel: null };
}

export function analyzeInput(text: string, now: Date = new Date()): RouteHint {
  const worry = WORRY_RE.test(text);
  const segments = splitSegments(text);
  const action = segments.some((s) => ACTION_RE.test(s) && !WORRY_RE.test(s));
  const { wakeHint, wakeLabel } = detectWake(text, now);
  return { worry, action, wakeHint, wakeLabel };
}

/** 行动标题预填：去掉句首的时间表达与引导词，截到 30 字。 */
function cleanTitle(part: string): string {
  const t = part
    .replace(LEAD_NEGWORRY_RE, '')
    .replace(LEAD_TASK_RE, '')
    .replace(LEAD_FILLER_RE, '')
    .replace(/[，,。、；;！？\s]+$/, '')
    .trim();
  return t;
}

/** 句内最早的一处担忧词；被否定修饰的（「不用担心」）跳过。 */
function findWorryCue(clause: string): { index: number; length: number } | null {
  WORRY_CUE_RE.lastIndex = 0;
  for (let m = WORRY_CUE_RE.exec(clause); m !== null; m = WORRY_CUE_RE.exec(clause)) {
    const from = Math.max(0, m.index - 4);
    if (NEGATED_WORRY_RE.test(clause.slice(from, m.index + m[0].length))) continue;
    return { index: m.index, length: m[0].length };
  }
  return null;
}

const UNSET_RELEASE: WorryProposal['release'] = { type: 'UNSET', dueAt: null, taskKey: null, taskTitle: null };

/**
 * 把一段输入拆成若干提案：每个片段分别判为行动或担忧，一句话可同时产生待办与担忧。
 * 拿不准的片段标为 pending 并说明原因，不编造标题、时间或关联。
 */
export function propose(text: string, now: Date = new Date()): Proposals {
  const tasks: TaskProposal[] = [];
  const worries: WorryProposal[] = [];
  const buried: Array<{ task: TaskProposal; explicit: boolean }> = [];
  let seq = 0;

  for (const clause of splitSegments(text)) {
    // 整句只是「不用担心」这类否定：既不是担忧也不是要做的事
    if (NEGATED_WORRY_RE.test(clause) && !ACTION_RE.test(clause)) continue;

    const cue = findWorryCue(clause);
    const beforeRaw = cue ? clause.slice(0, cue.index) : '';
    const actionPart = cue ? beforeRaw.replace(TRAIL_FILLER_RE, '').trim() : clause;
    const isWaiting = WAIT_RE.test(actionPart);
    const hasAction = ACTION_RE.test(actionPart.replace(WAIT_RE, ''));
    const negated = NEGATION_RE.test(actionPart);

    if (cue) {
      const after = clause.slice(cue.index);
      const head = beforeRaw.replace(LEAD_FILLER_RE, '');
      // 担忧内容：从担忧词说起（「担心这次没中」）；担忧词前没有行动、但还有实质内容
      // （「一想到…就很烦」）或只剩一个字时，取整句
      const worryIsWholeClause = !hasAction && (head !== '' || after.length <= 2);
      const worryText = (worryIsWholeClause ? clause : after).replace(WORRY_LEAD_RE, '').trim();
      if (worryText) {
        worries.push({
          key: `w${++seq}`,
          kind: 'worry',
          source: clause,
          text: worryText,
          pending: false,
          pendingReason: null,
          release: { ...UNSET_RELEASE },
        });
        // 显式行动引导词后的内容可作为独立候选；其他模糊提及仅在没有明确任务时保留。
        const buriedText = after.slice(cue.length).replace(WAIT_RE, '');
        if (ACTION_RE.test(buriedText)) {
          const explicitPart = buriedText.match(/(?<!不|无|别)(?:我要|我得|我需要|我打算|我准备|需要|记得|别忘了|打算|准备|计划)(.+)/);
          const candidate = explicitPart ? explicitPart[1] : buriedText;
          const title = cleanTitle(candidate);
          if (explicitPart && title && ACTION_RE.test(title) && !WORRY_RE.test(title)) {
            buried.push({ explicit: !!explicitPart, task: {
              key: `t${++seq}`,
              kind: 'task',
              source: after,
              title,
              pending: true,
              pendingReason: '这句话里提到一件可能要做的事，确认是否单独记下',
              later: false,
              wakeAt: null,
              wakeEstimated: false,
              wakeLabel: null,
              dependsOnTaskId: null,
            } });
          }
        }
      }
      // 整句就是一条担忧时，不拆出待办
      if (worryIsWholeClause) continue;
    }

    if (actionPart.length < 2) continue;
    const title = cleanTitle(actionPart);
    // 被动等待不预填标题：不把「等他们回复」伪装成确定可执行的任务
    const filled = hasAction || (!isWaiting && !!title);
    if (!filled && !isWaiting) continue;
    const { wakeHint, wakeLabel } = detectWake(actionPart, now);
    const pendingReason = hasAction
      ? negated
        ? '这句话是否定语气，确认是否要记下'
        : null
      : isWaiting
        ? '这句像是在等别人回应，没有明确的行动。要记下的事是什么？'
        : '没有识别到明确的行动，确认是否记为一件事';
    tasks.push({
      key: `t${++seq}`,
      kind: 'task',
      source: actionPart,
      title: filled ? title : '',
      pending: pendingReason !== null,
      pendingReason,
      later: wakeHint !== null,
      wakeAt: parseClockTime(actionPart) ? wakeHint?.at ?? null : null,
      wakeEstimated: !!wakeHint && !!parseClockTime(actionPart),
      wakeLabel,
      dependsOnTaskId: null,
    });
  }

  const noClearTask = tasks.every((t) => t.pending);
  tasks.push(...buried.filter((item) => item.explicit || noClearTask).map((item) => item.task));

  if (worries.length === 0 && tasks.length > 0) return { tasks: [{ ...tasks[0], source: text, title: text }], worries };
  return { tasks, worries };
}

/**
 * 行动标题预填（兼容入口）：优先取不含担忧词的短句。
 * 找不到不含担忧词的候选时返回空串——要求用户填写，绝不用担忧原文兜底。
 */
export function extractTitle(text: string): string {
  const segments = splitSegments(text);
  const clean = segments.find((s) => !WORRY_RE.test(s));
  if (!clean) return '';
  return clean.length > 30 ? clean.slice(0, 30) : clean;
}

/** Structured judgments create editable proposals, never commits. */
export function proposeWithJev(text: string, j: JevJudgment, now: Date = new Date()): Proposals {
  const local = propose(text, now);
  const mixed = j.action === 'yes' && j.worry === 'yes';
  const pending = (reason: string) => ({ pending: true, pendingReason: reason });
  let tasks: TaskProposal[] = [];
  let worries: WorryProposal[] = [];
  if (j.action !== 'no') {
    if (j.action === 'yes' && j.worry === 'no') {
      const { wakeHint, wakeLabel } = detectWake(text, now);
      tasks = [{ key: 'jev-task', kind: 'task', source: text, title: text, pending: false, pendingReason: null, later: false, wakeAt: wakeHint?.at ?? null, wakeEstimated: !!wakeHint, wakeLabel, dependsOnTaskId: null }];
    } else {
      tasks = local.tasks.map(t => ({ ...t, ...pending(mixed ? '请核对拆分出的任务和去向' : '类别或任务内容不确定，请核对') }));
      if (!tasks.length && j.action === 'yes') tasks = [{ key: 'jev-task', kind: 'task', source: text, title: '', ...pending('未能安全拆分任务，请填写'), later: false, wakeAt: null, wakeEstimated: false, wakeLabel: null, dependsOnTaskId: null }];
    }
    tasks = tasks.map(t => ({ ...t, ...(!parseClockTime(t.source) ? { wakeAt: null, wakeEstimated: false } : {}), later: j.within48Hours === 'no', ...(j.within48Hours === 'uncertain' ? pending('未来 48 小时是否该做，请确认去向') : {}) }));
  }
  if (j.worry !== 'no') {
    if (mixed || j.worry === 'uncertain') worries = local.worries.map(w => ({ ...w, ...pending('请核对担忧内容') }));
    else worries = [{ key: 'jev-worry', kind: 'worry', source: text, text, pending: false, pendingReason: null, release: { ...UNSET_RELEASE } }];
    if (j.worry === 'yes' && !worries.length) worries = [{ key: 'jev-worry', kind: 'worry', source: text, text: '', ...pending('未能安全拆分担忧，请填写'), release: { ...UNSET_RELEASE } }];
  }
  // A negative model answer cannot silently discard a locally identified item.
  if (j.action === 'no' && local.tasks.length) tasks = local.tasks.map(t => ({ ...t, ...pending('本地规则发现可能的任务，请确认是否保留') }));
  if (j.worry === 'no' && local.worries.length) worries = local.worries.map(w => ({ ...w, ...pending('本地规则发现可能的担忧，请确认是否保留') }));
  return { tasks, worries };
}
