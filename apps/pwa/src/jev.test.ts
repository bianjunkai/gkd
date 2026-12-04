import { afterEach, describe, expect, it, vi } from 'vitest';
import { judgeWithJev } from './jev';

// Synthetic fixtures only; the transport never contacts a network.
const fallback = { action: 'uncertain', worry: 'uncertain', within48Hours: 'uncertain' };
const answers = {
  action: { type: 'noul', noul: 0.95 },
  worry: { type: 'noul', noul: 0.03 },
  within48Hours: { type: 'choice', choice: 'yes', confidence: 0.95, probabilities: { yes: 0.95, no: 0.03, uncertain: 0.02 } },
};
function transport(data: unknown, status = 200) {
  return vi.fn(async () => new Response(JSON.stringify(data), { status })) as unknown as typeof fetch;
}
afterEach(() => { vi.useRealTimers(); });

describe('judgeWithJev', () => {
  it('sends raw state and typed questions to System One and maps strong answers', async () => {
    const fetcher = transport({ answers });
    const reference = new Date('2026-12-04T08:10:00.000Z');
    const note = '明天晚上八点到医院开会';
    const result = await judgeWithJev(note, 'test-key', undefined, fetcher, reference);
    expect(result).toEqual({ action: 'yes', worry: 'no', within48Hours: 'yes' });
    const [url, init] = vi.mocked(fetcher).mock.calls[0];
    expect(url).toBe('https://openrouter.ai/api/v1/systemone');
    expect(init?.method).toBe('POST');
    expect(init?.headers).toEqual({ Authorization: 'Bearer test-key', 'Content-Type': 'application/json' });
    const body = JSON.parse(init!.body as string);
    expect(body.model).toBe('typesafe/jev-1.14');
    expect(body.state.text).toBe(note);
    expect(body.state.referenceTime).toBe('2026-12-04T08:10:00.000Z');
    expect(body.state.timeZone).toBe(Intl.DateTimeFormat().resolvedOptions().timeZone);
    expect(body.state.utcOffsetMinutes).toBe(-reference.getTimezoneOffset());
    for (const question of [body.questions.action, body.questions.within48Hours]) {
      expect(question.instructions).toContain('even when the subject is omitted');
      expect(question.instructions).toContain('明晚八点在医院开会');
      expect(question.instructions).toContain('他们明晚开会');
    }
    expect(body.questions.within48Hours.instructions).toContain('48 hours');
    expect(body.questions.action.type).toBe('noul');
    expect(body.questions.worry.type).toBe('noul');
    expect(body.questions.within48Hours.type).toBe('choice');
  });
  it('never sends without a key, text, or when already aborted', async () => {
    const fetcher = transport({ answers });
    const controller = new AbortController(); controller.abort();
    expect(await judgeWithJev('虚构', '  ', undefined, fetcher)).toEqual(fallback);
    expect(await judgeWithJev(' ', 'test-key', undefined, fetcher)).toEqual(fallback);
    expect(await judgeWithJev('虚构', 'test-key', controller.signal, fetcher)).toEqual(fallback);
    expect(fetcher).not.toHaveBeenCalled();
  });
  it('preserves uncertainty and does not assert within48Hours without a clear action', async () => {
    const fetcher = transport({ answers: { ...answers, action: { type: 'noul', noul: 0.5 }, worry: { type: 'noul', noul: 0.91 } } });
    expect(await judgeWithJev('虚构', 'test-key', undefined, fetcher)).toEqual({ ...fallback, worry: 'yes' });
  });
  it('requires consistent, strongly supported choice probabilities', async () => {
    for (const within48Hours of [
      { ...answers.within48Hours, probabilities: { yes: 0.5, no: 0.4, uncertain: 0.1 } },
      { ...answers.within48Hours, probabilities: { yes: 0.95, no: 0.8, uncertain: 0 } },
      { ...answers.within48Hours, confidence: 0.2 },
      { ...answers.within48Hours, choice: 'unexpected' },
    ]) {
      const result = await judgeWithJev('虚构', 'test-key', undefined, transport({ answers: { ...answers, within48Hours } }));
      expect(result.within48Hours).toBe('uncertain');
    }
  });
  it('validates malformed per-field responses and HTTP/JSON errors', async () => {
    const malformed = transport({ answers: { action: { type: 'noul', noul: 4 }, worry: { type: 'choice', noul: 0 }, within48Hours: answers.within48Hours } });
    expect(await judgeWithJev('虚构', 'test-key', undefined, malformed)).toEqual(fallback);
    expect(await judgeWithJev('虚构', 'test-key', undefined, transport({}, 401))).toEqual(fallback);
    expect(await judgeWithJev('虚构', 'test-key', undefined, transport(null))).toEqual(fallback);
    const invalid = vi.fn(async () => new Response('{')) as unknown as typeof fetch;
    expect(await judgeWithJev('虚构', 'test-key', undefined, invalid)).toEqual(fallback);
    const rejected = vi.fn(async () => { throw new Error('network'); }) as unknown as typeof fetch;
    expect(await judgeWithJev('虚构', 'test-key', undefined, rejected)).toEqual(fallback);
  });
  it('times out even if the transport ignores cancellation', async () => {
    vi.useFakeTimers();
    const fetcher = vi.fn(() => new Promise<Response>(() => {})) as unknown as typeof fetch;
    const result = judgeWithJev('虚构', 'test-key', undefined, fetcher);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(await result).toEqual(fallback);
    expect((vi.mocked(fetcher).mock.calls[0][1]!.signal as AbortSignal).aborted).toBe(true);
  });
  it('aborts an in-flight request and returns uncertainty', async () => {
    const controller = new AbortController();
    const fetcher = vi.fn(() => new Promise<Response>(() => {})) as unknown as typeof fetch;
    const result = judgeWithJev('虚构', 'test-key', controller.signal, fetcher);
    controller.abort();
    expect(await result).toEqual(fallback);
    expect((vi.mocked(fetcher).mock.calls[0][1]!.signal as AbortSignal).aborted).toBe(true);
  });
});

describe('association choice', () => {
  it('sends bounded titles with opaque keys, validates and maps only supplied IDs', async () => {
    const { suggestAssociationWithJev } = await import('./jev');
    const fetcher = transport({ answers: { association: { type: 'choice', choice: 'candidate_0', confidence: 0.95, probabilities: { none: 0.03, candidate_0: 0.97 } } } });
    expect(await suggestAssociationWithJev('担忧', [{ id: 'private-id', title: 'x'.repeat(200) }], 'key', undefined, fetcher)).toBe('private-id');
    const body = JSON.parse(vi.mocked(fetcher).mock.calls[0][1]!.body as string);
    expect(body.state).toEqual({ worry: '担忧' });
    expect(body.questions.association.criteria.candidate_0).toHaveLength(120);
    expect(JSON.stringify(body)).not.toContain('private-id');
    expect(body.questions.association.criteria.none).toBeTruthy();
  });
  it('rejects none, forged choices, invalid distributions, and no credentials', async () => {
    const { suggestAssociationWithJev } = await import('./jev');
    const options = [{ id: 'id', title: '标题' }];
    for (const answer of [
      { type: 'choice', choice: 'none', probabilities: { none: 1, candidate_0: 0 } },
      { type: 'choice', choice: 'candidate_1', probabilities: { none: 0, candidate_0: 1 } },
      { type: 'choice', choice: 'candidate_0', probabilities: { none: 1, candidate_0: 1 } },
      { type: 'choice', choice: 'candidate_0', probabilities: { none: 0, candidate_0: 1, forged: 0 } },
    ]) expect(await suggestAssociationWithJev('担忧', options, 'key', undefined, transport({ answers: { association: answer } }))).toBeNull();
    const fetcher = transport({});
    expect(await suggestAssociationWithJev('担忧', options, '', undefined, fetcher)).toBeNull();
    expect(fetcher).not.toHaveBeenCalled();
  });
});
