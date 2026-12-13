import { useEffect, useRef, type KeyboardEvent, type ReactNode } from 'react';
import { IconButton } from './IconButton';

function onEscape(event: KeyboardEvent, close: () => void) {
  if (event.key !== 'Escape' || event.defaultPrevented) return;
  // Let the editor close its own popups (e.g. completions) first.
  if ((event.target as HTMLElement).closest?.('.cm-editor')) return;
  event.preventDefault();
  event.stopPropagation();
  close();
}

/**
 * A side panel on wide screens and a bottom sheet on narrow ones (see .sheet in styles.css).
 * Escape, the close button and a tap on the backdrop close it.
 */
export function Sheet({
  title,
  onClose,
  children,
  actions,
  className = '',
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  actions?: ReactNode;
  className?: string;
}) {
  const ref = useRef<HTMLElement>(null);
  const close = useRef(onClose);
  close.current = onClose;

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    ref.current?.focus({ preventScroll: true });
    return () => {
      if (previous && document.contains(previous) && !previous.closest('.cm-editor')) previous.focus?.({ preventScroll: true });
    };
  }, []);

  return (
    <div className="sheet-layer">
      <div className="sheet-backdrop" onClick={onClose} aria-hidden="true" />
      <section className={`sheet ${className}`} role="dialog" aria-label={title} tabIndex={-1} ref={ref} onKeyDown={(event) => onEscape(event, close.current)}>
        <header className="sheet-header">
          <span className="sheet-grip" aria-hidden="true" />
          <h2>{title}</h2>
          <div className="sheet-actions">
            {actions}
            <IconButton icon="close" label="Close" onClick={onClose} variant="ghost" />
          </div>
        </header>
        <div className="sheet-body">{children}</div>
      </section>
    </div>
  );
}

/** A centered modal dialog for short forms and confirmations. */
export function Dialog({
  title,
  onClose,
  children,
  footer,
  className = '',
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  className?: string;
}) {
  const ref = useRef<HTMLElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const first = ref.current?.querySelector<HTMLElement>('[data-autofocus]');
    (first ?? ref.current)?.focus({ preventScroll: true });
    return () => {
      if (previous && document.contains(previous)) previous.focus?.({ preventScroll: true });
    };
  }, []);

  return (
    <div className="dialog-layer">
      <div className="sheet-backdrop" onClick={onClose} aria-hidden="true" />
      <section
        className={`dialog ${className}`}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        ref={ref}
        onKeyDown={(event) => onEscape(event, close.current)}
      >
        <header className="dialog-header">
          <h2>{title}</h2>
          <IconButton icon="close" label="Close" onClick={onClose} variant="ghost" />
        </header>
        <div className="dialog-body">{children}</div>
        {footer && <footer className="dialog-footer">{footer}</footer>}
      </section>
    </div>
  );
}
