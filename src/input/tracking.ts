// Turning raw hand detections into steady, responsive hands at any distance from
// the camera. Pure: landmarks and times in, landmarks out. Nothing here sees a
// camera frame.
//
// - HandFilter: a One Euro filter (Casiez, Roussel and Vogel, CHI 2012). A still
//   hand is smoothed hard, so it does not tremble; a moving hand barely at all, so
//   it does not lag. Works in real time, so a 30 or a 60 fps camera feel the same.
// - DistanceAdapter: a player far from the camera has small hands on stage and must
//   swing their arms further; one close to it has huge hands that leave the
//   picture. This keeps hands at a playable size, magnifies a far player's reach,
//   and says when to move closer or back.
import { H, W, clamp, type Pt } from '../game/types.ts';
import { handScale, palmCenter, type Landmarks } from './handGeometry.ts';

/** Filter tuning. World units are 1600 across the stage; speeds are per second. */
export const FILTER = {
  /** How smooth a still hand is: lower is steadier and slower to follow. */
  minCutoff: 1.4,
  /** How quickly smoothing falls away as the hand speeds up. */
  beta: 0.02,
  /** Smoothing of the speed estimate itself. */
  dCutoff: 1.0,
  /** Smoothing of the velocity used to predict between camera frames (faster, so a stop does not overshoot). */
  predictCutoff: 4.0,
} as const;

const alpha = (cutoff: number, dt: number): number => 1 / (1 + 1 / (2 * Math.PI * cutoff * dt));

/** One hand's filter. All 21 landmarks share one cutoff, from the palm's speed, so the hand keeps its shape. */
export class HandFilter {
  lm: Landmarks | null = null;
  /** Filtered palm velocity, world units per second: for the cutoff, and a faster one for prediction. */
  speed: Pt = { x: 0, y: 0 };
  velocity: Pt = { x: 0, y: 0 };
  private t = 0;

  filter(raw: Landmarks, now: number): Landmarks {
    if (!this.lm) { this.lm = raw.map((p) => ({ ...p })); this.t = now; return this.lm; }
    const dt = clamp((now - this.t) / 1000, 0.004, 0.25);
    this.t = now;
    const c0 = palmCenter(this.lm), c1 = palmCenter(raw);
    const vx = (c1.x - c0.x) / dt, vy = (c1.y - c0.y) / dt;
    const ad = alpha(FILTER.dCutoff, dt), ap = alpha(FILTER.predictCutoff, dt);
    this.speed = { x: this.speed.x + (vx - this.speed.x) * ad, y: this.speed.y + (vy - this.speed.y) * ad };
    this.velocity = { x: this.velocity.x + (vx - this.velocity.x) * ap, y: this.velocity.y + (vy - this.velocity.y) * ap };
    const a = alpha(FILTER.minCutoff + FILTER.beta * Math.hypot(this.speed.x, this.speed.y), dt);
    const prev = this.lm;
    this.lm = raw.map((p, i) => ({ x: prev[i].x + (p.x - prev[i].x) * a, y: prev[i].y + (p.y - prev[i].y) * a }));
    return this.lm;
  }

  /** The hand moved along `d` without a new detection (coasting): keep the filter where the hand is shown. */
  shift(d: Pt): void {
    if (this.lm) this.lm = this.lm.map((p) => ({ x: p.x + d.x, y: p.y + d.y }));
  }
}

/** Between camera frames, and through a short dropout, a hand keeps moving the way it was going. */
export const GLIDE = {
  /** A hand is predicted forward by at most this long after its last detection while tracking is fine. */
  predictMs: 34,
  /** Through a dropout it glides on, slowing, for at most this long; then it holds still until it is found or lost. */
  coastMs: 120,
  /** And never further than this many hand lengths: a short way between frames, further through a dropout. */
  maxPredict: 0.3,
  maxHands: 0.6,
} as const;

/** Where a hand should be shown `ms` after its last detection, given its velocity (units per second). */
export function glide(lm: Landmarks, velocity: Pt, ms: number, coasting: boolean): Landmarks {
  const limit = coasting ? GLIDE.coastMs : GLIDE.predictMs;
  const t = clamp(ms, 0, limit) / 1000;
  // A coasting hand slows down: the distance it covers flattens out instead of running away.
  const k = coasting ? (1 - Math.exp(-t / 0.08)) * 0.08 : t;
  let dx = velocity.x * k, dy = velocity.y * k;
  const cap = handScale(lm) * (coasting ? GLIDE.maxHands : GLIDE.maxPredict), d = Math.hypot(dx, dy);
  if (d > cap) { dx *= cap / d; dy *= cap / d; }
  if (!dx && !dy) return lm;
  return lm.map((p) => ({ x: p.x + dx, y: p.y + dy }));
}

/** Distance tuning. Hand size is wrist to middle knuckle, in world units. */
export const DISTANCE = {
  /** A comfortable size: a hand about an arm's length from a laptop camera. */
  ref: 230,
  /** Hands are played and drawn at least this big, and at most this big, whatever the distance. */
  minScale: 190,
  maxScale: 330,
  /** The most a far player's movements are magnified, so the whole sky stays within reach. */
  maxGain: 1.6,
  /** Smaller than this, the hand is too far for precise tracking: ask the player to come closer. */
  far: 105,
  /** Bigger than this, it is so close it keeps leaving the picture: ask the player to move back. */
  near: 440,
  /** Seconds over which the typical hand size is averaged, so the mapping never jumps. */
  settle: 1.5,
} as const;

export type DistanceHint = 'closer' | 'back' | null;

export class DistanceAdapter {
  /** Typical raw hand size lately, or 0 before any hand has been seen. */
  scale = 0;
  /** How much movement about the centre of the stage is magnified. */
  gain = 1;
  hint: DistanceHint = null;

  reset(): void { this.scale = 0; this.gain = 1; this.hint = null; }

  /** Learn from raw detections (not coasting hands). `dt` in seconds since the last update. */
  update(hands: Landmarks[], dt: number): void {
    if (!hands.length) return;
    const s = hands.reduce((n, lm) => n + handScale(lm), 0) / hands.length;
    this.scale = this.scale === 0 ? s : this.scale + (s - this.scale) * clamp(dt / DISTANCE.settle, 0, 1);
    this.gain = clamp(DISTANCE.ref / this.scale, 1, DISTANCE.maxGain);
    // Hysteresis, so the advice does not flicker at the edge.
    if (this.hint === 'closer' && this.scale > DISTANCE.far * 1.15) this.hint = null;
    if (this.hint === 'back' && this.scale < DISTANCE.near * 0.9) this.hint = null;
    if (!this.hint && this.scale < DISTANCE.far) this.hint = 'closer';
    if (!this.hint && this.scale > DISTANCE.near) this.hint = 'back';
  }

  /** A hand as it is played: its palm moved out from the centre by the gain, its size kept in the playable range. */
  apply(lm: Landmarks): Landmarks {
    const c = palmCenter(lm), s = handScale(lm);
    const k = clamp(s, DISTANCE.minScale, DISTANCE.maxScale) / s;
    const g = this.gain;
    const cx = W / 2 + (c.x - W / 2) * g, cy = H / 2 + (c.y - H / 2) * g;
    if (k === 1 && g === 1) return lm;
    return lm.map((p) => ({ x: cx + (p.x - c.x) * k, y: cy + (p.y - c.y) * k }));
  }
}
