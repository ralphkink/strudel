// Minimal type declarations for the parts of the Strudel packages this app uses.
// The packages ship JavaScript only; keep these declarations narrow and close to the sources.

declare const __APP_COMMIT__: string;

declare module '@strudel/core' {
  export const silence: unknown;
  export function evalScope(...modules: unknown[]): Promise<unknown[]>;
  export function evaluate(
    code: string,
    transpiler?: unknown,
    transpilerOptions?: unknown,
  ): Promise<{ mode: string; pattern: unknown; meta: unknown }>;
  export function noteToMidi(note: string): number;
  export function valueToMidi(value: unknown): number;
  export const Pattern: { prototype: Record<string, unknown> };
  export function logger(message: string, type?: string, data?: unknown): void;
}

declare module '@strudel/mini';
declare module '@strudel/tonal';
declare module '@strudel/soundfonts' {
  export function registerSoundfonts(): Promise<void>;
}

declare module '@strudel/draw' {
  export function getDrawContext(id?: string, options?: unknown): CanvasRenderingContext2D;
}

declare module '@strudel/transpiler' {
  export const transpiler: unknown;
}

declare module '@strudel/webaudio' {
  export function getAudioContext(): AudioContext;
  export function initAudio(options?: Record<string, unknown>): Promise<void>;
  export const webaudioOutput: unknown;
  export function registerSynthSounds(): Promise<void> | void;
  export function registerZZFXSounds(): Promise<void> | void;
  export function samples(source: string | Record<string, unknown>, base?: string): Promise<void>;
  export function aliasBank(source: string): Promise<void> | void;
}

declare module '@strudel/codemirror' {
  import type { EditorView } from '@codemirror/view';

  export interface ReplState {
    started: boolean;
    pending: boolean;
    isDirty?: boolean;
    error?: { message?: string } | string;
    evalError?: unknown;
    schedulerError?: unknown;
    code: string;
    activeCode: string;
  }

  export interface StrudelMirrorOptions {
    root: HTMLElement;
    id?: string;
    initialCode?: string;
    prebake: () => Promise<void>;
    transpiler: unknown;
    onSchedule: unknown;
    getTime: () => number;
    pattern?: unknown;
    drawContext?: CanvasRenderingContext2D;
    drawTime?: [number, number];
    autodraw?: boolean;
    bgFill?: boolean;
    solo?: boolean;
    sync?: boolean;
    onUpdateState?: (state: ReplState) => void;
    beforeEval?: (bag: { code: string }) => Promise<void> | void;
    afterEval?: (options: unknown) => void;
    onToggle?: (started: boolean) => void;
  }

  export class StrudelMirror {
    constructor(options: StrudelMirrorOptions);
    editor: EditorView;
    code: string;
    repl: { scheduler: { started: boolean }; stop(): void; state?: ReplState };
    evaluate(autostart?: boolean): Promise<void>;
    stop(): Promise<void>;
    toggle(): Promise<void>;
    setCode(code: string): void;
    updateSettings(settings: Record<string, unknown>): void;
    changeSetting(key: string, value: unknown): void;
    reconfigureExtension(key: string, value: unknown): void;
    clear(): void;
  }

  export const defaultSettings: Record<string, unknown>;
  export const themes: Record<string, unknown>;
  export const settings: Record<string, { light?: boolean; background?: string; foreground?: string }>;
  export function toggleLineComment(view: EditorView): boolean;
}
