// The Strudel engine: the CodeMirror editor from @strudel/codemirror, the scheduler and Web Audio output.
// UI code talks to this module only, never to the Strudel packages directly.

import { StrudelMirror, type ReplState } from '@strudel/codemirror';
import { evaluate as evaluateCode, silence } from '@strudel/core';
import { getDrawContext } from '@strudel/draw';
import { transpiler } from '@strudel/transpiler';
import { getAudioContext, initAudio, webaudioOutput } from '@strudel/webaudio';
import { startCompletion } from '@codemirror/autocomplete';
import { redo, toggleComment, undo } from '@codemirror/commands';
import { StateEffect } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { prebake } from './prebake';
import { Store } from './store';

export interface LogEntry {
  id: number;
  time: number;
  message: string;
  type: 'info' | 'warning' | 'error';
}

export interface EditorSelection {
  from: number;
  to: number;
  text: string;
  lines: number;
}

export interface EngineState {
  mounted: boolean;
  /** Sounds and modules are loaded. */
  ready: boolean;
  started: boolean;
  pending: boolean;
  /** The editor contains changes that are not playing yet. */
  dirty: boolean;
  error: string | null;
  audio: 'locked' | 'starting' | 'running' | 'failed';
  logs: LogEntry[];
}

const MAX_LOGS = 300;

function errorMessage(error: unknown): string | null {
  if (!error) return null;
  if (typeof error === 'string') return error;
  if (error instanceof Error) return error.message;
  if (typeof error === 'object' && 'message' in error && typeof error.message === 'string') return error.message;
  return String(error);
}

export class Engine {
  readonly store = new Store<EngineState>({
    mounted: false,
    ready: false,
    started: false,
    pending: false,
    dirty: false,
    error: null,
    audio: 'locked',
    logs: [],
  });

  private mirror: StrudelMirror | null = null;
  private audioReady: Promise<void> | null = null;
  private codeListeners = new Set<(code: string) => void>();
  private selectionListeners = new Set<(selection: EditorSelection | null) => void>();
  private setupCode: string | null = null;
  private setupApplied: string | null = null;
  private logId = 0;
  private pendingSettings: Record<string, unknown> | null = null;

  constructor() {
    if (typeof document !== 'undefined') {
      document.addEventListener('strudel.log', (event) => {
        const detail = (event as CustomEvent<{ message: string; type?: string }>).detail;
        if (detail?.message) this.log(detail.message, detail.type === 'error' ? 'error' : detail.type === 'warning' ? 'warning' : 'info');
      });
      // Browsers only start audio from a user gesture. Unlock on the first interaction of any kind.
      const unlock = () => {
        this.unlockAudio();
        window.removeEventListener('pointerdown', unlock, true);
        window.removeEventListener('keydown', unlock, true);
      };
      window.addEventListener('pointerdown', unlock, true);
      window.addEventListener('keydown', unlock, true);
    }
  }

  /** Creates the editor inside `root`. Call once. */
  mount(root: HTMLElement, initialCode: string): void {
    if (this.mirror) return;
    const drawContext = getDrawContext();
    this.mirror = new StrudelMirror({
      root,
      id: 'main',
      initialCode,
      pattern: silence,
      prebake: () => prebake().then(() => this.store.set({ ready: true })),
      transpiler,
      onSchedule: webaudioOutput,
      getTime: () => getAudioContext().currentTime,
      drawContext,
      drawTime: [-2, 2],
      bgFill: false,
      solo: false,
      onUpdateState: (state: ReplState) => this.onReplState(state),
      beforeEval: async () => {
        await this.unlockAudio();
        await this.applySetup();
      },
    });
    const view = this.mirror.editor;
    view.dispatch({
      effects: StateEffect.appendConfig.of([
        EditorView.updateListener.of((update) => {
          if (update.docChanged || update.selectionSet) {
            const selection = this.getSelection();
            for (const listener of this.selectionListeners) listener(selection);
          }
          if (!update.docChanged) return;
          const code = update.state.doc.toString();
          for (const listener of this.codeListeners) listener(code);
        }),
        EditorView.contentAttributes.of({ 'aria-label': 'Pattern code', autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false' }),
      ]),
    });
    if (this.pendingSettings) this.mirror.updateSettings(this.pendingSettings);
    this.store.set({ mounted: true });
  }

  get view(): EditorView | null {
    return this.mirror?.editor ?? null;
  }

  getCode(): string {
    return this.mirror?.editor.state.doc.toString() ?? '';
  }

  /** Replaces the editor content. The new code plays on the next evaluation. */
  setCode(code: string): void {
    if (!this.mirror) return;
    this.mirror.setCode(code);
    this.store.set({ dirty: this.store.get().started });
  }

  /** The main selection when it is not empty, else null. Kept while the editor is not focused. */
  getSelection(): EditorSelection | null {
    const view = this.view;
    if (!view) return null;
    const { from, to } = view.state.selection.main;
    if (from === to) return null;
    const text = view.state.sliceDoc(from, to);
    return { from, to, text, lines: view.state.doc.lineAt(to).number - view.state.doc.lineAt(from).number + 1 };
  }

  /** The cursor position and its line number (1-based), or null before the editor is mounted. */
  getCursor(): { pos: number; line: number } | null {
    const view = this.view;
    if (!view) return null;
    const pos = view.state.selection.main.head;
    return { pos, line: view.state.doc.lineAt(pos).number };
  }

  onSelectionChange(listener: (selection: EditorSelection | null) => void): () => void {
    this.selectionListeners.add(listener);
    return () => this.selectionListeners.delete(listener);
  }

  /** Replaces a range as one undoable edit and selects the new text. */
  replaceRange(from: number, to: number, text: string): void {
    const view = this.view;
    if (!view) return;
    view.dispatch({
      changes: { from, to, insert: text },
      selection: { anchor: from, head: from + text.length },
      scrollIntoView: true,
      userEvent: 'input.assistant',
    });
    this.store.set({ dirty: this.store.get().started });
  }

  onCodeChange(listener: (code: string) => void): () => void {
    this.codeListeners.add(listener);
    return () => this.codeListeners.delete(listener);
  }

  /** Evaluates the editor content and starts playback. Call from a user gesture where possible. */
  async play(): Promise<void> {
    if (!this.mirror) return;
    // Resume synchronously inside the gesture; iOS ignores a resume that happens after an await.
    void this.unlockAudio();
    try {
      await this.mirror.evaluate(true);
    } catch (err) {
      this.store.set({ error: errorMessage(err) });
    }
  }

  stop(): void {
    void this.mirror?.stop();
  }

  async toggle(): Promise<void> {
    if (this.store.get().started) this.stop();
    else await this.play();
  }

  applySettings(settings: Record<string, unknown>): void {
    this.pendingSettings = settings;
    this.mirror?.updateSettings(settings);
  }

  /** Code that runs before each evaluation when it has changed, for example sample loading. */
  setSetup(code: string | null): void {
    this.setupCode = code && code.trim() ? code : null;
    if (!this.setupCode) this.setupApplied = null;
  }

  focus(): void {
    this.view?.focus();
  }

  undo(): void {
    const view = this.view;
    if (view) undo(view);
    this.focus();
  }

  redo(): void {
    const view = this.view;
    if (view) redo(view);
    this.focus();
  }

  toggleComment(): void {
    const view = this.view;
    if (view) toggleComment(view);
    this.focus();
  }

  /** Inserts text at the cursor, replacing the selection, and keeps the editor focused. */
  insert(text: string): void {
    const view = this.view;
    if (!view) return;
    view.dispatch(view.state.replaceSelection(text), { scrollIntoView: true, userEvent: 'input.type' });
    view.focus();
  }

  /** Moves the cursor by `delta` characters. */
  moveCursor(delta: number): void {
    const view = this.view;
    if (!view) return;
    const head = view.state.selection.main.head;
    const pos = Math.max(0, Math.min(view.state.doc.length, head + delta));
    view.dispatch({ selection: { anchor: pos }, scrollIntoView: true });
    view.focus();
  }

  /** The identifier at or before the cursor, used to look up documentation. */
  wordAtCursor(): string {
    const view = this.view;
    if (!view) return '';
    const pos = view.state.selection.main.head;
    const line = view.state.doc.lineAt(pos);
    const text = line.text;
    let start = pos - line.from;
    let end = start;
    while (start > 0 && /[\w$]/.test(text[start - 1] ?? '')) start--;
    while (end < text.length && /[\w$]/.test(text[end] ?? '')) end++;
    return text.slice(start, end);
  }

  /** Opens the completion list with documentation for the word at the cursor. */
  showDocs(): boolean {
    const view = this.view;
    if (!view) return false;
    view.focus();
    // Put the cursor at the end of the word so the completion list filters on all of it.
    const pos = view.state.selection.main.head;
    const line = view.state.doc.lineAt(pos);
    let end = pos - line.from;
    while (end < line.text.length && /[\w$]/.test(line.text[end] ?? '')) end++;
    if (line.from + end !== pos) view.dispatch({ selection: { anchor: line.from + end } });
    return startCompletion(view);
  }

  clearLog(): void {
    this.store.set({ logs: [] });
  }

  private unlockAudio(): Promise<void> {
    let context: AudioContext;
    try {
      context = getAudioContext();
      if (context.state === 'suspended') void context.resume();
    } catch (err) {
      this.store.set({ audio: 'failed', error: `Audio is not available: ${errorMessage(err)}` });
      return Promise.resolve();
    }
    if (!this.audioReady) {
      // Play through the media channel on iOS, so the silent switch does not mute the output.
      const session = (navigator as Navigator & { audioSession?: { type: string } }).audioSession;
      if (session) {
        try {
          session.type = 'playback';
        } catch {
          // Not supported; ignore.
        }
      }
      this.store.set({ audio: 'starting' });
      this.audioReady = initAudio()
        .then(() => {
          if (context.state === 'suspended') return context.resume();
        })
        .then(() => this.store.set({ audio: 'running' }))
        .catch((err: unknown) => {
          this.store.set({ audio: 'failed', error: `Audio could not start: ${errorMessage(err)}` });
        });
    }
    return this.audioReady;
  }

  private async applySetup(): Promise<void> {
    const code = this.setupCode;
    if (!code || code === this.setupApplied) return;
    try {
      await evaluateCode(code, transpiler);
      this.setupApplied = code;
      this.log('[setup] applied', 'info');
    } catch (err) {
      throw new Error(`Setup failed: ${errorMessage(err)}`);
    }
  }

  private onReplState(state: ReplState): void {
    this.store.set({
      started: state.started,
      pending: state.pending,
      dirty: Boolean(state.isDirty) && state.started,
      error: errorMessage(state.error ?? state.evalError ?? state.schedulerError),
    });
  }

  private log(message: string, type: LogEntry['type']): void {
    const entry: LogEntry = { id: ++this.logId, time: Date.now(), message, type };
    this.store.set((state) => ({ logs: [...state.logs.slice(-(MAX_LOGS - 1)), entry] }));
  }
}
