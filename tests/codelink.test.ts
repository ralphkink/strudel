import { describe, expect, it } from 'vitest';
import { codeLink, decodeCode, encodeCode } from '../src/core/codelink';

describe('code links', () => {
  it('round-trips unicode code', () => {
    const code = 'note("c e g").s("piano") // ♪ äöü 🎹';
    expect(decodeCode(encodeCode(code))).toBe(code);
    expect(decodeCode(`#${encodeCode(code)}`)).toBe(code);
  });

  it('builds a link with the code in the fragment', () => {
    expect(codeLink('s("bd")', 'https://example.org')).toBe(`https://example.org/#${encodeCode('s("bd")')}`);
  });

  it('decodes strudel.cc style links (base64, URI-encoded)', () => {
    const encoded = encodeURIComponent(btoa('s("bd sd")'));
    expect(decodeCode(`#${encoded}`)).toBe('s("bd sd")');
  });

  it('returns null for fragments that are not code', () => {
    expect(decodeCode('')).toBeNull();
    expect(decodeCode('#')).toBeNull();
    expect(decodeCode('#not base64!')).toBeNull();
    expect(decodeCode(`#${btoa(String.fromCharCode(0xff, 0xfe))}`)).toBeNull();
  });
});
