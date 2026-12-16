// Scripted reference players. Each one drives the real engine through the same
// InputFrame a person produces, so a pass here proves a scene has a solution.
// They also power the autoplay used for unattended browser checks.
import { Engine, waveDistance, waveVelocity } from './engine.ts';
import { PHYS } from './effects.ts';
import { edgeX, getLayout, outward, pathBroken, type LayoutDef, type Platform, type StarPath } from './layouts.ts';
import { DT, H, W, clamp, type InputFrame, type PalmInput, type SceneSpec } from './types.ts';

export type Bot = (e: Engine) => InputFrame;

/** Where a throw from (x, y) at (vx, vy) comes down, by the engine's own air physics: a ledge's id, or null for the void. */
export function predictLanding(L: LayoutDef, x: number, y: number, vx: number, vy: number): string | null {
  for (let i = 0; i < 600; i++) {
    vy = Math.min(vy + PHYS.gravity * DT, PHYS.terminal);
    vx *= PHYS.airDrag;
    const px = x, py = y;
    x += vx * DT; y += vy * DT;
    if (vy > 0) for (const s of L.platforms) if (py <= s.y + 2 && y >= s.y && x >= s.x0 - 4 && x <= s.x1 + 4) return s.id;
    if (y > H + 90 || y < -150 || x < -90 || x > W + 90) return null;
  }
  return null;
}

/** The drum whose ring would throw the astronaut on to a higher ledge, or -1. */
export function pickDrum(e: Engine): number {
  const L = e.layout, p = e.pilot, drums = L.drums ?? [];
  const here = L.platforms.find((q) => q.id === p.platformId);
  if (!here) return -1;
  let best = -1, bestY = here.y;
  drums.forEach((d, k) => {
    if (waveDistance(d, p.x, p.y) > PHYS.waveReach) return;
    const v = waveVelocity(d, p.x, p.y);
    const to = L.platforms.find((q) => q.id === predictLanding(L, p.x, p.y, v.x, v.y));
    if (to && to.y < bestY - 1) { best = k; bestY = to.y; }
  });
  return best;
}

const HALF = 88;

export function flatPalm(x: number, y: number, slot = 0, half = HALF): PalmInput {
  return { slot, pts: [{ x: x - half, y }, { x: x + half, y }] };
}

/**
 * @param useLaw when false the bot never covers the word. A scene is only valid
 *               if it is solved with the law and unsolved without it.
 * @param skip   words this bot must leave alone, to show that each law of a
 *               two-law sky is needed on its own.
 */
export function makeBot(scene: SceneSpec, useLaw = true, flip = false, skip: string[] = []): Bot {
  if (scene.laws.length === 2) return makeCompoundBot(scene, useLaw, flip, skip);
  const L = getLayout(scene.layoutId, flip);
  const law = scene.laws[0];
  const wordId = law?.phrase.id ?? '';
  const goal = L.anchors[scene.goal.anchorId];
  const pos = { x: clamp(L.spawn.x + L.dir * 40, 200, 1400), y: 760 };
  let cover = false;
  let stage = 0;
  if (skip.includes(wordId)) useLaw = false;

  const moveTo = (tx: number, ty: number, speed = 9): boolean => {
    const dx = tx - pos.x, dy = ty - pos.y, d = Math.hypot(dx, dy);
    if (d <= speed) { pos.x = tx; pos.y = ty; return true; }
    pos.x += (dx / d) * speed;
    pos.y += (dy / d) * speed;
    return false;
  };
  const frame = (withPalm = true): InputFrame => ({
    palms: withPalm ? [flatPalm(pos.x, pos.y)] : [],
    covered: wordId ? { [wordId]: useLaw && cover } : {},
  });
  /** Hold the palm just off a ledge's open end, level with it. */
  const beside = (plat: Platform): boolean => moveTo(edgeX(plat) + outward(plat) * (HALF + 10), plat.y);
  /** Carry so the astronaut ends at (x, y). */
  const carryTo = (e: Engine, x: number, y: number, speed = 8): boolean =>
    moveTo(pos.x + (x - e.pilot.x), pos.y + (y - e.pilot.y), speed);
  const startLedge = L.platforms.find((p) => p.board);

  switch (law?.effect) {
    case 'solid_palm':
      return (e) => {
        const p = e.pilot;
        cover = true;
        if (p.mode === 'palm' && goal?.kind === 'ledge') {
          const plat = L.platforms.find((q) => q.id === goal.platformId)!;
          carryTo(e, edgeX(plat) + outward(plat) * 60, plat.y);
        } else if (p.mode === 'air' || p.mode === 'drift') moveTo(p.x, 640, 14);
        return frame();
      };

    case 'bounce_palm':
    case 'float_pilot':
      return (e) => {
        const p = e.pilot;
        const bouncing = law.effect === 'bounce_palm';
        if (p.mode === 'rewind') stage = 0;
        if (stage === 0) {
          cover = false;
          if (p.mode === 'ground' && startLedge) beside(startLedge);
          if (p.mode === 'palm') stage = 1;
          return frame();
        }
        const tide = Math.sign(L.tideX);
        let lx = 0, ly = L.liftTop + 50;
        if (goal?.kind === 'bell') {
          lx = bouncing ? goal.x : goal.x - tide * 80;
        } else if (goal?.kind === 'ledge') {
          const shelf = L.platforms.find((q) => q.id === goal.platformId)!;
          const inside = -outward(shelf);
          lx = bouncing ? edgeX(shelf) + inside * 110 : edgeX(shelf) - inside * 35;
          ly = bouncing ? L.liftTop + 60 : L.liftTop + 40;
          if (stage === 2 && !bouncing && p.mode === 'air') {
            // Release once above the shelf and over it.
            if (p.y < shelf.y - 25 && (p.x - edgeX(shelf)) * inside > 28) stage = 3;
          }
        }
        if (stage === 1) {
          cover = false;
          if (p.mode !== 'palm') { stage = 0; return frame(); }
          if (carryTo(e, lx, ly)) stage = 2;
          return frame();
        }
        if (stage === 2) {
          cover = true;
          if (bouncing && p.mode === 'air') moveTo(p.x, pos.y, 12);
          return frame();
        }
        cover = false;
        return frame();
      };

    case 'move_bridge': {
      // Like a person, the reference player does not know how long a release takes to
      // register. It leads the level mark by a guess and widens the guess after each miss.
      let lag = 0.25, stopped = 0;
      return (e) => {
        const br = e.bridge, def = L.bridge;
        if (!br || !def) return frame(false);
        const th = br.theta, w = Math.abs(def.omega);
        // Angle still to travel to the next level position, in the direction of rotation.
        const ahead = ((Math.ceil((th * Math.sign(def.omega)) / Math.PI - 1e-6) * Math.PI) - th * Math.sign(def.omega) + Math.PI) % Math.PI;
        if (stage === 0) {
          cover = true;
          stopped = 0;
          if (e.tick > 20 && Math.abs(ahead - w * lag) < w / 60 + 0.004) stage = 1;
        } else {
          cover = false;
          stopped = br.moving || br.level ? 0 : stopped + 1;
          if (stopped > 45 && !e.won) { lag = lag >= 0.85 ? 0.1 : lag + 0.15; stage = 0; }
        }
        return frame(false);
      };
    }

    case 'admit_pilot':
      return (e) => {
        const p = e.pilot;
        const walk = goal?.kind === 'ledge' ? L.platforms.find((q) => q.id === goal.platformId)! : null;
        if (p.mode === 'ground' && p.platformId === startLedge?.id) { cover = false; beside(startLedge!); }
        else if (p.mode === 'palm' && walk) carryTo(e, edgeX(walk) + outward(walk) * 60, walk.y);
        else if (p.platformId === walk?.id) cover = true;
        return frame();
      };

    case 'follow_sign': {
      // Like a player who can see the whole map: show the number of the first
      // unbroken path on the shortest way from Pip's island to the goal.
      const goalPlat = goal?.kind === 'ledge' ? goal.platformId : '';
      const intact = (L.paths ?? []).filter((q) => !pathBroken(L, q));
      const route = (from: string): StarPath | null => {
        const first = new Map<string, StarPath | null>([[from, null]]);
        const queue = [from];
        while (queue.length) {
          const at = queue.shift()!;
          if (at === goalPlat) return first.get(at) ?? null;
          for (const q of intact) {
            const to = q.a.platformId === at ? q.b.platformId : q.b.platformId === at ? q.a.platformId : null;
            if (!to || first.has(to)) continue;
            first.set(to, first.get(at) ?? q);
            queue.push(to);
          }
        }
        return null;
      };
      let sign = 0;
      return (e) => {
        const p = e.pilot;
        if (p.mode === 'ground' && p.platformId) { const q = route(p.platformId); if (q) sign = q.n; }
        return { palms: [], covered: {}, signs: useLaw && sign ? { [wordId]: sign } : {} };
      };
    }

    case 'sound_lifts': {
      // Cover the word, wait for Pip to stand still, strike the drum that throws her
      // higher; on the crown, play back what the star drummed.
      let cool = 0;
      return (e) => {
        const p = e.pilot, ec = e.echo, crown = L.echo?.platformId;
        cover = true;
        const strikes: number[] = [];
        if (cool > 0) cool--;
        if (ec?.phase === 'listen' && cool === 0) { strikes.push(L.echo!.pattern[ec.got]); cool = 26; }
        else if (p.mode === 'ground' && !p.walking && p.modeT > 20 && p.platformId !== crown && cool === 0 && e.waves.length === 0) {
          const k = pickDrum(e);
          if (k >= 0) { strikes.push(k); cool = 70; }
        }
        return { palms: [], covered: { [wordId]: useLaw && cover }, strikes };
      };
    }

    case 'hold_star': {
      // Cover the word; pinch a falling star, carry it to the next dark ring in
      // the order Pip walks, and let go there. Like a person, it aims a little
      // below a star because the star falls while the hand travels.
      const hand = { x: clamp(L.spawn.x + L.dir * 320, 200, 1400), y: 640 };
      let closed = false, tries = 0, rest = 0;
      const go = (tx: number, ty: number, speed: number): boolean => {
        const dx = tx - hand.x, dy = ty - hand.y, d = Math.hypot(dx, dy);
        if (d <= speed) { hand.x = tx; hand.y = ty; return true; }
        hand.x += (dx / d) * speed;
        hand.y += (dy / d) * speed;
        return false;
      };
      return (e) => {
        cover = true;
        const lamps = L.lamps ?? [];
        const held = e.stars.find((st) => st.held === 0);
        if (rest > 0) { rest--; closed = false; }
        else if (held) {
          const ring = lamps[e.lampLit.findIndex((lit) => !lit)];
          if (!ring) closed = false;
          else if (go(ring.x, ring.y, 12)) { closed = false; rest = 12; }
          else closed = true;
        } else if (e.lampLit.some((lit) => !lit)) {
          let best: { x: number; y: number } | null = null, bd = Infinity;
          for (const st of e.stars) {
            if (st.held >= 0 || st.lamp >= 0 || st.slip > 0 || st.y > H - 140) continue;
            const d = Math.hypot(st.x - hand.x, st.y - hand.y);
            if (d < bd) { bd = d; best = st; }
          }
          if (best) {
            go(best.x, best.y + (bd / 13) * PHYS.starFall * DT, 13);
            closed = Math.hypot(hand.x - best.x, hand.y - best.y) < 18;
          } else closed = false;
          // Closed for long with nothing in it (it slipped through): open, and try another.
          if (closed && ++tries > 20) { rest = 16; tries = 0; }
          if (!closed) tries = 0;
        } else closed = false;
        return { palms: [], covered: { [wordId]: useLaw && cover }, pinches: [{ slot: 0, x: hand.x, y: hand.y, closed }] };
      };
    }

    case 'escape':
      return (e) => {
        // Cover until the escape latches. A step that runs many ticks before the page shows
        // the word must not use up the chance: only a tick that sees the word covered latches.
        cover = e.tick > 20 && !e.escapeLatched;
        if (startLedge) beside(startLedge);
        return frame();
      };

    default:
      return () => frame();
  }
}

/**
 * Two laws, played in sequence: the first word makes the palm solid so the
 * astronaut can board and be carried; then the second word opens the gate or
 * lets them float. The first word may stay covered after that, but nothing
 * needs it, so a player with two hands moves the hand on it to the second word.
 */
function makeCompoundBot(scene: SceneSpec, useLaw: boolean, flip: boolean, skip: string[]): Bot {
  const L = getLayout(scene.layoutId, flip);
  const solid = scene.laws.find((l) => l.effect === 'solid_palm');
  const other = scene.laws.find((l) => l !== solid)!;
  const goal = L.anchors[scene.goal.anchorId];
  const startLedge = L.platforms.find((p) => p.board);
  const pos = { x: clamp(L.spawn.x + L.dir * 40, 200, 1400), y: 760 };
  const want: Record<string, boolean> = {};
  for (const l of scene.laws) want[l.phrase.id] = false;
  let stage = 0;
  const moveTo = (tx: number, ty: number, speed = 9): boolean => {
    const dx = tx - pos.x, dy = ty - pos.y, d = Math.hypot(dx, dy);
    if (d <= speed) { pos.x = tx; pos.y = ty; return true; }
    pos.x += (dx / d) * speed;
    pos.y += (dy / d) * speed;
    return false;
  };
  const carryTo = (e: Engine, x: number, y: number, speed = 8): boolean =>
    moveTo(pos.x + (x - e.pilot.x), pos.y + (y - e.pilot.y), speed);
  const frame = (): InputFrame => {
    const covered: Record<string, boolean> = {};
    for (const id of Object.keys(want)) covered[id] = useLaw && want[id] && !skip.includes(id);
    return { palms: [flatPalm(pos.x, pos.y)], covered };
  };
  const set = (a: boolean, b: boolean): void => { if (solid) want[solid.phrase.id] = a; want[other.phrase.id] = b; };
  if (!solid || !startLedge) return () => frame();

  if (other.effect === 'admit_pilot') {
    const walk = goal?.kind === 'ledge' ? L.platforms.find((q) => q.id === goal.platformId) ?? null : null;
    return (e) => {
      const p = e.pilot;
      if (walk && p.platformId === walk.id) { set(true, true); return frame(); }
      set(true, false);
      if (p.mode === 'ground' && p.platformId === startLedge.id) moveTo(edgeX(startLedge) + outward(startLedge) * (HALF + 10), startLedge.y);
      else if (p.mode === 'palm' && walk) carryTo(e, edgeX(walk) + outward(walk) * 60, walk.y);
      return frame();
    };
  }

  // Float: board and carry on the solid palm, then hand over to the floating law.
  const tide = Math.sign(L.tideX);
  return (e) => {
    const p = e.pilot;
    if (p.mode === 'rewind') stage = 0;
    let lx = 0, ly = L.liftTop + 40;
    let shelf: Platform | undefined;
    if (goal?.kind === 'bell') { lx = goal.x - tide * 80; ly = L.liftTop + 50; }
    else if (goal?.kind === 'ledge') {
      shelf = L.platforms.find((q) => q.id === goal.platformId);
      if (shelf) lx = edgeX(shelf) + outward(shelf) * 35;
    }
    if (stage === 0) {
      set(true, false);
      if (p.mode === 'ground' && p.platformId === startLedge.id) moveTo(edgeX(startLedge) + outward(startLedge) * (HALF + 10), startLedge.y);
      if (p.mode === 'palm') stage = 1;
      return frame();
    }
    if (stage === 1) {
      set(true, false);
      if (p.mode !== 'palm') { stage = 0; return frame(); }
      if (carryTo(e, lx, ly)) stage = 2;
      return frame();
    }
    if (stage === 2) {
      set(true, true);
      // Release over the shelf once above it.
      if (shelf && p.mode === 'air' && p.y < shelf.y - 25 && (p.x - edgeX(shelf)) * -outward(shelf) > 28) stage = 3;
      return frame();
    }
    set(true, false);
    return frame();
  };
}

export interface SolveResult { solved: boolean; ticks: number; misses: number }

/** Runs the reference player against a scene for at most `maxSeconds` of game time. */
export function solve(scene: SceneSpec, opts: { useLaw?: boolean; flip?: boolean; maxSeconds?: number; skip?: string[] } = {}): SolveResult {
  const e = new Engine(scene, { flip: opts.flip });
  const bot = makeBot(scene, opts.useLaw ?? true, opts.flip, opts.skip);
  const max = Math.round((opts.maxSeconds ?? 60) * 60);
  for (let i = 0; i < max; i++) {
    e.step(bot(e));
    if (e.won) return { solved: true, ticks: e.tick, misses: e.misses };
  }
  return { solved: false, ticks: e.tick, misses: e.misses };
}

/** A scene is playable when the law is both sufficient and necessary. */
export function proveScene(scene: SceneSpec): { ok: boolean; reason?: string; ticks?: number } {
  for (const flip of [false, true]) {
    const withLaw = solve(scene, { useLaw: true, flip });
    if (!withLaw.solved) return { ok: false, reason: 'unreachable goal: the reference player could not finish this sky' };
    const without = solve(scene, { useLaw: false, flip, maxSeconds: 30 });
    if (without.solved) return { ok: false, reason: 'the law is not needed: the goal can be reached without covering the phrase' };
    if (scene.laws.length > 1) {
      for (const law of scene.laws) {
        if (solve(scene, { flip, skip: [law.phrase.id], maxSeconds: 30 }).solved) {
          return { ok: false, reason: `the law "${law.id}" is not needed: the goal can be reached without covering ${law.phrase.text}` };
        }
      }
    }
  }
  return { ok: true, ticks: solve(scene).ticks };
}
