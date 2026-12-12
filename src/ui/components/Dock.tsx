import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import { Icon, type IconName } from './Icon';
import { IconButton } from './IconButton';

export interface DockTab {
  id: string;
  label: string;
  icon: IconName;
}

export const DOCK_MIN_WIDTH = 300;
const EDITOR_MIN_WIDTH = 280;

export function clampDockWidth(width: number, viewport = typeof window === 'undefined' ? 1280 : window.innerWidth): number {
  const max = Math.max(DOCK_MIN_WIDTH, Math.min(viewport * 0.75, viewport - EDITOR_MIN_WIDTH));
  return Math.round(Math.min(Math.max(width, DOCK_MIN_WIDTH), max));
}

/**
 * A tabbed panel docked beside the editor: on the right on wide screens (width adjustable by dragging its left edge),
 * below the editor with the tabs at the bottom on narrow screens (see .dock in styles.css). The editor stays usable.
 */
export function Dock({
  tabs,
  active,
  onSelect,
  onClose,
  width,
  onWidthChange,
  children,
}: {
  tabs: DockTab[];
  active: string;
  onSelect: (id: string) => void;
  onClose: () => void;
  width: number;
  /** Called with the final width when a resize ends. */
  onWidthChange: (width: number) => void;
  children: ReactNode;
}) {
  const [liveWidth, setLiveWidth] = useState(width);
  const dragging = useRef<{ right: number } | null>(null);
  const ref = useRef<HTMLElement>(null);

  useEffect(() => setLiveWidth(width), [width]);

  useEffect(() => {
    const onResize = () => setLiveWidth((current) => clampDockWidth(current));
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const start = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || !ref.current) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    dragging.current = { right: ref.current.getBoundingClientRect().right };
    document.body.classList.add('is-resizing');
  };
  const move = (event: PointerEvent<HTMLDivElement>) => {
    if (!dragging.current) return;
    setLiveWidth(clampDockWidth(dragging.current.right - event.clientX));
  };
  const end = (event: PointerEvent<HTMLDivElement>) => {
    if (!dragging.current) return;
    dragging.current = null;
    document.body.classList.remove('is-resizing');
    event.currentTarget.releasePointerCapture?.(event.pointerId);
    onWidthChange(clampDockWidth(liveWidth));
  };
  const keys = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = event.shiftKey ? 64 : 16;
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault();
      const next = clampDockWidth(liveWidth + (event.key === 'ArrowLeft' ? step : -step));
      setLiveWidth(next);
      onWidthChange(next);
    }
  };

  const tabId = (id: string) => `dock-tab-${id}`;

  return (
    <aside className="dock" ref={ref} style={{ ['--dock-width' as string]: `${liveWidth}px` }} aria-label="Side panel">
      <div
        className="dock-resizer"
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize panel"
        aria-valuemin={DOCK_MIN_WIDTH}
        aria-valuenow={liveWidth}
        tabIndex={0}
        onPointerDown={start}
        onPointerMove={move}
        onPointerUp={end}
        onPointerCancel={end}
        onKeyDown={keys}
        onDoubleClick={() => onWidthChange(clampDockWidth(420))}
      />
      <div className="dock-tabs" role="tablist" aria-label="Panels">
        {tabs.map((tab) => (
          <button
            key={tab.id}
            id={tabId(tab.id)}
            type="button"
            role="tab"
            aria-selected={tab.id === active}
            className={`dock-tab ${tab.id === active ? 'active' : ''}`}
            onClick={() => onSelect(tab.id)}
          >
            <Icon name={tab.icon} size={16} />
            <span>{tab.label}</span>
          </button>
        ))}
        <span className="dock-tabs-spacer" />
        <IconButton icon="close" label="Close panel" onClick={onClose} variant="ghost" />
      </div>
      <div className="dock-body" role="tabpanel" aria-labelledby={tabId(active)}>
        {children}
      </div>
    </aside>
  );
}
