// Optional remote suggestions only: callers must obtain consent before sending text,
// retain the local/manual path, and require user confirmation for every decision.
export type JevDecision = 'yes' | 'no' | 'uncertain';
export interface JevJudgment {
  action: JevDecision;
  worry: JevDecision;
  within48Hours: JevDecision;
}

const ENDPOINT = 'https://openrouter.ai/api/v1/systemone';
const TIMEOUT_MS = 10_000;
// Initial conservative heuristics, not calibrated probabilities of correctness.
const HIGH = 0.9;
const LOW = 0.1;
const uncertain = (): JevJudgment => ({ action: 'uncertain', worry: 'uncertain', within48Hours: 'uncertain' });

const questions = {
  action: {
    type: 'noul',
    instructions: 'Does the input explicitly describe an action the user intends to take? Do not infer actions from fears or passive waiting.',
    criteria: { true: 'An explicit intended action is present.', false: 'No explicit intended action is present.' },
  },
  worry: {
    type: 'noul',
    instructions: 'Does the input express the user’s own worry or distress? Exclude negated worry.',
    criteria: { true: 'The user expresses worry or distress.', false: 'The user does not express worry or distress.' },
  },
  within48Hours: {
    type: 'choice',
    instructions: 'Should the explicitly intended action be done within the next 48 hours from the supplied reference time? Not whether it can start now. If unclear choose uncertain.',
    criteria: {
      yes: 'The action should be done within 48 hours, even if it cannot start now.',
      no: 'The action should not be done within 48 hours.',
      uncertain: 'There is no explicit action or within48Hours is unclear.',
    },
  },
} as const;

type ObjectRecord = Record<string, unknown>;
function record(value: unknown): value is ObjectRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
function probability(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1;
}
function noul(value: unknown): JevDecision {
  if (!record(value) || value.type !== 'noul' || !probability(value.noul)) return 'uncertain';
  return value.noul >= HIGH ? 'yes' : value.noul <= LOW ? 'no' : 'uncertain';
}
function choice(value: unknown): JevDecision {
  if (!record(value) || value.type !== 'choice' || !record(value.probabilities)) return 'uncertain';
  const { yes, no, uncertain: other } = value.probabilities;
  if (!probability(yes) || !probability(no) || !probability(other)) return 'uncertain';
  if (Math.abs(yes + no + other - 1) > 0.02) return 'uncertain';
  if (value.choice !== 'yes' && value.choice !== 'no' && value.choice !== 'uncertain') return 'uncertain';
  if (value.choice === 'uncertain') return 'uncertain';
  if (value.confidence !== undefined && (!probability(value.confidence) || value.confidence < 0.8)) return 'uncertain';
  const selected = value.choice === 'yes' ? yes : no;
  return selected >= HIGH ? value.choice : 'uncertain';
}

/**
 * Sends raw text to OpenRouter/TypeSafe as state. No request is made without a
 * nonblank key or when already cancelled. Failures/timeouts return uncertainty;
 * this function neither creates task names nor changes any application status.
 * The optional fetch argument supports isolated tests and alternate transports.
 */
export async function judgeWithJev(
  text: string,
  apiKey: string,
  signal?: AbortSignal,
  fetchImpl: typeof fetch = globalThis.fetch,
  now: Date = new Date(),
): Promise<JevJudgment> {
  if (!apiKey?.trim() || !text.trim() || signal?.aborted || typeof fetchImpl !== 'function') return uncertain();
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let cancel: (() => void) | undefined;
  try {
    // Race even if an injected transport or response body ignores abort.
    const stopped = new Promise<never>((_, reject) => {
      cancel = () => { controller.abort(); reject(new Error('cancelled')); };
      timer = setTimeout(cancel, TIMEOUT_MS);
      signal?.addEventListener('abort', cancel, { once: true });
      if (signal?.aborted) cancel();
    });
    const request = (async (): Promise<JevJudgment> => {
      const response = await fetchImpl(ENDPOINT, {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey.trim()}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: 'typesafe/jev-1.14', state: { text, referenceTime: now.toISOString(), timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone, utcOffsetMinutes: -now.getTimezoneOffset() }, questions }),
        signal: controller.signal,
      });
      if (!response.ok) return uncertain();
      const body: unknown = await response.json();
      if (!record(body) || !record(body.answers)) return uncertain();
      const action = noul(body.answers.action);
      return {
        action,
        worry: noul(body.answers.worry),
        // Readiness is meaningful only when an action is itself clear.
        within48Hours: action === 'yes' ? choice(body.answers.within48Hours) : 'uncertain',
      };
    })();
    return await Promise.race([request, stopped]);
  } catch {
    return uncertain();
  } finally {
    if (timer !== undefined) clearTimeout(timer);
    if (cancel) signal?.removeEventListener('abort', cancel);
  }
}

/** Choice only: return a supplied ID or null for no match, uncertainty or failure. */
export async function suggestAssociationWithJev(worry: string, candidates: { id: string; title: string }[], apiKey: string, signal?: AbortSignal, fetchImpl: typeof fetch = globalThis.fetch): Promise<string | null> {
  if (!apiKey?.trim() || !worry.trim() || worry.length > 500 || signal?.aborted || typeof fetchImpl !== 'function') return null;
  const options = candidates.filter(c => c.id && c.title.trim()).slice(0, 10);
  if (!options.length || new Set(options.map(c => c.id)).size !== options.length) return null;
  const criteria: Record<string, string> = { none: 'No candidate clearly corresponds to this concern.' };
  options.forEach((c, i) => { criteria[`candidate_${i}`] = c.title.trim().slice(0, 120); });
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let cancel: (() => void) | undefined;
  try {
    const stopped = new Promise<never>((_, reject) => {
      cancel = () => { controller.abort(); reject(new Error('cancelled')); };
      timer = setTimeout(cancel, TIMEOUT_MS);
      signal?.addEventListener('abort', cancel, { once: true });
      if (signal?.aborted) cancel();
    });
    const request = (async () => {
      const response = await fetchImpl(ENDPOINT, { method: 'POST', headers: { Authorization: `Bearer ${apiKey.trim()}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ model: 'typesafe/jev-1.14', state: { worry: worry.trim() }, questions: { association: { type: 'choice', instructions: 'Which task, when actually completed, would establish that the specific waiting or issue described in this concern has ended? Topic similarity or starting the process is not enough. Select none whenever that completion condition is not clearly established.', criteria } } }), signal: controller.signal });
      if (!response.ok) return null;
      const body: unknown = await response.json();
      if (!record(body) || !record(body.answers) || !record(body.answers.association)) return null;
      const answer = body.answers.association;
      if (answer.type !== 'choice' || typeof answer.choice !== 'string' || !record(answer.probabilities)) return null;
      const keys = Object.keys(criteria);
      if (!keys.includes(answer.choice) || Object.keys(answer.probabilities).length !== keys.length || !keys.every(k => probability((answer.probabilities as ObjectRecord)[k]))) return null;
      const probs = answer.probabilities as Record<string, number>;
      if (Math.abs(keys.reduce((sum, k) => sum + probs[k], 0) - 1) > 0.02 || probs[answer.choice] < HIGH || (answer.confidence !== undefined && (!probability(answer.confidence) || answer.confidence < 0.8))) return null;
      const index = keys.indexOf(answer.choice) - 1;
      return index < 0 ? null : options[index].id;
    })();
    return await Promise.race([request, stopped]);
  } catch { return null; }
  finally { if (timer !== undefined) clearTimeout(timer); if (cancel) signal?.removeEventListener('abort', cancel); }
}
