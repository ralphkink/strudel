// AI assistant options shared by the web app and the API. The API accepts only these models and efforts.

export interface AiModel {
  id: string;
  label: string;
  description: string;
  /** Credits per request at effort "low"; higher efforts multiply it (see EFFORT_FACTOR). */
  credits: number;
}

export const AI_MODELS: readonly AiModel[] = [
  { id: 'gpt-6-luna', label: 'Luna', description: 'fast', credits: 1 },
  { id: 'gpt-6.1-terra', label: 'Terra', description: 'efficient', credits: 1 },
  { id: 'gpt-6.2-sol', label: 'Sol', description: 'balanced', credits: 2 },
  { id: 'gpt-6.3-astra', label: 'Astra', description: 'strongest', credits: 6 },
];

export const AI_EFFORTS = ['low', 'medium', 'high'] as const;
export type AiEffort = (typeof AI_EFFORTS)[number];

export const EFFORT_LABELS: Record<AiEffort, string> = { low: 'Low', medium: 'Medium', high: 'High' };

/** Reasoning tokens grow with the effort, and so do cost and time. */
export const EFFORT_FACTOR: Record<AiEffort, number> = { low: 1, medium: 2, high: 4 };

/** Output token budget (reasoning included) per effort. */
export const EFFORT_MAX_OUTPUT_TOKENS: Record<AiEffort, number> = { low: 8000, medium: 16_000, high: 32_000 };

export const DEFAULT_AI_MODEL = 'gpt-6.2-sol';
export const DEFAULT_AI_EFFORT: AiEffort = 'low';

/** Credits per account and UTC day. A request costs model credits × effort factor. */
export const DEFAULT_DAILY_CREDITS = 100;

export function findModel(id: unknown): AiModel | undefined {
  return AI_MODELS.find((model) => model.id === id);
}

export function isEffort(value: unknown): value is AiEffort {
  return typeof value === 'string' && (AI_EFFORTS as readonly string[]).includes(value);
}

export function requestCredits(model: AiModel, effort: AiEffort): number {
  return model.credits * EFFORT_FACTOR[effort];
}

/**
 * Reads the value of a string field from incomplete JSON, such as a structured answer that is still streaming.
 * Returns null while the field has not started.
 */
export function partialJsonString(text: string, field: string): string | null {
  const start = new RegExp(`"${field}"\\s*:\\s*"`).exec(text);
  if (!start) return null;
  let out = '';
  for (let i = start.index + start[0].length; i < text.length; i++) {
    const ch = text[i]!;
    if (ch === '"') return out;
    if (ch !== '\\') {
      out += ch;
      continue;
    }
    const next = text[i + 1];
    if (next === undefined) return out;
    if (next === 'u') {
      const hex = text.slice(i + 2, i + 6);
      if (hex.length < 4) return out;
      out += String.fromCharCode(parseInt(hex, 16));
      i += 5;
      continue;
    }
    out += ({ n: '\n', t: '\t', r: '\r', b: '\b', f: '\f' } as Record<string, string>)[next] ?? next;
    i += 1;
  }
  return out;
}

/** GET /api/ai/credits and POST /api/ai/credits/reset. */
export interface CreditsInfo {
  creditsLeft: number;
  creditsPerDay: number;
  /** True for admin accounts, which may reset their own daily credits. */
  canReset: boolean;
}

/** Events the API streams to the browser (server-sent events, JSON in `data:`). */
export type AssistEvent =
  | { type: 'reasoning'; delta: string }
  | { type: 'output'; delta: string }
  | { type: 'result'; code: string; explanation: string; creditsLeft: number }
  | { type: 'error'; message: string };

/** Splits a server-sent event stream into the JSON payloads of its `data:` lines. */
export class SseParser {
  private buffer = '';

  push(chunk: string): unknown[] {
    this.buffer += chunk.replace(/\r\n/g, '\n');
    const events: unknown[] = [];
    let index: number;
    while ((index = this.buffer.indexOf('\n\n')) >= 0) {
      const block = this.buffer.slice(0, index);
      this.buffer = this.buffer.slice(index + 2);
      const data = block
        .split('\n')
        .filter((line) => line.startsWith('data:'))
        .map((line) => line.slice(5).replace(/^ /, ''))
        .join('\n');
      if (!data || data === '[DONE]') continue;
      try {
        events.push(JSON.parse(data));
      } catch {
        // Ignore malformed events.
      }
    }
    return events;
  }
}
