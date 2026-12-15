// The opening, about 27 seconds, skippable at any moment. A courier's capsule
// follows a signal toward an eclipsed star; the star writes a law across the
// sky; the capsule breaks apart; Pip tumbles out and meets two giant hands.
// The timeline is pure so the game, the renderer and the tests share it.
import { clamp } from '../game/types.ts';

export const INTRO = {
  length: 27.2,
  /** When each of Pip's lines starts. */
  lines: [
    { id: 'intro_log', at: 0.9 },
    { id: 'intro_signal', at: 7.1 },
    { id: 'intro_rude', at: 13.4 },
    { id: 'intro_crash', at: 17.3 },
    { id: 'intro_hands', at: 19.9 },
  ],
  /** The star's law writes itself across the sky. */
  words: 11.6,
  wordsText: 'NOTHING CAN ESCAPE THIS WORLD.',
  /** The capsule breaks apart. */
  crash: 17.2,
  /** Two hands rise into view. */
  hands: 19.4,
  /** Everything fades to the first chamber. */
  fade: 25.8,
  sun: { x: 1180, y: 300, r: 120 },
} as const;

const ease = (u: number): number => { const v = clamp(u, 0, 1); return v * v * (3 - 2 * v); };

/** The capsule's position and tilt. It shudders for the last second and a half before it breaks. */
export function shipAt(t: number): { x: number; y: number; rot: number } {
  const u = ease(t / INTRO.crash);
  const shake = t > INTRO.crash - 1.5 && t < INTRO.crash ? (t - (INTRO.crash - 1.5)) / 1.5 : 0;
  return {
    x: 130 + 590 * u + Math.sin(t * 37) * 5 * shake,
    y: 600 - 110 * u + Math.sin(t * 1.3) * 7 + Math.cos(t * 41) * 4 * shake,
    rot: Math.sin(t * 0.9) * 0.05 + Math.sin(t * 29) * 0.08 * shake,
  };
}

/** Where Pip is: in the capsule's window until the crash, then tumbling out and coming to rest. */
export function pipAt(t: number): { x: number; y: number; rot: number; inShip: boolean } {
  if (t < INTRO.crash) {
    const s = shipAt(t);
    return { x: s.x, y: s.y, rot: s.rot, inShip: true };
  }
  const from = shipAt(INTRO.crash);
  const u = ease((t - INTRO.crash) / 3.4);
  const spin = 1 - ease((t - INTRO.crash) / 3.0);
  const settle = Math.max(0, t - INTRO.crash - 3.4);
  return {
    x: from.x + (800 - from.x) * u,
    y: from.y + (430 - from.y) * u - Math.sin(u * Math.PI) * 70 + Math.sin(settle * 1.7) * 6,
    rot: spin * spin * 7.5,
    inShip: false,
  };
}

/** How far the hands have risen, 0..1. */
export const handsUp = (t: number): number => ease((t - INTRO.hands) / 2.6);

/** Black over everything at the end, 0..1. */
export const fadeOut = (t: number): number => clamp((t - INTRO.fade) / (INTRO.length - INTRO.fade), 0, 1);
