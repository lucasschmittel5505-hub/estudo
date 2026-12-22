/** Ícones de traço fino, desenhados à mão no mesmo estilo (24×24, linha 1,7). */
const PATHS: Record<string, string> = {
  'chevron-left': 'M15 5l-7 7 7 7',
  'chevron-right': 'M9 5l7 7-7 7',
  'chevron-down': 'M6 9l6 6 6-6',
  undo: 'M9 14L4 9l5-5M4 9h10.5a5.5 5.5 0 010 11H11',
  redo: 'M15 14l5-5-5-5M20 9H9.5a5.5 5.5 0 000 11H13',
  hand: 'M8 13V5.5a1.5 1.5 0 013 0V11m0-6.5a1.5 1.5 0 013 0V11m0-5a1.5 1.5 0 013 0v7.5a6.5 6.5 0 01-6.5 6.5h-.6a6 6 0 01-4.7-2.3L4.4 14.6a1.6 1.6 0 012.4-2.1L8 13.6',
  folder: 'M3 7.5A1.5 1.5 0 014.5 6h4.4l2 2h8.6A1.5 1.5 0 0121 9.5v8a1.5 1.5 0 01-1.5 1.5h-15A1.5 1.5 0 013 17.5z',
  plus: 'M12 5v14M5 12h14',
  refresh: 'M20 11a8 8 0 10-2.3 5.7M20 4v7h-7',
  minus: 'M5 12h14',
  grid: 'M4.5 4.5h6v6h-6zM13.5 4.5h6v6h-6zM4.5 13.5h6v6h-6zM13.5 13.5h6v6h-6z',
  list: 'M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01',
  check: 'M5 12.5l4.5 4.5L19 7.5',
  close: 'M6 6l12 12M18 6L6 18',
  home: 'M4 10.5L12 4l8 6.5V19a1 1 0 01-1 1h-4.5v-5.5h-5V20H5a1 1 0 01-1-1z',
  star: 'M12 3.8l2.5 5.2 5.7.8-4.1 4 1 5.6-5.1-2.7-5.1 2.7 1-5.6-4.1-4 5.7-.8z',
  settings:
    'M12 15a3 3 0 100-6 3 3 0 000 6zM19.4 15a1.6 1.6 0 00.3 1.8l.1.1a2 2 0 11-2.8 2.8l-.1-.1a1.6 1.6 0 00-1.8-.3 1.6 1.6 0 00-1 1.5V21a2 2 0 11-4 0v-.1a1.6 1.6 0 00-1-1.5 1.6 1.6 0 00-1.8.3l-.1.1a2 2 0 11-2.8-2.8l.1-.1a1.6 1.6 0 00.3-1.8 1.6 1.6 0 00-1.5-1H3a2 2 0 110-4h.1a1.6 1.6 0 001.5-1 1.6 1.6 0 00-.3-1.8l-.1-.1a2 2 0 112.8-2.8l.1.1a1.6 1.6 0 001.8.3H9a1.6 1.6 0 001-1.5V3a2 2 0 114 0v.1a1.6 1.6 0 001 1.5 1.6 1.6 0 001.8-.3l.1-.1a2 2 0 112.8 2.8l-.1.1a1.6 1.6 0 00-.3 1.8V9a1.6 1.6 0 001.5 1H21a2 2 0 110 4h-.1a1.6 1.6 0 00-1.5 1z',
  exit: 'M10 4.5H5.5v15H10M15 8l4 4-4 4M19 12H9.5',
  clock: 'M12 20.5a8.5 8.5 0 100-17 8.5 8.5 0 000 17zM12 7.5V12l3 2',
  search: 'M11 18a7 7 0 100-14 7 7 0 000 14zM20 20l-4-4',
  sort: 'M7 4v16M3.5 7.5L7 4l3.5 3.5M17 20V4M13.5 16.5L17 20l3.5-3.5',
  dots: 'M5.5 12h.01M12 12h.01M18.5 12h.01',
  menu: 'M4 7h16M4 12h16M4 17h16',
  panel: 'M4.5 4.5h15v15h-15zM9.5 4.5v15',
  cloud: 'M7 18.5a4.5 4.5 0 01-.6-9 6 6 0 0111.5 1.6A3.8 3.8 0 0117.5 18.5z',
  'cloud-off': 'M9.3 5.6a6 6 0 018.6 5.5 3.8 3.8 0 012.3 5.6M16.8 18.5H7a4.5 4.5 0 01-.6-9M4 3.5l16 17',
  'on-device': 'M7 3h10a1.5 1.5 0 011.5 1.5v15A1.5 1.5 0 0117 21H7a1.5 1.5 0 01-1.5-1.5v-15A1.5 1.5 0 017 3zM8.8 12.2l2.3 2.3 4.2-4.6',
  download: 'M12 4v11M7.5 10.8L12 15.3l4.5-4.5M5 20h14',
  'cloud-up': 'M7 18.5a4.5 4.5 0 01-.6-9 6 6 0 0111.5 1.6A3.8 3.8 0 0117.5 18.5zM12 15.5v-5M9.8 12.6L12 10.4l2.2 2.2',
  alert: 'M12 4l9 15.5H3zM12 10v4M12 17h.01',
  page: 'M6 3.5h12v17H6zM9 8h6M9 12h6M9 16h3',
  pen: 'M15.5 4.5l4 4L9 19l-5 1 1-5zM13.5 6.5l4 4',
  pencil: 'M15.5 4.5l4 4L9 19l-5 1 1-5zM5 15l4 4M13.5 6.5l4 4',
  highlighter: 'M14.5 4.5l5 5-7 7-5-5zM7.5 11.5l-3 6 2 2 6-3M4 21h7',
  eraser: 'M8.5 19.5L3.8 14.8a1.5 1.5 0 010-2.1l8.4-8.4a1.5 1.5 0 012.1 0l5.5 5.5a1.5 1.5 0 010 2.1L12 19.5zM8.5 9.5l6 6M12 19.5h8',
  text: 'M5 6V4.5h14V6M12 4.5v15M9 19.5h6',
  tape: 'M3.5 9l3-2.5h14l-3 2.5 3 2.5-3 2.5h-14l3-2.5zM9 8.5v5M14 8.5v5',
  line: 'M5 19L19 5',
  arrow: 'M5 19L19 5M10 5h9v9',
  rect: 'M4.5 6.5h15v11h-15z',
  ellipse: 'M12 18.5c4.4 0 8-2.9 8-6.5s-3.6-6.5-8-6.5-8 2.9-8 6.5 3.6 6.5 8 6.5z',
  triangle: 'M12 4.5l8.5 15h-17z',
};

export type IconName = keyof typeof PATHS;

export function Icon({ name, size = 20, fill }: { name: IconName | string; size?: number; fill?: boolean }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill={fill ? 'currentColor' : 'none'}
      stroke="currentColor"
      strokeWidth={name === 'dots' ? 2.8 : 1.7}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={PATHS[name] ?? ''} />
    </svg>
  );
}
