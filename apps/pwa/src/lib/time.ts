// 时间显示：中性、不带倒计时与逾期字样（PRD v1.2 的 48 小时截止只平淡显示）。

const pad = (n: number) => String(n).padStart(2, '0');
const WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六'];

function startOfDay(ts: number): number {
  const d = new Date(ts);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/** 「12-05 09:00」 */
export function fmtDT(ts: number): string {
  const d = new Date(ts);
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** 「今天 09:00」「明天 09:00」「周五 09:00」，更远的用日期。 */
export function fmtWhen(ts: number, now: number = Date.now()): string {
  const d = new Date(ts);
  const time = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const days = Math.round((startOfDay(ts) - startOfDay(now)) / 86_400_000);
  if (days === 0) return `今天 ${time}`;
  if (days === 1) return `明天 ${time}`;
  if (days === 2) return `后天 ${time}`;
  if (days === -1) return `昨天 ${time}`;
  if (days > 0 && days < 7) return `周${WEEKDAYS[d.getDay()]} ${time}`;
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${time}`;
}

/** 心事的匿名编号：「#03」 */
export function fmtNo(no: number | undefined): string {
  return `#${pad(no ?? 0)}`;
}

export function toInputValue(ts: number): string {
  const d = new Date(ts);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function fromInputValue(v: string): number | null {
  if (!v) return null;
  const ts = new Date(v).getTime();
  return Number.isNaN(ts) ? null : ts;
}
