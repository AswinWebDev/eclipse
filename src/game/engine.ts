// Fixed-step 2D simulation. Pure and deterministic: the same scene and the same
// input frames always produce the same world. No DOM, no randomness, no time source.
import { DT, H, W, clamp, type EngineEvent, type EngineEventType, type InputFrame, type PinchInput, type Pt, type SceneSpec } from './types.ts';
import { PHYS, baseFlags, computeFlags, type WorldFlags } from './effects.ts';
import { edgeX, getLayout, inBeam, outward, pathPoint, pathTangent, type Drum, type LayoutDef, type Platform, type StarPath } from './layouts.ts';

/** How a drum's ring of sound throws someone standing at (x, y): straight away from the drum. Shared with the reference player. */
export function waveVelocity(d: Drum, x: number, y: number): Pt {
  const cx = x, cy = y - PHYS.pilotHeight / 2;
  const dx = cx - d.x, dy = cy - d.y, len = Math.max(1, Math.hypot(dx, dy));
  return { x: (dx / len) * PHYS.waveKick, y: (dy / len) * PHYS.waveKick };
}

/** The distance a ring has to travel from a drum to reach someone standing at (x, y). */
export function waveDistance(d: Drum, x: number, y: number): number {
  return Math.hypot(x - d.x, y - PHYS.pilotHeight / 2 - d.y);
}

export interface Palm { slot: number; pts: Pt[]; x0: number; x1: number; cx: number; cy: number; vx: number; vy: number }
export type PilotMode = 'drift' | 'air' | 'palm' | 'ground' | 'step' | 'path' | 'hang' | 'rewind' | 'exit' | 'gone';
export type Emote = 'none' | 'brace' | 'wave' | 'salute' | 'look' | 'knock';

interface StepMove { x0: number; y0: number; t: number; dur: number; to: 'palm' | 'ground'; slot: number; rel: number; platformId: string; tx: number; ty: number; arc?: number }

/** A star falling through the dark, held in a pinch, or set in a ring. */
export interface FallingStar {
  id: number;
  x: number; y: number; vy: number;
  /** The pinch slot holding it, or -1. */
  held: number;
  /** The ring it is set in, or -1. */
  lamp: number;
  /** Ticks before it can be caught again, after slipping or being let go. */
  slip: number;
  age: number;
  ph: number;
}

export interface Pilot {
  /** Feet position. */
  x: number; y: number; vx: number; vy: number;
  mode: PilotMode;
  facing: 1 | -1;
  /** Palm attachment: which slot, and where along its width (0..1). */
  slot: number; rel: number;
  platformId: string | null;
  walking: boolean;
  floating: boolean;
  emote: Emote; emoteT: number;
  /** Ticks spent in the current mode. */
  modeT: number;
  step: StepMove | null;
  /** Walking a path of stars: which one, how far along (0 at its `a` end), and which way. */
  path: { id: string; u: number; dir: 1 | -1 } | null;
  /** 0..1 while vanishing through the portal. */
  exit: number;
}

interface Checkpoint { x: number; y: number; mode: 'drift' | 'ground'; platformId: string | null; facing: 1 | -1 }
interface Span { id: string; x0: number; x1: number; y: number }

/** Height of a palm's upper contour at `x`. */
export function surfaceY(pts: Pt[], x: number): number {
  if (x <= pts[0].x) return pts[0].y;
  for (let i = 1; i < pts.length; i++) {
    if (x <= pts[i].x) {
      const a = pts[i - 1], b = pts[i];
      return a.y + (b.y - a.y) * ((x - a.x) / Math.max(1e-6, b.x - a.x));
    }
  }
  return pts[pts.length - 1].y;
}

function makePalm(slot: number, pts: Pt[], prev: Palm | null): Palm {
  const x0 = pts[0].x, x1 = pts[pts.length - 1].x;
  const cx = (x0 + x1) / 2, cy = surfaceY(pts, cx);
  const vx = prev ? clamp((cx - prev.cx) / DT, -3000, 3000) : 0;
  const vy = prev ? clamp((cy - prev.cy) / DT, -3000, 3000) : 0;
  return { slot, pts, x0, x1, cx, cy, vx, vy };
}

export class Engine {
  readonly scene: SceneSpec;
  readonly layout: LayoutDef;
  tick = 0;
  flags: WorldFlags = baseFlags();
  covered: Record<string, boolean> = {};
  palms: (Palm | null)[] = [null, null];
  prevPalms: (Palm | null)[] = [null, null];
  pilot: Pilot;
  bridge: { theta: number; level: boolean; moving: boolean } | null = null;
  gate: { open: number; wasOpen: boolean; latched: boolean } | null = null;
  portal: { slot: number; open: number; announced: boolean } = { slot: -1, open: 0, announced: false };
  /** Gold bootprints left on the palm, as positions along its width. */
  bootprints: { slot: number; rel: number }[] = [];
  /** Where the astronaut last touched down on a palm. */
  contact: { slot: number; rel: number; tick: number } | null = null;
  won = false;
  winTick = -1;
  misses = 0;
  escapeLatched = false;
  rewindPath: Pt[] = [];
  private rewindI = 0;
  private checkpoint: Checkpoint;
  private history: Pt[] = [];
  private readyTicks = 0;
  private boardT = 0;
  private alightT = 0;
  private ghostTick = -100;
  private events: EngineEvent[] = [];
  /**
   * Set on every tick the astronaut spends waiting for a palm that nobody is
   * offering: where one would be accepted, and for how many ticks they have waited.
   * Read by the guidance that shows a player where a hand should go. It changes nothing here.
   */
  want: { x: number; y: number; ticks: number } | null = null;
  private wanted = 0;
  /** How solid each path of stars is, 0..1. It forms quickly and fades over about 0.75 s. */
  pathGlow: Record<string, number> = {};
  /** Ticks the astronaut has stood on an island with no path to take: she is waiting for a sign. */
  waitSign = 0;
  private arrivedBy: string | null = null;
  /** A path she fell from where it was broken. She will not try it again until the sign changes. */
  private distrust: string | null = null;
  private pathReadyT = 0;
  /** Rings of sound spreading from struck drums. */
  waves: { drum: number; r: number; hit: boolean }[] = [];
  /** The star's pattern: drumming it (`call`), waiting for it back (`listen`), and how much has been played back. */
  echo: { phase: 'idle' | 'call' | 'listen' | 'done'; t: number; got: number; calls: number } | null = null;
  /** Ticks the astronaut has waited on a ledge below the crown without being thrown. */
  waitDrum = 0;
  /** Stars in the dark: falling, held or set in a ring. */
  stars: FallingStar[] = [];
  /** Which rings hold a star, by index into the layout's lamps. A lit ring stays lit. */
  lampLit: boolean[] = [];
  /** Ticks the astronaut has stood at the edge of the light with no lit stone ahead. */
  waitLamp = 0;
  /** The last tick a star was caught or held: a player who is catching stars needs no guide. */
  lastHeld = -100000;
  private hopT = 0;
  private starCount = 0;
  /** For each pinch slot: ticks it has been closed, and ticks it has been open or gone. */
  private pinchT = [0, 0];
  private openT = [99, 99];

  constructor(scene: SceneSpec, opts: { flip?: boolean } = {}) {
    this.scene = scene;
    this.layout = getLayout(scene.layoutId, opts.flip);
    const L = this.layout;
    const s = L.spawn;
    this.pilot = {
      x: s.x, y: s.y, vx: 0, vy: 0, mode: s.mode === 'drift' ? 'drift' : 'ground', facing: s.facing,
      slot: -1, rel: 0.5, platformId: s.platformId ?? null, walking: false, floating: false,
      emote: 'none', emoteT: 0, modeT: 0, step: null, path: null, exit: 0,
    };
    this.checkpoint = { x: s.x, y: s.y, mode: s.mode === 'drift' ? 'drift' : 'ground', platformId: s.platformId ?? null, facing: s.facing };
    if (L.bridge) this.bridge = { theta: L.bridge.theta0, level: false, moving: false };
    if (L.gate) this.gate = { open: 0, wasOpen: false, latched: false };
    this.flags = computeFlags(scene.laws, {});
    for (const q of this.layout.paths ?? []) this.pathGlow[q.id] = this.flags.sign === q.n ? 1 : 0;
    if (this.layout.echo) this.echo = { phase: 'idle', t: 0, got: 0, calls: 0 };
    if (this.layout.lamps) {
      this.lampLit = this.layout.lamps.map(() => false);
      // The shower is already falling when the world opens.
      for (let i = 0; i < 8; i++) this.spawnStar(i * PHYS.starEvery);
    }
  }

  // ---- public step -------------------------------------------------------

  step(input: InputFrame): EngineEvent[] {
    this.events = [];
    this.tick++;
    this.updateFlags(input.covered, input.signs ?? {});
    this.prevPalms = this.palms;
    this.palms = [0, 1].map((slot) => {
      const p = input.palms.find((q) => q.slot === slot);
      return p && p.pts.length >= 2 ? makePalm(slot, p.pts, this.prevPalms[slot]) : null;
    });
    this.updateBridge();
    this.updateGate();
    this.updatePaths();
    this.updateDrums(input.strikes ?? []);
    this.updateStars(input.pinches ?? []);
    this.updatePortal();
    this.updatePilot();
    return this.events;
  }

  /** True where a palm currently holds the astronaut up. */
  supportAt(palm: Palm | null, x: number): boolean {
    if (!palm || !this.flags.palmSolid) return false;
    if (x < palm.x0 || x > palm.x1) return false;
    if (surfaceY(palm.pts, x) < this.layout.liftTop - 2) return false;
    const b = this.layout.beam;
    return !(b && x > b.x0 && x < b.x1);
  }

  /** Whether a free palm at this height is inside the range where the law can hold it. */
  palmInRange(palm: Palm): boolean {
    return palm.cy >= this.layout.liftTop - 2;
  }

  // ---- world -------------------------------------------------------------

  private emit(type: EngineEventType, extra: Partial<EngineEvent> = {}): void {
    this.events.push({ type, tick: this.tick, x: this.pilot.x, y: this.pilot.y, ...extra });
  }

  private updateFlags(covered: Record<string, boolean>, signs: Record<string, number>): void {
    for (const law of this.scene.laws) {
      const id = law.phrase.id;
      const now = covered[id] === true, was = this.covered[id] === true;
      if (now !== was) this.emit(now ? 'law_on' : 'law_off', { id });
    }
    this.covered = { ...covered };
    const f = computeFlags(this.scene.laws, covered, signs);
    if (f.sign !== this.flags.sign) {
      const law = this.scene.laws.find((l) => l.effect === 'follow_sign');
      this.emit('sign', { id: law?.phrase.id, v: f.sign });
      this.distrust = null;
    }
    if (f.escape && !this.escapeLatched) { this.escapeLatched = true; this.emit('escape_latch'); }
    f.escape = this.escapeLatched;
    if (this.gate?.latched || this.echo?.phase === 'done') f.gateOpen = true;
    this.flags = f;
  }

  private updateBridge(): void {
    const b = this.layout.bridge, s = this.bridge;
    if (!b || !s) return;
    const moving = this.flags.bridgeMoves;
    if (moving) {
      if (!s.moving) this.emit('bridge_start');
      s.theta += b.omega * DT;
      s.level = false;
    } else {
      if (s.moving) this.emit('bridge_stop');
      const k = Math.round(s.theta / Math.PI) * Math.PI;
      const d = k - s.theta;
      if (Math.abs(d) <= b.tol) {
        s.theta += d * 0.22;
        if (Math.abs(k - s.theta) < 0.004) {
          s.theta = k;
          if (!s.level) { s.level = true; this.emit('bridge_lock'); }
        }
      } else s.level = false;
    }
    s.moving = moving;
  }

  private updateGate(): void {
    const g = this.gate;
    if (!g) return;
    const open = this.flags.gateOpen;
    if (open && !g.wasOpen) this.emit('gate_open');
    if (!open && g.wasOpen) this.emit('gate_close');
    g.wasOpen = open;
    g.open += ((open ? 1 : 0) - g.open) * 0.14;
  }

  private updatePaths(): void {
    for (const q of this.layout.paths ?? []) {
      const g = this.pathGlow[q.id] ?? 0;
      this.pathGlow[q.id] = this.flags.sign === q.n ? Math.min(1, g + 1 / 18) : Math.max(0, g - 1 / 45);
    }
  }

  /** Struck drums ring out; a ring that reaches the astronaut throws her while sound may move her. Then the star's call and answer. */
  private updateDrums(strikes: number[]): void {
    const drums = this.layout.drums;
    if (!drums) return;
    const p = this.pilot;
    for (const k of strikes) {
      const d = drums[k];
      if (!d) continue;
      this.waves.push({ drum: k, r: d.r, hit: false });
      this.emit('strike', { v: k, x: d.x, y: d.y });
    }
    const step = PHYS.waveSpeed * DT;
    for (const w of this.waves) {
      const d = drums[w.drum];
      w.r += step;
      if (w.hit || p.mode !== 'ground') continue;
      const dist = waveDistance(d, p.x, p.y);
      if (dist > PHYS.waveReach || w.r < dist || w.r - step >= dist) continue;
      w.hit = true;
      if (!this.flags.soundMoves) { this.emit('wave_feel', { v: w.drum }); continue; }
      // Only someone standing still is thrown: mid-stride, the ring passes under her boots.
      // (She always comes to rest at the same place on a ledge, so every throw lands.)
      if (p.walking) continue;
      const v = waveVelocity(d, p.x, p.y);
      this.history = [];
      this.enterAir(v.x, v.y);
      p.facing = v.x >= 0 ? 1 : -1;
      this.waitDrum = 0;
      this.emit('wave_kick', { v: w.drum });
    }
    this.waves = this.waves.filter((w) => w.r < PHYS.waveReach + 80);
    this.updateEcho(strikes);
  }

  private updateEcho(strikes: number[]): void {
    const ec = this.layout.echo, s = this.echo, p = this.pilot;
    if (!ec || !s || s.phase === 'done') return;
    if (s.phase === 'idle') {
      if (p.mode === 'ground' && p.platformId === ec.platformId) { s.phase = 'call'; s.t = -50; }
      return;
    }
    s.t++;
    if (s.phase === 'call') {
      if (s.t >= 0 && s.t % PHYS.beat === 0 && s.t / PHYS.beat < ec.pattern.length) this.emit('call', { v: ec.pattern[s.t / PHYS.beat] });
      if (s.t >= ec.pattern.length * PHYS.beat + 12) { s.phase = 'listen'; s.t = 0; s.got = 0; s.calls++; this.emit('listen'); }
      return;
    }
    for (const k of strikes) {
      if (k === ec.pattern[s.got]) {
        s.got++;
        this.emit('echo_hit', { v: k });
        if (s.got === ec.pattern.length) { s.phase = 'done'; this.emit('echo_done'); return; }
      } else {
        // Not the answer: the star plays its pattern again.
        this.emit('echo_miss', { v: k });
        s.phase = 'call'; s.t = -70; s.got = 0;
        return;
      }
    }
    // Long silence: it asks again.
    if (s.t > 60 * 9) { s.phase = 'call'; s.t = -20; s.got = 0; }
  }

  /** Whether this platform can be stood on: a dark stone only once its ring holds a star. */
  stoneLit(platformId: string): boolean {
    const k = this.layout.lamps?.findIndex((l) => l.stone === platformId) ?? -1;
    return k < 0 || this.lampLit[k] === true;
  }

  private spawnStar(age: number): void {
    const sh = this.layout.shower;
    if (!sh) return;
    const n = this.starCount++;
    // Spread evenly across the shower, never in a pattern a player would notice.
    const u = (n * 0.6180339887 + 0.31) % 1;
    this.stars.push({ id: n, x: sh.x0 + u * (sh.x1 - sh.x0), y: sh.y0 + age * PHYS.starFall * DT, vy: PHYS.starFall, held: -1, lamp: -1, slip: 0, age, ph: n * 1.7 });
  }

  /** Stars fall; a pinch that closes on one holds it while the law allows; letting go in a ring lights a stone. */
  private updateStars(pinches: PinchInput[]): void {
    const L = this.layout, lamps = L.lamps;
    if (!lamps || !L.shower) return;
    if (this.tick % PHYS.starEvery === 0) this.spawnStar(0);
    const bySlot: (PinchInput | null)[] = [null, null];
    for (const q of pinches) if (q.slot === 0 || q.slot === 1) bySlot[q.slot] = q;
    for (const slot of [0, 1]) {
      if (bySlot[slot]?.closed) { this.pinchT[slot]++; this.openT[slot] = 0; } else { this.pinchT[slot] = 0; this.openT[slot]++; }
    }
    for (const st of this.stars) {
      if (st.lamp >= 0) continue;
      if (st.held >= 0) {
        // The law changed while it was held: it slips out of the fingers.
        if (!this.flags.starsHeld) { this.letGo(st, 'star_slip'); continue; }
        const q = bySlot[st.held];
        if (q) { st.x = q.x; st.y = q.y; }
        this.lastHeld = this.tick;
        if (this.openT[st.held] >= PHYS.releaseTicks) this.release(st);
        continue;
      }
      st.age++;
      if (st.slip > 0) st.slip--;
      st.vy += (PHYS.starFall - st.vy) * 0.05;
      st.y += st.vy * DT;
      st.x += Math.cos(st.age * 0.03 + st.ph) * PHYS.starSway * 0.03;
    }
    // A pinch that has just closed beside a free star catches it, or, while the law stands, feels it slip through.
    for (const slot of [0, 1]) {
      const q = bySlot[slot];
      if (!q?.closed || this.pinchT[slot] > PHYS.catchTicks || this.stars.some((st) => st.held === slot)) continue;
      let best: FallingStar | null = null, bd: number = PHYS.catchReach;
      for (const st of this.stars) {
        if (st.held >= 0 || st.lamp >= 0 || st.slip > 0) continue;
        const d = Math.hypot(st.x - q.x, st.y - q.y);
        if (d <= bd) { bd = d; best = st; }
      }
      if (!best) continue;
      if (!this.flags.starsHeld) {
        best.slip = 45;
        this.emit('star_slip', { x: best.x, y: best.y, slot });
        continue;
      }
      best.held = slot;
      best.x = q.x; best.y = q.y;
      this.lastHeld = this.tick;
      this.emit('star_catch', { x: best.x, y: best.y, slot });
    }
    this.stars = this.stars.filter((st) => st.lamp >= 0 || st.held >= 0 || st.y < H + 40);
  }

  /** A held star is let go: into the nearest unlit ring if it is close enough, else it falls again. */
  private release(st: FallingStar): void {
    const lamps = this.layout.lamps ?? [];
    let k = -1, bd: number = PHYS.lampReach;
    lamps.forEach((l, i) => {
      const d = Math.hypot(l.x - st.x, l.y - st.y);
      if (!this.lampLit[i] && d <= bd) { bd = d; k = i; }
    });
    if (k < 0) { this.letGo(st, 'star_drop'); return; }
    st.held = -1;
    st.lamp = k;
    st.x = lamps[k].x; st.y = lamps[k].y;
    this.lampLit[k] = true;
    this.emit('lamp_lit', { v: k, x: st.x, y: st.y, id: lamps[k].stone });
  }

  private letGo(st: FallingStar, type: 'star_slip' | 'star_drop'): void {
    const slot = st.held;
    st.held = -1;
    st.vy = 0;
    st.slip = 30;
    this.emit(type, { x: st.x, y: st.y, slot });
  }

  private updatePortal(): void {
    const p = this.portal;
    if (!this.escapeLatched) return;
    // The portal lives on the palm that carries the astronaut, else on the first free palm.
    const carrying = this.pilot.mode === 'palm' || this.pilot.mode === 'exit' ? this.pilot.slot : -1;
    const stepping = this.pilot.step?.to === 'palm' ? this.pilot.step.slot : -1;
    const held = carrying >= 0 ? carrying : stepping;
    if (held >= 0) p.slot = held;
    else if (p.slot < 0 || !this.palms[p.slot]) p.slot = this.palms.findIndex((q) => q !== null);
    if (p.slot >= 0 && this.palms[p.slot]) {
      p.open += (1 - p.open) * 0.06;
      if (!p.announced) { p.announced = true; this.emit('portal', { slot: p.slot }); }
    }
  }

  // ---- astronaut ---------------------------------------------------------

  private spans(): Span[] {
    // A stone in the dark is only there once it is lit.
    const out: Span[] = this.layout.platforms.filter((p) => !p.dark || this.stoneLit(p.id)).map((p) => ({ id: p.id, x0: p.x0, x1: p.x1, y: p.y }));
    const b = this.layout.bridge;
    if (b && this.bridge?.level) out.push({ id: 'bridge', x0: b.px - b.half, x1: b.px + b.half, y: b.py });
    return out;
  }

  private platform(id: string | null): Platform | undefined {
    return this.layout.platforms.find((p) => p.id === id);
  }

  private setMode(mode: PilotMode): void {
    const p = this.pilot;
    p.mode = mode;
    p.modeT = 0;
    p.walking = false;
    this.boardT = 0;
    this.alightT = 0;
  }

  private setEmote(e: Emote): void {
    if (this.pilot.emote !== e) { this.pilot.emote = e; this.pilot.emoteT = 0; }
  }

  private enterAir(vx: number, vy: number): void {
    const p = this.pilot;
    p.vx = vx; p.vy = vy; p.slot = -1; p.platformId = null;
    this.setMode('air');
    this.setEmote('none');
  }

  private landOnPalm(palm: Palm): void {
    const p = this.pilot;
    p.slot = palm.slot;
    p.rel = clamp((p.x - palm.x0) / Math.max(1, palm.x1 - palm.x0), 0, 1);
    p.vx = 0; p.vy = 0;
    this.setMode('palm');
    this.setEmote('brace');
    this.contact = { slot: palm.slot, rel: p.rel, tick: this.tick };
  }

  private landOnPlatform(span: Span): void {
    const p = this.pilot;
    p.y = span.y; p.vx = 0; p.vy = 0; p.platformId = span.id; p.slot = -1;
    this.setMode('ground');
    this.setEmote('brace');
    const plat = this.platform(span.id);
    if (plat) this.checkpoint = { x: clamp(p.x, plat.x0 + 20, plat.x1 - 20), y: plat.y, mode: 'ground', platformId: plat.id, facing: p.facing };
    this.history = [];
  }

  private miss(): void {
    const p = this.pilot;
    this.misses++;
    const h = this.history;
    const n = Math.min(44, h.length);
    const path: Pt[] = [];
    for (let i = 0; i < n; i++) path.push(h[Math.round(h.length - 1 - (i * (h.length - 1)) / Math.max(1, n - 1))]);
    path.push({ x: this.checkpoint.x, y: this.checkpoint.y });
    this.rewindPath = path;
    this.rewindI = 0;
    this.history = [];
    p.vx = 0; p.vy = 0; p.slot = -1; p.platformId = null; p.floating = false;
    this.setMode('rewind');
    this.setEmote('none');
    this.emit('miss', { v: this.misses });
  }

  private win(): void {
    if (this.won) return;
    this.won = true;
    this.winTick = this.tick;
    this.emit('win');
  }

  /** Stops the astronaut at a closed gate. Returns true when it pushed them back. */
  private gateClamp(): boolean {
    const g = this.layout.gate, s = this.gate, p = this.pilot;
    if (!g || !s || s.latched) return false;
    const d = this.layout.dir;
    if (this.flags.gateOpen) {
      // Carried or drifting across an open gate counts as crossing it.
      if ((p.x - g.x) * d > 30) { s.latched = true; this.emit('gate_latch'); }
      return false;
    }
    if ((p.x - g.x) * d > -14) { p.x = g.x - d * 14; if (p.vx * d > 0) p.vx = 0; return true; }
    return false;
  }

  private wantPalm(x: number, y: number): void {
    this.want = { x, y, ticks: this.wanted + 1 };
  }

  private updatePilot(): void {
    const p = this.pilot;
    p.modeT++;
    p.emoteT++;
    this.wanted = this.want?.ticks ?? 0;
    this.want = null;
    if (p.mode === 'air' || p.mode === 'palm' || p.mode === 'path') {
      this.history.push({ x: p.x, y: p.y });
      if (this.history.length > 900) this.history.splice(0, 300);
    }
    switch (p.mode) {
      case 'drift': return this.pilotDrift();
      case 'air': return this.pilotAir();
      case 'palm': return this.pilotPalm();
      case 'ground': return this.pilotGround();
      case 'step': return this.pilotStep();
      case 'path': return this.pilotPath();
      case 'rewind': return this.pilotRewind();
      case 'exit': return this.pilotExit();
      case 'hang': case 'gone': return;
    }
  }

  private pilotDrift(): void {
    const p = this.pilot, c = this.checkpoint;
    p.x = c.x + Math.sin(this.tick * 0.021) * 7;
    p.y = c.y + Math.sin(this.tick * 0.034) * 5;
    const ready = this.palms.some((q) => q !== null && this.palmInRange(q));
    this.readyTicks = ready ? this.readyTicks + 1 : Math.max(0, this.readyTicks - 2);
    // Nothing is in place to catch them: a palm is wanted straight below, low enough to hold.
    if (!this.palms.some((q) => q !== null && this.palmInRange(q) && c.x >= q.x0 && c.x <= q.x1)) this.wantPalm(c.x, this.layout.liftTop + 230);
    // After a miss the astronaut looks up at the word before letting go again.
    if (this.misses > 0 && p.modeT < 80) this.setEmote('look');
    const hold = this.misses > 0 ? 96 : 72;
    if (this.readyTicks >= 30 && p.modeT >= hold) {
      this.history = [];
      this.enterAir(0, 30);
      this.emit('fall');
    }
  }

  private pilotAir(): void {
    const p = this.pilot, L = this.layout;
    const floating = this.flags.pilotFloats;
    if (floating !== p.floating) { p.floating = floating; this.emit(floating ? 'float_on' : 'float_off'); }
    if (floating) {
      p.vy += (-PHYS.floatRise - p.vy) * Math.min(1, PHYS.floatEase * DT);
      p.vx += (L.tideX - p.vx) * Math.min(1, PHYS.tideEase * DT);
    } else {
      p.vy = Math.min(p.vy + PHYS.gravity * DT, PHYS.terminal);
      p.vx *= PHYS.airDrag;
    }
    const px = p.x, py = p.y;
    p.x += p.vx * DT;
    p.y += p.vy * DT;
    if (Math.abs(p.vx) > 12) p.facing = p.vx > 0 ? 1 : -1;
    this.gateClamp();

    // The bell: any pass of the raised hands through the rim is a grab.
    const goal = L.anchors[this.scene.goal.anchorId];
    if (goal?.kind === 'bell') {
      const handsY = p.y - PHYS.pilotReach;
      if (Math.abs(p.x - goal.x) <= PHYS.bellHalfWidth && handsY >= goal.rimY - 34 && handsY <= goal.rimY + 26) {
        p.x = goal.x; p.y = goal.rimY + PHYS.pilotReach; p.vx = 0; p.vy = 0; p.floating = false;
        this.setMode('hang');
        this.emit('bell');
        this.win();
        return;
      }
    }

    // Palms: test the segment the feet travelled against the moving contour.
    if (!floating) {
      for (const palm of this.palms) {
        if (!palm) continue;
        if (p.x < palm.x0 - 10 || p.x > palm.x1 + 10) continue;
        const prev = this.prevPalms[palm.slot] ?? palm;
        const sx = clamp(p.x, palm.x0, palm.x1);
        const sNow = surfaceY(palm.pts, sx), sPrev = surfaceY(prev.pts, clamp(px, prev.x0, prev.x1));
        if (py <= sPrev + 6 && p.y >= sNow && p.vy - palm.vy >= -20) {
          if (this.supportAt(palm, sx)) {
            p.x = sx; p.y = sNow;
            if (this.flags.palmBouncy) { this.bounce(palm); return; }
            this.landOnPalm(palm);
            this.emit('land', { slot: palm.slot, v: p.vy });
            return;
          }
          if (this.tick - this.ghostTick > 20) { this.ghostTick = this.tick; this.emit('fallthrough', { slot: palm.slot }); }
        }
      }
      if (p.vy > 0) {
        for (const s of this.spans()) {
          if (py <= s.y + 2 && p.y >= s.y && p.x >= s.x0 - 4 && p.x <= s.x1 + 4) {
            this.landOnPlatform(s);
            this.emit('land', { v: p.vy });
            return;
          }
        }
      }
    }
    if (p.y > H + 90 || p.y < -150 || p.x < -90 || p.x > W + 90) this.miss();
  }

  private bounce(palm: Palm): void {
    const p = this.pilot;
    const lift = clamp(-palm.vy * PHYS.bounceLift, 0, PHYS.bounceLiftMax);
    p.vy = -(PHYS.bounceSpeed + lift);
    p.vx = clamp(palm.vx * 0.3 + (palm.cx - p.x) * 1.4, -220, 220);
    p.slot = -1;
    this.contact = { slot: palm.slot, rel: clamp((p.x - palm.x0) / Math.max(1, palm.x1 - palm.x0), 0, 1), tick: this.tick };
    this.setMode('air');
    this.setEmote('none');
    this.emit('bounce', { slot: palm.slot, v: -p.vy });
  }

  private pilotPalm(): void {
    const p = this.pilot, L = this.layout;
    const palm = this.palms[p.slot];
    if (this.flags.pilotFloats && !this.won) {
      this.enterAir(palm ? clamp(palm.vx * 0.3, -120, 120) : 0, -24);
      return;
    }
    const tx = palm ? palm.x0 + p.rel * (palm.x1 - palm.x0) : p.x;
    if (!palm || !this.supportAt(palm, tx)) {
      this.emit(this.flags.palmSolid ? 'slip' : 'fallthrough', { slot: p.slot });
      this.enterAir(palm ? clamp(palm.vx * 0.4, -260, 260) : 0, palm ? clamp(palm.vy * 0.5, 0, 220) : 0);
      return;
    }
    const py = p.y;
    const ty = surfaceY(palm.pts, tx);
    const dx = tx - p.x, dy = ty - p.y;
    const dist = Math.hypot(dx, dy), maxStep = PHYS.carryMax * DT;
    const k = dist > maxStep ? maxStep / dist : 1;
    p.x += dx * k;
    p.y += dy * k;
    if (Math.abs(palm.vx) > 60) p.facing = palm.vx > 0 ? 1 : -1;
    if (p.emote === 'brace' && p.emoteT > 34) this.setEmote('none');

    if (this.flags.palmBouncy && !this.won) { this.bounce(palm); return; }

    if (this.gateClamp()) {
      p.rel = (p.x - palm.x0) / Math.max(1, palm.x1 - palm.x0);
      if (p.rel < 0 || p.rel > 1) { this.emit('gate_bump'); this.enterAir(0, 0); return; }
    }

    // The ending: cross the hand to the portal, turn, salute, leave.
    if (this.scene.goal.type === 'escape' && this.escapeLatched) {
      const mid = 0.5, step = (PHYS.walkSpeed * 0.6 * DT) / Math.max(1, palm.x1 - palm.x0);
      if (Math.abs(p.rel - mid) > step) {
        p.walking = true;
        p.facing = p.rel < mid ? 1 : -1;
        p.rel += Math.sign(mid - p.rel) * step;
        if (p.modeT % 18 === 0) this.emit('footstep');
      } else {
        p.rel = mid;
        p.walking = false;
        if (p.emote !== 'salute') {
          p.facing = (L.dir * -1) as 1 | -1;
          this.setEmote('salute');
          this.bootprints = [{ slot: palm.slot, rel: mid - 0.06 }, { slot: palm.slot, rel: mid + 0.06 }];
          this.emit('salute', { slot: palm.slot });
        } else if (p.emoteT > 96) {
          this.setMode('exit');
        }
      }
      return;
    }

    // Lowered on to a ledge.
    for (const s of this.spans()) {
      if (py < s.y - 0.5 && p.y >= s.y && p.x >= s.x0 + 6 && p.x <= s.x1 - 6) {
        this.landOnPlatform(s);
        this.emit('alight');
        return;
      }
    }
    // Held beside a ledge the astronaut wants to reach.
    let near = false;
    for (const plat of L.platforms) {
      if (!plat.alight) continue;
      const o = (p.x - edgeX(plat)) * outward(plat);
      if (o >= -30 && o <= 115 && Math.abs(p.y - plat.y) <= PHYS.alightBand) {
        near = true;
        if (++this.alightT >= PHYS.alightTicks) {
          p.step = {
            x0: p.x, y0: p.y, t: 0, dur: PHYS.stepTicks, to: 'ground', slot: -1, rel: 0, platformId: plat.id,
            tx: edgeX(plat) - outward(plat) * 36, ty: plat.y,
          };
          p.facing = (-outward(plat)) as 1 | -1;
          this.setMode('step');
          p.step.t = 0;
          return;
        }
      }
    }
    if (!near) this.alightT = 0;
  }

  private walkTarget(): number | null {
    const p = this.pilot, L = this.layout;
    const goal = L.anchors[this.scene.goal.anchorId];
    if (goal?.kind === 'ledge') {
      const gp = this.platform(goal.platformId);
      if (gp && Math.abs(gp.y - p.y) < 3) {
        const spans = this.spans().filter((s) => Math.abs(s.y - p.y) < 3);
        let a = p.x, b = p.x, grew = true;
        while (grew) {
          grew = false;
          for (const s of spans) {
            if (s.x0 <= b + 2 && s.x1 >= a - 2 && (s.x0 < a || s.x1 > b)) { a = Math.min(a, s.x0); b = Math.max(b, s.x1); grew = true; }
          }
        }
        if (goal.standX >= a && goal.standX <= b) {
          let tx = goal.standX;
          const g = L.gate;
          if (g && this.gate && !this.gate.latched && !this.flags.gateOpen && (g.x - p.x) * (g.x - tx) < 0) tx = g.x - L.dir * 36;
          return tx;
        }
      }
    }
    const cur = this.platform(p.platformId);
    if (cur?.waitX != null && (cur.boardWhen !== 'escape' || this.escapeLatched)) return cur.waitX;
    return null;
  }

  private pilotGround(): void {
    const p = this.pilot, L = this.layout;
    if (this.won) { p.walking = false; return; }
    // Still supported?
    const spans = this.spans().filter((s) => Math.abs(s.y - p.y) < 3 && p.x >= s.x0 - 2 && p.x <= s.x1 + 2);
    const span = spans.find((s) => s.id === p.platformId) ?? spans[0];
    if (!span) { this.emit('slip'); this.enterAir(0, 0); return; }
    p.platformId = span.id;
    if (this.flags.pilotFloats) { this.enterAir(0, -20); return; }
    if (p.emote === 'brace' && p.emoteT > 30) this.setEmote('none');

    const g = L.gate;
    if (g && this.gate && !this.gate.latched) {
      const d = L.dir;
      if ((p.x - g.x) * d > 30) { this.gate.latched = true; this.emit('gate_latch'); }
      else if (!this.flags.gateOpen && (p.x - g.x) * d > -30) { p.x = g.x - d * 36; this.emit('gate_bump'); }
    }

    if (L.paths && this.pathGround()) return;
    if (L.lamps && this.lampGround()) return;

    const target = this.walkTarget();
    const goal = L.anchors[this.scene.goal.anchorId];
    // Below the crown with nothing happening: a drum is wanted.
    if (L.drums && p.platformId !== L.echo?.platformId) this.waitDrum++;
    if (target != null && Math.abs(target - p.x) > 1.5) {
      const dxw = target - p.x;
      p.facing = dxw > 0 ? 1 : -1;
      p.x += Math.sign(dxw) * Math.min(Math.abs(dxw), PHYS.walkSpeed * DT);
      p.walking = true;
      if (p.emote !== 'none') this.setEmote('none');
      if (p.modeT % 17 === 0) this.emit('footstep');
      return;
    }
    p.walking = false;
    if (target != null) p.x = target;

    if (goal?.kind === 'ledge' && p.platformId === goal.platformId && target === goal.standX) {
      p.facing = (L.dir * -1) as 1 | -1;
      this.setEmote('wave');
      this.win();
      return;
    }
    // Waiting at a closed gate.
    if (g && this.gate && !this.gate.latched && !this.flags.gateOpen && Math.abs(p.x - (g.x - L.dir * 36)) < 3) {
      p.facing = L.dir;
      this.setEmote('knock');
    } else if (this.scene.goal.type === 'escape' && !this.escapeLatched) {
      this.setEmote('look');
    }

    // Step on to a palm that is held steady beside the ledge.
    const plat = this.platform(p.platformId);
    if (!plat?.board || plat.waitX == null || Math.abs(p.x - plat.waitX) > 4) { this.boardT = 0; return; }
    if (plat.boardWhen === 'escape' && !this.escapeLatched) { this.boardT = 0; return; }
    const ex = edgeX(plat), d = outward(plat);
    p.facing = d;
    let ok = false;
    for (const palm of this.palms) {
      if (!palm) continue;
      const nearEnd = d > 0 ? palm.x0 : palm.x1, farEnd = d > 0 ? palm.x1 : palm.x0;
      const gap = (nearEnd - ex) * d, reach = (farEnd - ex) * d;
      const tx = clamp(ex + d * 64, palm.x0 + 16, palm.x1 - 16);
      if (gap <= 62 && reach >= 84 && (tx - ex) * d >= 30 && Math.abs(surfaceY(palm.pts, tx) - plat.y) <= PHYS.boardBand &&
          Math.hypot(palm.vx, palm.vy) < 320 && this.supportAt(palm, tx)) {
        ok = true;
        if (++this.boardT >= PHYS.boardTicks) {
          p.step = {
            x0: p.x, y0: p.y, t: 0, dur: PHYS.stepTicks, to: 'palm', slot: palm.slot,
            rel: (tx - palm.x0) / Math.max(1, palm.x1 - palm.x0), platformId: '', tx, ty: surfaceY(palm.pts, tx),
          };
          this.setMode('step');
          return;
        }
        break;
      }
    }
    if (!ok) {
      this.boardT = 0;
      // Waiting at the open end with no palm to step on to: one is wanted level with the ledge.
      this.wantPalm(ex + d * 100, plat.y);
    }
  }

  /**
   * On an island at the crossroads: walk to the start of the path the law names
   * and take it, or wait at the middle, looking up, for a sign. Returns false on
   * the goal island, where the ordinary walk to the goal takes over.
   */
  private pathGround(): boolean {
    const p = this.pilot, L = this.layout;
    const goal = L.anchors[this.scene.goal.anchorId];
    if (goal?.kind === 'ledge' && goal.platformId === p.platformId) { this.waitSign = 0; return false; }
    const here = p.platformId;
    const ways = (L.paths ?? []).filter((q) => q.a.platformId === here || q.b.platformId === here);
    let pick: StarPath | null = ways.find((q) => q.n === this.flags.sign) ?? null;
    if (pick && (pick.id === this.distrust || (this.pathGlow[pick.id] ?? 0) < 0.99)) pick = null;
    // Never straight back the way she came, unless it is the only way on, and not at once.
    if (pick && pick.id === this.arrivedBy && (ways.length > 1 || p.modeT < 70)) pick = null;
    this.pathReadyT = pick ? this.pathReadyT + 1 : 0;
    const end = pick ? (pick.a.platformId === here ? pick.a : pick.b) : null;
    const tx = end ? end.x : this.platform(here)?.waitX ?? p.x;
    if (Math.abs(tx - p.x) > 1.5) {
      const d = tx - p.x;
      p.facing = d > 0 ? 1 : -1;
      p.x += Math.sign(d) * Math.min(Math.abs(d), PHYS.walkSpeed * DT);
      p.walking = true;
      if (p.emote !== 'none') this.setEmote('none');
      if (p.modeT % 17 === 0) this.emit('footstep');
      this.waitSign = end ? 0 : this.waitSign + 1;
      return true;
    }
    p.walking = false;
    p.x = tx;
    if (pick && end && this.pathReadyT >= 24) {
      const fromA = end === pick.a;
      p.path = { id: pick.id, u: fromA ? 0 : 1, dir: fromA ? 1 : -1 };
      this.setMode('path');
      this.setEmote('none');
      this.waitSign = 0;
      this.emit('path_enter', { id: pick.id });
      return true;
    }
    if (end) { this.waitSign = 0; return true; }
    this.waitSign++;
    p.facing = L.dir;
    if (p.emote !== 'brace' || p.emoteT > 30) this.setEmote('look');
    return true;
  }

  /**
   * On a shore or a stone in the dark: walk to the edge of the light and hop to the
   * next stone once it is lit, or wait there looking out. Returns false on the goal
   * ledge, where the ordinary walk to the goal takes over.
   */
  private lampGround(): boolean {
    const p = this.pilot, L = this.layout;
    const goal = L.anchors[this.scene.goal.anchorId];
    if (goal?.kind === 'ledge' && goal.platformId === p.platformId) { this.waitLamp = 0; return false; }
    const cur = this.platform(p.platformId);
    if (!cur) return false;
    const d = L.dir;
    const far = d > 0 ? cur.x1 : cur.x0;
    // The next solid stone ahead, near enough to hop to.
    let next: Span | null = null, best = Infinity;
    for (const s of this.spans()) {
      if (s.id === cur.id) continue;
      const gap = ((d > 0 ? s.x0 : s.x1) - far) * d;
      if (gap < -2 || gap > PHYS.hopGap || Math.abs(s.y - cur.y) > PHYS.hopRise) continue;
      if (gap < best) { best = gap; next = s; }
    }
    const stand = far - d * 24;
    if (Math.abs(stand - p.x) > 1.5) {
      p.facing = stand > p.x ? 1 : -1;
      p.x += Math.sign(stand - p.x) * Math.min(Math.abs(stand - p.x), PHYS.walkSpeed * DT);
      p.walking = true;
      if (p.emote !== 'none') this.setEmote('none');
      if (p.modeT % 17 === 0) this.emit('footstep');
      this.hopT = 0;
      return true;
    }
    p.walking = false;
    p.x = stand;
    p.facing = d;
    if (next) {
      this.waitLamp = 0;
      if (++this.hopT >= 16) {
        this.hopT = 0;
        p.step = {
          x0: p.x, y0: p.y, t: 0, dur: PHYS.hopTicks, to: 'ground', slot: -1, rel: 0, platformId: next.id,
          tx: (d > 0 ? next.x0 : next.x1) + d * 28, ty: next.y, arc: PHYS.hopArc,
        };
        this.setMode('step');
        this.setEmote('none');
        this.emit('hop', { id: next.id });
      }
      return true;
    }
    this.hopT = 0;
    this.waitLamp++;
    if (p.emote !== 'brace' || p.emoteT > 30) this.setEmote('look');
    return true;
  }

  private pilotPath(): void {
    const p = this.pilot, s = p.path, L = this.layout;
    const q = s ? L.paths?.find((r) => r.id === s.id) : undefined;
    if (!s || !q) { p.path = null; this.enterAir(0, 0); return; }
    // A steady walking pace along the curve, however it bends.
    const tg = pathTangent(q, s.u);
    s.u = clamp(s.u + (s.dir * PHYS.walkSpeed * DT) / Math.max(1, Math.hypot(tg.x, tg.y)), 0, 1);
    const pt = pathPoint(q, s.u);
    const vx = (pt.x - p.x) / DT, vy = (pt.y - p.y) / DT;
    p.x = pt.x; p.y = pt.y;
    p.walking = true;
    if (Math.abs(vx) > 5) p.facing = vx > 0 ? 1 : -1;
    if (p.modeT % 17 === 0) this.emit('footstep');
    // Starlight has eaten this stretch, or the law no longer names this path.
    const broken = inBeam(L, pt);
    if (broken || (this.pathGlow[q.id] ?? 0) <= 0.02) {
      if (broken) this.distrust = q.id;
      p.path = null;
      this.emit('path_crumble', { id: q.id });
      this.enterAir(clamp(vx * 0.5, -120, 120), clamp(vy * 0.5, 0, 120));
      return;
    }
    const end = s.dir > 0 ? (s.u >= 1 ? q.b : null) : (s.u <= 0 ? q.a : null);
    if (!end) return;
    const plat = this.platform(end.platformId);
    p.path = null;
    if (!plat) { this.enterAir(0, 0); return; }
    this.arrivedBy = q.id;
    p.x = end.x;
    this.landOnPlatform({ id: plat.id, x0: plat.x0, x1: plat.x1, y: plat.y });
    this.emit('alight', { id: plat.id });
  }

  private pilotStep(): void {
    const p = this.pilot, s = p.step;
    if (!s) { this.enterAir(0, 0); return; }
    s.t++;
    if (s.to === 'palm') {
      const palm = this.palms[s.slot];
      if (palm) { s.tx = palm.x0 + s.rel * (palm.x1 - palm.x0); s.ty = surfaceY(palm.pts, s.tx); }
    }
    const u = Math.min(1, s.t / s.dur);
    const e = u * u * (3 - 2 * u);
    p.x = s.x0 + (s.tx - s.x0) * e;
    p.y = s.y0 + (s.ty - s.y0) * e - Math.sin(Math.PI * u) * (s.arc ?? 22);
    p.walking = true;
    if (u < 1) return;
    p.step = null;
    if (s.to === 'ground') {
      const plat = this.platform(s.platformId)!;
      this.landOnPlatform({ id: plat.id, x0: plat.x0, x1: plat.x1, y: plat.y });
      this.emit('alight');
      return;
    }
    const palm = this.palms[s.slot];
    if (palm && this.supportAt(palm, clamp(p.x, palm.x0, palm.x1))) {
      this.landOnPalm(palm);
      this.emit('board', { slot: palm.slot });
    } else this.enterAir(0, 0);
  }

  private pilotRewind(): void {
    const p = this.pilot, path = this.rewindPath;
    // About 0.8 s regardless of how long the fall was.
    this.rewindI += Math.max(1, path.length / 48);
    const i = Math.min(path.length - 1, Math.floor(this.rewindI));
    p.x += (path[i].x - p.x) * 0.5;
    p.y += (path[i].y - p.y) * 0.5;
    if (i < path.length - 1 || p.modeT < 30) return;
    const c = this.checkpoint;
    p.x = c.x; p.y = c.y; p.facing = c.facing; p.platformId = c.platformId;
    this.rewindPath = [];
    this.readyTicks = 0;
    this.setMode(c.mode === 'drift' ? 'drift' : 'ground');
    this.emit('rewind_done');
  }

  private pilotExit(): void {
    const p = this.pilot;
    const palm = this.palms[p.slot];
    if (palm) { p.x = palm.x0 + p.rel * (palm.x1 - palm.x0); p.y = surfaceY(palm.pts, p.x); }
    p.exit = Math.min(1, p.modeT / 46);
    if (p.exit >= 1) {
      this.setMode('gone');
      this.emit('vanish', { slot: p.slot });
      this.win();
    }
  }
}
