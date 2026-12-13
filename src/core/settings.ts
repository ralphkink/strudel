// User preferences, persisted on this device.

import { DEFAULT_AI_EFFORT, DEFAULT_AI_MODEL, findModel, isEffort, type AiEffort } from '../../shared/ai';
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
  /** AI assistant model and reasoning effort. The API accepts only the options in shared/ai.ts. */
  aiModel: string;
  aiEffort: AiEffort;
  /** Width of the docked side panel on wide screens, in CSS pixels. */
  dockWidth: number;
  /** Id of the dock tab that is open, or null when the dock is closed. Restored on reload. */
  dockTab: string | null;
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
  aiModel: DEFAULT_AI_MODEL,
  aiEffort: DEFAULT_AI_EFFORT,
  dockWidth: 420,
  dockTab: null,
};

export const FONT_SIZES = [12, 14, 16, 18, 20, 24, 28] as const;

const KEY = 'strudel.v1.settings';

export function loadSettings(storage: KeyValueStorage): Settings {
  const stored = readJson<Partial<Settings>>(storage, KEY, {});
  const settings: Settings = { ...DEFAULT_SETTINGS, ...(stored && typeof stored === 'object' ? stored : {}) };
  // Values saved by an older version may no longer be valid: fall back to the defaults.
  if (!findModel(settings.aiModel)) settings.aiModel = DEFAULT_AI_MODEL;
  if (!isEffort(settings.aiEffort)) settings.aiEffort = DEFAULT_AI_EFFORT;
  if (typeof settings.dockWidth !== 'number' || !Number.isFinite(settings.dockWidth)) settings.dockWidth = DEFAULT_SETTINGS.dockWidth;
  if (settings.dockTab !== null && typeof settings.dockTab !== 'string') settings.dockTab = null;
  return settings;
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
