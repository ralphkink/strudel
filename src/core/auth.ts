// Azure Static Web Apps built-in authentication.
// The platform serves /.auth/*; the app only reads the current principal and builds login links.

export type IdentityProvider = 'github' | 'aad';

export const PROVIDERS: { id: IdentityProvider; label: string }[] = [
  { id: 'github', label: 'GitHub' },
  { id: 'aad', label: 'Microsoft' },
];

export interface User {
  /** Stable owner id used for stored items: "<provider>:<userId>". */
  id: string;
  provider: string;
  /** Display name from the provider: a GitHub user name or a Microsoft account name. */
  name: string;
}

interface ClientPrincipal {
  identityProvider: string;
  userId: string;
  userDetails: string;
  userRoles: string[];
}

export async function fetchUser(fetchImpl: typeof fetch = fetch): Promise<User | null> {
  try {
    const response = await fetchImpl('/.auth/me', { headers: { Accept: 'application/json' }, cache: 'no-store' });
    if (!response.ok) return null;
    const type = response.headers.get('content-type') ?? '';
    if (!type.includes('json')) return null;
    const body = (await response.json()) as { clientPrincipal?: ClientPrincipal | null };
    const principal = body.clientPrincipal;
    if (!principal?.userId || !principal.identityProvider) return null;
    return {
      id: `${principal.identityProvider}:${principal.userId}`,
      provider: principal.identityProvider,
      name: principal.userDetails || 'Signed in',
    };
  } catch {
    return null;
  }
}

export function loginUrl(provider: IdentityProvider, returnTo = currentPath()): string {
  return `/.auth/login/${provider}?post_login_redirect_uri=${encodeURIComponent(returnTo)}`;
}

export function logoutUrl(returnTo = '/'): string {
  return `/.auth/logout?post_logout_redirect_uri=${encodeURIComponent(returnTo)}`;
}

function currentPath(): string {
  if (typeof window === 'undefined') return '/';
  return window.location.pathname + window.location.search;
}

export function providerLabel(provider: string): string {
  return PROVIDERS.find((p) => p.id === provider)?.label ?? provider;
}
