// Decides which words are covered. Pure logic over world-space rectangles and
// hand shapes: a short dwell to activate, a slightly longer grace before
// release, and, in one-hand play, a long dwell to lock and a leave-and-return
// before a lock can be undone.

export interface Rect { x: number; y: number; w: number; h: number }
export interface CoverTarget { id: string; rect: Rect }
export interface CoverHand {
  id: number;
  /** Centre of the palm. */
  cx: number; cy: number;
  /** Whether a world point lies under the hand outline. */
  contains(x: number, y: number): boolean;
}

export interface WordState {
  covered: boolean;
  locked: boolean;
  /** 0..1 while the hand settles on the word. */
  progress: number;
  /** 0..1 while a lock (or unlock) dwell runs. */
  lockProgress: number;
  /** Hand currently on the word, or -1. */
  hand: number;
}

export const COVER = {
  /** About 150 ms of stable overlap to activate. */
  activateTicks: 9,
  /** About 280 ms of grace before a word is released when its hand is lost; about 100 ms when the hand visibly leaves. */
  releaseTicks: 17,
  /** About 750 ms of dwell to lock with one hand. */
  lockTicks: 45,
  /** About 300 ms to unlock: quick enough to stop a moving bridge on time, long enough not to be an accident. */
  unlockTicks: 18,
  /** How long the hand must be away before a second dwell can unlock. */
  rearmTicks: 14,
  pad: 22,
  holdPad: 46,
  enterFraction: 0.45,
  holdFraction: 0.22,
  /** How much more of another word a hand must cover before it leaves the word it holds for that one. */
  switchMargin: 0.15,
} as const;

interface Internal extends WordState { on: number; off: number; held: number; armed: boolean; latched: boolean; suppress: boolean }

const blank = (): Internal => ({ covered: false, locked: false, progress: 0, lockProgress: 0, hand: -1, on: 0, off: 0, held: 0, armed: true, latched: false, suppress: false });

/** Share of the word that lies under the hand, sampled on a small grid. */
export function coverFraction(rect: Rect, hand: CoverHand): number {
  const NX = 6, NY = 3;
  let hit = 0;
  for (let i = 0; i < NX; i++) {
    for (let j = 0; j < NY; j++) {
      if (hand.contains(rect.x + (rect.w * (i + 0.5)) / NX, rect.y + (rect.h * (j + 0.5)) / NY)) hit++;
    }
  }
  return hit / (NX * NY);
}

const within = (r: Rect, x: number, y: number, pad: number): boolean =>
  x >= r.x - pad && x <= r.x + r.w + pad && y >= r.y - pad && y <= r.y + r.h + pad;

export class CoverTracker {
  private words = new Map<string, Internal>();

  reset(): void { this.words.clear(); }

  get(id: string): WordState { return this.words.get(id) ?? blank(); }

  private word(id: string): Internal {
    let w = this.words.get(id);
    if (!w) { w = blank(); this.words.set(id, w); }
    return w;
  }

  /** Pointer click or Space: flip the law and keep it that way. */
  toggle(id: string): boolean {
    const w = this.word(id);
    if (w.latched) return true;
    w.locked = !w.locked;
    w.covered = w.locked;
    w.progress = w.covered ? 1 : 0;
    w.lockProgress = 0;
    return w.covered;
  }

  /** Once latched a word stays covered for good (the ending). */
  latch(id: string): void {
    const w = this.word(id);
    w.latched = true; w.covered = true; w.locked = false; w.progress = 1; w.lockProgress = 0;
  }

  /**
   * Advance one tick.
   * @param oneHand one-hand play is switched on: a long dwell keeps the law after the hand leaves.
   * @returns ids of hands that are busy covering and must not act as palms.
   */
  update(targets: CoverTarget[], hands: CoverHand[], oneHand: boolean): Set<number> {
    const busy = new Set<number>();
    const score = (t: CoverTarget, h: CoverHand): number => {
      const holding = this.word(t.id).hand === h.id;
      const f = coverFraction(t.rect, h);
      const hit = f >= (holding ? COVER.holdFraction : COVER.enterFraction) || within(t.rect, h.cx, h.cy, holding ? COVER.holdPad : COVER.pad);
      return hit ? f + (holding ? 0.5 : 0) + 0.01 : 0;
    };
    // With two laws on screen a real hand is big enough to lie across both words.
    // A hand covers one word at a time: the one it covers most, counting the palm's
    // centre on a word as a strong sign of intent. The word it already holds gets a
    // small advantage, enough to stop flicker but not to keep a hand that has moved on.
    const only = new Map<number, string>();
    if (targets.length > 1) {
      for (const h of hands) {
        let id = '', top = 0;
        for (const t of targets) {
          if (score(t, h) <= 0) continue;
          const claim = coverFraction(t.rect, h) + (within(t.rect, h.cx, h.cy, COVER.pad) ? 0.25 : 0) + (this.word(t.id).hand === h.id ? COVER.switchMargin : 0);
          if (claim > top) { top = claim; id = t.id; }
        }
        if (id) only.set(h.id, id);
      }
    }
    for (const t of targets) {
      const w = this.word(t.id);
      if (w.latched) { w.covered = true; w.hand = -1; continue; }
      let best = -1, bestScore = 0;
      for (const h of hands) {
        if (only.has(h.id) && only.get(h.id) !== t.id) continue;
        const s = score(t, h);
        if (s > bestScore) { bestScore = s; best = h.id; }
      }
      const over = best >= 0;
      if (over) {
        busy.add(best);
        w.hand = best;
        w.on++;
        w.off = 0;
        // With two hands in play a lock turns back into a plain hold as soon as a hand
        // returns to the word, so nobody is ever stuck with a law they cannot release.
        if (!oneHand && w.locked) { w.locked = false; w.covered = true; w.on = Math.max(w.on, COVER.activateTicks); }
        if (!w.locked && !w.suppress) {
          w.progress = Math.min(1, w.on / COVER.activateTicks);
          if (w.on >= COVER.activateTicks) w.covered = true;
        }
        if (oneHand && w.armed) {
          w.held++;
          const need = w.locked ? COVER.unlockTicks : COVER.lockTicks;
          w.lockProgress = w.locked ? Math.min(1, w.held / need) : Math.min(1, Math.max(0, (w.held - COVER.activateTicks) / (need - COVER.activateTicks)));
          if (w.held >= need) {
            w.locked = !w.locked;
            w.covered = w.locked;
            w.progress = w.covered ? 1 : 0;
            // After an unlock the hand must leave before it can cover again.
            w.suppress = !w.locked;
            w.armed = false;
            w.held = 0;
            w.lockProgress = 0;
          }
        } else if (!oneHand) { w.held = 0; w.lockProgress = 0; }
      } else {
        // A hand that is still tracked and has plainly moved off the word is a deliberate
        // release, and takes effect about three times sooner than a hand that merely
        // flickered out of tracking. This keeps timed releases (the bridge, the tide) crisp.
        const holder = hands.find((h) => h.id === w.hand);
        const deliberate = holder !== undefined && !within(t.rect, holder.cx, holder.cy, COVER.holdPad + 40);
        w.off += deliberate ? 3 : 1;
        w.on = 0;
        w.held = 0;
        w.lockProgress = 0;
        if (w.off >= COVER.rearmTicks) { w.armed = true; w.suppress = false; }
        if (w.off >= COVER.releaseTicks) w.hand = -1;
        if (!w.locked) {
          if (w.off >= COVER.releaseTicks) { w.covered = false; w.progress = 0; }
          else if (!w.covered) w.progress = 0;
        }
      }
    }
    return busy;
  }

  covered(): Record<string, boolean> {
    const out: Record<string, boolean> = {};
    for (const [id, w] of this.words) out[id] = w.covered;
    return out;
  }
}
