import { describe, expect, it } from 'vitest';
import { partialJsonString, SseParser } from '../shared/ai';
import {
  buildOpenAiRequest,
  decideUsage,
  parseAssistBody,
  parseOpenAiResponse,
  safetyIdentifier,
  stripFences,
  translateOpenAiEvent,
  type AssistRequest,
  type UsageDoc,
} from '../api/src/assistant';
import { createAssistantApi } from '../src/core/assistant';

const limits = { perMinute: 2, creditsPerDay: 6 };
const now = new Date('2026-12-12T10:00:00Z');
const usage = (patch: Partial<UsageDoc>): UsageDoc => ({
  id: 'ai-usage',
  ownerId: 'github:1',
  docType: 'ai-usage',
  day: '2026-12-12',
  used: 0,
  recent: [],
  ...patch,
});

describe('parseAssistBody', () => {
  it('accepts a prompt with optional code', () => {
    expect(parseAssistBody(JSON.stringify({ prompt: ' faster ', code: 's("bd")' }))).toEqual({
      ok: true,
      value: { prompt: 'faster', code: 's("bd")', selection: '', cursor: null, model: 'gpt-6.2-sol', effort: 'low', credits: 2 },
    });
    expect(parseAssistBody(JSON.stringify({ prompt: 'x', model: 'gpt-6.3-astra', effort: 'high' }))).toMatchObject({
      ok: true,
      value: { model: 'gpt-6.3-astra', effort: 'high', credits: 24 },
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

  it('accepts a selection only when it is part of the code', () => {
    expect(parseAssistBody(JSON.stringify({ prompt: 'x', code: 'a\nb', selection: 'b' }))).toMatchObject({ ok: true, value: { selection: 'b' } });
    expect(parseAssistBody(JSON.stringify({ prompt: 'x', code: 'a', selection: 'zzz' })).ok).toBe(false);
    expect(parseAssistBody(JSON.stringify({ prompt: 'x', code: 'a', selection: 3 })).ok).toBe(false);
  });

  it('accepts a cursor position inside the code, without a selection', () => {
    expect(parseAssistBody(JSON.stringify({ prompt: 'x', code: 'ab', cursor: 1 }))).toMatchObject({ ok: true, value: { cursor: 1 } });
    expect(parseAssistBody(JSON.stringify({ prompt: 'x', code: 'ab', cursor: 2 })).ok).toBe(true);
    expect(parseAssistBody(JSON.stringify({ prompt: 'x', code: 'ab', cursor: 3 })).ok).toBe(false);
    expect(parseAssistBody(JSON.stringify({ prompt: 'x', code: 'ab', cursor: -1 })).ok).toBe(false);
    expect(parseAssistBody(JSON.stringify({ prompt: 'x', code: 'ab', cursor: 1.5 })).ok).toBe(false);
    expect(parseAssistBody(JSON.stringify({ prompt: 'x', code: 'ab', cursor: 1, selection: 'a' })).ok).toBe(false);
  });

  it('accepts only allow-listed models and efforts', () => {
    expect(parseAssistBody(JSON.stringify({ prompt: 'x', model: 'gpt-4o' })).ok).toBe(false);
    expect(parseAssistBody(JSON.stringify({ prompt: 'x', effort: 'xhigh' })).ok).toBe(false);
  });
});

describe('buildOpenAiRequest', () => {
  const request: AssistRequest = { prompt: 'add hats', code: 's("bd")', selection: '', cursor: null, model: 'gpt-6-luna', effort: 'medium', credits: 2 };

  it('sends no account id, does not store the response and asks for structured output', () => {
    const body = buildOpenAiRequest(request, 'github:123', { stream: true });
    expect(body).toMatchObject({
      model: 'gpt-6-luna',
      store: false,
      stream: true,
      reasoning: { effort: 'medium', summary: 'auto' },
      max_output_tokens: 16_000,
    });
    expect(JSON.stringify(body)).not.toContain('github:123');
    expect(body.safety_identifier).toBe(safetyIdentifier('github:123'));
    expect((body.text as { format: { type: string } }).format.type).toBe('json_schema');
    expect(JSON.stringify(body.input)).toContain('s(\\"bd\\")');
  });

  it('marks the cursor and asks only for the code to insert there', () => {
    const body = buildOpenAiRequest({ ...request, code: 'setcps(1)\ns("bd")', cursor: 9 }, 'github:1');
    const content = (body.input as { content: string }[])[0]!.content;
    expect(content).toContain('setcps(1)<cursor/>\ns("bd")');
    expect(content).toContain('only the new code to insert at the cursor');
  });

  it('asks for a replacement of the selection only, with the whole code as context', () => {
    const body = buildOpenAiRequest({ ...request, code: 'setcps(1)\ns("bd sd")', selection: 's("bd sd")' }, 'github:1');
    const input = JSON.stringify(body.input);
    expect(input).toContain('Selected part to change');
    expect(input).toContain('setcps(1)');
    expect(input).toContain('only the replacement for the selected part');
    expect(JSON.stringify(buildOpenAiRequest(request, 'github:1').input)).not.toContain('Selected part');
  });

  it('can leave out reasoning summaries', () => {
    expect(buildOpenAiRequest(request, 'github:1', { summary: false }).reasoning).toEqual({ effort: 'medium' });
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
  const decide = (existing: UsageDoc | null, credits = 2) => decideUsage({ ownerId: 'github:1', existing, now, limits, credits });

  it('charges the first request of a day', () => {
    expect(decide(null)).toMatchObject({ allowed: true, creditsLeft: 4, doc: { used: 2, day: '2026-12-12' } });
  });

  it('resets the daily credits on a new day', () => {
    expect(decide(usage({ day: '2026-12-11', used: 6 }))).toMatchObject({ allowed: true, doc: { used: 2 } });
  });

  it('refuses requests that exceed the credits left until midnight UTC', () => {
    expect(decide(usage({ used: 6 }), 1)).toMatchObject({ allowed: false, creditsLeft: 0, retryAfterSeconds: 14 * 3600 });
    const partial = decide(usage({ used: 5 }), 2);
    expect(partial).toMatchObject({ allowed: false, creditsLeft: 1 });
    expect(decide(usage({ used: 5 }), 1)).toMatchObject({ allowed: true, creditsLeft: 0 });
  });

  it('refuses bursts within a minute', () => {
    const t = now.getTime();
    expect(decide(usage({ recent: [t - 50_000, t - 10_000] }))).toMatchObject({ allowed: false, retryAfterSeconds: 10 });
    expect(decide(usage({ recent: [t - 70_000] }))).toMatchObject({ allowed: true, doc: { recent: [t] } });
  });
});

describe('streaming', () => {
  it('splits server-sent events across chunks', () => {
    const parser = new SseParser();
    expect(parser.push('event: x\ndata: {"a":')).toEqual([]);
    expect(parser.push('1}\n\n: keep-alive\n\ndata: {"b":2}\r\n\r\n')).toEqual([{ a: 1 }, { b: 2 }]);
  });

  it('maps OpenAI events to browser events', () => {
    expect(translateOpenAiEvent({ type: 'response.reasoning_summary_text.delta', delta: 'Plan' }, 5)).toEqual({ type: 'reasoning', delta: 'Plan' });
    expect(translateOpenAiEvent({ type: 'response.output_text.delta', delta: '{"ex' }, 5)).toEqual({ type: 'output', delta: '{"ex' });
    expect(translateOpenAiEvent({ type: 'response.created' }, 5)).toBeNull();
    const response = { status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text: '{"explanation":"ok","code":"s(1)"}' }] }] };
    expect(translateOpenAiEvent({ type: 'response.completed', response }, 5)).toEqual({ type: 'result', code: 's(1)', explanation: 'ok', creditsLeft: 5 });
    expect(translateOpenAiEvent({ type: 'response.failed', response: {} }, 5)).toMatchObject({ type: 'error' });
  });

  it('reads string fields from incomplete JSON', () => {
    const text = '{"explanation":"Adds \\"hats\\".","code":"s(\\"bd\\")\\n  .ga';
    expect(partialJsonString(text, 'explanation')).toBe('Adds "hats".');
    expect(partialJsonString(text, 'code')).toBe('s("bd")\n  .ga');
    expect(partialJsonString('{"expla', 'explanation')).toBeNull();
    expect(partialJsonString('{"code":"a\\u00', 'code')).toBe('a');
  });
});

describe('createAssistantApi', () => {
  const sse = (events: unknown[]) =>
    Promise.resolve(
      new Response(events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join(''), { status: 200, headers: { 'content-type': 'text/event-stream' } }),
    );
  const request = { prompt: 'p', code: 'c', model: 'gpt-6.2-sol', effort: 'low' } as const;

  it('posts the request and reports progress until the result', async () => {
    let seen: { url: string; init?: RequestInit } | null = null;
    const reasoning: string[] = [];
    const output: string[] = [];
    const api = createAssistantApi((url, init) => {
      seen = { url, init };
      return sse([
        { type: 'reasoning', delta: 'Thinking' },
        { type: 'output', delta: '{"explanation"' },
        { type: 'result', code: 'x', explanation: 'y', creditsLeft: 4 },
      ]);
    });
    await expect(api.assist(request, { onReasoning: (d) => reasoning.push(d), onOutput: (d) => output.push(d) })).resolves.toEqual({
      code: 'x',
      explanation: 'y',
      creditsLeft: 4,
    });
    expect(seen!.url).toBe('/api/ai/assist');
    expect(JSON.parse(String(seen!.init?.body))).toEqual(request);
    expect(reasoning).toEqual(['Thinking']);
    expect(output).toEqual(['{"explanation"']);
  });

  it('reports errors from the stream and from the API', async () => {
    await expect(createAssistantApi(() => sse([{ type: 'error', message: 'Too slow.' }])).assist(request)).rejects.toMatchObject({ message: 'Too slow.' });
    await expect(createAssistantApi(() => sse([])).assist(request)).rejects.toMatchObject({ status: 502 });
    const limited = createAssistantApi(() =>
      Promise.resolve(new Response(JSON.stringify({ error: 'No credits.', creditsLeft: 0 }), { status: 429, headers: { 'content-type': 'application/json' } })),
    );
    await expect(limited.assist(request)).rejects.toMatchObject({ status: 429, message: 'No credits.', body: { creditsLeft: 0 } });
  });
});
