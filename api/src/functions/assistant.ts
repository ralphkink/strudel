import { app, type HttpRequest, type HttpResponseInit, type InvocationContext } from '@azure/functions';
import { SseParser, type AssistEvent } from '../../../shared/ai';
import {
  AI_LIMITS,
  buildOpenAiRequest,
  decideUsage,
  parseAssistBody,
  rateLimits,
  translateOpenAiEvent,
  USAGE_ID,
  type AssistRequest,
  type UsageDoc,
} from '../assistant';
import { cosmosStatus, itemsContainer } from '../cosmos';
import { error } from '../http';
import { ownerOf, parsePrincipal } from '../logic';

const OPENAI_URL = 'https://api.openai.com/v1/responses';
/**
 * Upper bound for one request, from the call to OpenAI to the last streamed event. Streamed responses are not cut
 * at the ~45 s limit of managed functions (a 70 s stream passed the probe in .github/workflows/stream-probe.yml).
 */
const TOTAL_TIMEOUT_MS = Number(process.env.AI_TIMEOUT_MS) || 120_000;
const HEARTBEAT_MS = 10_000;

type UsageOutcome = { ok: true; creditsLeft: number } | { ok: false; response: HttpResponseInit };

/** Charges the request's credits. Retries when another request updated the counter at the same time. */
async function chargeUsage(ownerId: string, credits: number): Promise<UsageOutcome> {
  const container = itemsContainer();
  const limits = rateLimits();
  for (let attempt = 0; attempt < 4; attempt++) {
    let existing: UsageDoc | null = null;
    try {
      const { resource } = await container.item(USAGE_ID, ownerId).read<UsageDoc>();
      existing = resource && resource.docType === 'ai-usage' ? resource : null;
    } catch (err) {
      if (cosmosStatus(err) !== 404) throw err;
    }
    const decision = decideUsage({ ownerId, existing, now: new Date(), limits, credits });
    if (!decision.allowed) {
      const response = error(429, decision.message, { retryAfterSeconds: decision.retryAfterSeconds, creditsLeft: decision.creditsLeft });
      response.headers = { ...(response.headers as Record<string, string>), 'Retry-After': String(decision.retryAfterSeconds) };
      return { ok: false, response };
    }
    const { _etag, ...doc } = decision.doc;
    try {
      if (existing) {
        await container.item(USAGE_ID, ownerId).replace(doc, { accessCondition: { type: 'IfMatch', condition: _etag ?? '' } });
      } else {
        await container.items.create(doc);
      }
      return { ok: true, creditsLeft: decision.creditsLeft };
    } catch (err) {
      const status = cosmosStatus(err);
      if (status !== 409 && status !== 412) throw err;
    }
  }
  return { ok: false, response: error(429, 'Too many assistant requests at the same time. Try again.') };
}

async function callOpenAi(apiKey: string, request: AssistRequest, ownerId: string, signal: AbortSignal, summary: boolean) {
  return fetch(OPENAI_URL, {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json', Accept: 'text/event-stream' },
    body: JSON.stringify(buildOpenAiRequest(request, ownerId, { stream: true, summary })),
    signal,
  });
}

/** True for a refusal of reasoning summaries (for example an organization that is not verified for them). */
function isSummaryRefusal(status: number, body: unknown): boolean {
  if (status !== 400) return false;
  const err = (body as { error?: { param?: unknown; message?: unknown } } | undefined)?.error;
  return String(err?.param ?? '').includes('summary') || /summar/i.test(String(err?.message ?? ''));
}

async function assist(request: HttpRequest, context: InvocationContext): Promise<HttpResponseInit> {
  const principal = parsePrincipal(request.headers.get('x-ms-client-principal'));
  if (!principal) return error(401, 'Sign in to use the assistant.');
  const ownerId = ownerOf(principal);
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) return error(503, 'The assistant is not configured.');

  const length = Number(request.headers.get('content-length') ?? 0);
  if (length > AI_LIMITS.body * 4) return error(413, 'The request body is too large.');
  const parsed = parseAssistBody(await request.text());
  if (!parsed.ok) return error(400, parsed.error);

  let usage: UsageOutcome;
  try {
    usage = await chargeUsage(ownerId, parsed.value.credits);
  } catch (err) {
    context.error('ai.usage failed', cosmosStatus(err));
    return error(503, 'The assistant is not available right now. Try again later.');
  }
  if (!usage.ok) return usage.response;
  const creditsLeft = usage.creditsLeft;

  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), TOTAL_TIMEOUT_MS);
  let upstream: Response;
  try {
    upstream = await callOpenAi(apiKey, parsed.value, ownerId, abort.signal, true);
    if (!upstream.ok) {
      const body: unknown = await upstream.json().catch(() => undefined);
      if (isSummaryRefusal(upstream.status, body)) {
        context.warn('ai.openai reasoning summaries refused; retrying without them');
        upstream = await callOpenAi(apiKey, parsed.value, ownerId, abort.signal, false);
      } else {
        upstream = new Response(JSON.stringify(body ?? {}), { status: upstream.status });
      }
    }
  } catch (err) {
    clearTimeout(timer);
    const timeout = abort.signal.aborted;
    context.warn('ai.openai request failed', timeout ? 'timeout' : err instanceof Error ? err.name : 'error');
    return timeout
      ? error(504, 'The assistant took too long. Try a lower effort or a simpler request.')
      : error(502, 'The assistant could not be reached. Try again later.');
  }

  if (!upstream.ok || !upstream.body) {
    clearTimeout(timer);
    // Log the status and OpenAI's error code only; never the prompt, the code or the key.
    const body = (await upstream.json().catch(() => undefined)) as { error?: { code?: string; type?: string } } | undefined;
    context.warn('ai.openai error', upstream.status, body?.error?.code ?? body?.error?.type ?? '');
    if (upstream.status === 429) return error(503, 'The assistant is busy right now. Try again in a minute.');
    if (upstream.status === 400) return error(400, 'The assistant could not process this request.');
    return error(502, 'The assistant is not available right now. Try again later.');
  }

  const encoder = new TextEncoder();
  const decoder = new TextDecoder();
  const reader = upstream.body.getReader();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      // The browser may have gone away; writing to a cancelled stream throws.
      const write = (text: string) => {
        try {
          controller.enqueue(encoder.encode(text));
        } catch {
          // Ignored.
        }
      };
      const send = (event: AssistEvent) => write(`data: ${JSON.stringify(event)}\n\n`);
      const heartbeat = setInterval(() => write(': keep-alive\n\n'), HEARTBEAT_MS);
      const parser = new SseParser();
      let finished = false;
      try {
        while (!finished) {
          const { done, value } = await reader.read();
          if (done) break;
          for (const raw of parser.push(decoder.decode(value, { stream: true }))) {
            const event = translateOpenAiEvent(raw, creditsLeft);
            if (!event) continue;
            if (event.type === 'error') context.warn('ai.openai stream error', (raw as { type?: string }).type);
            finished = event.type === 'error' || event.type === 'result';
            send(event);
            if (finished) break;
          }
        }
        if (!finished) send({ type: 'error', message: 'The assistant stopped without an answer. Try again.' });
      } catch {
        const timeout = abort.signal.aborted;
        context.warn('ai.openai stream failed', timeout ? 'timeout' : 'error');
        send({
          type: 'error',
          message: timeout
            ? 'The assistant took too long. Try a lower effort or a simpler request.'
            : 'The connection to the assistant broke. Try again.',
        });
      } finally {
        clearInterval(heartbeat);
        clearTimeout(timer);
        if (!finished) abort.abort();
        reader.cancel().catch(() => {});
        try {
          controller.close();
        } catch {
          // Already cancelled.
        }
      }
    },
    cancel() {
      clearTimeout(timer);
      abort.abort();
    },
  });

  return {
    status: 200,
    // The DOM and Node.js typings of ReadableStream differ; both describe the same web stream.
    body: stream as unknown as HttpResponseInit['body'],
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'X-Accel-Buffering': 'no',
    },
  };
}

app.http('ai-assist', { route: 'ai/assist', methods: ['POST'], authLevel: 'anonymous', handler: assist });
