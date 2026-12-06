import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Icon, type IconName } from './Icon';

interface Props {
  icon: IconName;
  label: string;
  onClick: () => void;
  /** Shown next to the icon when there is room (see CSS: .with-label). */
  showLabel?: boolean;
  shortcut?: string;
  variant?: 'default' | 'primary' | 'danger' | 'ghost';
  disabled?: boolean;
  pressed?: boolean;
  /** Keep focus in the editor, so the on-screen keyboard stays open. */
  keepFocus?: boolean;
  className?: string;
  filledIcon?: boolean;
  children?: ReactNode;
}

const LONG_PRESS_MS = 450;

/**
 * A button with an icon and an accessible label. Pointer users see the label as a tooltip on hover;
 * touch users see it after a long press, so the label is never hover-only.
 */
export function IconButton({
  icon,
  label,
  onClick,
  showLabel = false,
  shortcut,
  variant = 'default',
  disabled,
  pressed,
  keepFocus,
  className = '',
  filledIcon,
  children,
}: Props) {
  const [hint, setHint] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const longPressed = useRef(false);

  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);

  useEffect(() => {
    if (!hint) return;
    const hide = setTimeout(() => setHint(false), 1600);
    return () => clearTimeout(hide);
  }, [hint]);

  const title = shortcut ? `${label} (${shortcut})` : label;

  return (
    <button
      type="button"
      className={`icon-button ${variant} ${showLabel ? 'with-label' : ''} ${className}`}
      aria-label={label}
      aria-pressed={pressed}
      title={title}
      disabled={disabled}
      onPointerDown={(event) => {
        if (keepFocus) event.preventDefault();
        longPressed.current = false;
        if (event.pointerType !== 'mouse') {
          timer.current = setTimeout(() => {
            longPressed.current = true;
            setHint(true);
          }, LONG_PRESS_MS);
        }
      }}
      onMouseDown={(event) => {
        if (keepFocus) event.preventDefault();
      }}
      onPointerUp={() => {
        if (timer.current) clearTimeout(timer.current);
      }}
      onPointerLeave={() => {
        if (timer.current) clearTimeout(timer.current);
      }}
      onPointerCancel={() => {
        if (timer.current) clearTimeout(timer.current);
      }}
      onContextMenu={(event) => {
        // A long press shows the label instead of the browser's context menu.
        if (longPressed.current || hint) event.preventDefault();
      }}
      onClick={() => {
        if (longPressed.current) {
          longPressed.current = false;
          return;
        }
        onClick();
      }}
    >
      <Icon name={icon} filled={filledIcon} />
      {showLabel && <span className="label">{label}</span>}
      {children}
      {hint && (
        <span className="press-hint" role="tooltip">
          {label}
        </span>
      )}
    </button>
  );
}
