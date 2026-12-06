import { useController, useStore } from '../context';

export function LogPanel() {
  const controller = useController();
  const { logs } = useStore(controller.engine.store);
  return (
    <div className="log">
      <div className="button-row">
        <button type="button" className="button" onClick={() => controller.engine.clearLog()} disabled={!logs.length}>
          Clear
        </button>
      </div>
      {logs.length === 0 ? (
        <p className="empty">No messages yet.</p>
      ) : (
        <ol className="log-list">
          {[...logs].reverse().map((entry) => (
            <li key={entry.id} className={entry.type}>
              <time>{new Date(entry.time).toLocaleTimeString()}</time>
              <code>{entry.message}</code>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
