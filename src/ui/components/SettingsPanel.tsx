import { settings as themeSettings } from '@strudel/codemirror';
import { FONT_SIZES, type Keybindings, type Settings, type TouchBarMode } from '../../core/settings';
import { useController, useStore } from '../context';

const THEMES = Object.keys(themeSettings).sort((a, b) => a.localeCompare(b));

function themeLabel(name: string): string {
  if (name === 'strudelTheme') return 'Strudel';
  return name.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/^./, (c) => c.toUpperCase());
}

const TOGGLES: { key: keyof Settings; label: string; hint?: string }[] = [
  { key: 'lineWrapping', label: 'Wrap long lines', hint: 'Recommended on narrow screens.' },
  { key: 'lineNumbers', label: 'Line numbers' },
  { key: 'autoCompletion', label: 'Suggestions while typing', hint: 'Also needed for the Docs button.' },
  { key: 'patternHighlighting', label: 'Highlight playing events in the code' },
  { key: 'flash', label: 'Flash the editor on update' },
  { key: 'bracketClosing', label: 'Close brackets and quotes automatically' },
];

export function SettingsPanel() {
  const controller = useController();
  const settings = useStore(controller.settings);
  const library = useStore(controller.library.store);
  const setups = library.items.filter((item) => item.kind === 'setup' && item.sync !== 'deleting');
  const set = (patch: Partial<Settings>) => controller.settings.set(patch);

  return (
    <div className="settings form">
      <label className="field">
        <span>Theme</span>
        <select value={settings.theme} onChange={(event) => set({ theme: event.target.value })}>
          {THEMES.map((name) => (
            <option key={name} value={name}>
              {themeLabel(name)}
            </option>
          ))}
        </select>
      </label>

      <div className="field">
        <span id="font-size-label">Font size</span>
        <div className="stepper" role="group" aria-labelledby="font-size-label">
          <button type="button" className="button" onClick={() => controller.changeFontSize(-1)} aria-label="Smaller font">
            A−
          </button>
          <output aria-live="polite">{settings.fontSize}px</output>
          <button type="button" className="button" onClick={() => controller.changeFontSize(1)} aria-label="Larger font">
            A+
          </button>
        </div>
        <small>Available sizes: {FONT_SIZES.join(', ')}.</small>
      </div>

      {TOGGLES.map(({ key, label, hint }) => (
        <label key={key} className="toggle">
          <input type="checkbox" checked={Boolean(settings[key])} onChange={(event) => set({ [key]: event.target.checked } as Partial<Settings>)} />
          <span>
            {label}
            {hint && <small>{hint}</small>}
          </span>
        </label>
      ))}

      <label className="field">
        <span>Edit bar (symbols, undo, docs)</span>
        <select value={settings.touchBar} onChange={(event) => set({ touchBar: event.target.value as TouchBarMode })}>
          <option value="auto">Automatic: show on touch screens</option>
          <option value="always">Always show</option>
          <option value="never">Never show</option>
        </select>
      </label>

      <label className="field">
        <span>Keyboard mode</span>
        <select value={settings.keybindings} onChange={(event) => set({ keybindings: event.target.value as Keybindings })}>
          <option value="codemirror">Standard</option>
          <option value="vscode">VS Code</option>
          <option value="vim">Vim</option>
          <option value="emacs">Emacs</option>
        </select>
      </label>

      <label className="field">
        <span>Active setup</span>
        <select
          value={settings.activeSetupId ?? ''}
          onChange={(event) => controller.setActiveSetup(event.target.value || null)}
        >
          <option value="">None</option>
          {setups.map((item) => (
            <option key={item.id} value={item.id}>
              {item.title}
            </option>
          ))}
        </select>
        <small>A setup runs before your patterns whenever it has changed. Save code with the type “Setup” to add one.</small>
      </label>
    </div>
  );
}
