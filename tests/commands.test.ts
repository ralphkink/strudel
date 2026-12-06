import { describe, expect, it } from 'vitest';
import { COMMANDS, formatShortcut, matchesShortcut } from '../src/core/commands';

const key = (key: string, mods: Partial<{ ctrl: boolean; meta: boolean; alt: boolean; shift: boolean }> = {}, code?: string) => ({
  key,
  code,
  ctrlKey: !!mods.ctrl,
  metaKey: !!mods.meta,
  altKey: !!mods.alt,
  shiftKey: !!mods.shift,
});

describe('matchesShortcut', () => {
  it('maps Mod to Ctrl or Cmd by platform', () => {
    expect(matchesShortcut(key('s', { ctrl: true }), 'Mod+S', false)).toBe(true);
    expect(matchesShortcut(key('s', { meta: true }), 'Mod+S', true)).toBe(true);
    expect(matchesShortcut(key('s', { ctrl: true }), 'Mod+S', true)).toBe(false);
  });

  it('requires the exact modifiers', () => {
    expect(matchesShortcut(key('s', { ctrl: true, shift: true }), 'Mod+Shift+S', false)).toBe(true);
    expect(matchesShortcut(key('S', { ctrl: true, shift: true }), 'Mod+S', false)).toBe(false);
    expect(matchesShortcut(key('Enter', { ctrl: true, shift: true }), 'Ctrl+Enter', false)).toBe(false);
    expect(matchesShortcut(key('s', { ctrl: true, alt: true }), 'Mod+S', false)).toBe(false);
  });

  it('falls back to the physical key when Alt changes the character', () => {
    expect(matchesShortcut(key('≥', { alt: true }, 'Period'), 'Alt+.', true)).toBe(true);
  });

  it('matches Space', () => {
    expect(matchesShortcut(key(' ', { ctrl: true }, 'Space'), 'Ctrl+Space', false)).toBe(true);
  });
});

describe('commands', () => {
  it('give every command with a shortcut a touch alternative', () => {
    for (const command of COMMANDS) {
      expect(command.touch, command.id).toBeTruthy();
    }
  });

  it('formats shortcuts per platform', () => {
    expect(formatShortcut('Mod+Shift+S', false)).toBe('Ctrl+Shift+S');
    expect(formatShortcut('Mod+Shift+S', true)).toBe('⌘⇧S');
  });
});
