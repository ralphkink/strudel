// Allow-list, user registry and admin endpoints with a mocked Functions runtime and Cosmos DB.
import { beforeEach, describe, expect, it, vi } from 'vitest';

type Handler = (request: unknown, context: unknown) => Promise<{ status?: number; jsonBody?: unknown }>;
const handlers = new Map<string, Handler>();
const routes: string[] = [];
vi.mock('../api/node_modules/@azure/functions', () => ({
  app: {
    http: (name: string, options: { handler: Handler; route: string }) => {
      handlers.set(name, options.handler);
      routes.push(options.route);
    },
    setup: () => {},
  },
}));

const store = new Map<string, Record<string, unknown>>();
const key = (pk: string, id: string) => `${pk}/${id}`;
const put = async (doc: Record<string, unknown>) => {
  store.set(key(String(doc.ownerId), String(doc.id)), doc);
  return { resource: doc };
};
vi.mock('../api/src/cosmos', () => ({
  cosmosStatus: (err: { code?: number }) => err?.code,
  itemsContainer: () => ({
    item: (id: string, pk: string) => ({
      read: async () => {
        const doc = store.get(key(pk, id));
        if (!doc) throw { code: 404 };
        return { resource: doc };
      },
    }),
    items: {
      upsert: put,
      query: (spec: { query: string }) => ({
        fetchAll: async () => ({
          resources: [...store.values()].filter((d) => spec.query.includes(`"${d.docType}"`) && (!spec.query.includes('@owner') || false)),
        }),
      }),
    },
  }),
}));

const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64');
const admin = encode({ identityProvider: 'aad', userId: 'a1', userDetails: 'RPKink@Hotmail.com', userRoles: ['authenticated'] });
const alice = encode({ identityProvider: 'aad', userId: 'm1', userDetails: 'alice@example.com', userRoles: ['authenticated'] });
const bob = encode({ identityProvider: 'github', userId: 'g1', userDetails: 'Bob-Dev', userRoles: ['authenticated'] });
const fake = encode({ identityProvider: 'github', userId: 'g2', userDetails: 'rpkink@hotmail.com', userRoles: ['authenticated'] });
const context = { warn: vi.fn(), error: vi.fn(), log: vi.fn() };

function request(who: string | null, method = 'GET', body?: unknown, params: Record<string, string> = {}) {
  const text = body === undefined ? '' : JSON.stringify(body);
  return {
    method,
    params,
    query: new URLSearchParams(),
    headers: new Headers(who ? { 'x-ms-client-principal': who } : {}),
    text: async () => text,
  };
}

let h: Record<string, Handler>;

beforeEach(async () => {
  store.clear();
  await import('../api/src/functions/account');
  await import('../api/src/functions/items');
  (await import('../api/src/access')).clearAccessCache();
  h = Object.fromEntries(handlers);
});

describe('allow-list and users', () => {
  it('uses no route that the Functions host reserves', async () => {
    await import('../api/src/functions/assistant');
    await import('../api/src/functions/health');
    expect(routes.length).toBeGreaterThan(5);
    for (const route of routes) expect(route.split('/')[0], route).not.toMatch(/^(admin|runtime)$/i);
  });

  it('lets only allow-listed accounts and the admin use the account features', async () => {
    expect((await h.me!(request(alice), context)).jsonBody).toEqual({ allowed: false, admin: false, removed: false });
    expect((await h['items-list']!(request(alice), context)).status).toBe(403);
    expect((await h.me!(request(admin), context)).jsonBody).toEqual({ allowed: true, admin: true, removed: false });
    expect((await h.me!(request(fake), context)).jsonBody).toMatchObject({ allowed: false, admin: false });

    expect((await h['admin-allowlist']!(request(alice, 'PUT', { entries: ['alice@example.com'] }), context)).status).toBe(403);
    const saved = await h['admin-allowlist']!(request(admin, 'PUT', { entries: ['Alice@Example.com', 'bob-dev', ' '] }), context);
    expect(saved.jsonBody).toEqual({ entries: ['alice@example.com', 'bob-dev'] });
    expect((await h.me!(request(alice), context)).jsonBody).toMatchObject({ allowed: true });
    expect((await h.me!(request(bob), context)).jsonBody).toMatchObject({ allowed: true });
    expect((await h['admin-allowlist']!(request(admin, 'PUT', { entries: ['not valid!'] }), context)).status).toBe(400);
  });

  it('lists signed-up users and removes and restores them, keeping their data', async () => {
    await h['admin-allowlist']!(request(admin, 'PUT', { entries: ['alice@example.com'] }), context);
    for (const who of [admin, alice, bob]) await h.me!(request(who), context);
    store.set(key('aad:m1', 'item-1'), { id: 'item-1', ownerId: 'aad:m1', docType: 'item' });

    expect((await h['admin-users']!(request(alice), context)).status).toBe(403);
    const list = (await h['admin-users']!(request(admin), context)).jsonBody as { users: { name: string; status: string }[] };
    expect(Object.fromEntries(list.users.map((u) => [u.name, u.status]))).toEqual({
      'rpkink@hotmail.com': 'admin',
      'alice@example.com': 'approved',
      'bob-dev': 'not approved',
    });

    const removed = await h['admin-user-action']!(request(admin, 'POST', { ownerId: 'aad:m1' }, { action: 'remove' }), context);
    expect(removed.jsonBody).toMatchObject({ entries: [] });
    expect((await h.me!(request(alice), context)).jsonBody).toEqual({ allowed: false, admin: false, removed: true });
    expect((await h['items-list']!(request(alice), context)).status).toBe(403);
    expect(store.has(key('aad:m1', 'item-1'))).toBe(true);

    // Adding the name again does not lift the removal by itself unless the allow-list is saved with it.
    await h['admin-user-action']!(request(admin, 'POST', { ownerId: 'aad:m1' }, { action: 'restore' }), context);
    expect((await h.me!(request(alice), context)).jsonBody).toEqual({ allowed: true, admin: false, removed: false });

    expect((await h['admin-user-action']!(request(admin, 'POST', { ownerId: 'aad:a1' }, { action: 'remove' }), context)).status).toBe(400);
    expect((await h['admin-user-action']!(request(admin, 'POST', { ownerId: 'aad:none' }, { action: 'remove' }), context)).status).toBe(404);
  });

  it('restores a removed account when the admin adds its name to the allow-list again', async () => {
    await h['admin-allowlist']!(request(admin, 'PUT', { entries: ['bob-dev'] }), context);
    await h.me!(request(bob), context);
    await h['admin-user-action']!(request(admin, 'POST', { ownerId: 'github:g1' }, { action: 'remove' }), context);
    expect((await h.me!(request(bob), context)).jsonBody).toMatchObject({ allowed: false, removed: true });
    await h['admin-allowlist']!(request(admin, 'PUT', { entries: ['bob-dev'] }), context);
    expect((await h.me!(request(bob), context)).jsonBody).toMatchObject({ allowed: true, removed: false });
  });
});
