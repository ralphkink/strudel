// Who may use the account features (cloud library, AI assistant): the hard-wired admin and allow-listed accounts.
// The site itself stays usable without an account; everything is enforced here, in the API.

import type { HttpRequest, HttpResponseInit } from '@azure/functions';
import { itemsContainer } from './cosmos';
import { error } from './http';
import { ownerOf, parsePrincipal, type Principal } from './logic';

/** The administrator. Only a Microsoft sign-in qualifies, because only there is userDetails the account's e-mail. */
export const ADMIN_EMAIL = 'rpkink@hotmail.com';

export const ALLOWLIST_LIMITS = { entries: 500, length: 254 };

export function isAdmin(principal: Principal): boolean {
  return principal.identityProvider === 'aad' && normalizeEntry(principal.userDetails ?? '') === ADMIN_EMAIL;
}

export function normalizeEntry(value: string): string {
  return value.trim().toLowerCase();
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const GITHUB_LOGIN = /^[a-z0-9](?:[a-z0-9]|-(?=[a-z0-9])){0,38}$/;

/** Entries are e-mail addresses (Microsoft accounts) or GitHub user names. */
export function parseAllowlist(body: unknown): { ok: true; value: string[] } | { ok: false; error: string } {
  const entries = (body as { entries?: unknown } | null)?.entries;
  if (!Array.isArray(entries)) return { ok: false, error: 'entries must be a list.' };
  if (entries.length > ALLOWLIST_LIMITS.entries) return { ok: false, error: `At most ${ALLOWLIST_LIMITS.entries} entries.` };
  const out = new Set<string>();
  for (const entry of entries) {
    if (typeof entry !== 'string') return { ok: false, error: 'Entries must be text.' };
    const value = normalizeEntry(entry);
    if (!value) continue;
    if (value.length > ALLOWLIST_LIMITS.length || !(EMAIL.test(value) || GITHUB_LOGIN.test(value))) {
      return { ok: false, error: `“${entry}” is neither an e-mail address nor a GitHub user name.` };
    }
    out.add(value);
  }
  return { ok: true, value: [...out].sort() };
}

/** A removed account: it cannot use the account features, its data is kept. */
export interface BlockedAccount {
  ownerId: string;
  /** The e-mail address or GitHub user name it had when it was removed. */
  name: string;
  at: string;
}

export interface AccessConfig {
  entries: string[];
  blocked: BlockedAccount[];
}

/** E-mail entries match Microsoft accounts, user-name entries match GitHub accounts. Removed accounts never match. */
export function isAllowed(principal: Principal, config: AccessConfig): boolean {
  if (isAdmin(principal)) return true;
  if (config.blocked.some((b) => b.ownerId === ownerOf(principal))) return false;
  const entries = config.entries;
  const details = normalizeEntry(principal.userDetails ?? '');
  if (!details) return false;
  if (principal.identityProvider === 'aad') return details.includes('@') && entries.includes(details);
  if (principal.identityProvider === 'github') return !details.includes('@') && entries.includes(details);
  return false;
}

export interface AllowlistDoc {
  id: 'allowlist';
  /** Partition of app-wide configuration; never a user's owner id ("<provider>:<id>"). */
  ownerId: 'system:config';
  docType: 'allowlist';
  entries: string[];
  blocked?: BlockedAccount[];
  updatedAt: string;
}

const CONFIG_PARTITION = 'system:config';
let cache: { at: number; config: AccessConfig } | null = null;

export async function readAccessConfig(fresh = false): Promise<AccessConfig> {
  if (!fresh && cache && Date.now() - cache.at < 30_000) return cache.config;
  let config: AccessConfig = { entries: [], blocked: [] };
  try {
    const { resource } = await itemsContainer().item('allowlist', CONFIG_PARTITION).read<AllowlistDoc>();
    if (resource?.docType === 'allowlist') {
      config = { entries: Array.isArray(resource.entries) ? resource.entries : [], blocked: Array.isArray(resource.blocked) ? resource.blocked : [] };
    }
  } catch (err) {
    if ((err as { code?: number })?.code !== 404) throw err;
  }
  cache = { at: Date.now(), config };
  return config;
}

export async function writeAccessConfig(config: AccessConfig): Promise<AccessConfig> {
  const doc: AllowlistDoc = {
    id: 'allowlist',
    ownerId: CONFIG_PARTITION,
    docType: 'allowlist',
    entries: config.entries,
    blocked: config.blocked,
    updatedAt: new Date().toISOString(),
  };
  await itemsContainer().items.upsert(doc);
  cache = { at: Date.now(), config };
  return config;
}

/** Replaces the allow-list. Removed accounts whose name is listed again are restored. */
export function withEntries(config: AccessConfig, entries: string[]): AccessConfig {
  return { entries, blocked: config.blocked.filter((b) => !entries.includes(b.name)) };
}

/** Removes an account: blocks it and takes its name off the allow-list. Its data is kept. */
export function withRemoved(config: AccessConfig, ownerId: string, name: string, now: Date): AccessConfig {
  const normalized = normalizeEntry(name);
  return {
    entries: config.entries.filter((entry) => entry !== normalized),
    blocked: [...config.blocked.filter((b) => b.ownerId !== ownerId), { ownerId, name: normalized, at: now.toISOString() }],
  };
}

/** Restores a removed account: unblocks it and puts its name back on the allow-list. */
export function withRestored(config: AccessConfig, ownerId: string, name: string): AccessConfig {
  const normalized = normalizeEntry(name);
  const entries = normalized && !config.entries.includes(normalized) ? [...config.entries, normalized].sort() : config.entries;
  return { entries, blocked: config.blocked.filter((b) => b.ownerId !== ownerId) };
}

/** Forgets a purged account entirely: off the allow-list and out of the removed list. */
export function withPurged(config: AccessConfig, ownerId: string, name: string): AccessConfig {
  const normalized = normalizeEntry(name);
  return { entries: config.entries.filter((entry) => entry !== normalized), blocked: config.blocked.filter((b) => b.ownerId !== ownerId) };
}

/**
 * Permanently deletes every document of an account: library items, AI usage and the registry entry. All of an
 * account's documents live in its own partition (ownerId), so one partition query finds them.
 */
export async function purgeAccountData(ownerId: string): Promise<number> {
  const container = itemsContainer();
  const { resources } = await container.items
    .query<{ id: string }>({ query: 'SELECT c.id FROM c WHERE c.ownerId = @owner', parameters: [{ name: '@owner', value: ownerId }] }, { partitionKey: ownerId })
    .fetchAll();
  for (const { id } of resources) {
    try {
      await container.item(id, ownerId).delete();
    } catch (err) {
      if ((err as { code?: number })?.code !== 404) throw err;
    }
  }
  return resources.length;
}

/** Test hook. */
export function clearAccessCache(): void {
  cache = null;
}

/** One document per account that has signed in, in the account's own partition. */
export interface ProfileDoc {
  id: 'profile';
  ownerId: string;
  docType: 'profile';
  provider: string;
  /** GitHub user name or Microsoft account e-mail address. */
  name: string;
  firstSeen: string;
  lastSeen: string;
}

/** Records the account as signed up, and refreshes its name and last sign-in at most hourly. */
export async function recordProfile(principal: Principal, now = new Date()): Promise<void> {
  const ownerId = ownerOf(principal);
  const name = normalizeEntry(principal.userDetails ?? '');
  const item = itemsContainer().item('profile', ownerId);
  let existing: ProfileDoc | undefined;
  try {
    existing = (await item.read<ProfileDoc>()).resource;
  } catch (err) {
    if ((err as { code?: number })?.code !== 404) throw err;
  }
  if (existing && existing.name === name && now.getTime() - Date.parse(existing.lastSeen) < 3_600_000) return;
  const doc: ProfileDoc = {
    id: 'profile',
    ownerId,
    docType: 'profile',
    provider: principal.identityProvider,
    name,
    firstSeen: existing?.firstSeen ?? now.toISOString(),
    lastSeen: now.toISOString(),
  };
  await itemsContainer().items.upsert(doc);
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

export function userStatus(profile: Pick<ProfileDoc, 'ownerId' | 'provider' | 'name'>, config: AccessConfig): UserStatus {
  const principal: Principal = {
    identityProvider: profile.provider,
    userId: profile.ownerId.slice(profile.ownerId.indexOf(':') + 1),
    userRoles: ['authenticated'],
    userDetails: profile.name,
  };
  if (isAdmin(principal)) return 'admin';
  if (config.blocked.some((b) => b.ownerId === profile.ownerId)) return 'removed';
  return isAllowed(principal, config) ? 'approved' : 'not approved';
}

export async function listUsers(config: AccessConfig): Promise<UserSummary[]> {
  const { resources } = await itemsContainer()
    .items.query<ProfileDoc>({ query: 'SELECT * FROM c WHERE c.docType = "profile"' }, { maxItemCount: 1000 })
    .fetchAll();
  return resources
    .map((p) => ({ ownerId: p.ownerId, provider: p.provider, name: p.name, firstSeen: p.firstSeen, lastSeen: p.lastSeen, status: userStatus(p, config) }))
    .sort((a, b) => (a.lastSeen < b.lastSeen ? 1 : -1));
}

export interface Access {
  principal: Principal;
  ownerId: string;
  admin: boolean;
}

export const NOT_APPROVED = 'This account is not approved for Strudel Studio. Ask the administrator to add it.';

/** Signed in and allow-listed, or an error response (401, 403, 503). */
export async function requireAccess(request: HttpRequest, signInMessage = 'Sign in to use your library.'): Promise<Access | HttpResponseInit> {
  const principal = parsePrincipal(request.headers.get('x-ms-client-principal'));
  if (!principal) return error(401, signInMessage);
  const admin = isAdmin(principal);
  if (!admin) {
    let config: AccessConfig;
    try {
      config = await readAccessConfig();
    } catch {
      return error(503, 'The service is not available right now. Try again later.');
    }
    if (!isAllowed(principal, config)) return error(403, NOT_APPROVED, { code: 'not_approved' });
  }
  return { principal, ownerId: ownerOf(principal), admin };
}

export function isAccess(value: Access | HttpResponseInit): value is Access {
  return 'ownerId' in value;
}
