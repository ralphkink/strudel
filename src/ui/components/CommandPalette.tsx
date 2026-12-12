import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { COMMANDS, formatShortcut, type CommandDef, type CommandId } from '../../core/commands';
import { Icon } from './Icon';
import { Dialog } from './Sheet';

export function CommandPalette({
  available,
  onRun,
  onClose,
  showShortcuts,
  autoFocus,
  docked = false,
}: {
  available: (id: CommandId) => boolean;
  onRun: (id: CommandId) => void;
  onClose: () => void;
  showShortcuts: boolean;
  /** Focus the search field. Off on touch screens, where it would open the keyboard. */
  autoFocus: boolean;
  /** Rendered inside the dock instead of a dialog; running a command keeps it open. */
  docked?: boolean;
}) {
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const list = useRef<HTMLUListElement>(null);

  const commands = useMemo(() => {
    const q = query.trim().toLowerCase();
    return COMMANDS.filter(
      (command) =>
        command.id !== 'palette' &&
        available(command.id) &&
        (!q || command.title.toLowerCase().includes(q) || command.group.toLowerCase().includes(q)),
    );
  }, [query, available]);

  const search = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (docked && autoFocus) search.current?.focus({ preventScroll: true });
  }, [docked, autoFocus]);

  const run = (command: CommandDef | undefined) => {
    if (!command) return;
    if (docked) {
      onRun(command.id);
      return;
    }
    onClose();
    // Let the dialog close and focus return before the command opens anything new.
    setTimeout(() => onRun(command.id), 0);
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setActive((index) => Math.min(commands.length - 1, index + 1));
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActive((index) => Math.max(0, index - 1));
    } else if (event.key === 'Enter') {
      event.preventDefault();
      run(commands[active]);
    }
  };

  const content = (
    <>
      <label className="search">
        <Icon name="search" size={16} />
        <input
          ref={search}
          {...(autoFocus && !docked ? { 'data-autofocus': true } : {})}
          type="search"
          placeholder="Search commands"
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setActive(0);
          }}
          onKeyDown={onKeyDown}
          aria-label="Search commands"
          aria-controls="palette-list"
          aria-activedescendant={commands[active] ? `palette-${commands[active].id}` : undefined}
        />
      </label>
      <ul className="palette-list" id="palette-list" role="listbox" ref={list}>
        {commands.map((command, index) => (
          <li key={command.id} id={`palette-${command.id}`} role="option" aria-selected={index === active}>
            <button
              type="button"
              className={index === active ? 'active' : ''}
              onClick={() => run(command)}
              onPointerMove={() => setActive(index)}
            >
              <span className="palette-title">
                <span className="palette-group">{command.group}</span>
                {command.title}
              </span>
              {showShortcuts && command.keys?.[0] && <kbd>{formatShortcut(command.keys[0])}</kbd>}
            </button>
          </li>
        ))}
        {commands.length === 0 && <li className="empty">No matching command.</li>}
      </ul>
    </>
  );

  if (docked) return <div className="palette docked">{content}</div>;
  return (
    <Dialog title="Commands" onClose={onClose} className="palette">
      {content}
    </Dialog>
  );
}
