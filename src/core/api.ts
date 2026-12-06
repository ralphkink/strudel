// HTTP client for the app's API (Azure Functions behind the Static Web App, under /api).

import type { Item, ItemInput } from '../../shared/model';

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly body?: unknown,
  ) {
    super(message);
    this.name = 'ApiError';
  }

  /** True when the request never reached the API, for example while offline. */
  get isNetwork(): boolean {
    return this.status === 0;
  }
}

export interface PutItemRequest extends ItemInput {
  /** The revision this write is based on. Omit to create, or to overwrite after a conflict. */
  baseRevision?: number;
}

export interface ItemsApi {
  list(): Promise<Item[]>;
  get(id: string): Promise<Item>;
  put(id: string, request: PutItemRequest): Promise<Item>;
  remove(id: string): Promise<void>;
}

function errorText(body: unknown): string | undefined {
  if (typeof body !== 'object' || body === null || !('error' in body)) return undefined;
  return typeof body.error === 'string' && body.error ? body.error : undefined;
}

export function createItemsApi(
  fetchImpl: (input: string, init?: RequestInit) => Promise<Response> = (input, init) => fetch(input, init),
  base = '/api',
): ItemsApi {
  async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
    let response: Response;
    try {
      response = await fetchImpl(`${base}${path}`, {
        ...init,
        credentials: 'same-origin',
        headers: { Accept: 'application/json', ...(init.body ? { 'Content-Type': 'application/json' } : {}) },
      });
    } catch (err) {
      throw new ApiError(0, err instanceof Error ? err.message : 'Network error');
    }
    if (response.status === 204) return undefined as T;
    let body: unknown = undefined;
    const type = response.headers.get('content-type') ?? '';
    if (type.includes('json')) {
      try {
        body = await response.json();
      } catch {
        body = undefined;
      }
    }
    if (!response.ok) {
      const message = errorText(body) ?? `Request failed with status ${response.status}`;
      throw new ApiError(response.status, message, body);
    }
    if (body === undefined) throw new ApiError(response.status, 'The API returned an unexpected response.');
    return body as T;
  }

  return {
    list: async () => (await call<{ items: Item[] }>('/items')).items,
    get: (id) => call<Item>(`/items/${encodeURIComponent(id)}`),
    put: (id, request) =>
      call<Item>(`/items/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify(request) }),
    remove: (id) => call<void>(`/items/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  };
}
