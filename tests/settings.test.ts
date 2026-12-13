import { describe, expect, it } from 'vitest';
import { DEFAULT_AI_EFFORT, DEFAULT_AI_MODEL } from '../shared/ai';
import { createSettingsStore, DEFAULT_SETTINGS, loadSettings } from '../src/core/settings';
import { MemoryStorage } from '../src/core/storage';

describe('settings persistence', () => {
  it('saves layout and AI choices on every change and restores them on reload', () => {
    const storage = new MemoryStorage();
    const store = createSettingsStore(storage);
    store.set({ dockTab: 'assistant', dockWidth: 612, aiModel: 'gpt-6.3-astra', aiEffort: 'high' });

    const reloaded = createSettingsStore(storage).get();
    expect(reloaded.dockTab).toBe('assistant');
    expect(reloaded.dockWidth).toBe(612);
    expect(reloaded.aiModel).toBe('gpt-6.3-astra');
    expect(reloaded.aiEffort).toBe('high');

    store.set({ dockTab: null });
    expect(loadSettings(storage).dockTab).toBeNull();
  });

  it('falls back to defaults for invalid saved values', () => {
    const storage = new MemoryStorage();
    storage.setItem(
      'strudel.v1.settings',
      JSON.stringify({ aiModel: 'retired-model', aiEffort: 'extreme', dockWidth: 'wide', dockTab: 42 }),
    );
    const settings = loadSettings(storage);
    expect(settings.aiModel).toBe(DEFAULT_AI_MODEL);
    expect(settings.aiEffort).toBe(DEFAULT_AI_EFFORT);
    expect(settings.dockWidth).toBe(DEFAULT_SETTINGS.dockWidth);
    expect(settings.dockTab).toBeNull();
  });
});
