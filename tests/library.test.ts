import { describe, expect, it } from 'vitest';
import type { Item } from '../shared/model';
import { ApiError, type ItemsApi, type PutItemRequest } from '../src/core/api';
import { Library, mergeRemote, type LibraryItem } from '../src/core/library';
import { MemoryStorage } from '../src/core/storage';

const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

function remote(n: number, revision: number, code = `s("bd") // ${revision}`): Item {
  return {
    id: ID(n),
    ownerId: 'github:1',
    kind: 'snippet',
    title: `Item ${n}`,
    description: '',
    code,
    tags: [],
    visibility: 'private',
    forkOf: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: `2026-01-0${Math.min(9, revision)}T00:00:00.000Z`,
    revision,
  };
}

function local(n: number, revision: number, sync: LibraryItem['sync'], code = `s("bd") // ${revision}`): LibraryItem {
  const item: Partial<Item> = remote(n, revision, code);
  delete item.ownerId;
  return { ...(item as Omit<Item, 'ownerId'>), sync };
}

/** In-memory API with the same revision rules as the real one. */
class FakeApi implements ItemsApi {
  items = new Map<string, Item>();
  offline = false;
  calls: string[] = [];

  async list() {
    this.check('list');
    return [...this.items.values()];
  }
  async get(id: string) {
    this.check(`get ${id}`);
    const item = this.items.get(id);
    if (!item) throw new ApiError(404, 'Not found');
    return item;
  }
  async put(id: string, request: PutItemRequest) {
    this.check(`put ${id}`);
    const existing = this.items.get(id);
    const { baseRevision, ...input } = request;
    if (!existing && baseRevision && baseRevision > 0) throw new ApiError(409, 'gone', { current: null });
    if (existing && baseRevision !== undefined && baseRevision !== existing.revision) {
      throw new ApiError(409, 'conflict', { current: existing });
    }
    const item: Item = {
      ...input,
      id,
      ownerId: 'github:1',
      createdAt: existing?.createdAt ?? '2026-01-01T00:00:00.000Z',
      updatedAt: new Date().toISOString(),
      revision: (existing?.revision ?? 0) + 1,
    };
    this.items.set(id, item);
    return item;
  }
  async remove(id: string) {
    this.check(`delete ${id}`);
    if (!this.items.delete(id)) throw new ApiError(404, 'Not found');
  }
  private check(call: string) {
    this.calls.push(call);
    if (this.offline) throw new ApiError(0, 'offline');
  }
}

describe('mergeRemote', () => {
  it('adds new cloud items and follows newer revisions of unchanged copies', () => {
    const merged = mergeRemote([local(1, 1, 'synced')], [remote(1, 2), remote(2, 1)]);
    expect(merged.map((i) => [i.id, i.revision, i.sync])).toEqual([
      [ID(1), 2, 'synced'],
      [ID(2), 1, 'synced'],
    ]);
  });

  it('turns local changes on an outdated revision into a conflict', () => {
    const [item] = mergeRemote([local(1, 1, 'dirty', 'mine')], [remote(1, 2, 'theirs')]);
    expect(item?.sync).toBe('conflict');
    expect(item?.code).toBe('mine');
    expect(item?.remote?.code).toBe('theirs');
  });

  it('does not report a conflict when both sides made the same change', () => {
    const [item] = mergeRemote([local(1, 1, 'dirty', 'same')], [remote(1, 2, 'same')]);
    expect(item?.sync).toBe('synced');
  });

  it('removes synced copies deleted elsewhere but keeps unsaved local work', () => {
    const merged = mergeRemote([local(1, 1, 'synced'), local(2, 0, 'local'), local(3, 4, 'dirty')], []);
    expect(merged.map((i) => [i.id, i.sync, i.remoteDeleted ?? false])).toEqual([
      [ID(3), 'conflict', true],
      [ID(2), 'local', false],
    ]);
  });
});

describe('Library', () => {
  const input = { kind: 'snippet' as const, title: 'Beat', description: '', code: 's("bd")', tags: [], visibility: 'private' as const, forkOf: null };

  it('keeps items on the device while signed out', async () => {
    const api = new FakeApi();
    const storage = new MemoryStorage();
    const library = new Library({ storage, api });
    const item = library.save(input);
    expect(item.sync).toBe('local');
    expect(api.calls).toEqual([]);
    // A new instance reads the same device storage.
    expect(new Library({ storage, api }).find(item.id)?.title).toBe('Beat');
  });

  it('uploads on sign-in after the user moves device items into the account', async () => {
    const api = new FakeApi();
    const library = new Library({ storage: new MemoryStorage(), api });
    const item = library.save(input);
    await library.setAccount('github:1');
    expect(library.store.get().deviceItemCount).toBe(1);
    expect(library.adoptDeviceItems()).toBe(1);
    await library.sync();
    expect(api.items.get(item.id)?.revision).toBe(1);
    expect(library.find(item.id)?.sync).toBe('synced');
    expect(library.store.get().deviceItemCount).toBe(0);
  });

  it('sends the base revision for edits and detects a conflict', async () => {
    const api = new FakeApi();
    const library = new Library({ storage: new MemoryStorage(), api });
    await library.setAccount('github:1');
    const item = library.save(input);
    await library.sync();
    // Another device updates the item.
    await api.put(item.id, { ...input, code: 'theirs', baseRevision: 1 });
    library.save({ ...library.find(item.id)!, code: 'mine' });
    await library.sync();
    const conflicted = library.find(item.id)!;
    expect(conflicted.sync).toBe('conflict');
    expect(conflicted.remote?.code).toBe('theirs');

    library.resolveConflict(item.id, 'mine');
    await library.sync();
    expect(api.items.get(item.id)?.code).toBe('mine');
    expect(library.find(item.id)?.sync).toBe('synced');
  });

  it('keeps changes while offline and uploads them later', async () => {
    const api = new FakeApi();
    const library = new Library({ storage: new MemoryStorage(), api });
    await library.setAccount('github:1');
    api.offline = true;
    const item = library.save(input);
    await library.sync();
    expect(library.store.get().status).toBe('offline');
    expect(library.find(item.id)?.sync).toBe('local');
    api.offline = false;
    await library.sync();
    expect(library.find(item.id)?.sync).toBe('synced');
    expect(library.store.get().status).toBe('idle');
  });

  it('deletes from the cloud', async () => {
    const api = new FakeApi();
    const library = new Library({ storage: new MemoryStorage(), api });
    await library.setAccount('github:1');
    const item = library.save(input);
    await library.sync();
    library.remove(item.id);
    expect(library.find(item.id)).toBeUndefined();
    await library.sync();
    expect(api.items.has(item.id)).toBe(false);
    expect(library.store.get().items).toHaveLength(0);
  });

  it('separates accounts', async () => {
    const api = new FakeApi();
    const library = new Library({ storage: new MemoryStorage(), api });
    await library.setAccount('github:1');
    library.save(input);
    await library.sync();
    api.items.clear();
    await library.setAccount('aad:2');
    expect(library.items).toHaveLength(0);
  });
});
