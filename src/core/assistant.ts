// Client for the AI assistant. The browser only talks to the app's own API; the API calls OpenAI.

import { ApiError } from './api';

export interface AssistResponse {
  code: string;
  explanation: string;
  /** Requests left today for this account. */
  remainingToday: number;
}

export interface AssistantApi {
  assist(request: { prompt: string; code: string }, signal?: AbortSignal): Promise<AssistResponse>;
}

export const PROMPT_LIMIT = 2000;
export const CODE_LIMIT = 20_000;

export function createAssistantApi(
  fetchImpl: (input: string, init?: RequestInit) => Promise<Response> = (input, init) => fetch(input, init),
  base = '/api',
): AssistantApi {
  return {
    async assist(request, signal) {
      let response: Response;
      try {
        response = await fetchImpl(`${base}/ai/assist`, {
          method: 'POST',
          credentials: 'same-origin',
          headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
          body: JSON.stringify(request),
          signal,
        });
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') throw err;
        throw new ApiError(0, 'The assistant could not be reached. Check your connection.');
      }
      let body: unknown;
      if ((response.headers.get('content-type') ?? '').includes('json')) body = await response.json().catch(() => undefined);
      const message = (body as { error?: unknown } | undefined)?.error;
      if (!response.ok) {
        const fallback =
          response.status === 401
            ? 'Sign in to use the assistant.'
            : response.status === 504 || response.status === 502
              ? 'The assistant took too long or is not available. Try again.'
              : `The assistant failed (status ${response.status}).`;
        throw new ApiError(response.status, typeof message === 'string' && message ? message : fallback, body);
      }
      const result = body as Partial<AssistResponse> | undefined;
      if (typeof result?.code !== 'string' || typeof result.explanation !== 'string') {
        throw new ApiError(response.status, 'The assistant returned an unexpected response.');
      }
      return { code: result.code, explanation: result.explanation, remainingToday: Number(result.remainingToday ?? 0) };
    },
  };
}
