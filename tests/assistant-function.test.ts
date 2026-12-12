// Runs the /api/ai/assist handler with a mocked Functions runtime, Cosmos DB and OpenAI.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const handlers = new Map<string, (request: unknown, context: unknown) => Promise<{ status?: number; body?: unknown; jsonBody?: unknown; headers?: Record<string, string> }>>();
// The API resolves @azure/functions from api/node_modules.
vi.mock('../api/node_modules/@azure/functions', () => ({
  app: { http: (name: string, options: { handler: never }) => handlers.set(name, options.handler), setup: () => {} },
}));

// In-memory Cosmos DB: documents by partition and id. `usage.doc` is the test account's usage document.
const store = new Map<string, Record<string, unknown>>();
const key = (pk: string, id: string) => `${pk}/${id}`;
const usage = {
  get doc() {
    return [...store.values()].find((d) => d.docType === 'ai-usage') ?? null;
  },
  set doc(doc: Record<string, unknown> | null) {
    for (const [k, d] of store) if (d.docType === 'ai-usage') store.delete(k);
    if (doc) store.set(key(String(doc.ownerId), String(doc.id)), doc);
  },
};
const put = async (doc: Record<string, unknown>) => {
  store.set(key(String(doc.ownerId), String(doc.id)), doc);
  return { resource: doc };
};
vi.mock('../api/src/cosmos', () => ({
  cosmosStatus: (err: { code?: number }) => err?.code,
  itemsContainer: () => ({
    item: (id: string, pk: string) => ({
      read: async () => {
        const doc = store.get(key(pk, id));
        if (!doc) throw { code: 404 };
        return { resource: { ...doc, _etag: 'e' } };
      },
      replace: put,
    }),
    items: {
      create: put,
      upsert: put,
      query: (spec: { query: string }) => ({
        fetchAll: async () => ({ resources: [...store.values()].filter((d) => spec.query.includes(`"${d.docType}"`)) }),
      }),
    },
  }),
}));

const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64');
const principal = encode({ identityProvider: 'github', userId: 'u1', userDetails: 'tester', userRoles: ['authenticated'] });
const stranger = encode({ identityProvider: 'github', userId: 'x9', userDetails: 'stranger', userRoles: ['authenticated'] });
const admin = encode({ identityProvider: 'aad', userId: 'a1', userDetails: 'RPKink@hotmail.com', userRoles: ['authenticated'] });
const lookalike = encode({ identityProvider: 'github', userId: 'g1', userDetails: 'rpkink@hotmail.com', userRoles: ['authenticated'] });
const context = { warn: vi.fn(), error: vi.fn(), log: vi.fn() };

function request(body: unknown, signedIn: boolean | string = true, method = 'POST') {
  const text = JSON.stringify(body);
  const who = signedIn === true ? principal : signedIn || null;
  return {
    method,
    headers: new Headers({ 'content-length': String(text.length), ...(who ? { 'x-ms-client-principal': who } : {}) }),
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
  let credits: typeof handler;
  const fetchMock = vi.fn();

  beforeEach(async () => {
    process.env.OPENAI_API_KEY = 'test-key';
    store.clear();
    store.set(key('system:config', 'allowlist'), { id: 'allowlist', ownerId: 'system:config', docType: 'allowlist', entries: ['tester'], blocked: [] });
    (await import('../api/src/access')).clearAccessCache();
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
    await import('../api/src/functions/assistant');
    handler = handlers.get('ai-assist');
    credits = handlers.get('ai-credits-reset');
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    delete process.env.OPENAI_API_KEY;
  });

  it('requires sign-in and an allowed model', async () => {
    expect((await handler!(request({ prompt: 'x' }, false), context)).status).toBe(401);
    expect((await handler!(request({ prompt: 'x' }, stranger), context)).status).toBe(403);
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

  it('reports credits and lets only the admin reset them', async () => {
    const today = new Date().toISOString().slice(0, 10);
    usage.doc = { id: 'ai-usage', ownerId: 'github:u1', docType: 'ai-usage', day: today, used: 30, recent: [] };
    expect((await credits!(request({}, true, 'GET'), context)).jsonBody).toEqual({ creditsLeft: 70, creditsPerDay: 100, canReset: false });
    expect((await credits!(request({}, true, 'POST'), context)).status).toBe(403);
    expect((await credits!(request({}, lookalike, 'POST'), context)).status).toBe(403);
    expect(usage.doc).toMatchObject({ used: 30 });

    usage.doc = { id: 'ai-usage', ownerId: 'aad:a1', docType: 'ai-usage', day: today, used: 100, recent: [] };
    expect((await credits!(request({}, admin, 'GET'), context)).jsonBody).toEqual({ creditsLeft: 0, creditsPerDay: 100, canReset: true });
    const reset = await credits!(request({}, admin, 'POST'), context);
    expect(reset.jsonBody).toEqual({ creditsLeft: 100, creditsPerDay: 100, canReset: true });
    expect(usage.doc).toMatchObject({ ownerId: 'aad:a1', used: 0 });
    expect((await credits!(request({}, false, 'POST'), context)).status).toBe(401);
  });
});
