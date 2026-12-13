// Application controller: wires the engine, the library, the settings and the account together.
// It has no React or DOM layout code, so another shell (for example a native app) can reuse it.

import type { ItemKind } from '../../shared/model';
import { createItemsApi, type ItemsApi } from './api';
import { createAccountApi, type AccountApi } from './account';
import { createAssistantApi, type AssistantApi } from './assistant';
import { fetchUser, loginUrl, logoutUrl, type IdentityProvider, type User } from './auth';
import { codeLink, decodeCode } from './codelink';
import { Engine } from './engine';
import { DEFAULT_CODE } from './examples';
import { Library, type LibraryItem } from './library';
import { createSettingsStore, FONT_SIZES, toEditorSettings, type Settings } from './settings';
import { Store } from './store';
import { browserStorage, readJson, writeJson, type KeyValueStorage } from './storage';

export interface OpenDocument {
  /** Library item shown in the editor, or null for an unsaved pattern. */
  itemId: string | null;
  title: string;
  kind: ItemKind;
  /** Code as last saved or opened; null when the pattern was never saved. */
  savedCode: string | null;
  modified: boolean;
}

export interface Notice {
  id: number;
  message: string;
  tone: 'info' | 'success' | 'error';
}

export interface AppState {
  /** The signed-in account, once the API has approved it (allow-list). */
  user: User | null;
  /** A signed-in account that is not on the allow-list. Account features stay off for it. */
  deniedUser: User | null;
  /** Why deniedUser is denied. */
  deniedReason: 'not approved' | 'removed' | null;
  /** True when the signed-in account is the administrator. */
  admin: boolean;
  authChecked: boolean;
  doc: OpenDocument;
  notice: Notice | null;
  online: boolean;
}

interface Draft {
  code: string;
  doc: Omit<OpenDocument, 'modified'>;
}

const DRAFT_KEY = 'strudel.v1.draft';
const UNTITLED: Omit<OpenDocument, 'modified'> = { itemId: null, title: 'Untitled', kind: 'snippet', savedCode: null };

/** What an assistant answer replaces: a selected range (with its text when asked) or the whole document. */
export type AssistTarget =
  | { kind: 'document' }
  | { kind: 'selection'; from: number; to: number; text: string }
  /** Insert at a cursor position; `before` and `after` are the code around it when the request was sent. */
  | { kind: 'insert'; at: number; before: string; after: string };

export interface SaveDetails {
  title: string;
  kind: ItemKind;
  description?: string;
  tags?: string[];
}

function isModified(doc: Omit<OpenDocument, 'modified'>, code: string): boolean {
  return doc.savedCode === null ? code.trim().length > 0 : code !== doc.savedCode;
}

export class AppController {
  readonly engine = new Engine();
  readonly library: Library;
  readonly assistant: AssistantApi;
  readonly account: AccountApi;
  readonly settings: Store<Settings>;
  readonly store: Store<AppState>;
  private readonly storage: KeyValueStorage;
  private draftTimer: ReturnType<typeof setTimeout> | null = null;
  private noticeId = 0;

  constructor(options: { storage?: KeyValueStorage; api?: ItemsApi; assistant?: AssistantApi; account?: AccountApi } = {}) {
    this.storage = options.storage ?? browserStorage();
    this.account = options.account ?? createAccountApi();
    this.assistant = options.assistant ?? createAssistantApi();
    this.library = new Library({ storage: this.storage, api: options.api ?? createItemsApi() });
    this.settings = createSettingsStore(this.storage);
    const draft = readJson<Draft | null>(this.storage, DRAFT_KEY, null);
    const doc = draft?.doc ? { ...UNTITLED, ...draft.doc } : UNTITLED;
    this.store = new Store<AppState>({
      user: null,
      deniedUser: null,
      deniedReason: null,
      admin: false,
      authChecked: false,
      doc: { ...doc, modified: typeof draft?.code === 'string' ? isModified(doc, draft.code) : false },
      notice: null,
      online: typeof navigator === 'undefined' ? true : navigator.onLine,
    });
  }

  /** The code to show when the editor is created: a code link, the last draft, or the default pattern. */
  initialCode(): string {
    if (typeof window !== 'undefined' && window.location.hash.length > 1) {
      const fromLink = decodeCode(window.location.hash);
      if (fromLink !== null) {
        history.replaceState(null, '', window.location.pathname + window.location.search);
        this.store.set({ doc: { ...UNTITLED, title: 'Shared pattern', modified: false } });
        this.saveDraft(fromLink);
        return fromLink;
      }
    }
    const draft = readJson<Draft | null>(this.storage, DRAFT_KEY, null);
    return typeof draft?.code === 'string' ? draft.code : DEFAULT_CODE;
  }

  /** Mounts the editor and starts background work. Returns a cleanup function. */
  start(editorRoot: HTMLElement): () => void {
    this.engine.mount(editorRoot, this.initialCode());
    this.engine.applySettings(toEditorSettings(this.settings.get()));
    this.applyActiveSetup();

    const unsubscribers = [
      this.engine.onCodeChange((code) => this.onCodeChange(code)),
      this.settings.subscribe(() => {
        this.engine.applySettings(toEditorSettings(this.settings.get()));
        this.applyActiveSetup();
      }),
      this.library.store.subscribe(() => this.applyActiveSetup()),
    ];

    const online = () => {
      this.store.set({ online: true });
      void this.library.sync();
    };
    const offline = () => this.store.set({ online: false });
    const visible = () => {
      if (document.visibilityState === 'visible') void this.library.sync();
      else this.flushDraft();
    };
    window.addEventListener('online', online);
    window.addEventListener('offline', offline);
    document.addEventListener('visibilitychange', visible);
    window.addEventListener('pagehide', this.flushDraft);
    const interval = window.setInterval(() => void this.library.sync(), 5 * 60_000);

    void this.refreshUser();

    return () => {
      unsubscribers.forEach((off) => off());
      window.removeEventListener('online', online);
      window.removeEventListener('offline', offline);
      document.removeEventListener('visibilitychange', visible);
      window.removeEventListener('pagehide', this.flushDraft);
      window.clearInterval(interval);
    };
  }

  async refreshUser(): Promise<void> {
    const user = await fetchUser();
    // The API decides whether the account may use the account features. When it cannot answer (for example
    // offline), the account is kept: the API refuses requests of accounts that are not approved anyway.
    const access = user ? await this.account.access() : null;
    const denied = Boolean(user && access && !access.allowed);
    this.store.set({
      user: denied ? null : user,
      deniedUser: denied ? user : null,
      deniedReason: denied ? (access?.removed ? 'removed' : 'not approved') : null,
      admin: Boolean(access?.admin),
      authChecked: true,
    });
    await this.library.setAccount(denied ? null : (user?.id ?? null));
  }

  signIn(provider: IdentityProvider): void {
    this.flushDraft();
    window.location.assign(loginUrl(provider));
  }

  signOut(): void {
    this.flushDraft();
    window.location.assign(logoutUrl());
  }

  // Playback

  play(): Promise<void> {
    return this.engine.play();
  }

  stop(): void {
    this.engine.stop();
  }

  // Documents

  get doc(): OpenDocument {
    return this.store.get().doc;
  }

  /** True when "Save" can write without asking for a title. */
  canQuickSave(): boolean {
    const { itemId } = this.doc;
    return Boolean(itemId && this.library.find(itemId));
  }

  /** Saves the open item. Returns false when the pattern needs a title first (use saveAs). */
  save(): boolean {
    const { itemId } = this.doc;
    const item = itemId ? this.library.find(itemId) : undefined;
    if (!item) return false;
    const code = this.engine.getCode();
    try {
      this.library.save({ ...item, code });
    } catch (err) {
      this.notify(err instanceof Error ? err.message : 'Could not save.', 'error');
      return true;
    }
    this.store.set({ doc: { ...this.doc, savedCode: code, modified: false } });
    this.saveDraft(code);
    this.notify(this.savedMessage(), 'success');
    return true;
  }

  /** Saves the editor content as a new library item. */
  saveAs(details: SaveDetails): LibraryItem | null {
    const code = this.engine.getCode();
    try {
      const item = this.library.save({
        kind: details.kind,
        title: details.title,
        description: details.description ?? '',
        tags: details.tags ?? [],
        code,
        visibility: 'private',
        forkOf: null,
      });
      this.store.set({ doc: { itemId: item.id, title: item.title, kind: item.kind, savedCode: code, modified: false } });
      this.saveDraft(code);
      this.notify(this.savedMessage(), 'success');
      return item;
    } catch (err) {
      this.notify(err instanceof Error ? err.message : 'Could not save.', 'error');
      return null;
    }
  }

  /** Renames or re-classifies a library item without touching the editor. */
  updateDetails(id: string, details: SaveDetails): void {
    const item = this.library.find(id);
    if (!item) return;
    try {
      const saved = this.library.save({
        ...item,
        title: details.title,
        kind: details.kind,
        description: details.description ?? item.description,
        tags: details.tags ?? item.tags,
      });
      if (this.doc.itemId === id) this.store.set({ doc: { ...this.doc, title: saved.title, kind: saved.kind } });
    } catch (err) {
      this.notify(err instanceof Error ? err.message : 'Could not save.', 'error');
    }
  }

  open(id: string): void {
    const item = this.library.find(id);
    if (!item) return;
    this.engine.setCode(item.code);
    this.store.set({ doc: { itemId: item.id, title: item.title, kind: item.kind, savedCode: item.code, modified: false } });
    this.saveDraft(item.code);
  }

  /** Loads code that is not a library item, such as an example. */
  load(code: string, title: string): void {
    this.engine.setCode(code);
    this.store.set({ doc: { ...UNTITLED, title, modified: false } });
    this.saveDraft(code);
  }

  /**
   * Puts code from the assistant into the editor: over the selection it was asked about, or over the whole document.
   * The document keeps its identity, so the change shows as unsaved, and Undo restores the previous code.
   * Returns false when the selected text has changed since the request and cannot be found again.
   */
  applyGeneratedCode(code: string, target: AssistTarget = { kind: 'document' }): boolean {
    if (target.kind === 'selection') {
      const current = this.engine.getCode();
      let from = target.from;
      if (current.slice(target.from, target.to) !== target.text) {
        const first = current.indexOf(target.text);
        if (first < 0 || current.indexOf(target.text, first + 1) >= 0) return false;
        from = first;
      }
      this.engine.replaceRange(from, from + target.text.length, code);
    } else if (target.kind === 'insert') {
      const current = this.engine.getCode();
      // Insert at the same place even if the code was edited before or after it in the meantime.
      let at = -1;
      if (current.startsWith(target.before)) at = target.before.length;
      else if (current.endsWith(target.after)) at = current.length - target.after.length;
      if (at < 0) return false;
      this.engine.replaceRange(at, at, code);
    } else {
      this.engine.setCode(code);
    }
    this.engine.focus();
    return true;
  }

  newDocument(): void {
    this.load('', 'Untitled');
    this.engine.focus();
  }

  duplicate(id: string): void {
    const item = this.library.find(id);
    if (!item) return;
    const copy = this.library.save({ ...item, id: undefined, title: `${item.title} (copy)`.slice(0, 120) });
    this.notify(`Created “${copy.title}”.`, 'success');
  }

  remove(id: string): void {
    const item = this.library.find(id);
    if (!item) return;
    this.library.remove(id);
    if (this.doc.itemId === id) this.store.set({ doc: { ...this.doc, itemId: null, savedCode: null, modified: true } });
    if (this.settings.get().activeSetupId === id) this.settings.set({ activeSetupId: null });
    this.notify(`Deleted “${item.title}”.`, 'info');
  }

  setActiveSetup(id: string | null): void {
    this.settings.set({ activeSetupId: id });
    this.notify(id ? 'Setup activated. It runs before the next evaluation.' : 'Setup deactivated.', 'info');
  }

  async copyLink(): Promise<void> {
    const link = codeLink(this.engine.getCode(), window.location.origin);
    try {
      await navigator.clipboard.writeText(link);
      this.notify('Code link copied. It contains the code itself; nothing is uploaded.', 'success');
    } catch {
      this.notify('The clipboard is not available in this browser.', 'error');
    }
  }

  changeFontSize(step: 1 | -1): void {
    const current = this.settings.get().fontSize;
    const sizes = [...FONT_SIZES];
    const index = sizes.findIndex((size) => size >= current);
    const next = sizes[Math.max(0, Math.min(sizes.length - 1, (index === -1 ? sizes.length - 1 : index) + step))];
    if (next) this.settings.set({ fontSize: next });
  }

  notify(message: string, tone: Notice['tone'] = 'info'): void {
    this.store.set({ notice: { id: ++this.noticeId, message, tone } });
  }

  dismissNotice(id: number): void {
    if (this.store.get().notice?.id === id) this.store.set({ notice: null });
  }

  readonly flushDraft = (): void => {
    if (this.draftTimer) {
      clearTimeout(this.draftTimer);
      this.draftTimer = null;
    }
    if (this.engine.store.get().mounted) this.saveDraft(this.engine.getCode());
  };

  private savedMessage(): string {
    const { user } = this.store.get();
    return user ? 'Saved. Syncing to your account.' : 'Saved on this device. Sign in to keep it in your account.';
  }

  private onCodeChange(code: string): void {
    const doc = this.doc;
    const modified = isModified(doc, code);
    if (modified !== doc.modified) this.store.set({ doc: { ...doc, modified } });
    if (this.draftTimer) clearTimeout(this.draftTimer);
    this.draftTimer = setTimeout(() => {
      this.draftTimer = null;
      this.saveDraft(code);
    }, 400);
  }

  private saveDraft(code: string): void {
    const { itemId, title, kind, savedCode } = this.doc;
    writeJson(this.storage, DRAFT_KEY, { code, doc: { itemId, title, kind, savedCode } } satisfies Draft);
  }

  private applyActiveSetup(): void {
    const id = this.settings.get().activeSetupId;
    const setup = id ? this.library.find(id) : undefined;
    this.engine.setSetup(setup?.kind === 'setup' ? setup.code : null);
  }
}
