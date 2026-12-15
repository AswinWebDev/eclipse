// Guidance for a player who has stopped making progress. The engine says where
// the astronaut is waiting for a palm; this decides when to show that, and in
// which words. Pure: no DOM, no clock.
import type { Engine } from '../game/engine.ts';
import { W } from '../game/types.ts';

export interface CoachCue {
  /** Where the top of the offered palm should be, in world units. */
  x: number; y: number;
  /** Which way the guide hand's thumb points: toward the middle of the stage. */
  side: 1 | -1;
  text: string;
}

/** The astronaut waits this many ticks (1.25 s) before the game shows where a hand should go. */
export const COACH_DELAY = 75;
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

export function coachCue(e: Engine, s: CoachInput): CoachCue | null {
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
  a === b || (!!a && !!b && a.x === b.x && a.y === b.y && a.side === b.side && a.text === b.text);
