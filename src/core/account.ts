// Account access: whether the signed-in account is approved (allow-list), and the admin's allow-list management.

import { ApiError } from './api';

export interface AccessInfo {
  allowed: boolean;
  admin: boolean;
  /** The administrator removed this account. */
  removed: boolean;
}

export type UserStatus = 'admin' | 'approved' | 'not approved' | 'removed';

export interface UserSummary {
  ownerId: string;
  provider: string;
  name: string;
  firstSeen: string;
  lastSeen: string;
  status: UserStatus;
}

export interface AccountApi {
  /** null when the API could not answer (offline, unavailable). */
  access(): Promise<AccessInfo | null>;
  getAllowlist(): Promise<string[]>;
  saveAllowlist(entries: string[]): Promise<string[]>;
  users(): Promise<UserSummary[]>;
  /** Returns the updated users and allow-list. */
  setUserAccess(ownerId: string, action: 'remove' | 'restore' | 'purge'): Promise<{ users: UserSummary[]; entries: string[] }>;
}

export function createAccountApi(
  fetchImpl: (input: string, init?: RequestInit) => Promise<Response> = (input, init) => fetch(input, init),
  base = '/api',
): AccountApi {
  async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
    let response: Response;
    try {
      response = await fetchImpl(`${base}${path}`, {
        ...init,
        credentials: 'same-origin',
        headers: { Accept: 'application/json', ...(init.body ? { 'Content-Type': 'application/json' } : {}) },
      });
    } catch {
      throw new ApiError(0, 'The service could not be reached. Check your connection.');
    }
    const body: unknown = await response.json().catch(() => undefined);
    if (!response.ok) {
      const message = (body as { error?: unknown } | undefined)?.error;
      throw new ApiError(response.status, typeof message === 'string' ? message : `Request failed with status ${response.status}`, body);
    }
    return body as T;
  }

  return {
    async access() {
      try {
        const info = await call<Partial<AccessInfo>>('/me');
        return { allowed: info.allowed === true, admin: info.admin === true, removed: info.removed === true };
      } catch {
        return null;
      }
    },
    getAllowlist: async () => (await call<{ entries: string[] }>('/manage/allowlist')).entries,
    saveAllowlist: async (entries) =>
      (await call<{ entries: string[] }>('/manage/allowlist', { method: 'PUT', body: JSON.stringify({ entries }) })).entries,
    users: async () => (await call<{ users: UserSummary[] }>('/manage/users')).users,
    setUserAccess: (ownerId, action) =>
      call<{ users: UserSummary[]; entries: string[] }>(`/manage/users/${action}`, { method: 'POST', body: JSON.stringify({ ownerId }) }),
  };
}
