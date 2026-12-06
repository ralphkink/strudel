import { describe, expect, it } from 'vitest';
import { isValidId, LIMITS, validateItemInput } from '../shared/model';

const base = { kind: 'snippet', title: 'Beat', code: 's("bd")', tags: [], visibility: 'private', forkOf: null };

describe('validateItemInput', () => {
  it('accepts a minimal item and fills defaults', () => {
    const result = validateItemInput({ kind: 'work', title: '  Song ', code: '' });
    expect(result).toEqual({
      ok: true,
      value: { kind: 'work', title: 'Song', description: '', code: '', tags: [], visibility: 'private', forkOf: null },
    });
  });

  it('rejects unknown kinds and empty titles', () => {
    expect(validateItemInput({ ...base, kind: 'album' }).ok).toBe(false);
    expect(validateItemInput({ ...base, title: '   ' }).ok).toBe(false);
    expect(validateItemInput({ ...base, title: 'a\nb' }).ok).toBe(false);
  });

  it('only accepts private visibility in this release', () => {
    expect(validateItemInput({ ...base, visibility: 'public' })).toEqual({
      ok: false,
      error: 'Visibility "public" is not available yet.',
    });
    expect(validateItemInput({ ...base, visibility: 'secret' }).ok).toBe(false);
  });

  it('normalises tags', () => {
    const result = validateItemInput({ ...base, tags: [' Techno', 'techno', '', 'lo-fi'] });
    expect(result.ok && result.value.tags).toEqual(['techno', 'lo-fi']);
    expect(validateItemInput({ ...base, tags: ['no spaces'] }).ok).toBe(false);
  });

  it('enforces size limits', () => {
    expect(validateItemInput({ ...base, code: 'x'.repeat(LIMITS.code + 1) }).ok).toBe(false);
    expect(validateItemInput({ ...base, title: 'x'.repeat(LIMITS.title + 1) }).ok).toBe(false);
  });

  it('rejects control characters but keeps tabs and new lines in code', () => {
    expect(validateItemInput({ ...base, code: 'a\tb\nc\r\n' }).ok).toBe(true);
    expect(validateItemInput({ ...base, code: 'a\u0000b' }).ok).toBe(false);
  });

  it('validates fork references', () => {
    const id = '0b7f4c1e-8f2a-4c3d-9e1f-2a3b4c5d6e7f';
    expect(validateItemInput({ ...base, forkOf: { id, ownerId: 'github:1' } }).ok).toBe(true);
    expect(validateItemInput({ ...base, forkOf: { id: 'nope', ownerId: 'github:1' } }).ok).toBe(false);
  });
});

describe('isValidId', () => {
  it('accepts UUIDs only', () => {
    expect(isValidId('0b7f4c1e-8f2a-4c3d-9e1f-2a3b4c5d6e7f')).toBe(true);
    expect(isValidId('../etc/passwd')).toBe(false);
    expect(isValidId(42)).toBe(false);
  });
});
