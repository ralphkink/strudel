// Every user action is a command. Commands can be run from the toolbar, the touch bar,
// the command palette or a keyboard shortcut, so no feature depends on a keyboard.

export type CommandId =
  | 'play'
  | 'stop'
  | 'save'
  | 'saveAs'
  | 'new'
  | 'library'
  | 'examples'
  | 'assistant'
  | 'settings'
  | 'help'
  | 'log'
  | 'palette'
  | 'docs'
  | 'comment'
  | 'undo'
  | 'redo'
  | 'copyLink'
  | 'fontBigger'
  | 'fontSmaller'
  | 'signIn'
  | 'signOut'
  | 'sync';

export interface CommandDef {
  id: CommandId;
  title: string;
  group: 'Playback' | 'File' | 'Edit' | 'View' | 'Account';
  /** Keyboard shortcuts in the form "Mod+Shift+S". "Mod" is Cmd on Apple devices, Ctrl elsewhere. */
  keys?: string[];
  /** Shortcuts the editor itself handles; the global handler leaves them to the editor while it has focus. */
  editorKeys?: boolean;
  /** Where the action lives on a touch screen. Shown in help. */
  touch?: string;
}

export const COMMANDS: CommandDef[] = [
  { id: 'play', title: 'Play / update', group: 'Playback', keys: ['Ctrl+Enter', 'Alt+Enter'], editorKeys: true, touch: 'Play button in the top bar' },
  { id: 'stop', title: 'Stop', group: 'Playback', keys: ['Ctrl+.', 'Alt+.'], editorKeys: true, touch: 'Stop button in the top bar' },
  { id: 'new', title: 'New pattern', group: 'File', touch: 'Commands → New pattern' },
  { id: 'save', title: 'Save', group: 'File', keys: ['Mod+S'], touch: 'Save button in the top bar' },
  { id: 'saveAs', title: 'Save as…', group: 'File', keys: ['Mod+Shift+S'], touch: 'Commands → Save as' },
  { id: 'library', title: 'Open library', group: 'File', keys: ['Mod+O'], touch: 'Library button in the top bar' },
  { id: 'examples', title: 'Browse examples', group: 'File', touch: 'Commands → Browse examples' },
  { id: 'copyLink', title: 'Copy code link', group: 'File', touch: 'Commands → Copy code link' },
  { id: 'assistant', title: 'AI assistant', group: 'Edit', touch: 'AI button in the top bar' },
  { id: 'docs', title: 'Show docs for the word at the cursor', group: 'Edit', keys: ['Ctrl+Space'], editorKeys: true, touch: 'Docs button (ⓘ) in the edit bar; or tap a word, then Docs' },
  { id: 'comment', title: 'Toggle comment', group: 'Edit', keys: ['Mod+/'], editorKeys: true, touch: 'Comment button (//) in the edit bar' },
  { id: 'undo', title: 'Undo', group: 'Edit', keys: ['Mod+Z'], editorKeys: true, touch: 'Undo button in the edit bar' },
  { id: 'redo', title: 'Redo', group: 'Edit', keys: ['Mod+Shift+Z', 'Mod+Y'], editorKeys: true, touch: 'Redo button in the edit bar' },
  { id: 'palette', title: 'Commands panel', group: 'View', keys: ['Mod+K', 'Mod+Shift+P'], touch: 'Commands button (☰) in the top bar' },
  { id: 'settings', title: 'Settings', group: 'View', keys: ['Mod+,'], touch: 'Commands → Settings' },
  { id: 'log', title: 'Show console', group: 'View', touch: 'Commands → Show console' },
  { id: 'help', title: 'Help and shortcuts', group: 'View', keys: ['F1'], touch: 'Commands → Help and shortcuts' },
  { id: 'fontBigger', title: 'Larger font', group: 'View', touch: 'Commands → Larger font, or Settings' },
  { id: 'fontSmaller', title: 'Smaller font', group: 'View', touch: 'Commands → Smaller font, or Settings' },
  { id: 'signIn', title: 'Sign in', group: 'Account', touch: 'Account button in the top bar' },
  { id: 'signOut', title: 'Sign out', group: 'Account', touch: 'Account button in the top bar' },
  { id: 'sync', title: 'Sync now', group: 'Account', touch: 'Library → Sync now' },
];

export const commandById = (id: CommandId): CommandDef => {
  const command = COMMANDS.find((c) => c.id === id);
  if (!command) throw new Error(`Unknown command ${id}`);
  return command;
};

export function isApplePlatform(): boolean {
  if (typeof navigator === 'undefined') return false;
  const platform =
    (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData?.platform ?? navigator.platform ?? '';
  return /mac|iphone|ipad|ipod/i.test(platform);
}

interface KeyEventLike {
  key: string;
  code?: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
}

/** True when the keyboard event matches a shortcut such as "Mod+Shift+S". */
export function matchesShortcut(event: KeyEventLike, shortcut: string, apple = isApplePlatform()): boolean {
  const parts = shortcut.split('+');
  const key = parts.pop();
  if (!key) return false;
  const wants = { ctrl: false, meta: false, alt: false, shift: false };
  for (const part of parts) {
    if (part === 'Mod') wants[apple ? 'meta' : 'ctrl'] = true;
    else if (part === 'Ctrl') wants.ctrl = true;
    else if (part === 'Alt') wants.alt = true;
    else if (part === 'Shift') wants.shift = true;
    else if (part === 'Meta') wants.meta = true;
  }
  if (event.ctrlKey !== wants.ctrl || event.metaKey !== wants.meta || event.altKey !== wants.alt) return false;
  if (wants.shift && !event.shiftKey) return false;
  // Shift is implied by some punctuation on many layouts (e.g. "?"), so only letters, digits and
  // named keys must match Shift exactly.
  if (!wants.shift && event.shiftKey && (key.length > 1 || /^[a-z0-9]$/i.test(key))) return false;
  const pressed = event.key.length === 1 ? event.key.toLowerCase() : event.key;
  const expected = key.length === 1 ? key.toLowerCase() : key;
  if (pressed === expected) return true;
  if (expected === 'Space' && (event.key === ' ' || event.code === 'Space')) return true;
  // With Alt or Shift held, macOS and some layouts report another character; fall back to the physical key.
  if (event.code) {
    if (/^[a-z]$/.test(expected) && event.code === `Key${expected.toUpperCase()}`) return true;
    if (expected === '.' && event.code === 'Period') return true;
    if (expected === ',' && event.code === 'Comma') return true;
    if (expected === '/' && event.code === 'Slash') return true;
  }
  return false;
}

/** Human-readable form of a shortcut for the current platform, e.g. "⌘ S" or "Ctrl S". */
export function formatShortcut(shortcut: string, apple = isApplePlatform()): string {
  return shortcut
    .split('+')
    .map((part) => {
      if (part === 'Mod') return apple ? '⌘' : 'Ctrl';
      if (part === 'Ctrl') return apple ? '⌃' : 'Ctrl';
      if (part === 'Alt') return apple ? '⌥' : 'Alt';
      if (part === 'Shift') return apple ? '⇧' : 'Shift';
      if (part === 'Enter') return '↵';
      return part;
    })
    .join(apple ? '' : '+');
}
