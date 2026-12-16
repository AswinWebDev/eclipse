// Two canvases: the sky and its set pieces sit under the law text; hands, the
// astronaut and every transient effect sit above it. Everything is drawn in
// world units (1600 x 900).
import type { Engine, Palm, Pilot } from '../game/engine.ts';
import { INTRO, fadeOut, handsUp, pipAt, shipAt } from './intro.ts';
import { surfaceY } from '../game/engine.ts';
import { PHYS } from '../game/effects.ts';
import { edgeX, inBeam, outward, pathPoint, type LayoutDef, type Platform } from '../game/layouts.ts';
import { H, W, clamp, hashString, rng, type EngineEvent, type Pt } from '../game/types.ts';
import type { Rect } from '../game/cover.ts';
import type { Region } from '../game/regions.ts';
import { offeredHand, palmContour, pinchHand, signHand, uprightHand, type Landmarks } from '../input/handGeometry.ts';
import { HAND_STYLES, HandPainter, type HandStyle } from './hand.ts';
import { PilotPainter } from './pilot.ts';

export interface HandView {
  id: number;
  lm: Landmarks;
  role: 'palm' | 'cover' | 'idle' | 'sign';
  /** Engine slot when the hand is a palm. */
  slot: number;
  contour: Pt[] | null;
}

export interface View {
  /** Visual clock in seconds. */
  t: number;
  dt: number;
  engine: Engine | null;
  hands: HandView[];
  targets: { id: string; rect: Rect; covered: boolean }[];
  reducedMotion: boolean;
  /** 0..1: how much of the screen the transition eclipse covers. */
  wipe: number;
  /** 0..1 progress of the hint eclipse across the first target, or -1. */
  hint: number;
  lost: boolean;
  /** Where a hand is wanted: a faint palm is drawn there, its landing edge at (x, y). With `sign`, a raised hand instead. */
  guide: { x: number; y: number; side: 1 | -1; sign?: boolean; drum?: boolean; pinch?: boolean } | null;
  /** 0..1 darkening for the closing title. */
  credits: number;
  seed: number;
  /** A hand raised to sign: where its fingertips are, what it shows, how close that is to being read, and the sign last read. */
  sign?: { x: number; y: number; n: number; k: number; read: number | null } | null;
  /** The region this world belongs to: its sky and its background life. */
  region?: Region | null;
  /**
   * Hands mode with buttons on screen: where each index fingertip is and how far its press
   * has run, 0..1. With `above`, a menu covers the sky and the hands are drawn over it.
   */
  menu?: { tips: { x: number; y: number; k: number }[]; above: boolean } | null;
}

interface Star { x: number; y: number; r: number; a: number; tw: number; ph: number; depth: number; warm: boolean }
interface Particle { x: number; y: number; vx: number; vy: number; life: number; max: number; size: number; color: string; kind: 'dot' | 'ring' | 'spark' | 'ghost'; g: number }
interface Rock { x: number; y: number; size: number; rot: number; vr: number; speed: number; shape: number[] }

const GOLD = '#f6c768';
/** A hand over a menu: see-through, so the words under it still read, with a bright rim. */
const MENU_HAND: HandStyle = { ...HAND_STYLES.idle, rim: '#e9e4ff', rimWidth: 2.6, alpha: 0.55 };

export class SceneRenderer {
  private bg: HTMLCanvasElement;
  private fg: HTMLCanvasElement;
  /** Above the DOM menus: only hands and fingertips over a menu are drawn here. */
  private top: HTMLCanvasElement;
  private b: CanvasRenderingContext2D;
  private f: CanvasRenderingContext2D;
  private u: CanvasRenderingContext2D;
  private k = 1;
  private stars: Star[] = [];
  private rocks: Rock[] = [];
  private motes: { x: number; y: number; s: number; v: number }[] = [];
  private particles: Particle[] = [];
  private hands = new HandPainter();
  private pilot = new PilotPainter();
  private seed = -1;
  private bellSwing = 0;
  private bellVel = 0;
  private sunPulse = 0;
  /** How brightly each drum's skin glows after a strike or the star's call, 0..1. */
  private drumFlash: number[] = [];
  /** Which drum the star is calling on, and how fresh the call is, for the beam drawn from the sun. */
  private callAt: { k: number; a: number } | null = null;
  /** How lit each ring of the lantern is, 0..1: it rises over a second when a star is set in it. */
  private lampGlow: number[] = [];
  private fold = 0;
  private leakT = 0;
  private lastEngine: Engine | null = null;
  private rewindGhosts: Pt[] = [];
  private guideA = 0;
  private guideAt: { x: number; y: number; side: 1 | -1 } | null = null;

  constructor(bg: HTMLCanvasElement, fg: HTMLCanvasElement, top: HTMLCanvasElement) {
    this.bg = bg;
    this.fg = fg;
    this.top = top;
    this.b = bg.getContext('2d')!;
    this.f = fg.getContext('2d')!;
    this.u = top.getContext('2d')!;
    this.reseed(1);
  }

  /** 2 = full, 1 = lower resolution, 0 = lower resolution and no glows. */
  quality = 2;

  setQuality(q: number): void {
    this.quality = q;
    this.hands.glow = q > 0;
  }

  resize(cssW: number, cssH: number): void {
    // Text is DOM and stays sharp, so the canvases need not match a Retina display pixel for pixel.
    const cap = this.quality === 2 ? 2240 : 1600;
    const dpr = Math.min(2, window.devicePixelRatio || 1, cap / Math.max(1, cssW));
    for (const c of [this.bg, this.fg, this.top]) {
      c.width = Math.max(2, Math.round(cssW * dpr));
      c.height = Math.max(2, Math.round(cssH * dpr));
    }
    this.k = this.bg.width / W;
  }

  private reseed(seed: number): void {
    this.seed = seed;
    const r = rng(seed * 7919 + 13);
    this.stars = [];
    for (let i = 0; i < 190; i++) {
      this.stars.push({ x: r() * W, y: r() * H, r: 0.5 + r() * r() * 1.9, a: 0.25 + r() * 0.75, tw: 0.6 + r() * 2.2, ph: r() * 6.28, depth: 0.2 + r() * 0.8, warm: r() < 0.18 });
    }
    this.rocks = [];
    for (let i = 0; i < 16; i++) {
      const n = 5 + Math.floor(r() * 3);
      const shape: number[] = [];
      for (let j = 0; j < n; j++) shape.push(0.6 + r() * 0.5);
      this.rocks.push({ x: r() * W, y: r() * H, size: 7 + r() * 20, rot: r() * 6.28, vr: (r() - 0.5) * 0.8, speed: 16 + r() * 30, shape });
    }
    this.motes = [];
    for (let i = 0; i < 9; i++) this.motes.push({ x: r() * W, y: 150 + r() * 420, s: 2 + r() * 3.5, v: 40 + r() * 60 });
  }

  /** Feed simulation events to spawn their visible cue. Every sound has one. */
  onEvents(events: EngineEvent[], engine: Engine): void {
    const r = Math.random;
    for (const e of events) {
      const x = e.x ?? 0, y = e.y ?? 0;
      switch (e.type) {
        case 'land':
          for (let i = 0; i < 12; i++) this.spawn({ x, y, vx: (r() - 0.5) * 260, vy: -r() * 110, life: 0, max: 0.5 + r() * 0.3, size: 1.6 + r() * 1.8, color: GOLD, kind: 'spark', g: 260 });
          this.spawn({ x, y, vx: 0, vy: 0, life: 0, max: 0.5, size: 12, color: GOLD, kind: 'ring', g: 0 });
          this.sunPulse = 1;
          break;
        case 'bounce':
          this.spawn({ x, y, vx: 0, vy: 0, life: 0, max: 0.55, size: 18, color: '#ffe2a0', kind: 'ring', g: 0 });
          for (let i = 0; i < 8; i++) this.spawn({ x, y, vx: (r() - 0.5) * 300, vy: -60 - r() * 60, life: 0, max: 0.4, size: 2, color: '#ffe2a0', kind: 'spark', g: 300 });
          break;
        case 'fallthrough':
          for (let i = 0; i < 3; i++) this.spawn({ x, y, vx: 0, vy: 0, life: -i * 0.09, max: 0.7, size: 10 + i * 6, color: '#aab0ff', kind: 'ring', g: 0 });
          break;
        case 'miss':
          this.rewindGhosts = engine.rewindPath.slice();
          break;
        case 'board': case 'alight':
          for (let i = 0; i < 5; i++) this.spawn({ x, y, vx: (r() - 0.5) * 120, vy: -r() * 50, life: 0, max: 0.35, size: 1.6, color: '#d9d4f2', kind: 'spark', g: 200 });
          break;
        case 'bell':
          this.bellVel = 3.2;
          this.sunPulse = 1;
          for (let i = 0; i < 4; i++) this.spawn({ x, y: y - PHYS.pilotReach, vx: 0, vy: 0, life: -i * 0.14, max: 1.1, size: 30 + i * 12, color: GOLD, kind: 'ring', g: 0 });
          break;
        case 'law_on':
          this.sunPulse = 1;
          break;
        case 'strike':
          this.drumFlash[e.v ?? 0] = 1;
          for (let i = 0; i < 10; i++) this.spawn({ x, y: y - 16, vx: (r() - 0.5) * 280, vy: -40 - r() * 160, life: 0, max: 0.45, size: 1.8, color: '#ffe9b8', kind: 'spark', g: 380 });
          break;
        case 'call':
          this.drumFlash[e.v ?? 0] = 1;
          this.callAt = { k: e.v ?? 0, a: 1 };
          this.sunPulse = 1;
          break;
        case 'wave_kick':
          for (let i = 0; i < 8; i++) this.spawn({ x, y: y - 30, vx: (r() - 0.5) * 200, vy: -r() * 120, life: 0, max: 0.5, size: 2, color: GOLD, kind: 'spark', g: 200 });
          break;
        case 'echo_hit':
          this.sunPulse = 0.7;
          break;
        case 'star_catch':
          this.spawn({ x, y, vx: 0, vy: 0, life: 0, max: 0.45, size: 10, color: '#fff1c8', kind: 'ring', g: 0 });
          for (let i = 0; i < 7; i++) this.spawn({ x, y, vx: (r() - 0.5) * 160, vy: (r() - 0.5) * 160, life: 0, max: 0.35, size: 1.5, color: '#fff1c8', kind: 'spark', g: 0 });
          break;
        case 'star_slip':
          for (let i = 0; i < 3; i++) this.spawn({ x, y, vx: 0, vy: 0, life: -i * 0.08, max: 0.6, size: 8 + i * 6, color: '#aab0ff', kind: 'ring', g: 0 });
          break;
        case 'star_drop':
          for (let i = 0; i < 5; i++) this.spawn({ x, y, vx: (r() - 0.5) * 90, vy: r() * 60, life: 0, max: 0.4, size: 1.4, color: '#d9d4f2', kind: 'spark', g: 120 });
          break;
        case 'lamp_lit':
          this.sunPulse = 0.8;
          for (let i = 0; i < 3; i++) this.spawn({ x, y, vx: 0, vy: 0, life: -i * 0.12, max: 0.9, size: 22 + i * 16, color: GOLD, kind: 'ring', g: 0 });
          for (let i = 0; i < 18; i++) {
            const a = r() * 6.28, sp = 50 + r() * 170;
            this.spawn({ x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: 0, max: 0.6 + r() * 0.5, size: 1.4 + r() * 1.6, color: r() < 0.6 ? GOLD : '#ffffff', kind: 'dot', g: 40 });
          }
          break;
        case 'hop':
          for (let i = 0; i < 5; i++) this.spawn({ x, y, vx: (r() - 0.5) * 120, vy: -r() * 50, life: 0, max: 0.35, size: 1.6, color: '#ffe2a0', kind: 'spark', g: 200 });
          break;
        case 'echo_done':
          this.sunPulse = 1;
          for (let i = 0; i < 4; i++) this.spawn({ x: engine.layout.sun.x, y: engine.layout.sun.y, vx: 0, vy: 0, life: -i * 0.15, max: 1.2, size: engine.layout.sun.r + 10 + i * 14, color: GOLD, kind: 'ring', g: 0 });
          break;
        case 'win':
          for (let i = 0; i < 26; i++) {
            const a = r() * 6.28, sp = 60 + r() * 200;
            this.spawn({ x, y: y - 40, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: 0, max: 0.8 + r() * 0.6, size: 1.5 + r() * 2, color: r() < 0.5 ? GOLD : '#ffffff', kind: 'dot', g: 0 });
          }
          break;
        case 'bridge_lock': {
          const br = engine.layout.bridge;
          if (br) for (const sx of [-1, 1]) this.spawn({ x: br.px + sx * br.half, y: br.py, vx: 0, vy: 0, life: 0, max: 0.6, size: 16, color: GOLD, kind: 'ring', g: 0 });
          break;
        }
        case 'gate_latch': case 'portal': case 'escape_latch':
          this.sunPulse = 1;
          break;
        case 'vanish':
          for (let i = 0; i < 30; i++) {
            const a = r() * 6.28, sp = 30 + r() * 160;
            this.spawn({ x, y: y - 6, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp * 0.5 - 40, life: 0, max: 1 + r() * 0.8, size: 1.4 + r() * 2, color: GOLD, kind: 'dot', g: -30 });
          }
          break;
      }
    }
  }

  private spawn(p: Particle): void {
    if (this.particles.length < 400) this.particles.push(p);
  }

  // ---------------------------------------------------------------- frame

  draw(v: View): void {
    if (v.seed !== this.seed) this.reseed(v.seed);
    const e = v.engine;
    if (e !== this.lastEngine) {
      this.lastEngine = e;
      this.particles = [];
      this.rewindGhosts = [];
      this.bellSwing = 0; this.bellVel = 0;
      this.lampGlow = e?.lampLit.map((lit) => (lit ? 1 : 0)) ?? [];
      if (e) this.pilot.reset(e.pilot.x, e.pilot.y);
    }
    const L = e?.layout ?? null;
    const dt = Math.max(0, v.dt);
    this.sunPulse = Math.max(0, this.sunPulse - dt * 1.4);
    const foldTarget = e && e.scene.goal.type === 'escape' ? (e.escapeLatched ? 1 : 0.35) : 0;
    this.fold += (foldTarget - this.fold) * Math.min(1, dt * 0.6);
    // Bell: a damped pendulum.
    this.bellVel += (-this.bellSwing * 38 - this.bellVel * 1.6) * dt;
    this.bellSwing += this.bellVel * dt;

    this.drawBack(v, L);
    this.drawFront(v, L);
    this.drawTop(v);
  }

  /**
   * Over a menu the hands are drawn above it, see-through so the buttons still read, and
   * every fingertip that can press gets a bright point whose ring fills as the press runs.
   */
  private drawTop(v: View): void {
    const c = this.u, k = this.k, m = v.menu;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(0, 0, this.top.width, this.top.height);
    if (!m) return;
    c.setTransform(k, 0, 0, k, 0, 0);
    if (m.above) for (const h of v.hands) this.hands.draw(c, h.lm, MENU_HAND, k, v.t);
    for (const p of m.tips) {
      c.save();
      c.shadowColor = 'rgba(255,214,140,0.9)';
      c.shadowBlur = 12 * k;
      c.fillStyle = '#fff3d6';
      c.beginPath(); c.arc(p.x, p.y, 7, 0, 6.2832); c.fill();
      c.shadowBlur = 0;
      c.lineWidth = 2;
      c.strokeStyle = 'rgba(4,3,15,0.85)';
      c.beginPath(); c.arc(p.x, p.y, 8, 0, 6.2832); c.stroke();
      c.lineWidth = 3.5;
      c.strokeStyle = 'rgba(246,199,104,0.3)';
      c.beginPath(); c.arc(p.x, p.y, 17, 0, 6.2832); c.stroke();
      if (p.k > 0) {
        c.strokeStyle = GOLD;
        c.beginPath(); c.arc(p.x, p.y, 17, -Math.PI / 2, -Math.PI / 2 + p.k * 6.2832); c.stroke();
      }
      c.restore();
    }
  }

  // ---------------------------------------------------------------- intro

  /** The opening cinematic. `it` is seconds since it began; see intro.ts for the timeline. */
  drawIntro(v: View, it: number): void {
    if (v.seed !== this.seed) this.reseed(v.seed);
    // So the first chamber starts the astronaut painter afresh.
    this.lastEngine = null;
    const S = INTRO.sun;
    if (it > INTRO.words && it < INTRO.words + 0.1) this.sunPulse = 1;
    this.sunPulse = Math.max(0, this.sunPulse - Math.max(0, v.dt) * 0.8);
    this.drawBack(v, null);
    const c = this.f, k = this.k, t = v.t, dt = Math.max(0, v.dt);
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(0, 0, this.fg.width, this.fg.height);
    c.setTransform(k, 0, 0, k, 0, 0);
    const ease = (u: number): number => { const q = clamp(u, 0, 1); return q * q * (3 - 2 * q); };

    // The signal: soft rings leaving the eclipsed star, the thing Pip has been following.
    if (it > 3.2 && it < 15) {
      c.save();
      for (let i = 0; i < 7; i++) {
        const age = it - 3.2 - i * 1.7;
        if (age < 0 || age > 3) continue;
        c.globalAlpha = 0.32 * (1 - age / 3);
        c.strokeStyle = GOLD;
        c.lineWidth = 2;
        c.beginPath(); c.arc(S.x, S.y, S.r + age * 230, 0, 6.2832); c.stroke();
      }
      c.restore();
    }

    // The star's law writes itself across the sky.
    if (it > INTRO.words) {
      const text = INTRO.wordsText;
      const n = Math.ceil(ease((it - INTRO.words) / 1.7) * text.length);
      c.save();
      c.font = '700 50px Cinzel, "Times New Roman", serif';
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.shadowColor = 'rgba(255,205,120,0.9)';
      c.shadowBlur = 22 * k;
      c.fillStyle = '#ffe7b0';
      c.globalAlpha = 1 - fadeOut(it);
      c.fillText(text.slice(0, n), W / 2, 150);
      c.restore();
    }

    // The capsule, then its pieces.
    if (it < INTRO.crash) this.drawCapsule(c, shipAt(it), it);
    else {
      const a = it - INTRO.crash, at = shipAt(INTRO.crash);
      if (a < 0.6) {
        c.save();
        c.globalAlpha = 1 - a / 0.6;
        c.fillStyle = '#fff1d0';
        c.shadowColor = '#ffd27a'; c.shadowBlur = 40 * k;
        c.beginPath(); c.arc(at.x, at.y, 30 + a * 160, 0, 6.2832); c.fill();
        c.restore();
      }
      if (a < 5) {
        c.save();
        c.globalAlpha = Math.max(0, 1 - a / 5);
        for (let i = 0; i < 9; i++) {
          const ang = i * 2.39 + 0.4, sp = 70 + (i % 4) * 38;
          const x = at.x + Math.cos(ang) * sp * a, y = at.y + Math.sin(ang) * sp * a * 0.8;
          c.save();
          c.translate(x, y);
          c.rotate(a * (1.5 + (i % 3)) * (i % 2 ? 1 : -1));
          c.fillStyle = i % 3 === 0 ? '#ff6f91' : '#d9d4ee';
          c.strokeStyle = '#0b0922';
          c.lineWidth = 1.4;
          const s = 5 + (i % 4) * 3;
          c.beginPath(); c.moveTo(-s, -s * 0.6); c.lineTo(s, -s * 0.2); c.lineTo(s * 0.3, s * 0.8); c.lineTo(-s * 0.7, s * 0.4); c.closePath();
          c.fill(); c.stroke();
          c.restore();
        }
        c.restore();
      }
      // Pip, tumbling, then steady.
      const p = pipAt(it);
      const fake = {
        x: p.x, y: p.y, vx: 0, vy: 0, mode: 'air', facing: 1, slot: -1, rel: 0.5, platformId: null, walking: false, floating: true,
        emote: it > INTRO.hands + 1.2 ? 'look' : 'none', emoteT: 60, modeT: 60, step: null, exit: 0,
      } as Pilot;
      c.save();
      // Larger than in play: this is her close-up.
      c.translate(p.x, p.y - 36); c.rotate(p.rot); c.scale(1.6, 1.6); c.translate(-p.x, -(p.y - 36));
      this.pilot.draw(c, fake, t, dt, { visorGlow: handsUp(it) * 0.7, visorFlash: 0, pointing: false, targetDir: 1, alpha: 1 });
      c.restore();
    }

    // Two giant hands rise to meet her.
    const h = handsUp(it);
    if (h > 0.01) {
      for (const [x, side] of [[500, -1], [1100, 1]] as const) {
        this.hands.draw(c, uprightHand(x, 1010 - 330 * h, side, 1.9), { ...HAND_STYLES.idle, alpha: 0.9 * h }, k, t);
      }
    }

    // Cinema bars, and the fades at both ends.
    const bars = 74 * ease(it / 1.4) * (1 - fadeOut(it));
    c.fillStyle = '#020109';
    c.fillRect(0, 0, W, bars);
    c.fillRect(0, H - bars, W, bars);
    const black = Math.max(1 - ease(it / 1.6), fadeOut(it));
    if (black > 0.001) { c.fillStyle = `rgba(2,1,9,${black})`; c.fillRect(0, 0, W, H); }
    this.drawTop(v);
  }

  /** A courier's capsule with Pip at its window. */
  private drawCapsule(c: CanvasRenderingContext2D, s: { x: number; y: number; rot: number }, it: number): void {
    c.save();
    c.translate(s.x, s.y);
    c.rotate(s.rot);
    c.scale(1.7, 1.7);
    // Engine glow.
    const flick = 0.75 + 0.25 * Math.sin(it * 23);
    const eg = c.createRadialGradient(-58, 4, 0, -58, 4, 40);
    eg.addColorStop(0, `rgba(255,170,90,${0.9 * flick})`);
    eg.addColorStop(1, 'rgba(255,120,60,0)');
    c.fillStyle = eg;
    c.beginPath(); c.arc(-58, 4, 40, 0, 6.2832); c.fill();
    c.strokeStyle = '#0b0922';
    c.lineWidth = 2.2;
    c.lineJoin = 'round';
    // Fin and antenna.
    c.fillStyle = '#ff6f91';
    c.beginPath(); c.moveTo(-30, -14); c.lineTo(-52, -34); c.lineTo(-44, -12); c.closePath(); c.fill(); c.stroke();
    c.beginPath(); c.moveTo(18, -22); c.lineTo(26, -40); c.stroke();
    c.fillStyle = '#ffd36a';
    c.beginPath(); c.arc(26, -42, 3.5, 0, 6.2832); c.fill();
    // Body.
    c.fillStyle = '#e4dff4';
    c.beginPath(); c.roundRect(-50, -22, 98, 46, 23); c.fill(); c.stroke();
    c.fillStyle = 'rgba(11,9,34,0.14)';
    c.beginPath(); c.roundRect(-50, 8, 98, 6, 3); c.fill();
    // Window, with a small helmet in it.
    c.fillStyle = '#16205a';
    c.beginPath(); c.arc(16, -2, 14, 0, 6.2832); c.fill(); c.stroke();
    c.fillStyle = '#f4f1ea';
    c.beginPath(); c.arc(16 + Math.sin(it * 0.7) * 2, 2, 8, 0, 6.2832); c.fill();
    c.fillStyle = '#1b2a66';
    c.beginPath(); c.ellipse(19 + Math.sin(it * 0.7) * 2, 1.5, 4.5, 4, 0, 0, 6.2832); c.fill();
    c.strokeStyle = 'rgba(255,255,255,0.6)'; c.lineWidth = 1.5;
    c.beginPath(); c.arc(14, -5, 8, Math.PI * 1.1, Math.PI * 1.5); c.stroke();
    c.restore();
  }

  // ------------------------------------------------------------ background

  private drawBack(v: View, L: LayoutDef | null): void {
    const c = this.b, k = this.k, t = v.t;
    c.setTransform(k, 0, 0, k, 0, 0);
    // Each region has its own sky.
    const sky = v.region?.sky ?? ['#06051a', '#110e3b', '#1e1553'];
    const haze = v.region?.haze ?? ['rgba(92,52,160,0.20)', 'rgba(40,62,150,0.16)'];
    const g = c.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, sky[0]);
    g.addColorStop(0.5, sky[1]);
    g.addColorStop(1, sky[2]);
    c.fillStyle = g;
    c.fillRect(0, 0, W, H);

    const sun = L?.sun ?? { x: 1180, y: 300, r: 120 };
    // Nebula haze.
    for (const [nx, ny, nr, col] of [[sun.x - 260, sun.y + 180, 620, haze[0]], [W - sun.x + 60, 660, 560, haze[1]]] as const) {
      const ng = c.createRadialGradient(nx, ny, 0, nx, ny, nr);
      ng.addColorStop(0, col);
      ng.addColorStop(1, 'rgba(0,0,0,0)');
      c.fillStyle = ng;
      c.fillRect(0, 0, W, H);
    }

    // Stars, slow and sparse. In the ending they wind inward toward the sun.
    const fold = this.fold, drift = v.reducedMotion ? 0 : t * 2.2;
    for (const s of this.stars) {
      let x = (((s.x - drift * s.depth) % W) + W) % W, y = s.y;
      if (fold > 0.001) {
        const dx = x - sun.x, dy = y - sun.y;
        const d = Math.hypot(dx, dy), a = Math.atan2(dy, dx) + fold * (1.4 + 180 / (d + 120)) + t * 0.05 * fold;
        const dd = d * (1 - fold * 0.62);
        x = sun.x + Math.cos(a) * dd; y = sun.y + Math.sin(a) * dd;
      }
      const tw = v.reducedMotion ? 1 : 0.72 + 0.28 * Math.sin(t * s.tw + s.ph);
      c.globalAlpha = s.a * tw;
      c.fillStyle = s.warm ? '#ffe2b0' : '#ffffff';
      c.beginPath();
      c.arc(x, y, s.r, 0, 6.2832);
      c.fill();
    }
    c.globalAlpha = 1;

    if (v.region && v.region.life !== 'none' && L) this.drawLife(c, v.region.life, t, v.reducedMotion);
    this.drawSun(c, sun, t, v);
    if (!L) return;
    const e = v.engine!;

    // The line above which a palm cannot hold.
    // (A place where no palm can hold has no such line.)
    if (L.liftTop < H) {
      const near = e.palms.some((p) => p && Math.abs(p.cy - L.liftTop) < 90);
      c.fillStyle = `rgba(190,196,255,${near ? 0.34 : 0.13})`;
      for (let x = 14; x < W; x += 26) { c.beginPath(); c.arc(x, L.liftTop - 4 + Math.sin(x * 0.02 + t * 0.4) * 1.5, 1.1, 0, 6.2832); c.fill(); }
    }

    if (L.debris) this.drawDebris(c, L, t, v);
    if (L.beam) this.drawBeam(c, L, t);
    if (L.paths) this.drawPaths(c, L, e, t, v);
    // Stones in the dark are drawn with their rings.
    for (const p of L.platforms) if (!p.dark) this.drawLedge(c, p, L);
    if (L.lamps) this.drawLamps(c, L, e, t, v);
    if (L.drums) this.drawDrums(c, L, e, t, v);
    if (L.base === 'arch' || L.base === 'bell') this.drawArch(c, L.platforms[0]);
    if (L.bridge && e.bridge) this.drawBridge(c, L, e, t);
    if (L.gate && e.gate) this.drawGate(c, L, e, t, v);
    this.drawGoal(c, L, e, t);
  }

  /** Life far behind the world: it makes each region a place, and asks nothing of the player. */
  private drawLife(c: CanvasRenderingContext2D, life: Region['life'], t: number, still: boolean): void {
    const tt = still ? 0 : t;
    c.save();
    if (life === 'whale') {
      // A star whale, very far away, crossing the sky once a minute or so.
      const span = W + 900;
      const x = ((tt * 14 + 300) % span) - 450, y = 250 + Math.sin(tt * 0.18) * 24;
      const flap = Math.sin(tt * 0.9) * 0.18;
      c.translate(x, y);
      c.globalAlpha = 0.16;
      c.fillStyle = '#9fa8ff';
      c.beginPath();
      c.moveTo(-190, 0);
      c.bezierCurveTo(-150, -58, 60, -70, 170, -12);
      c.bezierCurveTo(200, 4, 196, 18, 170, 24);
      c.bezierCurveTo(60, 58, -120, 44, -190, 0);
      c.fill();
      // Tail.
      c.beginPath();
      c.moveTo(-180, 0);
      c.quadraticCurveTo(-250, -30 + flap * 80, -290, -60 + flap * 120);
      c.quadraticCurveTo(-262, -6, -300, 40 + flap * 60);
      c.quadraticCurveTo(-240, 22, -180, 6);
      c.fill();
      // Fin and a line of lights along its belly.
      c.beginPath(); c.moveTo(20, 30); c.quadraticCurveTo(-10, 80 + flap * 40, -50, 78); c.quadraticCurveTo(-20, 50, -10, 32); c.fill();
      c.globalAlpha = 0.45;
      c.fillStyle = '#fff1cf';
      for (let i = 0; i < 9; i++) { c.beginPath(); c.arc(-140 + i * 34, 30 - Math.sin(i * 0.5) * 6, 1.6, 0, 6.2832); c.fill(); }
      c.beginPath(); c.arc(132, -6, 2.4, 0, 6.2832); c.fill();
    } else if (life === 'jelly') {
      // Jellyfish of light drifting up through the garden.
      for (let i = 0; i < 6; i++) {
        const sx = 120 + i * 260 + Math.sin(i * 7.1) * 60;
        const y = H + 120 - (((tt * (9 + i * 2) + i * 230) % (H + 280)));
        const x = sx + Math.sin(tt * 0.4 + i) * 22;
        const pulse = 0.85 + 0.15 * Math.sin(tt * 1.8 + i);
        const col = i % 2 ? '150,230,240' : '235,160,220';
        c.globalAlpha = 0.22;
        c.fillStyle = `rgb(${col})`;
        c.beginPath(); c.ellipse(x, y, 26 * pulse, 18, 0, Math.PI, 0); c.closePath(); c.fill();
        c.strokeStyle = `rgba(${col},0.5)`;
        c.lineWidth = 1.4;
        for (let k = -2; k <= 2; k++) {
          c.beginPath();
          c.moveTo(x + k * 9, y);
          for (let j = 1; j <= 6; j++) c.lineTo(x + k * 9 + Math.sin(tt * 2 + j * 0.8 + k) * 5, y + j * 10);
          c.stroke();
        }
      }
    } else if (life === 'embers') {
      // Warm sparks rising from the works below.
      for (let i = 0; i < 34; i++) {
        const x = (i * 197.3 + Math.sin(tt * 0.5 + i) * 30) % W;
        const y = H - (((tt * (16 + (i % 7) * 4) + i * 91) % (H + 40)));
        c.globalAlpha = 0.25 + 0.25 * Math.sin(tt * 3 + i);
        c.fillStyle = i % 3 ? '#ffb877' : '#ffe2b0';
        c.beginPath(); c.arc(x, y, 1.2 + (i % 3) * 0.5, 0, 6.2832); c.fill();
      }
    } else if (life === 'aurora') {
      // Ribbons of light along the top of the sky.
      for (let b = 0; b < 3; b++) {
        const base = 90 + b * 55;
        const gr = c.createLinearGradient(0, base - 60, 0, base + 90);
        const col = b === 1 ? '120,140,255' : '80,230,200';
        gr.addColorStop(0, `rgba(${col},0)`);
        gr.addColorStop(0.5, `rgba(${col},0.11)`);
        gr.addColorStop(1, `rgba(${col},0)`);
        c.fillStyle = gr;
        c.globalAlpha = 1;
        c.beginPath();
        for (let x = 0; x <= W; x += 40) {
          const y = base + Math.sin(x * 0.004 + tt * 0.25 + b * 2) * 34 + Math.sin(x * 0.011 - tt * 0.4) * 12;
          if (x === 0) c.moveTo(x, y - 50); else c.lineTo(x, y - 50);
        }
        for (let x = W; x >= 0; x -= 40) {
          const y = base + Math.sin(x * 0.004 + tt * 0.25 + b * 2) * 34 + Math.sin(x * 0.011 - tt * 0.4) * 12;
          c.lineTo(x, y + 60);
        }
        c.closePath();
        c.fill();
      }
    }
    c.restore();
  }

  private drawSun(c: CanvasRenderingContext2D, sun: { x: number; y: number; r: number; bright?: boolean }, t: number, v: View): void {
    const pulse = this.sunPulse, r = sun.r * (1 + this.fold * 0.25);
    const glowR = r * (sun.bright ? 3.3 : 3.1) * (1 + pulse * 0.1);
    const g = c.createRadialGradient(sun.x, sun.y, r * 0.9, sun.x, sun.y, glowR);
    const a0 = (sun.bright ? 0.5 : 0.4) + pulse * 0.16;
    g.addColorStop(0, `rgba(255,205,120,${a0})`);
    g.addColorStop(0.25, `rgba(246,160,80,${a0 * 0.35})`);
    g.addColorStop(1, 'rgba(246,160,80,0)');
    c.fillStyle = g;
    c.beginPath(); c.arc(sun.x, sun.y, glowR, 0, 6.2832); c.fill();
    // Thin rays.
    c.save();
    c.translate(sun.x, sun.y);
    c.rotate(v.reducedMotion ? 0 : t * 0.02);
    c.strokeStyle = 'rgba(255,214,150,0.32)';
    c.lineWidth = 1.3;
    for (let i = 0; i < 28; i++) {
      const a = (i / 28) * 6.2832, len = r * (0.25 + 0.55 * Math.abs(Math.sin(i * 12.9898 + (v.reducedMotion ? 0 : t * 0.35))));
      c.beginPath();
      c.moveTo(Math.cos(a) * r * 1.04, Math.sin(a) * r * 1.04);
      c.lineTo(Math.cos(a) * (r * 1.04 + len), Math.sin(a) * (r * 1.04 + len));
      c.stroke();
    }
    c.restore();
    // Corona ring and the black disc.
    c.strokeStyle = `rgba(255,226,170,${0.85 + pulse * 0.15})`;
    c.lineWidth = 3;
    c.beginPath(); c.arc(sun.x, sun.y, r + 1.5, 0, 6.2832); c.stroke();
    c.fillStyle = '#04030f';
    c.beginPath(); c.arc(sun.x, sun.y, r, 0, 6.2832); c.fill();
    // Diamond-ring glint.
    const ga = -0.9;
    const gx = sun.x + Math.cos(ga) * (r + 1), gy = sun.y + Math.sin(ga) * (r + 1);
    const gr = 22 + pulse * 8;
    const gg = c.createRadialGradient(gx, gy, 0, gx, gy, gr);
    gg.addColorStop(0, 'rgba(255,250,235,0.95)');
    gg.addColorStop(0.3, 'rgba(255,220,150,0.4)');
    gg.addColorStop(1, 'rgba(255,220,150,0)');
    c.fillStyle = gg;
    c.beginPath(); c.arc(gx, gy, gr, 0, 6.2832); c.fill();
  }

  private stone(c: CanvasRenderingContext2D, y0: number, y1: number): CanvasGradient {
    const g = c.createLinearGradient(0, y0, 0, y1);
    g.addColorStop(0, '#2a2262');
    g.addColorStop(0.25, '#17123f');
    g.addColorStop(1, '#090720');
    return g;
  }

  /**
   * The lantern's stones and rings. An unlit stone is a faint shape in the dark;
   * a star set in its ring pours warm light down on it and it becomes a ledge
   * like any other. A thread of dots ties each ring to its stone.
   */
  private drawLamps(c: CanvasRenderingContext2D, L: LayoutDef, e: Engine, t: number, v: View): void {
    const lamps = L.lamps!, dt = Math.max(0, v.dt);
    const tw = v.reducedMotion ? 0.5 : 0.5 + 0.5 * Math.sin(t * 2.2);
    lamps.forEach((l, k) => {
      const g = (this.lampGlow[k] = clamp((this.lampGlow[k] ?? 0) + (e.lampLit[k] ? dt * 1.4 : -dt * 3), 0, 1));
      const plat = L.platforms.find((q) => q.id === l.stone);
      c.save();
      // The pool of light, from the ring down over the stone.
      if (g > 0.01 && plat) {
        const cx = l.x, cy = (l.y + plat.y) / 2 + 20, rad = 250;
        const pool = c.createRadialGradient(cx, cy, 0, cx, cy, rad);
        pool.addColorStop(0, `rgba(255,214,140,${0.2 * g})`);
        pool.addColorStop(0.55, `rgba(255,190,120,${0.07 * g})`);
        pool.addColorStop(1, 'rgba(255,190,120,0)');
        c.globalCompositeOperation = 'lighter';
        c.fillStyle = pool;
        c.beginPath(); c.arc(cx, cy, rad, 0, 6.2832); c.fill();
        c.globalCompositeOperation = 'source-over';
      }
      // The stone: dark until lit, then a ledge like any other.
      if (plat) {
        if (g < 1) {
          c.globalAlpha = 1 - g;
          this.drawLedge(c, plat, L, false);
        }
        if (g > 0) {
          c.globalAlpha = g;
          this.drawLedge(c, plat, L);
        }
        c.globalAlpha = 1;
        // A thread of dots from the ring to its stone.
        c.fillStyle = g > 0.5 ? `rgba(246,199,104,${0.35 * g})` : `rgba(190,180,255,${0.18 + 0.1 * tw})`;
        const sx = clamp(l.x, plat.x0 + 20, plat.x1 - 20);
        for (let i = 1; i < 6; i++) {
          const u = i / 6;
          c.beginPath(); c.arc(l.x + (sx - l.x) * u, l.y + 30 + (plat.y - 8 - l.y - 30) * u, 1.5, 0, 6.2832); c.fill();
        }
      }
      // The ring: dashed and waiting, or holding its star.
      c.lineWidth = 2.2;
      if (g < 1) {
        c.globalAlpha = 1 - g;
        c.strokeStyle = `rgba(214,206,255,${0.4 + 0.25 * tw})`;
        c.setLineDash([5, 7]);
        c.lineDashOffset = v.reducedMotion ? 0 : -t * 14;
        c.beginPath(); c.arc(l.x, l.y, 26, 0, 6.2832); c.stroke();
        c.setLineDash([]);
        c.globalAlpha = 1;
      }
      if (g > 0) {
        c.globalAlpha = g;
        c.strokeStyle = GOLD;
        c.beginPath(); c.arc(l.x, l.y, 26, 0, 6.2832); c.stroke();
        this.drawSparkle(c, l.x, l.y, 11 + tw * 2, 1, t + k);
        c.globalAlpha = 1;
      }
      c.restore();
    });
  }

  /** A four-pointed star of light with a soft halo. */
  private drawSparkle(c: CanvasRenderingContext2D, x: number, y: number, r: number, a: number, t: number): void {
    c.save();
    c.globalAlpha *= a;
    const halo = c.createRadialGradient(x, y, 0, x, y, r * 3.2);
    halo.addColorStop(0, 'rgba(255,236,190,0.75)');
    halo.addColorStop(0.35, 'rgba(255,214,140,0.25)');
    halo.addColorStop(1, 'rgba(255,214,140,0)');
    c.fillStyle = halo;
    c.beginPath(); c.arc(x, y, r * 3.2, 0, 6.2832); c.fill();
    c.translate(x, y);
    c.rotate(Math.sin(t * 0.7) * 0.2);
    c.fillStyle = '#fff6dc';
    c.beginPath();
    for (let i = 0; i < 8; i++) {
      const rr = i % 2 === 0 ? r : r * 0.28;
      const ang = (i / 8) * 6.2832 - Math.PI / 2;
      if (i) c.lineTo(Math.cos(ang) * rr, Math.sin(ang) * rr); else c.moveTo(Math.cos(ang) * rr, Math.sin(ang) * rr);
    }
    c.closePath();
    c.fill();
    c.restore();
  }

  /** Stars falling through the dark, and the one a pinch holds, with the light it carries. */
  private drawStars(c: CanvasRenderingContext2D, e: Engine, t: number, still: boolean): void {
    const y0 = e.layout.shower?.y0 ?? 0;
    for (const st of e.stars) {
      if (st.lamp >= 0) continue;
      if (st.held >= 0) {
        c.save();
        c.globalCompositeOperation = 'lighter';
        const lg = c.createRadialGradient(st.x, st.y, 0, st.x, st.y, 130);
        lg.addColorStop(0, 'rgba(255,214,140,0.22)');
        lg.addColorStop(1, 'rgba(255,214,140,0)');
        c.fillStyle = lg;
        c.beginPath(); c.arc(st.x, st.y, 130, 0, 6.2832); c.fill();
        c.restore();
        this.drawSparkle(c, st.x, st.y, 13 + (still ? 0 : Math.sin(t * 9) * 1.4), 1, t + st.ph);
        continue;
      }
      // Fade in below the law, and flicker while it cannot be caught.
      const a = clamp((st.y - y0) / 60, 0, 1) * (st.slip > 0 ? 0.45 + 0.25 * Math.sin(t * 30) : 1);
      if (a <= 0.01) continue;
      c.save();
      c.globalAlpha = a * 0.35;
      c.strokeStyle = '#ffe9b8';
      c.lineWidth = 2;
      c.lineCap = 'round';
      c.beginPath(); c.moveTo(st.x, st.y - 8); c.lineTo(st.x, st.y - 34); c.stroke();
      c.restore();
      this.drawSparkle(c, st.x, st.y, 8 + (still ? 0 : Math.sin(t * 3 + st.ph) * 0.9), a, t + st.ph);
    }
  }

  private drawLedge(c: CanvasRenderingContext2D, p: Platform, L: LayoutDef, lit = true): void {
    const r = rng(hashString(p.id + L.id));
    const x0 = p.x0 <= 0 ? -40 : p.x0, x1 = p.x1 >= W ? W + 40 : p.x1;
    const w = x1 - x0, depth = clamp(w * 0.28, 46, 120);
    c.beginPath();
    c.moveTo(x0, p.y);
    c.lineTo(x1, p.y);
    const n = 7;
    for (let i = 0; i <= n; i++) {
      const u = i / n;
      const edge = Math.sin(u * Math.PI);
      c.lineTo(x1 - u * w, p.y + 10 + edge * depth * (0.55 + r() * 0.45));
    }
    c.closePath();
    if (!lit) {
      // A stone nobody can see yet: barely there, with a cold dashed edge.
      c.fillStyle = 'rgba(10,8,30,0.85)';
      c.fill();
      c.save();
      c.strokeStyle = 'rgba(170,160,240,0.3)';
      c.lineWidth = 1.6;
      c.setLineDash([6, 8]);
      c.stroke();
      c.restore();
      return;
    }
    c.fillStyle = this.stone(c, p.y, p.y + depth);
    c.fill();
    // Thin warm light along the top.
    c.strokeStyle = 'rgba(246,199,104,0.8)';
    c.lineWidth = 2.2;
    c.beginPath(); c.moveTo(x0, p.y); c.lineTo(x1, p.y); c.stroke();
    c.strokeStyle = 'rgba(246,199,104,0.18)';
    c.lineWidth = 7;
    c.beginPath(); c.moveTo(x0, p.y + 2); c.lineTo(x1, p.y + 2); c.stroke();
  }

  /** A broken arch rising from the closed end of the first ledge. */
  private drawArch(c: CanvasRenderingContext2D, p: Platform): void {
    const d = outward(p);
    const baseX = edgeX(p) - d * (p.x1 - p.x0 - 46);
    c.save();
    c.lineCap = 'butt';
    c.lineJoin = 'round';
    const path = (): void => {
      c.beginPath();
      c.moveTo(baseX, p.y);
      c.lineTo(baseX, p.y - 150);
      c.bezierCurveTo(baseX, p.y - 270, baseX + d * 70, p.y - 330, baseX + d * 168, p.y - 322);
    };
    path(); c.strokeStyle = '#0a0822'; c.lineWidth = 50; c.stroke();
    path(); c.strokeStyle = '#1b1548'; c.lineWidth = 44; c.stroke();
    // Lit inner edge.
    c.beginPath();
    c.moveTo(baseX + d * 22, p.y);
    c.lineTo(baseX + d * 22, p.y - 150);
    c.bezierCurveTo(baseX + d * 22, p.y - 252, baseX + d * 82, p.y - 304, baseX + d * 166, p.y - 300);
    c.strokeStyle = 'rgba(246,199,104,0.65)'; c.lineWidth = 2; c.stroke();
    // Block joints.
    c.strokeStyle = 'rgba(8,6,28,0.9)'; c.lineWidth = 2;
    for (const yy of [40, 86, 132]) { c.beginPath(); c.moveTo(baseX - 22, p.y - yy); c.lineTo(baseX + 22, p.y - yy); c.stroke(); }
    // Rubble from the missing half.
    c.fillStyle = '#1b1548';
    for (const [rx, ry, rs, ra] of [[196, -300, 15, 0.4], [226, -268, 10, 1.1], [246, -306, 7, 0.2], [212, -236, 6, 2]] as const) {
      c.save(); c.translate(baseX + d * rx, p.y + ry); c.rotate(ra * d);
      c.beginPath(); c.roundRect(-rs, -rs * 0.7, rs * 2, rs * 1.4, 3); c.fill();
      c.strokeStyle = 'rgba(246,199,104,0.4)'; c.lineWidth = 1.2; c.stroke();
      c.restore();
    }
    c.restore();
  }

  private drawDebris(c: CanvasRenderingContext2D, L: LayoutDef, t: number, v: View): void {
    const tide = Math.sign(L.tideX);
    for (const rk of this.rocks) {
      const y = ((((rk.y - t * rk.speed) % (H + 120)) + (H + 120)) % (H + 120)) - 60;
      const x = (((rk.x + t * rk.speed * 0.42 * tide) % (W + 120)) + (W + 120)) % (W + 120) - 60;
      c.save();
      c.translate(x, y);
      c.rotate(rk.rot + (v.reducedMotion ? 0 : t * rk.vr));
      c.beginPath();
      rk.shape.forEach((m, i) => {
        const a = (i / rk.shape.length) * 6.2832;
        const px = Math.cos(a) * rk.size * m, py = Math.sin(a) * rk.size * m;
        if (i) c.lineTo(px, py); else c.moveTo(px, py);
      });
      c.closePath();
      c.fillStyle = '#1a1546';
      c.fill();
      c.strokeStyle = 'rgba(246,199,104,0.42)';
      c.lineWidth = 1.2;
      c.stroke();
      c.restore();
    }
  }

  private drawBeam(c: CanvasRenderingContext2D, L: LayoutDef, t: number): void {
    const b = L.beam!;
    const w = b.x1 - b.x0;
    c.save();
    c.globalCompositeOperation = 'lighter';
    // One shape: it leaves the star narrow, widens to the gap, then falls straight down.
    const top = L.sun.y + L.sun.r * 0.99, knee = Math.min(H, top + 290);
    const shape = (inset: number): void => {
      c.beginPath();
      c.moveTo(L.sun.x - 46 + inset * 0.16, top);
      c.lineTo(L.sun.x + 46 - inset * 0.16, top);
      c.lineTo(b.x1 - inset, knee);
      c.lineTo(b.x1 - inset, H);
      c.lineTo(b.x0 + inset, H);
      c.lineTo(b.x0 + inset, knee);
      c.closePath();
    };
    for (const [inset, alpha] of [[0, 0.07], [w * 0.1, 0.06], [w * 0.22, 0.05], [w * 0.34, 0.04]] as const) {
      const g = c.createLinearGradient(0, top, 0, H);
      g.addColorStop(0, `rgba(255,226,170,${alpha * 2.2})`);
      g.addColorStop(0.5, `rgba(255,232,190,${alpha})`);
      g.addColorStop(1, `rgba(255,232,190,${alpha * 0.55})`);
      c.fillStyle = g;
      shape(inset);
      c.fill();
    }
    // Dust in the light.
    for (let i = 0; i < 30; i++) {
      const x = b.x0 + 20 + ((((i * 97.3 + t * 6) % (w - 40)) + (w - 40)) % (w - 40));
      const y = knee - 60 + ((i * 211.7 + t * (10 + (i % 5) * 4)) % (H - knee + 60));
      c.fillStyle = `rgba(255,240,210,${0.2 + 0.2 * Math.sin(t + i)})`;
      c.beginPath(); c.arc(x, y, 1.3, 0, 6.2832); c.fill();
    }
    c.restore();
  }

  /** Drums of starlight, their rings of sound, the star's call, and how much of its pattern has been played back. */
  private drawDrums(c: CanvasRenderingContext2D, L: LayoutDef, e: Engine, t: number, v: View): void {
    const drums = L.drums!;
    const dt = Math.max(0, v.dt);
    c.save();
    // The star calls a drum: a thread of light from the sun to it.
    if (this.callAt && this.callAt.a > 0.02) {
      const d = drums[this.callAt.k];
      if (d) {
        c.globalAlpha = this.callAt.a * 0.7;
        c.strokeStyle = GOLD;
        c.lineWidth = 2.5;
        c.setLineDash([4, 10]);
        c.lineDashOffset = v.reducedMotion ? 0 : -t * 60;
        c.beginPath(); c.moveTo(L.sun.x, L.sun.y + L.sun.r); c.lineTo(d.x, d.y - d.r * 0.4); c.stroke();
        c.setLineDash([]);
      }
      this.callAt.a = Math.max(0, this.callAt.a - dt * 1.6);
    }
    drums.forEach((d, k) => {
      const f = (this.drumFlash[k] = Math.max(0, (this.drumFlash[k] ?? 0) - dt * 2.2));
      const rx = d.r, ry = d.r * 0.42;
      // Body: a short drum shell hanging in space, with a glow beneath.
      const glow = c.createRadialGradient(d.x, d.y + 10, 4, d.x, d.y + 10, d.r * 2.2);
      glow.addColorStop(0, `rgba(255,214,140,${0.14 + f * 0.3})`);
      glow.addColorStop(1, 'rgba(255,214,140,0)');
      c.globalAlpha = 1;
      c.fillStyle = glow;
      c.beginPath(); c.arc(d.x, d.y + 10, d.r * 2.2, 0, 6.2832); c.fill();
      c.fillStyle = this.stone(c, d.y, d.y + 46);
      c.beginPath();
      c.moveTo(d.x - rx, d.y);
      c.lineTo(d.x - rx * 0.78, d.y + 44);
      c.ellipse(d.x, d.y + 44, rx * 0.78, ry * 0.7, 0, Math.PI, 0, true);
      c.lineTo(d.x + rx, d.y);
      c.closePath();
      c.fill();
      c.strokeStyle = 'rgba(246,199,104,0.5)';
      c.lineWidth = 1.4;
      for (const yy of [14, 30]) { c.beginPath(); c.ellipse(d.x, d.y + yy, rx * (1 - yy / 200), ry * 0.8, 0, 0, Math.PI); c.stroke(); }
      // The skin: starlight, brightest the moment it is struck.
      const skin = c.createRadialGradient(d.x, d.y, 2, d.x, d.y, rx);
      skin.addColorStop(0, `rgba(255,240,205,${0.55 + f * 0.45})`);
      skin.addColorStop(1, `rgba(190,170,255,${0.25 + f * 0.3})`);
      c.fillStyle = skin;
      c.beginPath(); c.ellipse(d.x, d.y, rx, ry * (1 - f * 0.25), 0, 0, 6.2832); c.fill();
      c.strokeStyle = GOLD;
      c.lineWidth = 2.6;
      c.beginPath(); c.ellipse(d.x, d.y, rx, ry, 0, 0, 6.2832); c.stroke();
    });
    // Rings of sound: gold while they can move her, pale while they cannot.
    for (const w of e.waves) {
      const d = drums[w.drum];
      const u = clamp((w.r - d.r) / (PHYS.waveReach - d.r), 0, 1.3);
      const a = Math.max(0, 1 - u * 0.85);
      const col = e.flags.soundMoves ? GOLD : '#b8bdf5';
      c.strokeStyle = col;
      // A soft halo and a crisp edge, with a fainter echo just behind it.
      c.globalAlpha = a * 0.28;
      c.lineWidth = 14 * (1 - u * 0.5);
      c.beginPath(); c.arc(d.x, d.y, w.r, 0, 6.2832); c.stroke();
      c.globalAlpha = a * 0.95;
      c.lineWidth = 3.4 * (1 - u * 0.5) + 0.8;
      c.beginPath(); c.arc(d.x, d.y, w.r, 0, 6.2832); c.stroke();
      if (w.r - 26 > d.r) {
        c.globalAlpha = a * 0.4;
        c.lineWidth = 1.6;
        c.beginPath(); c.arc(d.x, d.y, w.r - 26, 0, 6.2832); c.stroke();
      }
    }
    // The star's pattern, above the gate: one mark per beat, lit as it is played back.
    const ec = L.echo, s = e.echo, g = L.gate;
    if (ec && s && g && s.phase !== 'idle') {
      const crown = L.platforms.find((q) => q.id === ec.platformId)!;
      const n = ec.pattern.length, y = crown.y - 128;
      for (let i = 0; i < n; i++) {
        const x = g.x + (i - (n - 1) / 2) * 30;
        const done = s.phase === 'done' || i < s.got;
        const calling = s.phase === 'call' && s.t >= 0 && Math.floor(s.t / PHYS.beat) === i;
        c.globalAlpha = done || calling ? 1 : 0.5;
        c.fillStyle = done ? GOLD : calling ? '#ffe9b8' : 'rgba(10,8,34,0.9)';
        c.strokeStyle = GOLD;
        c.lineWidth = 1.6;
        c.beginPath(); c.arc(x, y, done || calling ? 8 : 6, 0, 6.2832); c.fill(); c.stroke();
      }
    }
    c.restore();
  }

  /** Paths of stars between the islands. The one the law names is gold and walkable; starlight breaks a path where it crosses. */
  private drawPaths(c: CanvasRenderingContext2D, L: LayoutDef, e: Engine, t: number, v: View): void {
    c.save();
    for (const q of L.paths!) {
      const g = e.pathGlow[q.id] ?? 0;
      const n = 30;
      const pts = Array.from({ length: n + 1 }, (_, i) => pathPoint(q, i / n));
      // The walkway itself, while the law holds it.
      if (g > 0.02) {
        c.globalAlpha = g * 0.9;
        c.strokeStyle = GOLD;
        c.lineWidth = 3;
        c.lineCap = 'round';
        c.shadowColor = 'rgba(255,214,140,0.9)';
        c.shadowBlur = 12 * this.k * g;
        let on = false;
        c.beginPath();
        for (const p of pts) {
          if (inBeam(L, p)) { on = false; continue; }
          if (on) c.lineTo(p.x, p.y); else c.moveTo(p.x, p.y);
          on = true;
        }
        c.stroke();
        c.shadowBlur = 0;
      }
      // A faint thread so every route reads as a route, even when the law names another.
      c.globalAlpha = 0.16 * (1 - g);
      c.strokeStyle = '#c8ccff';
      c.lineWidth = 1.2;
      c.setLineDash([2, 7]);
      c.beginPath();
      pts.forEach((p, i) => (i ? c.lineTo(p.x, p.y) : c.moveTo(p.x, p.y)));
      c.stroke();
      c.setLineDash([]);
      // Its stars: faint when the law names another path, scattered where starlight eats it.
      pts.forEach((p, i) => {
        const tw = v.reducedMotion ? 0.8 : 0.6 + 0.4 * Math.sin(t * 2.1 + i * 1.7);
        const lost = inBeam(L, p);
        if (lost && i % 2) return;
        const jx = lost && !v.reducedMotion ? Math.sin(t * 3 + i) * 4 : 0, jy = lost && !v.reducedMotion ? Math.cos(t * 2.4 + i * 2) * 5 : 0;
        const lit = lost ? 0 : g;
        c.globalAlpha = lost ? 0.25 * tw : 0.3 + 0.55 * tw * (0.45 + 0.55 * lit);
        c.fillStyle = lit > 0.5 ? '#ffe9b8' : '#c8ccff';
        c.beginPath(); c.arc(p.x + jx, p.y + jy, 1.9 + lit * 1.3, 0, 6.2832); c.fill();
      });
      // Its number, near both ends.
      for (const u of [0.13, 0.87]) {
        const p = pathPoint(q, u);
        const bx = p.x, by = p.y - 30;
        c.globalAlpha = 0.55 + 0.45 * g;
        c.fillStyle = '#0b0926';
        c.beginPath(); c.arc(bx, by, 15, 0, 6.2832); c.fill();
        c.strokeStyle = g > 0.5 ? GOLD : 'rgba(200,204,255,0.7)';
        c.lineWidth = 1.6;
        c.stroke();
        c.fillStyle = g > 0.5 ? '#ffe9b8' : '#d6d8ff';
        c.font = '700 17px Cinzel, "Times New Roman", serif';
        c.textAlign = 'center';
        c.textBaseline = 'middle';
        c.fillText(String(q.n), bx, by + 1);
      }
    }
    c.restore();
  }

  private drawBridge(c: CanvasRenderingContext2D, L: LayoutDef, e: Engine, t: number): void {
    const b = L.bridge!, s = e.bridge!;
    c.save();
    c.translate(b.px, b.py);
    // A clock face around the pivot: the two level positions are the bright marks.
    const dial = b.half * 0.56;
    c.strokeStyle = 'rgba(200,196,240,0.22)';
    c.lineWidth = 1.2;
    c.beginPath(); c.arc(0, 0, dial, 0, 6.2832); c.stroke();
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * 6.2832, level = i === 0 || i === 6;
      c.strokeStyle = level ? 'rgba(246,199,104,0.95)' : 'rgba(210,206,245,0.5)';
      c.lineWidth = level ? 3.4 : 1.6;
      const r0 = dial - (level ? 16 : 8), r1 = dial + (level ? 16 : 8);
      c.beginPath(); c.moveTo(Math.cos(a) * r0, Math.sin(a) * r0); c.lineTo(Math.cos(a) * r1, Math.sin(a) * r1); c.stroke();
    }
    c.rotate(s.theta);
    const lit = s.level ? 1 : s.moving ? 0.55 : 0.3;
    c.fillStyle = '#0a0822';
    c.beginPath(); c.roundRect(-b.half - 2, -3, b.half * 2 + 4, 20, 6); c.fill();
    c.fillStyle = this.stone(c, 0, 18);
    c.beginPath(); c.roundRect(-b.half, 0, b.half * 2, 15, 5); c.fill();
    c.strokeStyle = `rgba(246,199,104,${0.35 + lit * 0.65})`;
    c.lineWidth = 2.4;
    c.beginPath(); c.moveTo(-b.half + 4, 0); c.lineTo(b.half - 4, 0); c.stroke();
    if (s.level) { c.shadowColor = GOLD; c.shadowBlur = 18 * this.k; c.stroke(); c.shadowBlur = 0; }
    c.rotate(-s.theta);
    // Pivot.
    c.fillStyle = '#1b1548';
    c.beginPath(); c.arc(0, 7, 15, 0, 6.2832); c.fill();
    c.strokeStyle = 'rgba(246,199,104,0.8)'; c.lineWidth = 2;
    c.beginPath(); c.arc(0, 7, 15, 0, 6.2832); c.stroke();
    c.fillStyle = GOLD;
    c.beginPath(); c.arc(0, 7, 3.2 + (s.moving ? Math.sin(t * 9) * 1 : 0), 0, 6.2832); c.fill();
    c.restore();
  }

  private drawGate(c: CanvasRenderingContext2D, L: LayoutDef, e: Engine, t: number, v: View): void {
    const g = L.gate!, s = e.gate!;
    const walk = L.platforms.find((p) => p.x0 < g.x && p.x1 > g.x);
    const doorY = walk ? walk.y : 470;
    const open = s.open;
    c.save();
    c.globalCompositeOperation = 'lighter';
    // Soft column.
    const cg = c.createLinearGradient(g.x - 60, 0, g.x + 60, 0);
    cg.addColorStop(0, 'rgba(255,220,160,0)');
    cg.addColorStop(0.5, `rgba(255,226,170,${0.16 - open * 0.08})`);
    cg.addColorStop(1, 'rgba(255,220,160,0)');
    c.fillStyle = cg;
    c.fillRect(g.x - 60, 0, 120, H);
    // Strands that part around the doorway.
    c.lineWidth = 1.8;
    for (let i = 0; i < 11; i++) {
      const off = (i - 5) * 3.4;
      c.strokeStyle = `rgba(255,236,196,${0.3 + 0.3 * Math.abs(Math.sin(i * 1.7 + t * 0.8))})`;
      c.beginPath();
      for (let y = -10; y <= H + 10; y += 14) {
        const u = clamp((y - (doorY - 150)) / 150, 0, 1);
        const bulge = Math.sin(u * Math.PI) ** 0.7 * open * (i === 5 ? (i % 2 ? 1 : -1) : Math.sign(off)) * (58 - Math.abs(off) * 1.2);
        const sway = v.reducedMotion ? 0 : Math.sin(y * 0.03 + t * 1.6 + i) * 2.2;
        const x = g.x + off + sway + (y > doorY ? 0 : bulge);
        if (y === -10) c.moveTo(x, y); else c.lineTo(x, y);
      }
      c.stroke();
    }
    // Stars drift through: the gate always opens for them.
    for (const m of this.motes) {
      const x = (((m.x + t * m.v * L.dir) % W) + W) % W;
      const dgx = Math.abs(x - g.x);
      const a = 0.5 + 0.5 * Math.sin(t * 3 + m.y);
      this.star4(c, x, m.y + Math.sin(t + m.x) * 6, m.s * (dgx < 30 ? 1.8 : 1), `rgba(255,240,205,${0.5 + a * 0.4})`);
      if (dgx < 30) { c.strokeStyle = 'rgba(255,236,196,0.5)'; c.lineWidth = 1.2; c.beginPath(); c.arc(g.x, m.y, 10 + (30 - dgx), 0, 6.2832); c.stroke(); }
    }
    c.restore();
  }

  private star4(c: CanvasRenderingContext2D, x: number, y: number, s: number, col: string): void {
    c.fillStyle = col;
    c.beginPath();
    c.moveTo(x, y - s * 2.2); c.quadraticCurveTo(x, y, x + s * 2.2, y); c.quadraticCurveTo(x, y, x, y + s * 2.2);
    c.quadraticCurveTo(x, y, x - s * 2.2, y); c.quadraticCurveTo(x, y, x, y - s * 2.2);
    c.fill();
  }

  private drawGoal(c: CanvasRenderingContext2D, L: LayoutDef, e: Engine, t: number): void {
    const a = L.anchors[e.scene.goal.anchorId];
    if (!a) return;
    const pulse = 0.55 + 0.45 * Math.sin(t * 2.4);
    if (a.kind === 'ledge') {
      const p = L.platforms.find((q) => q.id === a.platformId)!;
      if (e.won) return;
      const lg = c.createLinearGradient(0, p.y - 150, 0, p.y);
      lg.addColorStop(0, 'rgba(246,199,104,0)');
      lg.addColorStop(1, `rgba(246,199,104,${0.1 + pulse * 0.1})`);
      c.fillStyle = lg;
      c.fillRect(a.standX - 26, p.y - 150, 52, 150);
      c.strokeStyle = `rgba(246,199,104,${0.45 + pulse * 0.4})`;
      c.lineWidth = 2;
      c.beginPath(); c.ellipse(a.standX, p.y, 26 + pulse * 3, 6, 0, 0, 6.2832); c.stroke();
    } else if (a.kind === 'bell') {
      c.save();
      c.strokeStyle = 'rgba(170,160,210,0.7)';
      c.lineWidth = 2;
      c.beginPath(); c.moveTo(a.x, -10); c.lineTo(a.x, a.rimY - 92); c.stroke();
      c.translate(a.x, a.rimY - 92);
      c.rotate(this.bellSwing * 0.16);
      const bg = c.createLinearGradient(-46, 0, 46, 0);
      bg.addColorStop(0, '#a87a2c');
      bg.addColorStop(0.45, '#f9dc98');
      bg.addColorStop(1, '#b8862e');
      c.fillStyle = bg;
      c.strokeStyle = '#1a1030';
      c.lineWidth = 2;
      c.beginPath();
      c.moveTo(-9, 0);
      c.bezierCurveTo(-30, 8, -24, 60, -46, 86);
      c.lineTo(46, 86);
      c.bezierCurveTo(24, 60, 30, 8, 9, 0);
      c.closePath();
      c.shadowColor = `rgba(246,199,104,${e.won ? 0.9 : 0.35 + pulse * 0.3})`;
      c.shadowBlur = (e.won ? 34 : 16) * this.k;
      c.fill();
      c.shadowBlur = 0;
      c.stroke();
      c.fillStyle = '#f9dc98';
      c.beginPath(); c.roundRect(-50, 84, 100, 9, 4); c.fill(); c.stroke();
      c.beginPath(); c.arc(0, -4, 6, 0, 6.2832); c.fill(); c.stroke();
      // Clapper.
      c.fillStyle = '#8f6722';
      c.beginPath(); c.arc(this.bellSwing * -10, 100, 7, 0, 6.2832); c.fill(); c.stroke();
      c.restore();
    }
  }

  // ------------------------------------------------------------ foreground

  private handStyle(h: HandView, e: Engine | null): { style: HandStyle; solid: boolean } {
    if (h.role === 'cover') return { style: HAND_STYLES.cover, solid: false };
    if (h.role === 'sign') return { style: HAND_STYLES.sign, solid: false };
    if (h.role === 'idle' || !e) return { style: HAND_STYLES.idle, solid: false };
    const palm = e.palms[h.slot];
    const solid = !!palm && e.flags.palmSolid && e.palmInRange(palm);
    return { style: solid ? HAND_STYLES.solid : HAND_STYLES.ghost, solid };
  }

  private drawFront(v: View, L: LayoutDef | null): void {
    const c = this.f, k = this.k, t = v.t, dt = Math.max(0, v.dt);
    const e = v.engine;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(0, 0, this.fg.width, this.fg.height);
    c.setTransform(k, 0, 0, k, 0, 0);

    // Hint: a small eclipse crosses the word.
    if (v.hint >= 0 && v.targets[0]) {
      const r = v.targets[0].rect;
      const u = v.hint;
      const x = r.x - 60 + (r.w + 120) * u, y = r.y + r.h / 2, rad = r.h * 0.62;
      const a = Math.sin(Math.PI * u);
      c.save();
      c.globalAlpha = a;
      c.shadowColor = 'rgba(255,214,140,0.9)';
      c.shadowBlur = 16 * k;
      c.fillStyle = '#04030f';
      c.beginPath(); c.arc(x, y, rad, 0, 6.2832); c.fill();
      c.shadowBlur = 0;
      c.strokeStyle = 'rgba(255,226,170,0.9)';
      c.lineWidth = 1.6;
      c.beginPath(); c.arc(x, y, rad + 1, 0, 6.2832); c.stroke();
      c.restore();
    }

    // Rewind afterimages.
    if (e && e.pilot.mode === 'rewind' && this.rewindGhosts.length > 1 && !v.reducedMotion) {
      c.save();
      c.strokeStyle = 'rgba(170,176,255,0.5)';
      c.lineWidth = 2;
      c.setLineDash([3, 9]);
      c.beginPath();
      this.rewindGhosts.forEach((p, i) => (i ? c.lineTo(p.x, p.y - 36) : c.moveTo(p.x, p.y - 36)));
      c.stroke();
      c.restore();
    }

    // Guidance: a faint palm where the astronaut is waiting for one, behind the real hands.
    if (v.guide) this.guideAt = v.guide;
    this.guideA += ((v.guide && !v.lost ? 1 : 0) - this.guideA) * Math.min(1, dt * 5 + (v.reducedMotion ? 1 : 0));
    if (this.guideAt && this.guideA > 0.02) this.drawGuide(c, this.guideAt, e, t, k, v.reducedMotion);

    // Hands; over a menu they are drawn on the top layer instead.
    for (const h of v.menu?.above ? [] : v.hands) {
      const { style, solid } = this.handStyle(h, e);
      this.hands.draw(c, h.lm, style, k, t, h.role === 'palm' ? L?.beam : undefined);
      if (h.role === 'palm' && h.contour && e) {
        const beam = L?.beam;
        const pts = h.contour;
        if (solid) {
          if (beam) {
            // Only the part outside the light can hold.
            const left = pts.filter((p) => p.x <= beam.x0), right = pts.filter((p) => p.x >= beam.x1);
            this.hands.drawContour(c, left, GOLD, 2.6, 0.95, k);
            this.hands.drawContour(c, right, GOLD, 2.6, 0.95, k);
          } else this.hands.drawContour(c, pts, e.flags.palmBouncy ? '#fff0c8' : GOLD, e.flags.palmBouncy ? 3.6 + Math.sin(t * 14) * 1.2 : 2.6, 0.95, k);
        } else {
          c.save();
          c.setLineDash([6, 8]);
          this.hands.drawContour(c, pts, '#aab0ff', 1.6, 0.6, k);
          c.restore();
        }
      }
    }
    if (e) this.drawPalmMarks(c, e, t);
    if (v.sign) this.drawSignRing(c, v.sign, t);
    if (e?.layout.lamps) this.drawStars(c, e, t, v.reducedMotion);

    // Astronaut.
    if (e) {
      const p = e.pilot;
      const goal = e.layout.anchors[e.scene.goal.anchorId];
      const onSolid = p.mode === 'palm';
      const youWord = e.scene.laws.some((l) => /\bYOU\b/.test(l.phrase.text) || l.phrase.replacement === 'YOU');
      const flash = youWord && !e.won ? Math.max(0, Math.sin(t * 3.2)) ** 3 : 0;
      let pointing = false, targetDir = e.layout.dir as number;
      if (p.mode === 'palm' && goal?.kind === 'ledge' && p.emote === 'none' && e.scene.goal.type !== 'escape') {
        // Every few seconds the astronaut points at where they need to go.
        pointing = Math.floor(t / 1.6) % 2 === 0 && p.modeT > 50;
        targetDir = Math.sign(goal.standX - p.x) || 1;
        if (pointing && Math.abs(e.palms[p.slot]?.vx ?? 0) < 60) p.facing = targetDir as 1 | -1;
      }
      // A thin trail of air leaks from the suit.
      this.leakT += dt;
      if (this.leakT > 0.07 && p.mode !== 'gone' && !v.reducedMotion) {
        this.leakT = 0;
        const lp = this.pilot.leakPoint(p);
        this.spawn({ x: lp.x, y: lp.y, vx: -p.facing * (18 + Math.random() * 20), vy: -14 - Math.random() * 16, life: 0, max: 1.1, size: 1.1 + Math.random() * 0.9, color: '#e9e6ff', kind: 'dot', g: -8 });
      }
      this.pilot.draw(c, p, t, dt, { visorGlow: onSolid ? 1 : 0, visorFlash: flash, pointing, targetDir, alpha: p.mode === 'rewind' ? 0.55 : 1 });
    }

    // Particles.
    c.save();
    c.globalCompositeOperation = 'lighter';
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const q = this.particles[i];
      q.life += dt;
      if (q.life < 0) continue;
      if (q.life >= q.max) { this.particles.splice(i, 1); continue; }
      const u = q.life / q.max;
      q.vy += q.g * dt;
      q.x += q.vx * dt; q.y += q.vy * dt;
      c.globalAlpha = (1 - u) * 0.9;
      if (q.kind === 'ring') {
        c.strokeStyle = q.color; c.lineWidth = 2.2 * (1 - u) + 0.4;
        c.beginPath(); c.ellipse(q.x, q.y, q.size + u * 46, (q.size + u * 46) * 0.32, 0, 0, 6.2832); c.stroke();
      } else {
        c.fillStyle = q.color;
        c.beginPath(); c.arc(q.x, q.y, q.size * (q.kind === 'spark' ? 1 - u * 0.6 : 1), 0, 6.2832); c.fill();
      }
    }
    c.restore();

    // Tracking lost: dim, and show where a hand should go.
    if (v.lost) {
      c.fillStyle = 'rgba(4,3,15,0.62)';
      c.fillRect(0, 0, W, H);
      const s = 1 + Math.sin(t * 2.4) * 0.04;
      this.hands.draw(c, uprightHand(W / 2, H / 2 + 40, 1, 1.15 * s), HAND_STYLES.guide, k, t);
    }

    // Transition: the eclipse passes over everything.
    if (v.wipe > 0.001) {
      const sun = L?.sun ?? { x: W / 2, y: H / 2, r: 100 };
      const R = v.wipe * 2100;
      c.save();
      c.shadowColor = 'rgba(255,214,140,0.9)';
      c.shadowBlur = 40 * k;
      c.fillStyle = '#04030f';
      c.beginPath(); c.arc(sun.x, sun.y, R, 0, 6.2832); c.fill();
      c.restore();
    }
    if (v.credits > 0.001) {
      c.fillStyle = `rgba(4,3,15,${v.credits * 0.72})`;
      c.fillRect(0, 0, W, H);
      // Keep the palm, its bootprints and its rim visible through the fade.
      if (e) {
        for (const h of v.hands) if (h.role === 'palm') this.hands.draw(c, h.lm, HAND_STYLES.solid, k, t);
        this.drawPalmMarks(c, e, t);
      }
    }
  }

  /** A faint open hand whose landing edge sits where a palm is wanted, and a dotted drop line to it. */
  private drawGuide(c: CanvasRenderingContext2D, g: { x: number; y: number; side: 1 | -1; sign?: boolean; drum?: boolean; pinch?: boolean }, e: Engine | null, t: number, k: number, still: boolean): void {
    const size = 1.3;
    if (g.pinch) {
      // A hand at the ring, pinching and letting go: bring a star here and open your fingers.
      const closed = still ? true : Math.floor(t / 0.8) % 2 === 0;
      const pulse = still ? 0.5 : 0.5 + 0.5 * Math.sin(t * 2.6);
      this.hands.draw(c, pinchHand(g.x, g.y, closed, g.side, 1.05), { ...HAND_STYLES.guide, rimWidth: 3, alpha: (0.45 + 0.3 * pulse) * this.guideA }, k, t);
      c.save();
      c.globalAlpha = (0.5 + 0.4 * pulse) * this.guideA;
      c.strokeStyle = GOLD;
      c.lineWidth = 3;
      c.beginPath(); c.arc(g.x, g.y, 34 + pulse * 6, 0, 6.2832); c.stroke();
      c.restore();
      return;
    }
    if (g.drum) {
      // A flat hand coming down on the drum, again and again.
      const u = still ? 0.5 : (t * 0.9) % 1;
      const y = g.y - 70 - (u < 0.75 ? 90 * (1 - u / 0.75) : 0);
      this.hands.draw(c, offeredHand(g.x, y, g.side > 0 ? 1 : -1, 1.1), { ...HAND_STYLES.guide, rimWidth: 3, alpha: 0.6 * this.guideA }, k, t);
      return;
    }
    if (g.sign) {
      // A hand raised into the sky, its fingers opening and closing: count something.
      const n = still ? 2 : [1, 2, 3, 5][Math.floor(t / 0.9) % 4];
      const pulse = still ? 0.5 : 0.5 + 0.5 * Math.sin(t * 2.6);
      this.hands.draw(c, signHand(g.x, g.y, n, g.side, size), { ...HAND_STYLES.guide, rimWidth: 3, alpha: (0.45 + 0.3 * pulse) * this.guideA }, k, t);
      return;
    }
    const at0 = uprightHand(0, 0, g.side, size);
    const edge0 = palmContour(at0);
    const mid = (edge0[0].x + edge0[edge0.length - 1].x) / 2;
    const dx = g.x - mid, dy = g.y - surfaceY(edge0, mid);
    const lm = at0.map((p) => ({ x: p.x + dx, y: p.y + dy }));
    const edge = edge0.map((p) => ({ x: p.x + dx, y: p.y + dy }));
    const pulse = still ? 0.5 : 0.5 + 0.5 * Math.sin(t * 2.6);
    const a = this.guideA;
    this.hands.draw(c, lm, { ...HAND_STYLES.guide, rimWidth: 3, alpha: (0.5 + 0.3 * pulse) * a }, k, t);
    c.save();
    c.setLineDash([12, 9]);
    this.hands.drawContour(c, edge, GOLD, 3.4, (0.7 + 0.3 * pulse) * a, k);
    // Straight down from the astronaut to the palm that would catch them.
    const p = e?.pilot;
    if (p && p.mode === 'drift' && Math.abs(p.x - g.x) < 40 && g.y - p.y > 120) {
      c.globalAlpha = 0.8 * a;
      c.strokeStyle = GOLD;
      c.lineWidth = 2.6;
      c.setLineDash([3, 13]);
      c.lineCap = 'round';
      c.lineDashOffset = still ? 0 : -t * 26;
      c.beginPath();
      c.moveTo(g.x, p.y + 18);
      c.lineTo(g.x, g.y - 16);
      c.stroke();
    }
    c.restore();
  }

  /** Above a raised hand: the number of fingers it shows, with a ring that closes as the sign is read. */
  private drawSignRing(c: CanvasRenderingContext2D, s: NonNullable<View['sign']>, t: number): void {
    const x = s.x, y = Math.max(34, s.y - 38);
    const shown = s.n || s.read || 0;
    if (!shown) return;
    const done = s.n > 0 && s.k >= 1;
    c.save();
    c.fillStyle = 'rgba(6,5,26,0.82)';
    c.beginPath(); c.arc(x, y, 22, 0, 6.2832); c.fill();
    c.strokeStyle = 'rgba(200,204,255,0.35)';
    c.lineWidth = 3;
    c.beginPath(); c.arc(x, y, 22, 0, 6.2832); c.stroke();
    if (s.n) {
      c.strokeStyle = GOLD;
      c.lineWidth = 3.4;
      if (done) { c.shadowColor = 'rgba(255,214,140,0.9)'; c.shadowBlur = 12 * this.k * (0.7 + 0.3 * Math.sin(t * 6)); }
      c.beginPath(); c.arc(x, y, 22, -Math.PI / 2, -Math.PI / 2 + 6.2832 * s.k); c.stroke();
      c.shadowBlur = 0;
    }
    c.fillStyle = s.n ? '#ffe9b8' : 'rgba(214,216,255,0.6)';
    c.font = '700 24px Cinzel, "Times New Roman", serif';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText(String(shown), x, y + 1);
    c.restore();
  }

  /** Handprint, bootprints and the portal: marks that live on a palm. */
  private drawPalmMarks(c: CanvasRenderingContext2D, e: Engine, t: number): void {
    const at = (palm: Palm, rel: number): Pt => {
      const x = palm.x0 + rel * (palm.x1 - palm.x0);
      return { x, y: surfaceY(palm.pts, x) };
    };
    // A tiny handprint where the astronaut steadied themself.
    const ct = e.contact;
    if (ct && e.palms[ct.slot]) {
      const age = (e.tick - ct.tick) / 60;
      if (age < 2.6) {
        const p = at(e.palms[ct.slot]!, clamp(ct.rel + 0.1, 0.04, 0.96));
        const a = age < 0.15 ? age / 0.15 : 1 - (age - 0.15) / 2.45;
        c.save();
        c.globalAlpha = a;
        c.translate(p.x, p.y + 9);
        c.fillStyle = '#ffe9b8';
        c.shadowColor = GOLD;
        c.shadowBlur = 10 * this.k;
        c.beginPath(); c.ellipse(0, 0, 4.2, 3.2, 0, 0, 6.2832); c.fill();
        for (let i = 0; i < 5; i++) { const a2 = -2.5 + i * 0.5; c.beginPath(); c.ellipse(Math.cos(a2) * 6.4, Math.sin(a2) * 5.2 - 0.5, 1.3, 1.9, a2 + 1.57, 0, 6.2832); c.fill(); }
        c.restore();
      }
    }
    // The portal.
    const po = e.portal;
    if (po.open > 0.01 && po.slot >= 0 && e.palms[po.slot]) {
      const p = at(e.palms[po.slot]!, 0.5);
      const R = 44 * po.open;
      c.save();
      c.translate(p.x, p.y + 4);
      c.scale(1, 0.34);
      const g = c.createRadialGradient(0, 0, 0, 0, 0, R);
      g.addColorStop(0, 'rgba(255,250,235,0.95)');
      g.addColorStop(0.35, 'rgba(255,214,140,0.75)');
      g.addColorStop(1, 'rgba(255,214,140,0)');
      c.globalCompositeOperation = 'lighter';
      c.fillStyle = g;
      c.beginPath(); c.arc(0, 0, R, 0, 6.2832); c.fill();
      c.strokeStyle = 'rgba(255,236,196,0.9)';
      c.lineWidth = 2;
      for (let i = 0; i < 3; i++) {
        c.beginPath(); c.arc(0, 0, R * (0.45 + i * 0.25), t * (2 + i) + i * 2, t * (2 + i) + i * 2 + 3.6); c.stroke();
      }
      c.restore();
      // A column of light rising from it.
      const lg = c.createLinearGradient(0, p.y - 150 * po.open, 0, p.y);
      lg.addColorStop(0, 'rgba(255,226,170,0)');
      lg.addColorStop(1, `rgba(255,226,170,${0.28 * po.open})`);
      c.fillStyle = lg;
      c.fillRect(p.x - R * 0.8, p.y - 150 * po.open, R * 1.6, 150 * po.open);
    }
    // Two gold bootprints.
    for (const bp of e.bootprints) {
      const palm = e.palms[bp.slot];
      if (!palm) continue;
      const p = at(palm, bp.rel);
      c.save();
      c.translate(p.x, p.y + 8);
      c.fillStyle = GOLD;
      c.shadowColor = GOLD;
      c.shadowBlur = 12 * this.k;
      c.beginPath(); c.ellipse(0, 0, 6.5, 3.4, 0, 0, 6.2832); c.fill();
      c.beginPath(); c.ellipse(-8, 0.4, 2.6, 2.6, 0, 0, 6.2832); c.fill();
      c.restore();
    }
  }
}
