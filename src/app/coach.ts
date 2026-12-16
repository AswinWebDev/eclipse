// Guidance for a player who has stopped making progress. The engine says where
// the astronaut is waiting for a palm; this decides when to show that, and in
// which words. Pure: no DOM, no clock.
import type { Engine } from '../game/engine.ts';
import { pickDrum } from '../game/bots.ts';
import { W } from '../game/types.ts';

export interface CoachCue {
  /** Where the top of the offered palm should be, in world units. */
  x: number; y: number;
  /** Which way the guide hand's thumb points: toward the middle of the stage. */
  side: 1 | -1;
  text: string;
  /** A sign is wanted, not a palm: the guide is a hand raised into the sky. */
  sign?: boolean;
  /** A drum is wanted: the guide is a flat hand above it, (x, y) its skin. */
  drum?: boolean;
  /** A star is wanted in a ring: the guide is a pinching hand at the ring, (x, y) its centre. */
  pinch?: boolean;
}

/** The astronaut waits this many ticks (1.25 s) before the game shows where a hand should go. */
export const COACH_DELAY = 75;
/** At the crossroads Pip asks first, so the raised hand waits longer (3 s). */
export const SIGN_DELAY = 180;
/** Standing below the crown this long (4 s) without a drum that throws her. */
export const DRUM_DELAY = 240;
/** Standing at the edge of the light this long (3.5 s) with no lit stone ahead. */
export const LAMP_DELAY = 210;
/**
 * And no star caught or held for this long: 5 s before the first ring is lit, 12 s after,
 * when the player has shown they know how. While a star is held there is no guide.
 */
export const LAMP_IDLE = 300;
export const LAMP_IDLE_LATER = 720;
/** A single hand that has held the word this long with nowhere to land is probably the only hand. */
export const ONE_HAND_DELAY = 300;

export interface CoachInput {
  /** A hand is on the word right now, so it cannot also be the palm. */
  holding: boolean;
  /** One-hand play is switched on. */
  oneHand: boolean;
  /** The word is locked, so the hand that locked it is free to leave. */
  locked: boolean;
}

export function coachCue(e: Engine, s: CoachInput & { pointer?: boolean }): CoachCue | null {
  if (e.layout.paths && !e.won && e.waitSign >= SIGN_DELAY) {
    // Raise a hand in the open sky, away from the law.
    const x = e.layout.lawSide === 'left' ? W - 330 : 330;
    return { x, y: 260, side: e.layout.lawSide === 'left' ? -1 : 1, text: s.pointer ? 'Click the number in the law, or press 1, 2, 3 or 5' : 'Hold up fingers. Pip takes the path with that number', sign: true };
  }
  const p = e.pilot;
  if (e.layout.drums && !e.won && e.waitDrum >= DRUM_DELAY && p.mode === 'ground' && !p.walking) {
    const k = pickDrum(e);
    const d = e.layout.drums[k];
    if (d) {
      const word = e.scene.laws[0]?.phrase.text ?? 'the word';
      const text = !e.flags.soundMoves
        ? (s.pointer ? `Click ${word} first, then click this drum` : `Cover ${word} first, then slap this drum`)
        : (s.pointer ? 'Click this drum, or press A, S or D' : 'Slap this drum with a flat hand');
      return { x: d.x, y: d.y, side: d.x >= W / 2 ? 1 : -1, text, drum: true };
    }
  }
  const lamps = e.layout.lamps;
  if (lamps) {
    // The ring Pip needs next, in the order she walks; shown only to a player who seems stuck,
    // never while a star is held or soon after one was caught.
    const ring = lamps[e.lampLit.findIndex((lit) => !lit)];
    const idle = e.tick - e.lastHeld >= (e.lampLit.some(Boolean) ? LAMP_IDLE_LATER : LAMP_IDLE);
    if (ring && !e.won && e.waitLamp >= LAMP_DELAY && idle && !e.stars.some((st) => st.held >= 0)) {
      const word = e.scene.laws[0]?.phrase.text ?? 'the word';
      const text = !e.flags.starsHeld
        ? (s.pointer ? `Click ${word} first, then drag a falling star to this ring` : `Cover ${word} first, then pinch a falling star`)
        : (s.pointer ? 'Press on a falling star and drag it to this ring, or press F' : 'Pinch a falling star and bring it to this ring');
      // The guide hand hangs on the far side of the ring from Pip, so it never covers her.
      return { x: ring.x, y: ring.y, side: e.layout.dir, text, pinch: true };
    }
    return null;
  }
  if (s.pointer) return null;
  const w = e.want;
  if (!w || e.won || w.ticks < COACH_DELAY) return null;
  let text = 'Hold an open hand here';
  if (s.holding) {
    if (!s.oneHand) text = 'Keep the word covered. Your other hand goes here';
    else text = s.locked ? 'Locked. Now bring your hand here' : 'Keep holding to lock the word';
  }
  return { x: w.x, y: w.y, side: w.x >= W / 2 ? 1 : -1, text };
}

/**
 * True when the player is stuck in the one way two-hand play cannot get out of:
 * a single hand holds the word, so nothing can catch, and no second hand has ever been seen.
 */
export function looksOneHanded(e: Engine, s: CoachInput & { maxHands: number }): boolean {
  return !s.oneHand && s.holding && s.maxHands <= 1 && (e.want?.ticks ?? 0) >= ONE_HAND_DELAY;
}

export const sameCue = (a: CoachCue | null, b: CoachCue | null): boolean =>
  a === b || (!!a && !!b && a.x === b.x && a.y === b.y && a.side === b.side && a.text === b.text && !!a.sign === !!b.sign && !!a.drum === !!b.drum && !!a.pinch === !!b.pinch);
