// Runs the /api/ai/assist handler with a mocked Functions runtime, Cosmos DB and OpenAI.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const handlers = new Map<string, (request: unknown, context: unknown) => Promise<{ status?: number; body?: unknown; jsonBody?: unknown; headers?: Record<string, string> }>>();
// The API resolves @azure/functions from api/node_modules.
vi.mock('../api/node_modules/@azure/functions', () => ({
  app: { http: (name: string, options: { handler: never }) => handlers.set(name, options.handler), setup: () => {} },
}));

const usage = { doc: null as Record<string, unknown> | null };
vi.mock('../api/src/cosmos', () => ({
  cosmosStatus: (err: { code?: number }) => err?.code,
  itemsContainer: () => ({
    item: () => ({
      read: async () => {
        if (!usage.doc) throw { code: 404 };
        return { resource: { ...usage.doc, _etag: 'e' } };
      },
      replace: async (doc: Record<string, unknown>) => {
        usage.doc = doc;
        return { resource: doc };
      },
    }),
    items: {
      create: async (doc: Record<string, unknown>) => {
        usage.doc = doc;
        return { resource: doc };
      },
    },
  }),
}));

const principal = Buffer.from(JSON.stringify({ identityProvider: 'github', userId: 'u1', userRoles: ['authenticated'] })).toString('base64');
const context = { warn: vi.fn(), error: vi.fn(), log: vi.fn() };

function request(body: unknown, signedIn = true) {
  const text = JSON.stringify(body);
  return {
    headers: new Headers({ 'content-length': String(text.length), ...(signedIn ? { 'x-ms-client-principal': principal } : {}) }),
    text: async () => text,
  };
}

function openAiStream(events: unknown[]) {
  return new Response(events.map((e) => `event: x\ndata: ${JSON.stringify(e)}\n\n`).join(''), {
    status: 200,
    headers: { 'content-type': 'text/event-stream' },
  });
}

async function readAll(body: unknown): Promise<unknown[]> {
  const text = await new Response(body as ReadableStream).text();
  return text
    .split('\n\n')
    .filter((block) => block.startsWith('data: '))
    .map((block) => JSON.parse(block.slice(6)));
}

const answer = {
  status: 'completed',
  output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify({ explanation: 'Done.', code: 's("bd*2")' }) }] }],
};

describe('POST /api/ai/assist', () => {
  let handler: (typeof handlers extends Map<string, infer H> ? H : never) | undefined;
  const fetchMock = vi.fn();

  beforeEach(async () => {
    process.env.OPENAI_API_KEY = 'test-key';
    usage.doc = null;
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
    await import('../api/src/functions/assistant');
    handler = handlers.get('ai-assist');
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    delete process.env.OPENAI_API_KEY;
  });

  it('requires sign-in and an allowed model', async () => {
    expect((await handler!(request({ prompt: 'x' }, false), context)).status).toBe(401);
    expect((await handler!(request({ prompt: 'x', model: 'gpt-4o' }), context)).status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('streams reasoning, output and the result, and charges credits', async () => {
    fetchMock.mockResolvedValue(
      openAiStream([
        { type: 'response.created' },
        { type: 'response.reasoning_summary_text.delta', delta: 'Planning' },
        { type: 'response.output_text.delta', delta: '{"explanation"' },
        { type: 'response.completed', response: answer },
      ]),
    );
    const response = await handler!(request({ prompt: 'faster', code: 's("bd")', model: 'gpt-6-luna', effort: 'medium' }), context);
    expect(response.status).toBe(200);
    expect(response.headers?.['Content-Type']).toContain('text/event-stream');
    expect(await readAll(response.body)).toEqual([
      { type: 'reasoning', delta: 'Planning' },
      { type: 'output', delta: '{"explanation"' },
      { type: 'result', code: 's("bd*2")', explanation: 'Done.', creditsLeft: 98 },
    ]);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('https://api.openai.com/v1/responses');
    expect(JSON.parse(init.body)).toMatchObject({ model: 'gpt-6-luna', stream: true, reasoning: { effort: 'medium', summary: 'auto' } });
    expect(usage.doc).toMatchObject({ used: 2 });
  });

  it('retries without reasoning summaries when OpenAI refuses them', async () => {
    fetchMock
      .mockResolvedValueOnce(new Response(JSON.stringify({ error: { param: 'reasoning.summary', message: 'Organization must be verified' } }), { status: 400 }))
      .mockResolvedValueOnce(openAiStream([{ type: 'response.completed', response: answer }]));
    const response = await handler!(request({ prompt: 'x' }), context);
    expect(await readAll(response.body)).toMatchObject([{ type: 'result' }]);
    expect(JSON.parse(fetchMock.mock.calls[1]![1].body).reasoning).toEqual({ effort: 'low' });
  });

  it('reports an OpenAI error and a stream that ends without a result', async () => {
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ error: { code: 'rate_limit_exceeded' } }), { status: 429 }));
    expect((await handler!(request({ prompt: 'x' }), context)).status).toBe(503);
    fetchMock.mockResolvedValueOnce(openAiStream([{ type: 'response.output_text.delta', delta: '{' }]));
    const events = await readAll((await handler!(request({ prompt: 'x' }), context)).body);
    expect(events.at(-1)).toMatchObject({ type: 'error' });
  });

  it('refuses requests beyond the daily credits', async () => {
    usage.doc = { id: 'ai-usage', ownerId: 'github:u1', docType: 'ai-usage', day: new Date().toISOString().slice(0, 10), used: 95, recent: [] };
    const response = await handler!(request({ prompt: 'x', model: 'gpt-6.3-astra', effort: 'low' }), context);
    expect(response.status).toBe(429);
    expect(response.jsonBody).toMatchObject({ creditsLeft: 5 });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
