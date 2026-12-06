import { useController } from '../context';
import { IconButton } from './IconButton';

// Characters that are slow to reach on phone keyboards but common in patterns.
const SYMBOLS = ['"', '(', ')', '[', ']', '<', '>', '.', ',', '*', '/', '~', ':', '$', '!', '?', '@', '-', '_', '|', "'", '{', '}', '=', '+'];
const PAIRS: Record<string, string> = { '"': '"', '(': ')', '[': ']', '<': '>', '{': '}', "'": "'" };

/**
 * Edit bar for touch screens: documentation, comment, undo/redo, cursor keys and symbols.
 * Buttons keep the editor focused, so the on-screen keyboard stays open.
 */
export function EditBar() {
  const controller = useController();
  const engine = controller.engine;

  const insert = (symbol: string) => {
    const view = engine.view;
    const pair = PAIRS[symbol];
    if (view && pair) {
      const selection = view.state.selection.main;
      if (!selection.empty) {
        // Wrap the selection, e.g. select a word and tap " to quote it.
        const text = view.state.sliceDoc(selection.from, selection.to);
        engine.insert(`${symbol}${text}${pair}`);
        return;
      }
    }
    engine.insert(symbol);
  };

  return (
    <div className="edit-bar" role="toolbar" aria-label="Edit">
      <div className="edit-actions">
        <IconButton icon="info" label="Docs for the word at the cursor" keepFocus onClick={() => {
          if (!engine.showDocs()) controller.notify('Turn on “Suggestions while typing” in Settings to use Docs.', 'info');
        }} />
        <IconButton icon="comment" label="Toggle comment" keepFocus onClick={() => engine.toggleComment()} />
        <IconButton icon="undo" label="Undo" keepFocus onClick={() => engine.undo()} />
        <IconButton icon="redo" label="Redo" keepFocus onClick={() => engine.redo()} />
        <IconButton icon="left" label="Cursor left" keepFocus onClick={() => engine.moveCursor(-1)} />
        <IconButton icon="right" label="Cursor right" keepFocus onClick={() => engine.moveCursor(1)} />
      </div>
      <div className="edit-symbols">
        {SYMBOLS.map((symbol) => (
          <button
            key={symbol}
            type="button"
            className="symbol"
            aria-label={`Insert ${symbol}`}
            onPointerDown={(event) => event.preventDefault()}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => insert(symbol)}
          >
            {symbol}
          </button>
        ))}
      </div>
    </div>
  );
}
