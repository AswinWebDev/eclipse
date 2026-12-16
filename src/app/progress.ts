// Stars for each rescue: one for the rescue, one for no falls, one for being
// quick. Kept on this machine only (localStorage); nothing is sent anywhere.
// Pure apart from the storage it is handed, so the tests give it a stand-in.

export interface Rating {
  stars: number;
  noFalls: boolean;
  quick: boolean;
  seconds: number;
  /** Seconds under which the rescue counts as quick. */
  par: number;
}

export interface Best { stars: number; seconds: number; misses: number }

/**
 * A generous target: two and a half times what the reference player needs, plus
 * ten seconds for reading the law, and never less than 25 s. People with real
 * hands are slower than a script, and the star is for flow, not for speedrunning.
 */
export function parSeconds(solveTicks: number): number {
  return Math.max(25, Math.round((solveTicks / 60) * 2.5 + 10));
}

export function rate(misses: number, seconds: number, par: number): Rating {
  const noFalls = misses === 0, quick = seconds <= par;
  return { stars: 1 + (noFalls ? 1 : 0) + (quick ? 1 : 0), noFalls, quick, seconds: Math.round(seconds), par };
}

type Storage = Pick<globalThis.Storage, 'getItem' | 'setItem'>;
const KEY = 'eclipse.progress.v1';

export class Progress {
  private bests: Record<string, Best> = {};
  private storage: Storage | null;

  constructor(storage: Storage | null) {
    this.storage = storage;
    try {
      const raw = storage?.getItem(KEY);
      const data = raw ? JSON.parse(raw) : {};
      if (data && typeof data === 'object') {
        for (const [id, b] of Object.entries(data as Record<string, Best>)) {
          if (b && typeof b.stars === 'number' && typeof b.seconds === 'number') this.bests[id] = { stars: b.stars, seconds: b.seconds, misses: b.misses ?? 0 };
        }
      }
    } catch { this.bests = {}; }
  }

  best(id: string): Best | null { return this.bests[id] ?? null; }

  /** Keeps the better of the old and new result for this chamber. More stars wins; then fewer seconds. */
  record(id: string, r: Rating, misses: number): { best: Best; improved: boolean } {
    const old = this.bests[id];
    const now: Best = { stars: r.stars, seconds: r.seconds, misses };
    const improved = !old || now.stars > old.stars || (now.stars === old.stars && now.seconds < old.seconds);
    if (improved) {
      this.bests[id] = now;
      try { this.storage?.setItem(KEY, JSON.stringify(this.bests)); } catch { /* private mode or full: keep it for this visit */ }
    }
    return { best: this.bests[id], improved };
  }

  total(): number { return Object.values(this.bests).reduce((n, b) => n + b.stars, 0); }
}
