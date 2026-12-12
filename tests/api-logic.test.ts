import { describe, expect, it } from 'vitest';
import { decidePut, parsePrincipal, parsePutBody, type StoredItem } from '../api/src/logic';

const principal = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64');
const id = '0b7f4c1e-8f2a-4c3d-9e1f-2a3b4c5d6e7f';
const input = { kind: 'snippet', title: 'Beat', description: '', code: 's("bd")', tags: [], visibility: 'private', forkOf: null } as const;

describe('parsePrincipal', () => {
  it('reads an authenticated principal', () => {
    expect(
      parsePrincipal(principal({ identityProvider: 'github', userId: 'abc', userDetails: 'me', userRoles: ['anonymous', 'authenticated'] })),
    ).toEqual({ identityProvider: 'github', userId: 'abc', userRoles: ['anonymous', 'authenticated'], userDetails: 'me' });
  });

  it('rejects missing, malformed or anonymous principals', () => {
    expect(parsePrincipal(null)).toBeNull();
    expect(parsePrincipal('not base64 json')).toBeNull();
    expect(parsePrincipal(principal({ identityProvider: 'github', userId: 'abc', userRoles: ['anonymous'] }))).toBeNull();
    expect(parsePrincipal(principal({ identityProvider: 'github', userRoles: ['authenticated'] }))).toBeNull();
  });
});

describe('parsePutBody', () => {
  it('validates the item and the base revision', () => {
    expect(parsePutBody(JSON.stringify({ ...input, baseRevision: 3 }))).toMatchObject({ ok: true, value: { baseRevision: 3 } });
    expect(parsePutBody(JSON.stringify({ ...input, baseRevision: -1 })).ok).toBe(false);
    expect(parsePutBody('{').ok).toBe(false);
    expect(parsePutBody(JSON.stringify({ ...input, visibility: 'public' })).ok).toBe(false);
  });
});

describe('decidePut', () => {
  const now = new Date('2026-02-01T00:00:00.000Z');
  const existing: StoredItem = {
    ...input,
    tags: [],
    id,
    ownerId: 'github:abc',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    revision: 2,
    docType: 'item',
    schemaVersion: 1,
    _etag: '"e1"',
  };

  it('creates new items at revision 1', () => {
    const decision = decidePut({ id, ownerId: 'github:abc', request: { input: { ...input, tags: [] } }, existing: null, now });
    expect(decision).toMatchObject({ action: 'create', doc: { revision: 1, ownerId: 'github:abc', createdAt: now.toISOString() } });
  });

  it('reports a write based on a deleted item as a conflict', () => {
    expect(decidePut({ id, ownerId: 'github:abc', request: { input: { ...input, tags: [] }, baseRevision: 2 }, existing: null, now })).toEqual({
      action: 'conflict',
      current: null,
    });
  });

  it('replaces when the base revision matches, keeping createdAt', () => {
    const decision = decidePut({ id, ownerId: 'github:abc', request: { input: { ...input, tags: [] }, baseRevision: 2 }, existing, now });
    expect(decision).toMatchObject({ action: 'replace', etag: '"e1"', doc: { revision: 3, createdAt: existing.createdAt } });
  });

  it('reports a stale base revision as a conflict with the current item', () => {
    const decision = decidePut({ id, ownerId: 'github:abc', request: { input: { ...input, tags: [] }, baseRevision: 1 }, existing, now });
    expect(decision.action).toBe('conflict');
    expect(decision.action === 'conflict' && decision.current?.revision).toBe(2);
  });

  it('overwrites without a base revision', () => {
    expect(decidePut({ id, ownerId: 'github:abc', request: { input: { ...input, tags: [] } }, existing, now }).action).toBe('replace');
  });
});
