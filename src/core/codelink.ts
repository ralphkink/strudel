// Code links: the code is carried in the URL fragment as base64 of its UTF-8 bytes,
// which is also the format strudel.cc uses. Nothing is sent to a server.

export function encodeCode(code: string): string {
  const bytes = new TextEncoder().encode(code);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return encodeURIComponent(btoa(binary));
}

export function decodeCode(fragment: string): string | null {
  let value = fragment.startsWith('#') ? fragment.slice(1) : fragment;
  if (!value) return null;
  try {
    value = decodeURIComponent(value);
  } catch {
    return null;
  }
  // Accept the URL-safe alphabet as well.
  value = value.replace(/-/g, '+').replace(/_/g, '/').replace(/\s/g, '');
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(value)) return null;
  try {
    const binary = atob(value);
    const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    return text;
  } catch {
    return null;
  }
}

export function codeLink(code: string, origin: string): string {
  return `${origin}/#${encodeCode(code)}`;
}
