import { useController, useStore } from '../context';
import { Icon } from './Icon';

export function StatusBar({ onLog }: { onLog: () => void }) {
  const controller = useController();
  const engine = useStore(controller.engine.store);
  const library = useStore(controller.library.store);
  const { user, online } = useStore(controller.store);

  let status: string;
  if (!engine.mounted || (!engine.ready && engine.pending)) status = 'Loading sounds…';
  else if (engine.pending) status = 'Evaluating…';
  else if (engine.started && engine.dirty) status = 'Changes are not playing yet: press Update';
  else if (engine.started) status = 'Playing';
  else if (engine.audio === 'failed') status = 'Audio unavailable';
  else status = 'Stopped';

  const sync = !user
    ? { icon: 'device' as const, text: 'Saved on this device' }
    : !online || library.status === 'offline'
      ? { icon: 'cloudOff' as const, text: 'Offline' }
      : library.status === 'syncing'
        ? { icon: 'cloud' as const, text: 'Syncing…' }
        : library.status === 'error'
          ? { icon: 'warning' as const, text: 'Sync problem' }
          : { icon: 'cloud' as const, text: 'Synced' };

  return (
    <footer className="status-bar">
      <button type="button" className="status-text" onClick={onLog} title="Show console">
        <span className={`dot ${engine.started ? 'on' : ''}`} aria-hidden="true" />
        <span aria-live="polite">{status}</span>
      </button>
      <span className="sync-status" title={library.message ?? sync.text}>
        <Icon name={sync.icon} size={14} />
        <span className="sync-text">{sync.text}</span>
      </span>
      <nav className="legal" aria-label="Legal and source">
        <a href="/impressum.html">Impressum</a>
        <a href="/datenschutz.html">Privacy</a>
        <a href="https://github.com/ralphkink/strudel" target="_blank" rel="noreferrer">
          Source (AGPL)
        </a>
      </nav>
    </footer>
  );
}
