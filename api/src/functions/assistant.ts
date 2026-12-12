import { app, type HttpRequest, type HttpResponseInit, type InvocationContext } from '@azure/functions';
import {
  aiConfig,
  AI_LIMITS,
  buildOpenAiRequest,
  decideUsage,
  parseAssistBody,
  parseOpenAiResponse,
  rateLimits,
  USAGE_ID,
  type UsageDoc,
} from '../assistant';
import { cosmosStatus, itemsContainer } from '../cosmos';
import { error, json } from '../http';
import { ownerOf, parsePrincipal } from '../logic';

const OPENAI_URL = 'https://api.openai.com/v1/responses';
/** Managed functions of Static Web Apps time out after about 45 seconds. */
const OPENAI_TIMEOUT_MS = 38_000;

type UsageOutcome = { ok: true; remainingToday: number } | { ok: false; response: HttpResponseInit };

/** Counts the request against the user's limits. Retries when another request updated the counter at the same time. */
async function countUsage(ownerId: string): Promise<UsageOutcome> {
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
    const decision = decideUsage({ ownerId, existing, now: new Date(), limits });
    if (!decision.allowed) {
      const response = error(429, decision.message, { retryAfterSeconds: decision.retryAfterSeconds });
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
      return { ok: true, remainingToday: decision.remainingToday };
    } catch (err) {
      const status = cosmosStatus(err);
      if (status !== 409 && status !== 412) throw err;
    }
  }
  return { ok: false, response: error(429, 'Too many assistant requests at the same time. Try again.') };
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
    usage = await countUsage(ownerId);
  } catch (err) {
    context.error('ai.usage failed', cosmosStatus(err));
    return error(503, 'The assistant is not available right now. Try again later.');
  }
  if (!usage.ok) return usage.response;

  const config = aiConfig();
  let response: Response;
  try {
    response = await fetch(OPENAI_URL, {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(buildOpenAiRequest(config, parsed.value, ownerId)),
      signal: AbortSignal.timeout(OPENAI_TIMEOUT_MS),
    });
  } catch (err) {
    const timeout = err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError');
    context.warn('ai.openai request failed', timeout ? 'timeout' : err instanceof Error ? err.name : 'error');
    return timeout
      ? error(504, 'The assistant took too long. Try a simpler request.')
      : error(502, 'The assistant could not be reached. Try again later.');
  }

  const body: unknown = await response.json().catch(() => undefined);
  if (!response.ok) {
    // Log the status and OpenAI's error code only; never the prompt, the code or the key.
    const code = (body as { error?: { code?: string; type?: string } } | undefined)?.error;
    context.warn('ai.openai error', response.status, code?.code ?? code?.type ?? '');
    if (response.status === 429) return error(503, 'The assistant is busy right now. Try again in a minute.');
    if (response.status === 400) return error(400, 'The assistant could not process this request.');
    return error(502, 'The assistant is not available right now. Try again later.');
  }

  const result = parseOpenAiResponse(body);
  if (!result.ok) return error(502, result.error);
  return json(200, { ...result.value, remainingToday: usage.remainingToday });
}

app.http('ai-assist', { route: 'ai/assist', methods: ['POST'], authLevel: 'anonymous', handler: assist });
