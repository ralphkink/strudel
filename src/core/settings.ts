// User preferences, persisted on this device.

import { Store } from './store';
import { readJson, writeJson, type KeyValueStorage } from './storage';

export type TouchBarMode = 'auto' | 'always' | 'never';
export type Keybindings = 'codemirror' | 'vim' | 'emacs' | 'vscode';

export interface Settings {
  theme: string;
  fontSize: number;
  fontFamily: string;
  lineWrapping: boolean;
  lineNumbers: boolean;
  autoCompletion: boolean;
  patternHighlighting: boolean;
  flash: boolean;
  bracketClosing: boolean;
  keybindings: Keybindings;
  /** Show the symbol and edit bar: automatically on coarse pointers, always, or never. */
  touchBar: TouchBarMode;
  /** Id of the library setup that runs before each evaluation, or null. */
  activeSetupId: string | null;
}

export const DEFAULT_SETTINGS: Settings = {
  theme: 'strudelTheme',
  fontSize: 16,
  fontFamily: 'ui-monospace, "SFMono-Regular", Menlo, Consolas, "Liberation Mono", monospace',
  lineWrapping: true,
  lineNumbers: true,
  autoCompletion: true,
  patternHighlighting: true,
  flash: true,
  bracketClosing: true,
  keybindings: 'codemirror',
  touchBar: 'auto',
  activeSetupId: null,
};

export const FONT_SIZES = [12, 14, 16, 18, 20, 24, 28] as const;

const KEY = 'strudel.v1.settings';

export function loadSettings(storage: KeyValueStorage): Settings {
  const stored = readJson<Partial<Settings>>(storage, KEY, {});
  return { ...DEFAULT_SETTINGS, ...(stored && typeof stored === 'object' ? stored : {}) };
}

export function createSettingsStore(storage: KeyValueStorage): Store<Settings> {
  const store = new Store<Settings>(loadSettings(storage));
  store.subscribe(() => writeJson(storage, KEY, store.get()));
  return store;
}

/** Maps the app settings onto the settings object of @strudel/codemirror. */
export function toEditorSettings(settings: Settings): Record<string, unknown> {
  return {
    theme: settings.theme,
    fontSize: settings.fontSize,
    fontFamily: settings.fontFamily,
    isLineWrappingEnabled: settings.lineWrapping,
    isLineNumbersDisplayed: settings.lineNumbers,
    isAutoCompletionEnabled: settings.autoCompletion,
    isPatternHighlightingEnabled: settings.patternHighlighting,
    isFlashEnabled: settings.flash,
    isBracketClosingEnabled: settings.bracketClosing,
    isBracketMatchingEnabled: true,
    isActiveLineHighlighted: true,
    isTooltipEnabled: true,
    isTabIndentationEnabled: false,
    isMultiCursorEnabled: false,
    keybindings: settings.keybindings,
  };
}
