import { app, type HttpRequest, type HttpResponseInit, type InvocationContext } from '@azure/functions';
import {
  isAdmin,
  isAllowed,
  listUsers,
  parseAllowlist,
  purgeAccountData,
  userStatus,
  withPurged,
  readAccessConfig,
  recordProfile,
  withEntries,
  withRemoved,
  withRestored,
  writeAccessConfig,
  type ProfileDoc,
} from '../access';
import { cosmosStatus, itemsContainer } from '../cosmos';
import { error, json } from '../http';
import { parsePrincipal, type Principal } from '../logic';

const UNAVAILABLE = 'The service is not available right now. Try again later.';

/** GET /api/me: records the account as signed up and says whether it is approved and whether it is the admin. */
async function me(request: HttpRequest, context: InvocationContext): Promise<HttpResponseInit> {
  const principal = parsePrincipal(request.headers.get('x-ms-client-principal'));
  if (!principal) return error(401, 'Not signed in.');
  const admin = isAdmin(principal);
  try {
    await recordProfile(principal).catch((err) => context.warn('profile not recorded', cosmosStatus(err)));
    const config = await readAccessConfig();
    const removed = !admin && config.blocked.some((b) => principal && b.ownerId === `${principal.identityProvider}:${principal.userId}`);
    return json(200, { allowed: admin || isAllowed(principal, config), admin, removed });
  } catch (err) {
    context.error('me failed', cosmosStatus(err));
    return error(503, UNAVAILABLE);
  }
}

function adminOnly(request: HttpRequest): Principal | HttpResponseInit {
  const principal = parsePrincipal(request.headers.get('x-ms-client-principal'));
  if (!principal) return error(401, 'Not signed in.');
  if (!isAdmin(principal)) return error(403, 'Only the administrator can do this.');
  return principal;
}

async function readBody(request: HttpRequest): Promise<unknown> {
  const text = await request.text();
  if (text.length > 200_000) throw new Error('too large');
  return JSON.parse(text);
}

/** GET and PUT /api/manage/allowlist: the admin reads and replaces the allow-list. */
async function allowlist(request: HttpRequest, context: InvocationContext): Promise<HttpResponseInit> {
  const admin = adminOnly(request);
  if (!('userId' in admin)) return admin;
  try {
    const config = await readAccessConfig(true);
    if (request.method === 'GET') return json(200, { entries: config.entries });
    let body: unknown;
    try {
      body = await readBody(request);
    } catch {
      return error(400, 'The request body must be valid JSON.');
    }
    const parsed = parseAllowlist(body);
    if (!parsed.ok) return error(400, parsed.error);
    const saved = await writeAccessConfig(withEntries(config, parsed.value));
    context.log('allowlist updated', saved.entries.length);
    return json(200, { entries: saved.entries });
  } catch (err) {
    context.error('allowlist failed', cosmosStatus(err));
    return error(503, UNAVAILABLE);
  }
}

/** GET /api/manage/users: everyone who has signed in, with their status. */
async function users(request: HttpRequest, context: InvocationContext): Promise<HttpResponseInit> {
  const admin = adminOnly(request);
  if (!('userId' in admin)) return admin;
  try {
    return json(200, { users: await listUsers(await readAccessConfig(true)) });
  } catch (err) {
    context.error('users failed', cosmosStatus(err));
    return error(503, UNAVAILABLE);
  }
}

/**
 * POST /api/manage/users/{action} with { ownerId }: "remove" blocks the account and takes it off the allow-list
 * (its library and data are kept); "restore" reverses that; "purge" permanently deletes all data of an account that
 * was removed before (items, AI usage, registry entry, allow-list and removal entries).
 */
async function userAction(request: HttpRequest, context: InvocationContext): Promise<HttpResponseInit> {
  const admin = adminOnly(request);
  if (!('userId' in admin)) return admin;
  const action = request.params.action;
  if (action !== 'remove' && action !== 'restore' && action !== 'purge') return error(404, 'Unknown action.');
  let ownerId: unknown;
  try {
    ownerId = (await readBody(request) as { ownerId?: unknown } | null)?.ownerId;
  } catch {
    return error(400, 'The request body must be valid JSON.');
  }
  if (typeof ownerId !== 'string' || !/^[a-z]+:.{1,200}$/.test(ownerId)) return error(400, 'Invalid account.');
  if (ownerId === `${admin.identityProvider}:${admin.userId}`) return error(400, 'The administrator account cannot be removed.');
  try {
    let profile: ProfileDoc | undefined;
    try {
      profile = (await itemsContainer().item('profile', ownerId).read<ProfileDoc>()).resource;
    } catch (err) {
      if (cosmosStatus(err) !== 404) throw err;
    }
    if (!profile || profile.docType !== 'profile') return error(404, 'Account not found.');
    const config = await readAccessConfig(true);
    if (action === 'purge') {
      if (userStatus(profile, config) !== 'removed') return error(409, 'Remove the account first. Only removed accounts can be deleted.');
      const deleted = await purgeAccountData(ownerId);
      const saved = await writeAccessConfig(withPurged(config, ownerId, profile.name));
      context.log('user purged', deleted);
      return json(200, { users: await listUsers(saved), entries: saved.entries, deleted });
    }
    const next = action === 'remove' ? withRemoved(config, ownerId, profile.name, new Date()) : withRestored(config, ownerId, profile.name);
    const saved = await writeAccessConfig(next);
    context.log(`user ${action}d`);
    return json(200, { users: await listUsers(saved), entries: saved.entries });
  } catch (err) {
    context.error('user action failed', cosmosStatus(err));
    return error(503, UNAVAILABLE);
  }
}

app.http('me', { route: 'me', methods: ['GET'], authLevel: 'anonymous', handler: me });
// Routes under "admin/" are reserved by the Azure Functions host (its own admin API) and never reach a function.
app.http('admin-allowlist', { route: 'manage/allowlist', methods: ['GET', 'PUT'], authLevel: 'anonymous', handler: allowlist });
app.http('admin-users', { route: 'manage/users', methods: ['GET'], authLevel: 'anonymous', handler: users });
app.http('admin-user-action', { route: 'manage/users/{action}', methods: ['POST'], authLevel: 'anonymous', handler: userAction });
