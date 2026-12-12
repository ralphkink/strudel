import { KIND_LABELS } from '../../../shared/model';
import { formatShortcut } from '../../core/commands';
import { useController, useStore } from '../context';
import { IconButton } from './IconButton';

export function TopBar({
  onSave,
  onLibrary,
  onAccount,
  onAssistant,
  onMenu,
  showShortcuts,
}: {
  onSave: () => void;
  onLibrary: () => void;
  onAccount: () => void;
  onAssistant: () => void;
  onMenu: () => void;
  showShortcuts: boolean;
}) {
  const controller = useController();
  const engine = useStore(controller.engine.store);
  const { doc, user } = useStore(controller.store);
  const key = (shortcut: string) => (showShortcuts ? formatShortcut(shortcut) : undefined);

  const playLabel = engine.started ? (engine.dirty ? 'Update' : 'Playing') : 'Play';

  return (
    <header className="top-bar">
      <a className="brand" href="/" aria-label="Strudel Studio home" onClick={(event) => event.preventDefault()}>
        <span className="brand-mark" aria-hidden="true">
          ~
        </span>
        <span className="brand-name">strudel studio</span>
      </a>

      <div className="doc-title" title={doc.title}>
        <span className="doc-name">{doc.title}</span>
        {doc.itemId && <span className="doc-kind">{KIND_LABELS[doc.kind]}</span>}
        {doc.modified && (
          <span className="doc-modified" aria-label="Unsaved changes" title="Unsaved changes">
            ●
          </span>
        )}
      </div>

      <div className="transport" role="group" aria-label="Playback">
        <IconButton
          icon={engine.started && engine.dirty ? 'update' : 'play'}
          filledIcon={!(engine.started && engine.dirty)}
          label={playLabel}
          shortcut={key('Ctrl+Enter')}
          onClick={() => void controller.play()}
          variant="primary"
          showLabel
          className={`play ${engine.started ? 'is-playing' : ''} ${engine.dirty ? 'is-dirty' : ''} ${engine.pending ? 'is-pending' : ''}`}
        />
        <IconButton
          icon="stop"
          filledIcon
          label="Stop"
          shortcut={key('Ctrl+.')}
          onClick={() => controller.stop()}
          disabled={!engine.started}
          showLabel
          className="stop"
        />
      </div>

      <nav className="tools" aria-label="Tools">
        <IconButton icon="save" label="Save" shortcut={key('Mod+S')} onClick={onSave} showLabel className="optional-label" />
        <IconButton icon="library" label="Library" shortcut={key('Mod+O')} onClick={onLibrary} showLabel className="optional-label" />
        <IconButton icon="sparkle" label="AI assistant" onClick={onAssistant} className="assistant-button" />
        <IconButton
          icon="user"
          label={user ? `Account: ${user.name}` : 'Sign in'}
          onClick={onAccount}
          className={user ? 'signed-in' : ''}
        />
        <IconButton icon="menu" label="Menu and commands" shortcut={key('Mod+K')} onClick={onMenu} />
      </nav>
    </header>
  );
}
