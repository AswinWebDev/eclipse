// Geometry of a hand described by 21 landmarks in world units. Used for drawing,
// for the "is this word covered" test and for the surface the astronaut lands on,
// so what the player sees and what the physics uses are the same shape.
import type { Pt } from '../game/types.ts';

export type Landmarks = Pt[];

export const FINGERS: number[][] = [[1, 2, 3, 4], [5, 6, 7, 8], [9, 10, 11, 12], [13, 14, 15, 16], [17, 18, 19, 20]];
export const PALM: number[] = [0, 1, 5, 9, 13, 17];

const dist = (a: Pt, b: Pt): number => Math.hypot(a.x - b.x, a.y - b.y);

/** Wrist to middle knuckle: the unit every other hand measurement scales with. */
export function handScale(lm: Landmarks): number {
  return Math.max(24, dist(lm[0], lm[9]));
}

export function palmCenter(lm: Landmarks): Pt {
  let x = 0, y = 0;
  for (const i of [0, 5, 9, 13, 17]) { x += lm[i].x; y += lm[i].y; }
  return { x: x / 5, y: y / 5 };
}

export function palmRadius(s: number): number { return s * 0.1; }

/** Radius of finger `f` (0 = thumb) at joint `j` (0 = base .. 3 = tip). */
export function jointRadius(s: number, f: number, j: number): number {
  const base = f === 0 ? 0.112 : f === 4 ? 0.088 : 0.098;
  return s * base * (1 - j * 0.085);
}

function distToSeg(px: number, py: number, a: Pt, b: Pt): number {
  const dx = b.x - a.x, dy = b.y - a.y;
  const l2 = dx * dx + dy * dy;
  const t = l2 === 0 ? 0 : Math.max(0, Math.min(1, ((px - a.x) * dx + (py - a.y) * dy) / l2));
  return Math.hypot(px - (a.x + dx * t), py - (a.y + dy * t));
}

function inPolygon(px: number, py: number, poly: Pt[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j];
    if (a.y > py !== b.y > py && px < ((b.x - a.x) * (py - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

/** Whether a world point lies under the drawn hand. */
export function handContains(lm: Landmarks, px: number, py: number): boolean {
  const s = handScale(lm);
  const palm = PALM.map((i) => lm[i]);
  if (inPolygon(px, py, palm)) return true;
  const pr = palmRadius(s);
  for (let i = 0; i < palm.length; i++) if (distToSeg(px, py, palm[i], palm[(i + 1) % palm.length]) <= pr) return true;
  for (let f = 0; f < 5; f++) {
    const c = FINGERS[f];
    for (let j = 0; j < 3; j++) if (distToSeg(px, py, lm[c[j]], lm[c[j + 1]]) <= jointRadius(s, f, j)) return true;
  }
  return false;
}

export function handBounds(lm: Landmarks): { x0: number; y0: number; x1: number; y1: number } {
  const pad = handScale(lm) * 0.16;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of lm) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y); }
  return { x0: x0 - pad, y0: y0 - pad, x1: x1 + pad, y1: y1 + pad };
}

/**
 * The visible upper edge of the palm, as a polyline sorted by x. Fingers join
 * the surface when they lie flat; a raised thumb or upright fingers do not.
 */
export function palmContour(lm: Landmarks): Pt[] {
  const s = handScale(lm);
  const segs: { a: Pt; b: Pt; r: number }[] = [];
  const pr = palmRadius(s);
  const palm = PALM.map((i) => lm[i]);
  for (let i = 0; i < palm.length; i++) segs.push({ a: palm[i], b: palm[(i + 1) % palm.length], r: pr });
  for (let f = 1; f < 5; f++) {
    const c = FINGERS[f];
    const base = lm[c[0]], tip = lm[c[3]];
    const dx = Math.abs(tip.x - base.x), dy = Math.abs(tip.y - base.y);
    if (dx > s * 0.45 && dy < dx * 0.5) for (let j = 0; j < 3; j++) segs.push({ a: lm[c[j]], b: lm[c[j + 1]], r: jointRadius(s, f, j) });
  }
  let x0 = Infinity, x1 = -Infinity;
  for (const g of segs) { x0 = Math.min(x0, g.a.x, g.b.x); x1 = Math.max(x1, g.a.x, g.b.x); }
  const N = 9;
  let pts: Pt[] = [];
  for (let i = 0; i <= N; i++) {
    const x = x0 + ((x1 - x0) * i) / N;
    let top = Infinity;
    for (const g of segs) {
      const lo = Math.min(g.a.x, g.b.x), hi = Math.max(g.a.x, g.b.x);
      if (x < lo - 0.5 || x > hi + 0.5) continue;
      const u = hi - lo < 1e-6 ? 0 : (x - g.a.x) / (g.b.x - g.a.x);
      const y = g.a.y + (g.b.y - g.a.y) * Math.max(0, Math.min(1, u)) - g.r;
      if (y < top) top = y;
    }
    if (top < Infinity) pts.push({ x, y: top });
  }
  // Drop ends that are too steep to stand on.
  while (pts.length > 3 && Math.abs(pts[1].y - pts[0].y) > Math.abs(pts[1].x - pts[0].x)) pts.shift();
  while (pts.length > 3 && Math.abs(pts[pts.length - 1].y - pts[pts.length - 2].y) > Math.abs(pts[pts.length - 1].x - pts[pts.length - 2].x)) pts.pop();
  if (pts.length < 2) {
    const c = palmCenter(lm);
    pts = [{ x: c.x - 1, y: c.y - s * 0.4 }, { x: c.x + 1, y: c.y - s * 0.4 }];
  }
  // A forgiving minimum width, and a little overhang at each end.
  const minW = Math.max(120, s * 0.9);
  const w = pts[pts.length - 1].x - pts[0].x;
  const grow = Math.max(w * 0.07, (minW - w) / 2);
  if (grow > 0) {
    pts.unshift({ x: pts[0].x - grow, y: pts[0].y });
    pts.push({ x: pts[pts.length - 1].x + grow, y: pts[pts.length - 1].y });
  }
  return pts;
}

// A flat, open hand offered palm-up, fingers to the left and thumb raised at the
// wrist. Local units; the top of the palm is y = 0 at x = 0.
const OFFERED: Pt[] = [
  { x: 88, y: 30 },
  { x: 70, y: 14 }, { x: 84, y: -10 }, { x: 92, y: -34 }, { x: 96, y: -56 },
  { x: -52, y: 14 }, { x: -98, y: 10 }, { x: -130, y: 2 }, { x: -154, y: -10 },
  { x: -56, y: 20 }, { x: -108, y: 18 }, { x: -144, y: 10 }, { x: -170, y: -2 },
  { x: -50, y: 28 }, { x: -98, y: 30 }, { x: -132, y: 24 }, { x: -156, y: 14 },
  { x: -38, y: 38 }, { x: -74, y: 42 }, { x: -100, y: 40 }, { x: -120, y: 32 },
];

/** Synthetic hand for pointer and keyboard play. `dir` is the way the fingers point. */
export function offeredHand(x: number, y: number, dir: 1 | -1 = -1, size = 1): Landmarks {
  // Shift so the landing zone (the flat of the palm) is centred on the pointer.
  const cx = 10;
  return OFFERED.map((p) => ({ x: x + (p.x - cx) * size * -dir, y: y + p.y * size }));
}

// An upright open hand facing the viewer, used for guidance outlines and the
// synthetic hands that exercise the tracking path in tests.
const UPRIGHT: Pt[] = [
  { x: 0, y: 150 },
  { x: -46, y: 118 }, { x: -78, y: 84 }, { x: -98, y: 52 }, { x: -112, y: 24 },
  { x: -40, y: 20 }, { x: -50, y: -34 }, { x: -55, y: -68 }, { x: -58, y: -98 },
  { x: -8, y: 10 }, { x: -9, y: -50 }, { x: -10, y: -88 }, { x: -10, y: -122 },
  { x: 24, y: 18 }, { x: 30, y: -36 }, { x: 34, y: -70 }, { x: 36, y: -100 },
  { x: 54, y: 34 }, { x: 68, y: -6 }, { x: 76, y: -32 }, { x: 82, y: -56 },
];

/** Upright open hand centred on its palm. `side` mirrors it (left or right hand). */
export function uprightHand(x: number, y: number, side: 1 | -1 = 1, size = 1): Landmarks {
  return UPRIGHT.map((p) => ({ x: x + p.x * size * side, y: y + (p.y - 70) * size }));
}

/**
 * An upright hand showing `count` fingers (1 index; 2 adds the middle; 3 the
 * ring; 4 the little finger; 5 the thumb too), the rest folded into the palm.
 * Used by the synthetic players that check signs through the tracking path.
 */
export function signHand(x: number, y: number, count: number, side: 1 | -1 = 1, size = 1): Landmarks {
  const lm = uprightHand(x, y, side, size);
  const wrist = lm[0];
  const at = (a: Pt, b: Pt, k: number): Pt => ({ x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k });
  // Index, middle, ring, little: folded ones curl back past the knuckle towards the wrist.
  for (let f = 1; f <= 4; f++) {
    if (f <= count) continue;
    const [mcp, pip, dip, tip] = FINGERS[f];
    const base = lm[mcp];
    lm[pip] = at(base, wrist, -0.16);
    lm[dip] = at(base, wrist, 0.06);
    lm[tip] = at(base, wrist, 0.24);
  }
  // The thumb stays out only for five; otherwise it lies across the palm.
  if (count < 5) {
    lm[3] = at(lm[2], lm[5], 0.6);
    lm[4] = at(lm[5], lm[9], 0.5);
    lm[4] = { x: lm[4].x, y: lm[4].y + 12 * size };
  }
  return lm;
}

/**
 * An upright hand pinching (thumb tip and index tip pressed together, the other
 * fingers open) or about to pinch, placed so the point between thumb and index
 * tip is at (x, y). Used for the pointer in a chamber of falling stars, for the
 * guide, and by the synthetic players that check pinches through the tracking path.
 */
export function pinchHand(x: number, y: number, closed: boolean, side: 1 | -1 = 1, size = 1): Landmarks {
  const local = UPRIGHT.map((p) => ({ x: p.x, y: p.y - 70 }));
  if (closed) {
    // The thumb comes up and the index finger curls down to meet it.
    local[2] = { x: -70, y: 8 }; local[3] = { x: -86, y: -32 }; local[4] = { x: -92, y: -86 };
    local[6] = { x: -50, y: -100 }; local[7] = { x: -74, y: -116 }; local[8] = { x: -90, y: -94 };
  }
  const mx = (local[4].x + local[8].x) / 2, my = (local[4].y + local[8].y) / 2;
  return local.map((p) => ({ x: x + (p.x - mx) * size * side, y: y + (p.y - my) * size }));
}
