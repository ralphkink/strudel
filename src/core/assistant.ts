// Client for the AI assistant. The browser only talks to the app's own API; the API calls OpenAI and streams
// the progress back as server-sent events.

import { SseParser, type AiEffort, type AssistEvent, type CreditsInfo } from '../../shared/ai';
import { ApiError } from './api';

export interface AssistRequest {
  prompt: string;
  code: string;
  /** The selected part of `code` that the answer replaces; empty for the whole code. */
  selection?: string;
  /** Insert mode: position in `code` where the answer is inserted. */
  cursor?: number;
  model: string;
  effort: AiEffort;
}

export interface AssistResponse {
  code: string;
  explanation: string;
  /** Credits left today for this account. */
  creditsLeft: number;
}

export interface AssistProgress {
  /** Reasoning summary text as it arrives. */
  onReasoning?: (delta: string) => void;
  /** Raw answer text (JSON) as it arrives. */
  onOutput?: (delta: string) => void;
}

export interface AssistantApi {
  credits(): Promise<CreditsInfo>;
  /** Admin accounts only. */
  resetCredits(): Promise<CreditsInfo>;
  assist(request: AssistRequest, progress?: AssistProgress, signal?: AbortSignal): Promise<AssistResponse>;
}

export const PROMPT_LIMIT = 2000;
export const CODE_LIMIT = 20_000;

export function createAssistantApi(
  fetchImpl: (input: string, init?: RequestInit) => Promise<Response> = (input, init) => fetch(input, init),
  base = '/api',
): AssistantApi {
  async function creditsCall(method: 'GET' | 'POST'): Promise<CreditsInfo> {
    let response: Response;
    try {
      response = await fetchImpl(`${base}/ai/credits${method === 'POST' ? '/reset' : ''}`, {
        method,
        credentials: 'same-origin',
        headers: { Accept: 'application/json' },
      });
    } catch {
      throw new ApiError(0, 'The assistant could not be reached. Check your connection.');
    }
    const body: unknown = await response.json().catch(() => undefined);
    if (!response.ok) {
      const message = (body as { error?: unknown } | undefined)?.error;
      throw new ApiError(response.status, typeof message === 'string' ? message : `Request failed with status ${response.status}`, body);
    }
    const info = body as Partial<CreditsInfo> | undefined;
    return { creditsLeft: Number(info?.creditsLeft ?? 0), creditsPerDay: Number(info?.creditsPerDay ?? 0), canReset: info?.canReset === true };
  }

  return {
    credits: () => creditsCall('GET'),
    resetCredits: () => creditsCall('POST'),
    async assist(request, progress = {}, signal) {
      let response: Response;
      try {
        response = await fetchImpl(`${base}/ai/assist`, {
          method: 'POST',
          credentials: 'same-origin',
          headers: { Accept: 'text/event-stream, application/json', 'Content-Type': 'application/json' },
          body: JSON.stringify(request),
          signal,
        });
      } catch (err) {
        if (signal?.aborted) throw err;
        throw new ApiError(0, 'The assistant could not be reached. Check your connection.');
      }
      const type = response.headers.get('content-type') ?? '';
      if (!response.ok || !type.includes('text/event-stream') || !response.body) {
        const body: unknown = type.includes('json') ? await response.json().catch(() => undefined) : undefined;
        const message = (body as { error?: unknown } | undefined)?.error;
        const fallback =
          response.status === 401
            ? 'Sign in to use the assistant.'
            : response.ok
              ? 'The assistant returned an unexpected response.'
              : `The assistant failed (status ${response.status}).`;
        throw new ApiError(response.status, typeof message === 'string' && message ? message : fallback, body);
      }

      const parser = new SseParser();
      const decoder = new TextDecoder();
      const reader = response.body.getReader();
      try {
        for (;;) {
          let chunk: ReadableStreamReadResult<Uint8Array>;
          try {
            chunk = await reader.read();
          } catch (err) {
            if (signal?.aborted) throw err;
            throw new ApiError(0, 'The connection to the assistant broke. Try again.');
          }
          if (chunk.done) break;
          for (const raw of parser.push(decoder.decode(chunk.value, { stream: true }))) {
            const event = raw as AssistEvent;
            if (event.type === 'reasoning') progress.onReasoning?.(event.delta);
            else if (event.type === 'output') progress.onOutput?.(event.delta);
            else if (event.type === 'error') throw new ApiError(502, event.message);
            else if (event.type === 'result') return { code: event.code, explanation: event.explanation, creditsLeft: event.creditsLeft };
          }
        }
      } finally {
        reader.cancel().catch(() => {});
      }
      throw new ApiError(502, 'The assistant stopped without an answer. Try again.');
    },
  };
}
