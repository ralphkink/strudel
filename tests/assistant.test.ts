import { describe, expect, it } from 'vitest';
import {
  aiConfig,
  buildOpenAiRequest,
  decideUsage,
  parseAssistBody,
  parseOpenAiResponse,
  safetyIdentifier,
  stripFences,
  type UsageDoc,
} from '../api/src/assistant';
import { createAssistantApi } from '../src/core/assistant';

const limits = { perMinute: 2, perDay: 3 };
const now = new Date('2026-12-12T10:00:00Z');
const usage = (patch: Partial<UsageDoc>): UsageDoc => ({
  id: 'ai-usage',
  ownerId: 'github:1',
  docType: 'ai-usage',
  day: '2026-12-12',
  count: 0,
  recent: [],
  ...patch,
});

describe('parseAssistBody', () => {
  it('accepts a prompt with optional code', () => {
    expect(parseAssistBody(JSON.stringify({ prompt: ' faster ', code: 's("bd")' }))).toEqual({
      ok: true,
      value: { prompt: 'faster', code: 's("bd")' },
    });
    expect(parseAssistBody(JSON.stringify({ prompt: 'new beat' }))).toMatchObject({ ok: true, value: { code: '' } });
  });

  it('rejects empty, oversized or malformed requests', () => {
    expect(parseAssistBody(JSON.stringify({ prompt: '  ' })).ok).toBe(false);
    expect(parseAssistBody(JSON.stringify({ prompt: 'x'.repeat(2001) })).ok).toBe(false);
    expect(parseAssistBody(JSON.stringify({ prompt: 'x', code: 'y'.repeat(20_001) })).ok).toBe(false);
    expect(parseAssistBody(JSON.stringify({ prompt: 'x', code: 5 })).ok).toBe(false);
    expect(parseAssistBody('{').ok).toBe(false);
  });
});

describe('buildOpenAiRequest', () => {
  it('sends no account id, does not store the response and asks for structured output', () => {
    const body = buildOpenAiRequest(aiConfig({}), { prompt: 'add hats', code: 's("bd")' }, 'github:123');
    expect(body).toMatchObject({ model: 'gpt-6.2-sol', store: false, reasoning: { effort: 'low' } });
    expect(JSON.stringify(body)).not.toContain('github:123');
    expect(body.safety_identifier).toBe(safetyIdentifier('github:123'));
    expect((body.text as { format: { type: string } }).format.type).toBe('json_schema');
    expect(JSON.stringify(body.input)).toContain('s(\\"bd\\")');
  });

  it('reads the model and effort from settings', () => {
    expect(aiConfig({ OPENAI_MODEL: 'gpt-6-luna', OPENAI_REASONING_EFFORT: 'medium' })).toMatchObject({ model: 'gpt-6-luna', effort: 'medium' });
  });
});

describe('parseOpenAiResponse', () => {
  const reply = (text: string, extra: object = {}) => ({
    status: 'completed',
    output: [
      { type: 'reasoning', summary: [] },
      { type: 'message', content: [{ type: 'output_text', text }] },
    ],
    ...extra,
  });

  it('extracts code and explanation', () => {
    expect(parseOpenAiResponse(reply(JSON.stringify({ code: 's("bd*2")', explanation: ' Doubled. ' })))).toEqual({
      ok: true,
      value: { code: 's("bd*2")', explanation: 'Doubled.' },
    });
  });

  it('removes markdown fences around the code', () => {
    expect(stripFences('```js\ns("bd")\n```')).toBe('s("bd")');
    expect(stripFences('s("bd")')).toBe('s("bd")');
  });

  it('reports incomplete, refused or unreadable answers', () => {
    expect(parseOpenAiResponse({ status: 'incomplete', incomplete_details: { reason: 'max_output_tokens' } }).ok).toBe(false);
    expect(parseOpenAiResponse({ output: [{ type: 'message', content: [{ type: 'refusal', refusal: 'no' }] }] }).ok).toBe(false);
    expect(parseOpenAiResponse(reply('not json')).ok).toBe(false);
    expect(parseOpenAiResponse({}).ok).toBe(false);
  });
});

describe('decideUsage', () => {
  it('counts the first request of a day', () => {
    const decision = decideUsage({ ownerId: 'github:1', existing: null, now, limits });
    expect(decision).toMatchObject({ allowed: true, remainingToday: 2, doc: { count: 1, day: '2026-12-12' } });
  });

  it('resets the daily count on a new day', () => {
    const decision = decideUsage({ ownerId: 'github:1', existing: usage({ day: '2026-12-11', count: 3 }), now, limits });
    expect(decision).toMatchObject({ allowed: true, doc: { count: 1 } });
  });

  it('refuses requests over the daily limit until midnight UTC', () => {
    const decision = decideUsage({ ownerId: 'github:1', existing: usage({ count: 3 }), now, limits });
    expect(decision).toMatchObject({ allowed: false, retryAfterSeconds: 14 * 3600 });
  });

  it('refuses bursts within a minute', () => {
    const t = now.getTime();
    const decision = decideUsage({ ownerId: 'github:1', existing: usage({ count: 2, recent: [t - 50_000, t - 10_000] }), now, limits });
    expect(decision).toMatchObject({ allowed: false, retryAfterSeconds: 10 });
    const later = decideUsage({ ownerId: 'github:1', existing: usage({ count: 1, recent: [t - 70_000] }), now, limits });
    expect(later).toMatchObject({ allowed: true, doc: { recent: [t] } });
  });
});

describe('createAssistantApi', () => {
  const respond = (status: number, body: unknown) =>
    Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));

  it('posts the prompt and code to the app API', async () => {
    let seen: { url: string; init?: RequestInit } | null = null;
    const api = createAssistantApi((url, init) => {
      seen = { url, init };
      return respond(200, { code: 'x', explanation: 'y', remainingToday: 4 });
    });
    await expect(api.assist({ prompt: 'p', code: 'c' })).resolves.toEqual({ code: 'x', explanation: 'y', remainingToday: 4 });
    expect(seen!.url).toBe('/api/ai/assist');
    expect(JSON.parse(String(seen!.init?.body))).toEqual({ prompt: 'p', code: 'c' });
  });

  it('surfaces the API error message', async () => {
    const api = createAssistantApi(() => respond(429, { error: 'Too many requests.' }));
    await expect(api.assist({ prompt: 'p', code: '' })).rejects.toMatchObject({ status: 429, message: 'Too many requests.' });
  });
});
