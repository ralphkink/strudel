import { useCallback, useEffect, useRef, useState } from 'react';
import type { SaveDetails } from '../core/app';
import { COMMANDS, matchesShortcut, type CommandId } from '../core/commands';
import type { Example } from '../core/examples';
import type { LibraryItem } from '../core/library';
import { AccountPanel } from './components/AccountPanel';
import { AssistantPanel } from './components/AssistantPanel';
import { CommandPalette } from './components/CommandPalette';
import { Confirm, type ConfirmRequest } from './components/Confirm';
import { Dock, type DockTab } from './components/Dock';
import { EditBar } from './components/EditBar';
import { ExamplesPanel } from './components/ExamplesPanel';
import { HelpPanel } from './components/HelpPanel';
import { LibraryPanel } from './components/LibraryPanel';
import { LogPanel } from './components/LogPanel';
import { SaveDialog } from './components/SaveDialog';
import { SettingsPanel } from './components/SettingsPanel';
import { Sheet } from './components/Sheet';
import { StatusBar } from './components/StatusBar';
import { Toast } from './components/Toast';
import { TopBar } from './components/TopBar';
import { useController, useStore } from './context';
import { useInputCapabilities, useKeyboardInset } from './hooks/useMedia';

type Panel = 'library' | 'examples' | 'settings' | 'help' | 'log' | 'account';

const PANEL_TITLES: Record<Panel, string> = {
  library: 'Library',
  examples: 'Examples',
  settings: 'Settings',
  help: 'Help',
  log: 'Console',
  account: 'Account',
};

type DockTabId = 'assistant' | 'commands';

/** Panels that open in the dock. Their toggles form a separate group in the top bar. */
const DOCK_TABS: (DockTab & { id: DockTabId })[] = [
  { id: 'assistant', label: 'AI assistant', icon: 'sparkle' },
  { id: 'commands', label: 'Commands', icon: 'menu' },
];

type SaveRequest = { mode: 'saveAs' } | { mode: 'details'; item: LibraryItem };

export function App() {
  const controller = useController();
  const editorRoot = useRef<HTMLDivElement>(null);
  const engine = useStore(controller.engine.store);
  const { user, doc } = useStore(controller.store);
  const settings = useStore(controller.settings);
  const { coarse, showShortcuts } = useInputCapabilities();
  const [panel, setPanel] = useState<Panel | null>(null);
  /** The open dock tab is a setting, so the layout survives a reload. */
  const dock = DOCK_TABS.some((tab) => tab.id === settings.dockTab) ? (settings.dockTab as DockTabId) : null;
  const setDock = useCallback((tab: DockTabId | null) => controller.settings.set({ dockTab: tab }), [controller]);
  /** Focus the commands search when the panel was opened from the keyboard. */
  const [focusCommands, setFocusCommands] = useState(false);
  /** Opens a dock tab, switches to it, or closes the dock when it is already showing. */
  const toggleDock = useCallback(
    (tab: DockTabId) => setDock(controller.settings.get().dockTab === tab ? null : tab),
    [controller, setDock],
  );
  const [saveRequest, setSaveRequest] = useState<SaveRequest | null>(null);
  const [confirm, setConfirm] = useState<ConfirmRequest | null>(null);
  const [errorHidden, setErrorHidden] = useState<string | null>(null);

  useKeyboardInset();

  useEffect(() => {
    if (!editorRoot.current) return;
    return controller.start(editorRoot.current);
  }, [controller]);

  const showEditBar = settings.touchBar === 'always' || (settings.touchBar === 'auto' && coarse);

  const closePanel = useCallback(() => setPanel(null), []);
  const togglePanel = useCallback((next: Panel) => setPanel((current) => (current === next ? null : next)), []);

  /** Runs `action` now, or after the user agrees to discard unsaved changes. */
  const guardUnsaved = useCallback(
    (action: () => void, what: string) => {
      if (!controller.doc.modified) {
        action();
        return;
      }
      setConfirm({
        title: 'Discard unsaved changes?',
        message: `The current pattern has changes that are not saved. ${what} replaces them. The previous code is not kept.`,
        confirmLabel: 'Discard changes',
        danger: true,
        onConfirm: action,
      });
    },
    [controller],
  );

  const save = useCallback(() => {
    if (!controller.save()) setSaveRequest({ mode: 'saveAs' });
  }, [controller]);

  const openItem = useCallback(
    (item: LibraryItem) => {
      if (controller.doc.itemId === item.id && !controller.doc.modified) {
        setPanel(null);
        return;
      }
      guardUnsaved(() => {
        controller.open(item.id);
        setPanel(null);
      }, `Opening “${item.title}”`);
    },
    [controller, guardUnsaved],
  );

  const loadExample = useCallback(
    (example: Example) =>
      guardUnsaved(() => {
        controller.load(example.code, example.title);
        setPanel(null);
      }, 'Loading the example'),
    [controller, guardUnsaved],
  );

  const deleteItem = useCallback(
    (item: LibraryItem) =>
      setConfirm({
        title: `Delete “${item.title}”?`,
        message: user
          ? 'It is removed from your account and from all your devices.'
          : 'It is removed from this device.',
        confirmLabel: 'Delete',
        danger: true,
        onConfirm: () => controller.remove(item.id),
      }),
    [controller, user],
  );

  const available = useCallback(
    (id: CommandId) => {
      if (id === 'signIn') return !user;
      if (id === 'signOut' || id === 'sync') return Boolean(user);
      return true;
    },
    [user],
  );

  const run = useCallback(
    (id: CommandId) => {
      switch (id) {
        case 'play':
          void controller.play();
          break;
        case 'stop':
          controller.stop();
          break;
        case 'save':
          save();
          break;
        case 'saveAs':
          setSaveRequest({ mode: 'saveAs' });
          break;
        case 'new':
          guardUnsaved(() => controller.newDocument(), 'A new pattern');
          break;
        case 'library':
          togglePanel('library');
          break;
        case 'examples':
          togglePanel('examples');
          break;
        case 'assistant':
          toggleDock('assistant');
          break;
        case 'settings':
          togglePanel('settings');
          break;
        case 'help':
          togglePanel('help');
          break;
        case 'log':
          togglePanel('log');
          break;
        case 'signIn':
          setPanel('account');
          break;
        case 'signOut':
          controller.signOut();
          break;
        case 'sync':
          void controller.library.sync();
          break;
        case 'palette':
          toggleDock('commands');
          break;
        case 'docs':
          if (!controller.engine.showDocs()) controller.notify('Turn on “Suggestions while typing” in Settings to use Docs.', 'info');
          break;
        case 'comment':
          controller.engine.toggleComment();
          break;
        case 'undo':
          controller.engine.undo();
          break;
        case 'redo':
          controller.engine.redo();
          break;
        case 'copyLink':
          void controller.copyLink();
          break;
        case 'fontBigger':
          controller.changeFontSize(1);
          break;
        case 'fontSmaller':
          controller.changeFontSize(-1);
          break;
      }
    },
    [controller, save, guardUnsaved, togglePanel, toggleDock],
  );

  // Global keyboard shortcuts. Shortcuts the editor handles itself are left to it while it has focus.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) return;
      const target = event.target as HTMLElement | null;
      const inEditor = Boolean(target?.closest?.('.cm-editor'));
      const inField = !inEditor && Boolean(target?.closest?.('input, textarea, select, [contenteditable="true"]'));
      for (const command of COMMANDS) {
        if (!command.keys || !available(command.id)) continue;
        if (!command.keys.some((key) => matchesShortcut(event, key))) continue;
        if (command.editorKeys && inEditor) return;
        if (inField && command.editorKeys) return;
        if (inField && !(event.ctrlKey || event.metaKey) && command.id !== 'help') return;
        event.preventDefault();
        if (command.id === 'palette') setFocusCommands(!coarse);
        run(command.id);
        return;
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [run, available, coarse]);

  const error = engine.error && engine.error !== errorHidden ? engine.error : null;

  return (
    <div className={`app ${showEditBar ? 'has-edit-bar' : ''} ${coarse ? 'coarse' : 'fine'}`} data-playing={engine.started}>
      <TopBar
        onSave={save}
        onLibrary={() => togglePanel('library')}
        onAccount={() => togglePanel('account')}
        dockTabs={DOCK_TABS}
        activeDock={dock}
        onDock={(id) => {
          setFocusCommands(false);
          toggleDock(id as DockTabId);
        }}
        showShortcuts={showShortcuts}
      />

      {error && (
        <div className="error-bar" role="alert">
          <code>{error}</code>
          <button type="button" className="link-button" onClick={() => setErrorHidden(error)}>
            Hide
          </button>
        </div>
      )}

      <div className={`workspace ${dock ? 'has-dock' : ''}`}>
        <main className="editor-area">
          <div className="editor-root" ref={editorRoot} />
        </main>
        {dock && (
          <Dock
            tabs={DOCK_TABS}
            active={dock}
            onSelect={(id) => setDock(id as DockTabId)}
            onClose={() => setDock(null)}
            width={settings.dockWidth}
            onWidthChange={(dockWidth) => controller.settings.set({ dockWidth })}
          >
            {dock === 'assistant' && <AssistantPanel onSignIn={() => setPanel('account')} />}
            {dock === 'commands' && (
              <CommandPalette
                docked
                available={available}
                onRun={run}
                onClose={() => setDock(null)}
                showShortcuts={showShortcuts}
                autoFocus={focusCommands}
              />
            )}
          </Dock>
        )}
      </div>

      {showEditBar && <EditBar />}
      <StatusBar onLog={() => togglePanel('log')} />
      <Toast />

      {panel && (
        <Sheet key={panel} title={PANEL_TITLES[panel]} onClose={closePanel} className={panel === 'account' ? 'wide' : ''}>
          {panel === 'library' && (
            <LibraryPanel
              onOpen={openItem}
              onEdit={(item) => setSaveRequest({ mode: 'details', item })}
              onDelete={deleteItem}
            />
          )}
          {panel === 'examples' && <ExamplesPanel onLoad={loadExample} />}
          {panel === 'settings' && <SettingsPanel />}
          {panel === 'help' && <HelpPanel showShortcuts={showShortcuts} />}
          {panel === 'log' && <LogPanel />}
          {panel === 'account' && <AccountPanel />}
        </Sheet>
      )}


      {saveRequest?.mode === 'saveAs' && (
        <SaveDialog
          title="Save as"
          submitLabel="Save"
          initial={{ title: doc.itemId || doc.title !== 'Untitled' ? doc.title : '', kind: doc.kind }}
          onClose={() => setSaveRequest(null)}
          onSubmit={(details: SaveDetails) => {
            if (controller.saveAs(details)) setSaveRequest(null);
          }}
        />
      )}
      {saveRequest?.mode === 'details' && (
        <SaveDialog
          title="Details"
          submitLabel="Save details"
          initial={{
            title: saveRequest.item.title,
            kind: saveRequest.item.kind,
            tags: saveRequest.item.tags,
            description: saveRequest.item.description,
          }}
          onClose={() => setSaveRequest(null)}
          onSubmit={(details: SaveDetails) => {
            controller.updateDetails(saveRequest.item.id, details);
            setSaveRequest(null);
          }}
        />
      )}

      {confirm && <Confirm request={confirm} onClose={() => setConfirm(null)} />}
    </div>
  );
}
