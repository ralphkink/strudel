// AI assistant logic without Azure dependencies, so it can be unit-tested.
// The browser sends a prompt and the current code to /api/ai/assist; only the API talks to OpenAI.

import { createHash } from 'node:crypto';
import {
  DEFAULT_AI_EFFORT,
  DEFAULT_AI_MODEL,
  DEFAULT_DAILY_CREDITS,
  EFFORT_MAX_OUTPUT_TOKENS,
  findModel,
  isEffort,
  requestCredits,
  type AiEffort,
  type AssistEvent,
} from '../../shared/ai';
import type { Validation } from '../../shared/model';

export const AI_LIMITS = {
  prompt: 2000,
  code: 20_000,
  /** Upper bound of the request body in characters (JSON overhead included). */
  body: 50_000,
};

export interface AssistRequest {
  prompt: string;
  /** The code in the editor. Empty to write a new pattern. */
  code: string;
  /** The selected part of `code` to change. Empty to change the whole code. */
  selection: string;
  /** Insert mode: the cursor position in `code` where the answer is inserted, or null. */
  cursor: number | null;
  model: string;
  effort: AiEffort;
  /** Credits this request costs against the daily budget. */
  credits: number;
}

export interface AssistResult {
  code: string;
  explanation: string;
}

export function parseAssistBody(text: string): Validation<AssistRequest> {
  if (text.length > AI_LIMITS.body) return { ok: false, error: 'The request body is too large.' };
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return { ok: false, error: 'The request body must be valid JSON.' };
  }
  if (typeof body !== 'object' || body === null) return { ok: false, error: 'The request body must be an object.' };
  const { prompt, code, selection, cursor, model: modelId, effort: effortValue } = body as {
    prompt?: unknown;
    code?: unknown;
    selection?: unknown;
    cursor?: unknown;
    model?: unknown;
    effort?: unknown;
  };
  if (typeof prompt !== 'string' || !prompt.trim()) return { ok: false, error: 'Describe what the assistant should do.' };
  if (prompt.length > AI_LIMITS.prompt) return { ok: false, error: `The request is limited to ${AI_LIMITS.prompt} characters.` };
  if (code !== undefined && typeof code !== 'string') return { ok: false, error: 'code must be a string.' };
  if ((code ?? '').length > AI_LIMITS.code) {
    return { ok: false, error: `The code is too long for the assistant (limit ${AI_LIMITS.code} characters).` };
  }
  if (selection !== undefined && typeof selection !== 'string') return { ok: false, error: 'selection must be a string.' };
  if ((selection ?? '').length > AI_LIMITS.code) return { ok: false, error: 'The selection is too long for the assistant.' };
  if (selection && !(code ?? '').includes(selection)) return { ok: false, error: 'The selection must be part of the code.' };
  if (cursor !== undefined && cursor !== null) {
    if (typeof cursor !== 'number' || !Number.isInteger(cursor) || cursor < 0 || cursor > (code ?? '').length) {
      return { ok: false, error: 'cursor must be a position in the code.' };
    }
    if (selection) return { ok: false, error: 'Send either a selection or a cursor position.' };
  }
  const model = findModel(modelId ?? DEFAULT_AI_MODEL);
  if (!model) return { ok: false, error: 'This model is not available.' };
  const effort = effortValue ?? DEFAULT_AI_EFFORT;
  if (!isEffort(effort)) return { ok: false, error: 'This effort level is not available.' };
  return {
    ok: true,
    value: { prompt: prompt.trim(), code: code ?? '', selection: selection ?? '', cursor: typeof cursor === 'number' ? cursor : null, model: model.id, effort, credits: requestCredits(model, effort) },
  };
}

export const INSTRUCTIONS = `You are the coding assistant of Strudel Studio, a live-coding music editor that runs Strudel (the JavaScript port of TidalCycles) in the browser.
You write or change Strudel code as the user asks.

Rules for the code:
- Return complete, runnable Strudel code that replaces the whole editor content. Never return a diff.
- When the request names a selected part of the code, that part is the subject: return in "code" only its replacement,
  which is put exactly where the selection was. Use the rest of the code as context only, keep the indentation of the
  selection, and make sure the whole code still runs after the replacement.
- When the request marks a cursor position with <cursor/>, return in "code" only the new code that is inserted there.
  Use the rest of the code as context only, match its indentation, start or end with a line break where the insertion
  needs one, and make sure the whole code still runs after the insertion.
- Use only functions that exist in Strudel, e.g. note, n, s, sound, stack, cat, seq, $:, setcps, scale, chord, voicing, arrange, and effects such as lpf, hpf, room, delay, gain, pan, crush, shape, jux, rev, fast, slow, every, sometimes, degradeBy, euclid via mini-notation "bd(3,8)".
- Prefer mini-notation for rhythms and melodies. Use the default sample names (bd, sd, hh, oh, cp, rim, lt, mt, ht, cr, rd, perc, casio, jazz, metal, east, crow, insect, wind, numbers) and the built-in synths (sine, square, sawtooth, triangle, supersaw) or GM soundfonts (e.g. gm_acoustic_bass, gm_epiano1) unless the user's code loads other samples.
- When changing existing code, keep its structure, style, tempo and comments unless the user asks otherwise, and change only what the request requires.
- Do not use markdown fences inside the code. Short comments in the code are welcome.
- Do not load sounds from URLs that the user did not provide.

The explanation is one to three short sentences that say what you did, in the language of the user's request.
If the request is not about Strudel or music code, return the unchanged code and explain briefly that you can only help with Strudel patterns.`;

export function isAiConfigured(): boolean {
  return Boolean(process.env.OPENAI_API_KEY);
}

/** A stable, non-reversible id for OpenAI's abuse detection, so no account id leaves the app. */
export function safetyIdentifier(ownerId: string): string {
  return createHash('sha256').update(`strudel-studio:${ownerId}`).digest('hex').slice(0, 64);
}

/** Body of POST https://api.openai.com/v1/responses. */
export function buildOpenAiRequest(
  request: AssistRequest,
  ownerId: string,
  options: { stream?: boolean; summary?: boolean } = {},
): Record<string, unknown> {
  const context = request.cursor !== null
    ? `Current code in the editor (context only), with the cursor marked as <cursor/>:\n<code>\n${request.code.slice(0, request.cursor)}<cursor/>${request.code.slice(request.cursor)}\n</code>\n\nReturn in "code" only the new code to insert at the cursor.`
    : request.selection
    ? `Current code in the editor (context only):\n<code>\n${request.code}\n</code>\n\nSelected part to change:\n<selection>\n${request.selection}\n</selection>\n\nReturn in "code" only the replacement for the selected part.`
    : request.code.trim()
      ? `Current code in the editor:\n<code>\n${request.code}\n</code>`
      : 'The editor is empty. Write a new pattern.';
  return {
    model: request.model,
    instructions: INSTRUCTIONS,
    input: [{ role: 'user', content: `${context}\n\nRequest:\n${request.prompt}` }],
    reasoning: options.summary === false ? { effort: request.effort } : { effort: request.effort, summary: 'auto' },
    max_output_tokens: EFFORT_MAX_OUTPUT_TOKENS[request.effort],
    stream: options.stream ?? false,
    store: false,
    safety_identifier: safetyIdentifier(ownerId),
    text: {
      format: {
        type: 'json_schema',
        name: 'strudel_code',
        strict: true,
        schema: {
          type: 'object',
          properties: {
            explanation: { type: 'string', description: 'One to three sentences about the change.' },
            code: { type: 'string', description: 'The complete Strudel code for the editor.' },
          },
          required: ['explanation', 'code'],
          additionalProperties: false,
        },
      },
    },
  };
}

/** Removes markdown fences in case the model adds them despite the instructions. */
export function stripFences(code: string): string {
  const match = /^\s*```[a-z]*\s*\n([\s\S]*?)\n?```\s*$/i.exec(code);
  return match?.[1] ?? code;
}

/** Reads the structured result from a Responses API response body. */
export function parseOpenAiResponse(body: unknown): Validation<AssistResult> {
  const response = body as {
    status?: string;
    incomplete_details?: { reason?: string } | null;
    output?: { type?: string; content?: { type?: string; text?: string; refusal?: string }[] }[];
  };
  if (response?.status === 'incomplete') {
    return { ok: false, error: `The assistant stopped early (${response.incomplete_details?.reason ?? 'incomplete'}). Try a shorter request.` };
  }
  let text = '';
  for (const item of response?.output ?? []) {
    if (item.type !== 'message') continue;
    for (const part of item.content ?? []) {
      if (part.type === 'refusal') return { ok: false, error: 'The assistant declined this request.' };
      if (part.type === 'output_text' && typeof part.text === 'string') text += part.text;
    }
  }
  if (!text) return { ok: false, error: 'The assistant returned no answer.' };
  try {
    const parsed = JSON.parse(text) as Partial<AssistResult>;
    if (typeof parsed.code !== 'string' || typeof parsed.explanation !== 'string') throw new Error('shape');
    const code = stripFences(parsed.code);
    if (code.length > AI_LIMITS.code * 2) return { ok: false, error: 'The assistant returned too much code.' };
    return { ok: true, value: { code, explanation: parsed.explanation.trim().slice(0, 1000) } };
  } catch {
    return { ok: false, error: 'The assistant returned an unreadable answer.' };
  }
}

/** Per-user usage, stored as one document per account in the items container. */
export interface UsageDoc {
  id: typeof USAGE_ID;
  ownerId: string;
  docType: 'ai-usage';
  /** UTC day of `used`, "YYYY-MM-DD". */
  day: string;
  /** Credits used on `day`. */
  used: number;
  /** Request times (ms) within the last minute. */
  recent: number[];
  _etag?: string;
}

export const USAGE_ID = 'ai-usage';

export interface RateLimits {
  perMinute: number;
  creditsPerDay: number;
}

export function rateLimits(env: Record<string, string | undefined> = process.env): RateLimits {
  const read = (value: string | undefined, fallback: number) => {
    const n = Number(value);
    return Number.isInteger(n) && n > 0 ? n : fallback;
  };
  return { perMinute: read(env.AI_LIMIT_PER_MINUTE, 5), creditsPerDay: read(env.AI_CREDITS_PER_DAY, DEFAULT_DAILY_CREDITS) };
}

export type UsageDecision =
  | { allowed: true; doc: UsageDoc; creditsLeft: number }
  | { allowed: false; retryAfterSeconds: number; message: string; creditsLeft: number };

/** Charges one request's credits against the user's daily budget, or refuses it. */
export function decideUsage(args: {
  ownerId: string;
  existing: UsageDoc | null;
  now: Date;
  limits: RateLimits;
  credits: number;
}): UsageDecision {
  const { ownerId, existing, now, limits, credits } = args;
  const day = now.toISOString().slice(0, 10);
  const time = now.getTime();
  const used = existing && existing.day === day ? (existing.used ?? 0) : 0;
  const creditsLeft = Math.max(0, limits.creditsPerDay - used);
  const recent = (existing?.recent ?? []).filter((t) => t > time - 60_000 && t <= time);
  if (credits > creditsLeft) {
    const midnight = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1);
    return {
      allowed: false,
      creditsLeft,
      retryAfterSeconds: Math.ceil((midnight - time) / 1000),
      message:
        creditsLeft > 0
          ? `This request needs ${credits} credits, ${creditsLeft} are left today. Choose a smaller model or a lower effort, or wait until midnight UTC.`
          : 'You have used all assistant credits for today. They reset at midnight UTC.',
    };
  }
  if (recent.length >= limits.perMinute) {
    const oldest = Math.min(...recent);
    return {
      allowed: false,
      creditsLeft,
      retryAfterSeconds: Math.max(1, Math.ceil((oldest + 60_000 - time) / 1000)),
      message: 'Too many assistant requests in a short time. Wait a moment and try again.',
    };
  }
  return {
    allowed: true,
    creditsLeft: creditsLeft - credits,
    doc: { id: USAGE_ID, ownerId, docType: 'ai-usage', day, used: used + credits, recent: [...recent, time], _etag: existing?._etag },
  };
}

/**
 * Maps one OpenAI Responses streaming event to the event for the browser, or null to skip it.
 * The final result is checked like a non-streamed response.
 */
export function translateOpenAiEvent(event: unknown, creditsLeft: number): AssistEvent | null {
  const e = event as { type?: string; delta?: unknown; response?: unknown; message?: unknown; error?: { message?: unknown } };
  switch (e?.type) {
    case 'response.reasoning_summary_text.delta':
      return typeof e.delta === 'string' ? { type: 'reasoning', delta: e.delta } : null;
    case 'response.reasoning_summary_part.added':
      return { type: 'reasoning', delta: '\n\n' };
    case 'response.output_text.delta':
      return typeof e.delta === 'string' ? { type: 'output', delta: e.delta } : null;
    case 'response.completed':
    case 'response.incomplete': {
      const result = parseOpenAiResponse(e.response);
      return result.ok ? { type: 'result', ...result.value, creditsLeft } : { type: 'error', message: result.error };
    }
    case 'response.failed':
      return { type: 'error', message: 'The assistant failed. Try again.' };
    case 'error':
      return { type: 'error', message: 'The assistant failed. Try again.' };
    default:
      return null;
  }
}

/** Credits left today from a stored usage document. */
export function creditsLeftToday(existing: UsageDoc | null, now: Date, limits: RateLimits): number {
  const used = existing && existing.day === now.toISOString().slice(0, 10) ? (existing.used ?? 0) : 0;
  return Math.max(0, limits.creditsPerDay - used);
}
