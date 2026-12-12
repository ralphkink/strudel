// Request logic without Azure dependencies, so it can be unit-tested.

import { isValidId, ownerIdFor, validateItemInput, type Item, type ItemInput, type Validation } from '../../shared/model';

export interface Principal {
  identityProvider: string;
  userId: string;
  userRoles: string[];
  /** GitHub user name or Microsoft account e-mail, as reported by Static Web Apps. */
  userDetails?: string;
}

/**
 * Reads the user from the x-ms-client-principal header. Static Web Apps sets this header for
 * authenticated requests to managed functions and removes any value a client sends.
 */
export function parsePrincipal(header: string | null | undefined): Principal | null {
  if (!header) return null;
  try {
    const json = JSON.parse(Buffer.from(header, 'base64').toString('utf8')) as Partial<Principal>;
    if (typeof json.userId !== 'string' || !json.userId || typeof json.identityProvider !== 'string' || !json.identityProvider) {
      return null;
    }
    const roles = Array.isArray(json.userRoles) ? json.userRoles.filter((r): r is string => typeof r === 'string') : [];
    if (!roles.includes('authenticated')) return null;
    const principal: Principal = { identityProvider: json.identityProvider, userId: json.userId, userRoles: roles };
    if (typeof json.userDetails === 'string' && json.userDetails) principal.userDetails = json.userDetails;
    return principal;
  } catch {
    return null;
  }
}

export function ownerOf(principal: Principal): string {
  return ownerIdFor(principal.identityProvider, principal.userId);
}

/** The document stored in Cosmos DB. */
export interface StoredItem extends Item {
  docType: 'item';
  schemaVersion: 1;
  _etag?: string;
}

export function toItem(doc: StoredItem): Item {
  return {
    id: doc.id,
    ownerId: doc.ownerId,
    kind: doc.kind,
    title: doc.title,
    description: doc.description ?? '',
    code: doc.code,
    tags: doc.tags ?? [],
    visibility: doc.visibility,
    forkOf: doc.forkOf ?? null,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
    revision: doc.revision,
  };
}

export const MAX_BODY_CHARS = 300_000;

export interface PutRequest {
  input: ItemInput;
  baseRevision?: number;
}

export function parsePutBody(text: string): Validation<PutRequest> {
  if (text.length > MAX_BODY_CHARS) return { ok: false, error: 'The request body is too large.' };
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return { ok: false, error: 'The request body must be valid JSON.' };
  }
  const checked = validateItemInput(body);
  if (!checked.ok) return checked;
  const baseRevision = (body as { baseRevision?: unknown }).baseRevision;
  if (baseRevision !== undefined && (!Number.isInteger(baseRevision) || (baseRevision as number) < 0)) {
    return { ok: false, error: 'baseRevision must be a non-negative integer.' };
  }
  return { ok: true, value: { input: checked.value, baseRevision: baseRevision as number | undefined } };
}

export type PutDecision =
  | { action: 'create'; doc: StoredItem }
  | { action: 'replace'; doc: StoredItem; etag: string | undefined }
  | { action: 'conflict'; current: Item | null };

/**
 * Decides how to apply a write.
 * - Without baseRevision the write creates the item or overwrites it (an explicit "keep mine").
 * - With baseRevision the write only applies if the stored revision still matches; otherwise it is a conflict.
 */
export function decidePut(args: {
  id: string;
  ownerId: string;
  request: PutRequest;
  existing: StoredItem | null;
  now: Date;
}): PutDecision {
  const { id, ownerId, request, existing, now } = args;
  const timestamp = now.toISOString();
  if (!existing) {
    if (request.baseRevision !== undefined && request.baseRevision > 0) return { action: 'conflict', current: null };
    return {
      action: 'create',
      doc: { ...request.input, id, ownerId, createdAt: timestamp, updatedAt: timestamp, revision: 1, docType: 'item', schemaVersion: 1 },
    };
  }
  if (request.baseRevision !== undefined && request.baseRevision !== existing.revision) {
    return { action: 'conflict', current: toItem(existing) };
  }
  return {
    action: 'replace',
    etag: existing._etag,
    doc: {
      ...request.input,
      id,
      ownerId,
      createdAt: existing.createdAt,
      updatedAt: timestamp,
      revision: existing.revision + 1,
      docType: 'item',
      schemaVersion: 1,
    },
  };
}

export { isValidId };
