import type { HttpResponseInit } from '@azure/functions';

const HEADERS = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };

export function json(status: number, body: unknown): HttpResponseInit {
  return { status, jsonBody: body, headers: HEADERS };
}

export function error(status: number, message: string, extra: Record<string, unknown> = {}): HttpResponseInit {
  return json(status, { error: message, ...extra });
}

export function noContent(): HttpResponseInit {
  return { status: 204, headers: HEADERS };
}
