// Inline icons (24×24, stroke-based) so the app needs no icon font or external requests.

const PATHS = {
  play: 'M7 4.5v15l12-7.5z',
  stop: 'M6.5 6.5h11v11h-11z',
  update: 'M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7',
  save: 'M5 4h11l3 3v13H5zM8 4v5h7V4M8 20v-6h8v6',
  library: 'M4 5h5l2 2h9v12H4z',
  menu: 'M4 7h16M4 12h16M4 17h16',
  user: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 20c1.5-4 4.5-6 8-6s6.5 2 8 6',
  close: 'M6 6l12 12M18 6L6 18',
  info: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 11v6M12 7.5v.5',
  comment: 'M9 5L5 19M15 5l-4 14',
  undo: 'M9 14L4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3',
  redo: 'M15 14l5-5-5-5M20 9H10a6 6 0 0 0 0 12h3',
  left: 'M15 6l-6 6 6 6',
  right: 'M9 6l6 6-6 6',
  cloud: 'M7 18a4 4 0 0 1-.6-8A6 6 0 0 1 18 9.5a4.3 4.3 0 0 1-.5 8.5z',
  cloudOff: 'M7 18a4 4 0 0 1-.6-8M9 6.5A6 6 0 0 1 18 9.5a4.3 4.3 0 0 1 1.7 7.6M3 3l18 18',
  device: 'M7 3h10v18H7zM11 18h2',
  more: 'M5 12h.01M12 12h.01M19 12h.01',
  plus: 'M12 5v14M5 12h14',
  search: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM20 20l-4-4',
  help: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.7.3-1 1-1 1.7v.5M12 17v.01',
  settings: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19 12l2-1-1-3-2.2.2-1.3-1.3L16.7 4.7 13.7 3.6 12.7 5.5h-1.4L10.3 3.6 7.3 4.7l.2 2.2-1.3 1.3L4 8 3 11l2 1-2 1 1 3 2.2-.2 1.3 1.3-.2 2.2 3 1.1 1-1.9h1.4l1 1.9 3-1.1-.2-2.2 1.3-1.3L20 16l1-3z',
  log: 'M5 6h14M5 10h14M5 14h9M5 18h6',
  link: 'M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1',
  examples: 'M12 3v12M8 11l4 4 4-4M5 19h14',
  warning: 'M12 4l9 16H3zM12 10v4M12 17v.01',
  check: 'M5 12l5 5 9-10',
  sparkle: 'M11 3l1.9 5.1L18 10l-5.1 1.9L11 17l-1.9-5.1L4 10l5.1-1.9zM18 14l.9 2.1L21 17l-2.1.9L18 20l-.9-2.1L15 17l2.1-.9z',
} as const;

export type IconName = keyof typeof PATHS;

export function Icon({ name, size = 20, filled = false }: { name: IconName; size?: number; filled?: boolean }) {
  return (
    <svg
      className="icon"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      aria-hidden="true"
      focusable="false"
      fill={filled ? 'currentColor' : 'none'}
      stroke="currentColor"
      strokeWidth={filled ? 1 : 2}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={PATHS[name]} />
    </svg>
  );
}
