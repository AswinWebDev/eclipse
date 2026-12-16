import type { ReactNode } from 'react';

const PATHS: Record<string, ReactNode> = {
  hand: <path d="M8 13V5.5a1.5 1.5 0 0 1 3 0V11m0-6.5a1.5 1.5 0 0 1 3 0V11m0-5a1.5 1.5 0 0 1 3 0v6m0-3.5a1.5 1.5 0 0 1 3 0V15a6 6 0 0 1-6 6h-1.2a6 6 0 0 1-4.6-2.1L4.6 14.6a1.6 1.6 0 0 1 2.3-2.2L8 13.5" />,
  pointer: <path d="m5 3 14 7-6 2-2 6L5 3Z" />,
  restart: <><path d="M4 12a8 8 0 1 0 2.6-5.9" /><path d="M4 4v5h5" /></>,
  cameraOff: <><path d="m3 3 18 18" /><path d="M9.5 6H14l1.5 2H19a2 2 0 0 1 2 2v7.5M17 19H5a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2h1" /><path d="M10 11.2a3 3 0 0 0 4 4" /></>,
  sound: <><path d="M4 9v6h4l5 4V5L8 9H4Z" /><path d="M16.5 8.5a5 5 0 0 1 0 7M19 6a8.5 8.5 0 0 1 0 12" /></>,
  mute: <><path d="M4 9v6h4l5 4V5L8 9H4Z" /><path d="m17 9 4 6m0-6-4 6" /></>,
  motion: <><path d="M3 8h10M3 12h14M3 16h8" /><circle cx="19" cy="8" r="2" /></>,
  mirror: <><path d="M12 3v18" strokeDasharray="2 3" /><path d="M9 7 4 12l5 5V7Zm6 0 5 5-5 5V7Z" /></>,
  code: <><path d="m8 8-4 4 4 4m8-8 4 4-4 4M13.5 5l-3 14" /></>,
  spark: <path d="M12 3c.6 4.6 2.4 6.4 7 7-4.6.6-6.4 2.4-7 7-.6-4.6-2.4-6.4-7-7 4.6-.6 6.4-2.4 7-7Z" />,
  music: <><path d="M9 18V6l11-2v12" /><circle cx="6.5" cy="18" r="2.5" /><circle cx="17.5" cy="16" r="2.5" /></>,
  lock: <><rect x="5" y="11" width="14" height="9" rx="2" /><path d="M8 11V8a4 4 0 0 1 8 0v3" /></>,
  map: <><circle cx="5" cy="17" r="1.6" /><circle cx="10" cy="8" r="1.6" /><circle cx="15" cy="14" r="1.6" /><circle cx="19.5" cy="5" r="1.6" /><path d="m6.2 15.6 2.9-6.1m2.2.3 2.6 4.6m1.6-1.3 3.4-7" /></>,
  star: <path d="m12 3.5 2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8L3.5 9.7l5.9-.9L12 3.5Z" />,
};

export function Icon({ name }: { name: keyof typeof PATHS | string }): ReactNode {
  return (
    <svg className="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {PATHS[name]}
    </svg>
  );
}
