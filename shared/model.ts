// Data model shared by the web app and the API.
// Every stored item has an owner and a visibility. Only "private" is accepted in this release;
// "unlisted" and "public" are part of the model so sharing and forking can be added later
// without migrating stored data.

export const ITEM_KINDS = ['snippet', 'work', 'setup'] as const;
export type ItemKind = (typeof ITEM_KINDS)[number];

export const VISIBILITIES = ['private', 'unlisted', 'public'] as const;
export type Visibility = (typeof VISIBILITIES)[number];

/** Visibilities the API accepts in the current release. */
export const ENABLED_VISIBILITIES: readonly Visibility[] = ['private'];

export const LIMITS = {
  title: 120,
  code: 200_000,
  tags: 12,
  tag: 32,
  description: 2_000,
} as const;

export interface ForkReference {
  id: string;
  ownerId: string;
}

/** The fields a client sends when it creates or updates an item. */
export interface ItemInput {
  kind: ItemKind;
  title: string;
  description: string;
  code: string;
  tags: string[];
  visibility: Visibility;
  forkOf: ForkReference | null;
}

/** An item as the API stores and returns it. */
export interface Item extends ItemInput {
  id: string;
  ownerId: string;
  createdAt: string;
  updatedAt: string;
  /** Increases by one on every accepted write. Used to detect concurrent edits. */
  revision: number;
}

export const KIND_LABELS: Record<ItemKind, string> = {
  snippet: 'Snippet',
  work: 'Work',
  setup: 'Setup',
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export function isValidId(id: unknown): id is string {
  return typeof id === 'string' && UUID.test(id);
}

export type Validation<T> = { ok: true; value: T } | { ok: false; error: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

// Control characters other than tab, line feed and carriage return are not useful in code or titles.
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;

export function validateItemInput(body: unknown): Validation<ItemInput> {
  if (!isRecord(body)) return { ok: false, error: 'The request body must be a JSON object.' };

  const { kind, title, description = '', code, tags = [], visibility = 'private', forkOf = null } = body;

  if (typeof kind !== 'string' || !(ITEM_KINDS as readonly string[]).includes(kind)) {
    return { ok: false, error: `kind must be one of ${ITEM_KINDS.join(', ')}.` };
  }
  if (typeof title !== 'string') return { ok: false, error: 'title must be a string.' };
  const cleanTitle = title.trim();
  if (!cleanTitle) return { ok: false, error: 'title must not be empty.' };
  if (cleanTitle.length > LIMITS.title) return { ok: false, error: `title must be at most ${LIMITS.title} characters.` };
  if (CONTROL.test(cleanTitle) || /[\r\n]/.test(cleanTitle)) {
    return { ok: false, error: 'title must be a single line of text.' };
  }

  if (typeof description !== 'string') return { ok: false, error: 'description must be a string.' };
  if (description.length > LIMITS.description) {
    return { ok: false, error: `description must be at most ${LIMITS.description} characters.` };
  }
  if (CONTROL.test(description)) return { ok: false, error: 'description contains control characters.' };

  if (typeof code !== 'string') return { ok: false, error: 'code must be a string.' };
  if (code.length > LIMITS.code) return { ok: false, error: `code must be at most ${LIMITS.code} characters.` };
  if (CONTROL.test(code)) return { ok: false, error: 'code contains control characters.' };

  if (!Array.isArray(tags) || tags.length > LIMITS.tags) {
    return { ok: false, error: `tags must be a list of at most ${LIMITS.tags} entries.` };
  }
  const cleanTags: string[] = [];
  for (const tag of tags) {
    if (typeof tag !== 'string') return { ok: false, error: 'Every tag must be a string.' };
    const clean = tag.trim().toLowerCase();
    if (!clean) continue;
    if (clean.length > LIMITS.tag || !/^[\p{L}\p{N}][\p{L}\p{N}_-]*$/u.test(clean)) {
      return { ok: false, error: `Tags may contain letters, digits, "-" and "_", at most ${LIMITS.tag} characters.` };
    }
    if (!cleanTags.includes(clean)) cleanTags.push(clean);
  }

  if (typeof visibility !== 'string' || !(VISIBILITIES as readonly string[]).includes(visibility)) {
    return { ok: false, error: `visibility must be one of ${VISIBILITIES.join(', ')}.` };
  }
  if (!ENABLED_VISIBILITIES.includes(visibility as Visibility)) {
    return { ok: false, error: `Visibility "${visibility}" is not available yet.` };
  }

  let cleanFork: ForkReference | null = null;
  if (forkOf !== null) {
    if (!isRecord(forkOf) || !isValidId(forkOf.id) || typeof forkOf.ownerId !== 'string' || forkOf.ownerId.length > 200) {
      return { ok: false, error: 'forkOf must be null or { id, ownerId }.' };
    }
    cleanFork = { id: forkOf.id, ownerId: forkOf.ownerId };
  }

  return {
    ok: true,
    value: {
      kind: kind as ItemKind,
      title: cleanTitle,
      description,
      code,
      tags: cleanTags,
      visibility: visibility as Visibility,
      forkOf: cleanFork,
    },
  };
}

/** Builds the stored owner id from the identity provider and the provider's user id. */
export function ownerIdFor(identityProvider: string, userId: string): string {
  return `${identityProvider}:${userId}`;
}
