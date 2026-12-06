// The user's library of snippets, works and setups.
// Items are always written to local storage first (offline cache), then pushed to the API
// when the user is signed in. Each account has its own local namespace; items created while
// signed out live in the "device" namespace until the user moves them into an account.

import type { Item, ItemInput, ItemKind } from '../../shared/model';
import { validateItemInput } from '../../shared/model';
import { ApiError, type ItemsApi } from './api';
import { Store } from './store';
import { readJson, writeJson, type KeyValueStorage } from './storage';

export type SyncState =
  /** Exists only on this device; never uploaded. */
  | 'local'
  /** Matches the cloud copy at `revision`. */
  | 'synced'
  /** Changed locally since `revision`; waiting for upload. */
  | 'dirty'
  /** Changed both here and elsewhere; the user decides which copy to keep. */
  | 'conflict'
  /** Deleted locally; waiting for the cloud copy to be deleted. */
  | 'deleting';

export interface LibraryItem extends ItemInput {
  id: string;
  createdAt: string;
  updatedAt: string;
  /** Cloud revision this copy is based on. 0 when it has never been uploaded. */
  revision: number;
  sync: SyncState;
  /** The cloud copy, kept while a conflict is unresolved. */
  remote?: Item;
  /** The cloud copy was deleted while this copy had local changes. */
  remoteDeleted?: boolean;
}

export type SyncStatus = 'device' | 'idle' | 'syncing' | 'offline' | 'error';

export interface LibraryState {
  /** Owner id of the signed-in account, or null for the device namespace. */
  account: string | null;
  items: LibraryItem[];
  status: SyncStatus;
  message?: string;
  lastSync?: string;
  /** Number of items in the device namespace while an account is active. */
  deviceItemCount: number;
}

const DEVICE = 'device';
const keyFor = (account: string | null) => `strudel.v1.library.${account ? encodeURIComponent(account) : DEVICE}`;

export function newId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  // RFC 4122 version 4 from getRandomValues, for older WebViews.
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6]! & 0x0f) | 0x40;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function inputOf(item: ItemInput): ItemInput {
  return {
    kind: item.kind,
    title: item.title,
    description: item.description,
    code: item.code,
    tags: item.tags,
    visibility: item.visibility,
    forkOf: item.forkOf,
  };
}

function fromRemote(remote: Item): LibraryItem {
  return {
    ...inputOf(remote),
    id: remote.id,
    createdAt: remote.createdAt,
    updatedAt: remote.updatedAt,
    revision: remote.revision,
    sync: 'synced',
  };
}

/**
 * Merges the cloud list into the local copies. Pure, so it can be tested without a network.
 * - New cloud items are added.
 * - Unchanged local copies follow newer cloud revisions.
 * - Local changes on top of an outdated revision become conflicts.
 * - Synced copies that disappeared from the cloud were deleted elsewhere and are removed.
 * - Local changes to an item deleted elsewhere become conflicts, so no work is lost silently.
 */
export function mergeRemote(local: LibraryItem[], remote: Item[]): LibraryItem[] {
  const remoteById = new Map(remote.map((item) => [item.id, item]));
  const result: LibraryItem[] = [];
  const seen = new Set<string>();

  for (const item of local) {
    seen.add(item.id);
    const cloud = remoteById.get(item.id);
    if (!cloud) {
      if (item.sync === 'synced' || item.sync === 'deleting') continue;
      if ((item.sync === 'dirty' || item.sync === 'conflict') && item.revision > 0) {
        result.push({ ...item, sync: 'conflict', remote: undefined, remoteDeleted: true });
        continue;
      }
      result.push(item);
      continue;
    }
    if (item.sync === 'deleting') {
      result.push(item);
      continue;
    }
    if (cloud.revision === item.revision) {
      result.push(item.sync === 'conflict' ? { ...item, sync: 'dirty', remote: undefined } : item);
      continue;
    }
    if (cloud.revision > item.revision) {
      if (item.sync === 'synced') {
        result.push(fromRemote(cloud));
      } else if (sameContent(item, cloud)) {
        result.push(fromRemote(cloud));
      } else {
        result.push({ ...item, sync: 'conflict', remote: cloud, remoteDeleted: false });
      }
      continue;
    }
    // A cloud revision lower than the local one should not happen; trust the local copy.
    result.push(item);
  }

  for (const cloud of remote) {
    if (!seen.has(cloud.id)) result.push(fromRemote(cloud));
  }
  return sortItems(result);
}

export function sameContent(a: ItemInput, b: ItemInput): boolean {
  return (
    a.kind === b.kind &&
    a.title === b.title &&
    a.description === b.description &&
    a.code === b.code &&
    a.visibility === b.visibility &&
    a.tags.join('\u0000') === b.tags.join('\u0000')
  );
}

export function sortItems(items: LibraryItem[]): LibraryItem[] {
  return [...items].sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : 0));
}

export interface LibraryOptions {
  storage: KeyValueStorage;
  api: ItemsApi;
  now?: () => Date;
}

export class Library {
  readonly store: Store<LibraryState>;
  private readonly storage: KeyValueStorage;
  private readonly api: ItemsApi;
  private readonly now: () => Date;
  private syncing: Promise<void> | null = null;
  private syncAgain = false;

  constructor({ storage, api, now = () => new Date() }: LibraryOptions) {
    this.storage = storage;
    this.api = api;
    this.now = now;
    this.store = new Store<LibraryState>({
      account: null,
      items: this.load(null),
      status: 'device',
      deviceItemCount: 0,
    });
  }

  get items(): LibraryItem[] {
    return this.store.get().items.filter((item) => item.sync !== 'deleting');
  }

  byKind(kind: ItemKind): LibraryItem[] {
    return this.items.filter((item) => item.kind === kind);
  }

  find(id: string): LibraryItem | undefined {
    return this.items.find((item) => item.id === id);
  }

  /** Switches to the namespace of the signed-in account (or the device namespace) and syncs. */
  async setAccount(account: string | null): Promise<void> {
    if (account === this.store.get().account) return;
    this.store.set({
      account,
      items: this.load(account),
      status: account ? 'idle' : 'device',
      message: undefined,
      deviceItemCount: account ? this.load(null).filter((i) => i.sync !== 'deleting').length : 0,
    });
    if (account) await this.sync();
  }

  /** Creates or updates an item locally and schedules the upload. */
  save(input: ItemInput & { id?: string }): LibraryItem {
    const checked = validateItemInput(input);
    if (!checked.ok) throw new Error(checked.error);
    const timestamp = this.now().toISOString();
    const existing = input.id ? this.store.get().items.find((item) => item.id === input.id) : undefined;
    const account = this.store.get().account;
    let item: LibraryItem;
    if (existing) {
      const unchanged = sameContent(existing, checked.value) && existing.sync !== 'deleting';
      if (unchanged) return existing;
      item = {
        ...existing,
        ...checked.value,
        updatedAt: timestamp,
        sync: !account ? 'local' : existing.sync === 'conflict' ? 'conflict' : existing.revision > 0 ? 'dirty' : 'local',
      };
    } else {
      item = {
        ...checked.value,
        id: input.id ?? newId(),
        createdAt: timestamp,
        updatedAt: timestamp,
        revision: 0,
        sync: 'local',
      };
    }
    this.replace(item);
    void this.sync();
    return item;
  }

  remove(id: string): void {
    const item = this.store.get().items.find((i) => i.id === id);
    if (!item) return;
    if (item.revision === 0 || !this.store.get().account) {
      this.commit(this.store.get().items.filter((i) => i.id !== id));
      return;
    }
    this.replace({ ...item, sync: 'deleting' });
    void this.sync();
  }

  /** Keeps this device's copy (overwrites the cloud) or takes the cloud copy. */
  resolveConflict(id: string, keep: 'mine' | 'cloud'): void {
    const item = this.store.get().items.find((i) => i.id === id);
    if (!item || item.sync !== 'conflict') return;
    if (keep === 'cloud') {
      if (item.remote) this.replace(fromRemote(item.remote));
      else this.commit(this.store.get().items.filter((i) => i.id !== id));
      return;
    }
    // Upload without a base revision; the API accepts it as an explicit overwrite.
    this.replace({ ...item, sync: 'local', revision: item.remote?.revision ?? 0, remote: undefined, remoteDeleted: false });
    void this.sync();
  }

  /** Copies the items created while signed out into the active account and removes them from the device. */
  adoptDeviceItems(): number {
    const account = this.store.get().account;
    if (!account) return 0;
    const deviceItems = this.load(null).filter((i) => i.sync !== 'deleting');
    if (!deviceItems.length) return 0;
    const current = this.store.get().items;
    const ids = new Set(current.map((i) => i.id));
    const adopted = deviceItems.map((item) => ({
      ...item,
      id: ids.has(item.id) ? newId() : item.id,
      revision: 0,
      sync: 'local' as const,
      remote: undefined,
      remoteDeleted: false,
    }));
    this.commit([...adopted, ...current]);
    writeJson(this.storage, keyFor(null), []);
    this.store.set({ deviceItemCount: 0 });
    void this.sync();
    return adopted.length;
  }

  /** Uploads pending changes, then merges the cloud list. Concurrent calls coalesce. */
  sync(): Promise<void> {
    if (!this.store.get().account) return Promise.resolve();
    if (this.syncing) {
      this.syncAgain = true;
      return this.syncing;
    }
    this.syncing = (async () => {
      try {
        do {
          this.syncAgain = false;
          await this.runSync();
        } while (this.syncAgain);
      } finally {
        this.syncing = null;
      }
    })();
    return this.syncing;
  }

  private async runSync(): Promise<void> {
    const account = this.store.get().account;
    if (!account) return;
    this.store.set({ status: 'syncing', message: undefined });
    try {
      await this.push(account);
      const remote = await this.api.list();
      if (this.store.get().account !== account) return;
      this.commit(mergeRemote(this.store.get().items, remote));
      const conflicts = this.store.get().items.filter((i) => i.sync === 'conflict').length;
      this.store.set({
        status: 'idle',
        lastSync: this.now().toISOString(),
        message: conflicts ? `${conflicts} item${conflicts > 1 ? 's' : ''} changed on another device.` : undefined,
      });
    } catch (err) {
      if (this.store.get().account !== account) return;
      if (err instanceof ApiError && err.isNetwork) {
        this.store.set({ status: 'offline', message: 'Offline. Changes are kept on this device.' });
      } else if (err instanceof ApiError && err.status === 401) {
        this.store.set({ status: 'error', message: 'Your session has expired. Sign in again to sync.' });
      } else {
        this.store.set({ status: 'error', message: err instanceof Error ? err.message : 'Sync failed.' });
      }
    }
  }

  private async push(account: string): Promise<void> {
    const pending = this.store.get().items.filter((i) => i.sync === 'local' || i.sync === 'dirty' || i.sync === 'deleting');
    for (const item of pending) {
      if (this.store.get().account !== account) return;
      if (item.sync === 'deleting') {
        try {
          await this.api.remove(item.id);
        } catch (err) {
          if (!(err instanceof ApiError && err.status === 404)) throw err;
        }
        this.commit(this.store.get().items.filter((i) => i.id !== item.id));
        continue;
      }
      try {
        const saved = await this.api.put(item.id, {
          ...inputOf(item),
          ...(item.sync === 'dirty' ? { baseRevision: item.revision } : {}),
        });
        const latest = this.store.get().items.find((i) => i.id === item.id);
        if (!latest) continue;
        // Keep edits made while the upload was in flight.
        if (latest.updatedAt !== item.updatedAt) {
          this.replace({ ...latest, revision: saved.revision, sync: 'dirty' });
          this.syncAgain = true;
        } else {
          this.replace({ ...fromRemote(saved), updatedAt: latest.updatedAt });
        }
      } catch (err) {
        if (err instanceof ApiError && err.status === 409) {
          const body = err.body as { current?: Item } | undefined;
          const latest = this.store.get().items.find((i) => i.id === item.id) ?? item;
          this.replace({
            ...latest,
            sync: 'conflict',
            remote: body?.current,
            remoteDeleted: !body?.current,
          });
          continue;
        }
        throw err;
      }
    }
  }

  private replace(item: LibraryItem): void {
    const items = this.store.get().items;
    const index = items.findIndex((i) => i.id === item.id);
    const next = index === -1 ? [item, ...items] : items.map((i) => (i.id === item.id ? item : i));
    this.commit(sortItems(next));
  }

  private commit(items: LibraryItem[]): void {
    const account = this.store.get().account;
    if (!writeJson(this.storage, keyFor(account), items)) {
      this.store.set({ items, status: 'error', message: 'This device is out of storage space. Recent changes may not be kept.' });
      return;
    }
    this.store.set({ items });
  }

  private load(account: string | null): LibraryItem[] {
    const items = readJson<LibraryItem[]>(this.storage, keyFor(account), []);
    return Array.isArray(items) ? sortItems(items.filter((i) => i && typeof i.id === 'string')) : [];
  }
}
