const PATHS = {
  play: 'M8 4.8v14.4a.8.8 0 0 0 1.2.7l11.4-7.2a.8.8 0 0 0 0-1.4L9.2 4.1A.8.8 0 0 0 8 4.8z',
  pause: 'M7 4h3.2a.8.8 0 0 1 .8.8v14.4a.8.8 0 0 1-.8.8H7a.8.8 0 0 1-.8-.8V4.8A.8.8 0 0 1 7 4zm6.800 0H17a.8.8 0 0 1 .8.8v14.4a.8.8 0 0 1-.8.8h-3.200a.8.8 0 0 1-.8-.8V4.800a.8.8 0 0 1 .8-.8z',
  stop: 'M6.500 5h11A1.500 1.500 0 0 1 19 6.500v11a1.500 1.500 0 0 1-1.500 1.500h-11A1.500 1.500 0 0 1 5 17.500v-11A1.500 1.500 0 0 1 6.500 5z',
  previous: 'M5 5h2.400v14H5zM19 5.800v12.400a.8.8 0 0 1-1.250.66L8.700 12.660a.8.8 0 0 1 0-1.320l9.050-6.200A.8.8 0 0 1 19 5.800z',
  next: 'M16.600 5H19v14h-2.400zM5 5.800v12.400a.8.8 0 0 0 1.250.66l9.050-6.200a.8.8 0 0 0 0-1.320L6.250 5.140A.8.8 0 0 0 5 5.800z',
  heart: 'M12 20.300 4.300 12.900a4.900 4.900 0 0 1 0-7 4.950 4.950 0 0 1 7 0l.7.700.7-.7a4.950 4.950 0 0 1 7 0 4.900 4.900 0 0 1 0 7z',
} as const;

/** Linien-Icons */
const LINES = {
  trainer: <><circle cx="12" cy="10" r="6.5" /><circle cx="12" cy="10" r="1.6" /><path d="M8.2 15.5 6 20.500M15.800 15.500 18 20.500M3.500 20.500h17" /></>,
  settings: <><path d="M4 7h9M19 7h1M4 17h1M11 17h9" /><circle cx="16" cy="7" r="2.500" /><circle cx="8" cy="17" r="2.500" /></>,
  rides: <><circle cx="12" cy="12" r="8.500" /><path d="M12 7v5l3.500 2" /></>,
  back: <path d="M14.500 5.500 8 12l6.500 6.500" />,
  forward: <path d="M9.500 5.500 16 12l-6.500 6.500" />,
  up: <path d="m6 14.500 6-6 6 6" />,
  down: <path d="m6 9.500 6 6 6-6" />,
  minus: <path d="M6 12h12" />,
  plus: <path d="M6 12h12M12 6v12" />,
  remove: <path d="m7 7 10 10M17 7 7 17" />,
  trash: <path d="M5 7h14M10 7V4.500h4V7M7 7l.8 12.500h8.400L17 7M10.500 10.500v5.500M13.500 10.500v5.500" />,
};

export type IconName = keyof typeof PATHS | keyof typeof LINES;

export function Icon({ name }: { name: IconName }) {
  return name in PATHS
    ? <svg class="icon" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d={PATHS[name as keyof typeof PATHS]} /></svg>
    : <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">{LINES[name as keyof typeof LINES]}</svg>;
}
