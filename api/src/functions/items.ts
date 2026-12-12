import { app, type HttpRequest, type HttpResponseInit, type InvocationContext } from '@azure/functions';
import { cosmosStatus, itemsContainer } from '../cosmos';
import { error, json, noContent } from '../http';
import { decidePut, isValidId, MAX_BODY_CHARS, ownerOf, parsePrincipal, parsePutBody, toItem, type StoredItem } from '../logic';

/** Upper bound of items per account, to keep the free database tier predictable. */
const MAX_ITEMS_PER_OWNER = 2000;

function owner(request: HttpRequest): string | null {
  const principal = parsePrincipal(request.headers.get('x-ms-client-principal'));
  return principal ? ownerOf(principal) : null;
}

async function readOwned(id: string, ownerId: string): Promise<StoredItem | null> {
  const { resource } = await itemsContainer().item(id, ownerId).read<StoredItem>();
  if (!resource || resource.ownerId !== ownerId || resource.docType !== 'item') return null;
  return resource;
}

async function list(request: HttpRequest, context: InvocationContext): Promise<HttpResponseInit> {
  const ownerId = owner(request);
  if (!ownerId) return error(401, 'Sign in to use your library.');
  try {
    const { resources } = await itemsContainer()
      .items.query<StoredItem>(
        {
          query: 'SELECT * FROM c WHERE c.ownerId = @owner AND c.docType = "item"',
          parameters: [{ name: '@owner', value: ownerId }],
        },
        { partitionKey: ownerId, maxItemCount: 500 },
      )
      .fetchAll();
    const items = resources.map(toItem).sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1));
    return json(200, { items });
  } catch (err) {
    context.error('items.list failed', cosmosStatus(err));
    return error(503, 'The library is not available right now. Try again later.');
  }
}

async function getItem(request: HttpRequest, context: InvocationContext): Promise<HttpResponseInit> {
  const ownerId = owner(request);
  if (!ownerId) return error(401, 'Sign in to use your library.');
  const id = request.params.id;
  if (!isValidId(id)) return error(400, 'Invalid item id.');
  try {
    const item = await readOwned(id, ownerId);
    return item ? json(200, toItem(item)) : error(404, 'Item not found.');
  } catch (err) {
    context.error('items.get failed', cosmosStatus(err));
    return error(503, 'The library is not available right now. Try again later.');
  }
}

async function putItem(request: HttpRequest, context: InvocationContext): Promise<HttpResponseInit> {
  const ownerId = owner(request);
  if (!ownerId) return error(401, 'Sign in to use your library.');
  const id = request.params.id;
  if (!isValidId(id)) return error(400, 'Invalid item id.');
  const length = Number(request.headers.get('content-length') ?? 0);
  if (length > MAX_BODY_CHARS * 4) return error(413, 'The request body is too large.');
  const parsed = parsePutBody(await request.text());
  if (!parsed.ok) return error(400, parsed.error);

  try {
    const container = itemsContainer();
    const existing = await readOwned(id, ownerId);
    if (!existing) {
      const { resources } = await container.items
        .query<number>(
          { query: 'SELECT VALUE COUNT(1) FROM c WHERE c.ownerId = @owner AND c.docType = "item"', parameters: [{ name: '@owner', value: ownerId }] },
          { partitionKey: ownerId },
        )
        .fetchAll();
      if ((resources[0] ?? 0) >= MAX_ITEMS_PER_OWNER) {
        return error(403, `Your library is full (${MAX_ITEMS_PER_OWNER} items). Delete items to save new ones.`);
      }
    }
    const decision = decidePut({ id, ownerId, request: parsed.value, existing, now: new Date() });
    if (decision.action === 'conflict') {
      return error(409, 'The item was changed or deleted on another device.', { current: decision.current });
    }
    if (decision.action === 'create') {
      const { resource } = await container.items.create<StoredItem>(decision.doc);
      return json(201, toItem(resource ?? decision.doc));
    }
    const { resource } = await container.item(id, ownerId).replace<StoredItem>(decision.doc, {
      accessCondition: decision.etag ? { type: 'IfMatch', condition: decision.etag } : undefined,
    });
    return json(200, toItem(resource ?? decision.doc));
  } catch (err) {
    const status = cosmosStatus(err);
    if (status === 409 || status === 412) {
      // Another write won the race. Report the current state so the client can resolve it.
      const current = await readOwned(id, ownerId).catch(() => null);
      return error(409, 'The item was changed on another device.', { current: current ? toItem(current) : null });
    }
    context.error('items.put failed', status);
    return error(503, 'The library is not available right now. Try again later.');
  }
}

async function deleteItem(request: HttpRequest, context: InvocationContext): Promise<HttpResponseInit> {
  const ownerId = owner(request);
  if (!ownerId) return error(401, 'Sign in to use your library.');
  const id = request.params.id;
  if (!isValidId(id)) return error(400, 'Invalid item id.');
  try {
    await itemsContainer().item(id, ownerId).delete();
    return noContent();
  } catch (err) {
    const status = cosmosStatus(err);
    if (status === 404) return error(404, 'Item not found.');
    context.error('items.delete failed', status);
    return error(503, 'The library is not available right now. Try again later.');
  }
}

app.http('items-list', { route: 'items', methods: ['GET'], authLevel: 'anonymous', handler: list });

app.http('items-item', {
  route: 'items/{id}',
  methods: ['GET', 'PUT', 'DELETE'],
  authLevel: 'anonymous',
  handler: (request, context) => {
    switch (request.method) {
      case 'GET':
        return getItem(request, context);
      case 'PUT':
        return putItem(request, context);
      case 'DELETE':
        return deleteItem(request, context);
      default:
        return Promise.resolve(error(405, 'Method not allowed.'));
    }
  },
});
