// Reading signs from a hand: how many fingers it holds up. Pure, from the same
// 21 landmarks that draw the hand; nothing here sees a camera frame.
import { FINGERS, handScale, palmCenter, type Landmarks } from './handGeometry.ts';
import type { Pt } from '../game/types.ts';

const dist = (a: Pt, b: Pt): number => Math.hypot(a.x - b.x, a.y - b.y);

/** Tuning for real hands. Check against Ash's hands before changing. */
export const SIGN = {
  /** A finger is up when its tip is this much farther from the wrist than its middle joint. */
  extend: 1.12,
  /** The thumb is out when its tip is this far (in hand scales) from the index knuckle. */
  thumbOut: 0.42,
  /**
   * Ticks a count must be shown before it is read (0.4 s), so a hand on its way up says
   * nothing. They need not be in a row: within the last `commitTicks / agree` ticks (0.5 s),
   * a frame or two of tracking noise does not start the count again.
   */
  commitTicks: 24,
  agree: 0.8,
  /** Only a hand raised above this line signs (world units): a palm held low to catch never does. */
  skyY: 495,
} as const;

/** How many fingers this hand holds up, 0 to 5. */
export function countFingers(lm: Landmarks): number {
  const wrist = lm[0];
  let n = 0;
  for (let f = 1; f <= 4; f++) {
    const [, pip, , tip] = FINGERS[f];
    if (dist(wrist, lm[tip]) > dist(wrist, lm[pip]) * SIGN.extend) n++;
  }
  // The thumb is out when it is clear of the index knuckle and farther from the little finger than its own base.
  const s = handScale(lm);
  if (dist(lm[4], lm[5]) > s * SIGN.thumbOut && dist(lm[4], lm[17]) > dist(lm[2], lm[17])) n++;
  return n;
}

/** The sign a count stands for. Four reads as an open hand: whether the thumb shows is unreliable. */
export const signOf = (count: number): number => [0, 1, 2, 3, 5, 5][count] ?? 0;

/**
 * The sign a raised hand makes, from its four fingers only: 1, 2 or 3 of index, middle
 * and ring up, or all four for an open hand (5). The thumb never counts. On real hands it
 * is rarely tucked away: a relaxed thumb beside one raised finger read as two, and a thumb
 * at the edge of the threshold made the count flicker so that it was never read at all.
 */
export function signOfHand(lm: Landmarks): number {
  const wrist = lm[0];
  let up = 0;
  for (let f = 1; f <= 4; f++) {
    const [, pip, , tip] = FINGERS[f];
    if (dist(wrist, lm[tip]) > dist(wrist, lm[pip]) * SIGN.extend) up++;
  }
  return [0, 1, 2, 3, 5][up] ?? 0;
}

/**
 * Turns hands into a steady sign. The highest raised hand is read; a count is taken
 * once it has been shown for `commitTicks` of the last half second, and it stays until
 * a different one is shown (a player can lower the hand and Pip still remembers).
 */
export class SignReader {
  value: number | null = null;
  /** What the raised hand shows right now, and how far it is towards being read (0..1). */
  showing = 0;
  progress = 0;
  /** Where the reading hand is, for the numeral drawn above it. */
  at: Pt | null = null;
  /** What the raised hand showed on each of the last ticks, newest last. */
  private recent: number[] = [];

  reset(): void { this.value = null; this.showing = 0; this.progress = 0; this.at = null; this.recent = []; }

  update(hands: { lm: Landmarks }[], skyY: number = SIGN.skyY): number | null {
    let best: { lm: Landmarks; c: Pt } | null = null;
    for (const h of hands) {
      const c = palmCenter(h.lm);
      if (c.y < skyY && (!best || c.y < best.c.y)) best = { lm: h.lm, c };
    }
    this.at = best ? { x: best.c.x, y: Math.min(...best.lm.map((p) => p.y)) } : null;
    if (!best) { this.recent = []; this.showing = 0; this.progress = 0; return this.value; }
    this.recent.push(signOfHand(best.lm));
    if (this.recent.length > Math.round(SIGN.commitTicks / SIGN.agree)) this.recent.shift();
    // The count shown most often lately; it is read once it has been shown long enough.
    const tally = new Map<number, number>();
    for (const n of this.recent) if (n) tally.set(n, (tally.get(n) ?? 0) + 1);
    let lead = 0, times = 0;
    for (const [n, k] of tally) if (k > times) { lead = n; times = k; }
    this.showing = lead;
    this.progress = lead ? Math.min(1, times / SIGN.commitTicks) : 0;
    if (lead && times >= SIGN.commitTicks) this.value = lead;
    return this.value;
  }
}

/**
 * Tuning for drum strikes. Ash's first real-hand try (16 December): beats only
 * counted sometimes. A strike used to count only where the hand stopped, and only
 * if it stopped on the drum, but a real beat goes through the drum and stops below
 * it. Now the moment a fast palm passes down through a drum's skin is the strike,
 * and stopping on a drum still counts too.
 */
export const STRIKE = {
  /** The palm must come down at least this fast, in hand lengths (wrist to middle knuckle) per second. */
  minSpeed: 4.2,
  /** Passing through: how far beside the drum's edge the palm may be, in hand lengths. */
  across: 0.6,
  /** The strike lands when the hand has slowed to this share of its top speed. */
  settle: 0.45,
  /** Where it lands must be within the drum's radius plus this many hand lengths. */
  reach: 0.9,
  /** Ticks before the same hand can strike again (0.3 s). */
  refractory: 18,
} as const;

/**
 * Turns hand movement into drum strikes: a palm that comes down fast and stops
 * on or just above a drum strikes it once. Pure, from landmarks only.
 */
export class StrikeReader {
  /** Per hand: recent palm heights, the downstroke's top speed, ticks of refractory, and whether this downstroke has already struck. */
  private track = new Map<number, { ys: number[]; peak: number; cool: number; done: boolean }>();

  reset(): void { this.track.clear(); }

  /** Returns the indices of the drums struck on this tick. */
  update(hands: { id: number; lm: Landmarks }[], drums: { x: number; y: number; r: number }[], dt: number): number[] {
    const out: number[] = [];
    const live = new Set<number>();
    for (const h of hands) {
      live.add(h.id);
      const c = palmCenter(h.lm), s = handScale(h.lm);
      let tr = this.track.get(h.id);
      if (!tr) { tr = { ys: [], peak: 0, cool: 0, done: false }; this.track.set(h.id, tr); }
      const prevY = tr.ys.length ? tr.ys[tr.ys.length - 1] : c.y;
      tr.ys.push(c.y);
      if (tr.ys.length > 4) tr.ys.shift();
      if (tr.cool > 0) tr.cool--;
      // Downward speed over the last three ticks, in hand lengths per second.
      const vy = tr.ys.length >= 4 ? (tr.ys[3] - tr.ys[0]) / (3 * dt) / s : tr.ys.length >= 2 ? (c.y - tr.ys[0]) / ((tr.ys.length - 1) * dt) / s : 0;
      // Through the skin: a fast palm crossing a drum's top on its way down is a beat, wherever it stops.
      if (vy >= STRIKE.minSpeed && tr.cool === 0 && !tr.done) {
        let hit = -1;
        drums.forEach((d, k) => {
          const skin = d.y - d.r * 0.5;
          if (hit < 0 && prevY < skin && c.y >= skin && Math.abs(c.x - d.x) <= d.r + STRIKE.across * s) hit = k;
        });
        if (hit >= 0) { out.push(hit); tr.cool = STRIKE.refractory; tr.peak = 0; tr.done = true; continue; }
      }
      // A hand that rises (or holds still) is ready for its next beat.
      if (vy <= 0) { tr.peak = 0; tr.done = false; continue; }
      if (tr.done) continue;
      if (vy > tr.peak) { tr.peak = vy; continue; }
      if (tr.peak >= STRIKE.minSpeed && vy < tr.peak * STRIKE.settle) {
        tr.peak = 0;
        if (tr.cool > 0) continue;
        let best = -1, bestD = Infinity;
        drums.forEach((d, k) => {
          const dd = Math.hypot(c.x - d.x, c.y - d.y);
          if (dd <= d.r + STRIKE.reach * s && dd < bestD) { best = k; bestD = dd; }
        });
        if (best >= 0) { out.push(best); tr.cool = STRIKE.refractory; tr.done = true; }
      }
    }
    for (const id of [...this.track.keys()]) if (!live.has(id)) this.track.delete(id);
    return out;
  }
}

/** Tuning for pinches. Check against Ash's hands before changing. */
export const PINCH = {
  /** Thumb tip and index tip closer than this (in hand scales) close the pinch... */
  close: 0.33,
  /** ...and farther apart than this open it again, so a pinch never flickers. */
  open: 0.5,
} as const;

/** How far apart the thumb tip and the index tip are, in hand scales. */
export const pinchGap = (lm: Landmarks): number => dist(lm[4], lm[8]) / handScale(lm);

/** Where a pinch holds what it holds: between the thumb tip and the index tip. */
export function pinchPoint(lm: Landmarks): Pt {
  return { x: (lm[4].x + lm[8].x) / 2, y: (lm[4].y + lm[8].y) / 2 };
}

/**
 * Turns hands into pinches: for each hand, the point between thumb and index
 * finger and whether they are pressed together, with hysteresis so a pinch held
 * through jittery tracking stays closed. Pure, from landmarks only.
 */
export class PinchReader {
  private closed = new Map<number, boolean>();

  reset(): void { this.closed.clear(); }

  update(hands: { id: number; lm: Landmarks }[]): { id: number; x: number; y: number; closed: boolean }[] {
    const out: { id: number; x: number; y: number; closed: boolean }[] = [];
    const live = new Set<number>();
    for (const h of hands) {
      live.add(h.id);
      const gap = pinchGap(h.lm);
      let c = this.closed.get(h.id) ?? false;
      if (c && gap > PINCH.open) c = false;
      else if (!c && gap < PINCH.close) c = true;
      this.closed.set(h.id, c);
      const p = pinchPoint(h.lm);
      out.push({ id: h.id, x: p.x, y: p.y, closed: c });
    }
    for (const id of [...this.closed.keys()]) if (!live.has(id)) this.closed.delete(id);
    return out;
  }
}
