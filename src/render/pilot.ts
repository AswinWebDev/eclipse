// The astronaut: a small procedural figure with a white suit, a dark visor and a
// single orange tether. Poses are blended, so every change of state reads as a
// movement rather than a swap.
import type { Pilot } from '../game/engine.ts';
import { clamp, type Pt } from '../game/types.ts';

interface Pose {
  hipY: number;
  fFx: number; fFy: number; fBx: number; fBy: number;
  sF: number; eF: number; sB: number; eB: number;
  lean: number;
  /** 1 profile toward facing, 0 toward the viewer. */
  look: number;
  /** Head tilt: positive looks up. */
  up: number;
}

const REST: Pose = { hipY: 27, fFx: 5, fFy: 0, fBx: -5, fBy: 0, sF: 0.2, eF: 0.25, sB: -0.2, eB: 0.2, lean: 0, look: 0.6, up: 0 };

export interface PilotLook {
  /** Warm light from a solid palm underneath, 0..1. */
  visorGlow: number;
  /** Pulse that keeps time with the word YOU, 0..1. */
  visorFlash: number;
  /** Whether to raise an arm toward the goal. */
  pointing: boolean;
  /** Direction (+1/-1) of the thing being pointed or looked at, relative to the world. */
  targetDir: number;
  alpha: number;
}

export class PilotPainter {
  private pose: Pose = { ...REST };
  private walkPhase = 0;
  private chain: Pt[] = [];
  private chainPrev: Pt[] = [];
  private lastX = 0;
  private lastY = 0;
  private facing = 1;

  reset(x: number, y: number): void {
    this.chain = [];
    this.chainPrev = [];
    for (let i = 0; i < 10; i++) { this.chain.push({ x: x - i * 6, y: y - 44 + i * 2 }); this.chainPrev.push({ x: x - i * 6, y: y - 44 + i * 2 }); }
    this.lastX = x; this.lastY = y;
    this.pose = { ...REST };
  }

  private target(p: Pilot, t: number, look: PilotLook, vx: number, vy: number): Pose {
    const q: Pose = { ...REST };
    const s = Math.sin, c = Math.cos;
    switch (p.mode) {
      case 'drift':
        // Reaching for the nearest constellation, legs trailing.
        Object.assign(q, { sF: 2.65 + s(t * 1.3) * 0.12, eF: 0.15, sB: 0.7, eB: 0.6, fFx: 7, fFy: -5 + s(t * 1.1) * 2, fBx: -6, fBy: -2, lean: 0.16, up: 0.5 });
        if (p.emote === 'look') Object.assign(q, { sF: 0.5, eF: 0.5, up: 1, look: 0.3 });
        break;
      case 'air':
      case 'rewind':
        if (p.floating) {
          Object.assign(q, { sF: 1.25 + s(t * 1.6) * 0.15, eF: 0.3, sB: -1.25 + c(t * 1.4) * 0.15, eB: -0.3, fFx: 7, fFy: -5 + s(t * 1.2) * 2, fBx: -7, fBy: -3 + c(t * 1.2) * 2, lean: s(t * 0.9) * 0.1, up: 0.3 });
        } else if (vy < -40) {
          // Rising off a bounce: arms up, legs tucked.
          Object.assign(q, { sF: 2.9, eF: 0.1, sB: -2.7, eB: -0.1, fFx: 6, fFy: -9, fBx: -5, fBy: -6, lean: 0.05, up: 0.7 });
        } else {
          Object.assign(q, { sF: 2.45 + s(t * 9) * 0.4, eF: 0.3, sB: -2.5 + c(t * 8) * 0.4, eB: -0.3, fFx: 8, fFy: -8 + s(t * 7) * 3, fBx: -9, fBy: -5 + c(t * 7) * 3, lean: -0.08, up: -0.3 });
        }
        break;
      case 'hang':
        Object.assign(q, { sF: 3.0, eF: 0.05, sB: -3.0, eB: -0.05, fFx: 3 + s(t * 2.2) * 4, fFy: -5, fBx: -3 + s(t * 2.2 + 0.6) * 4, fBy: -3, lean: s(t * 2.2) * 0.08, up: 0.6, look: 0.2 });
        break;
      case 'step':
        Object.assign(q, { fFx: 10, fFy: -9, fBx: -9, fBy: -2, sF: 1.2, eF: 0.4, sB: -0.9, eB: -0.2, lean: 0.18, hipY: 25 });
        break;
      case 'palm':
      case 'ground':
      case 'path':
      case 'exit':
      case 'gone': {
        if (p.walking) {
          const ph = this.walkPhase;
          Object.assign(q, { fFx: s(ph) * 9, fFy: -Math.max(0, c(ph)) * 5, fBx: -s(ph) * 9, fBy: -Math.max(0, -c(ph)) * 5, sF: -s(ph) * 0.55, eF: 0.35, sB: s(ph) * 0.55, eB: 0.35, hipY: 26.5 + Math.abs(s(ph)) * 1.2, lean: 0.06 });
        } else if (p.emote === 'brace') {
          const k = clamp(1 - p.emoteT / 30, 0, 1);
          Object.assign(q, { hipY: 27 - 11 * k, fFx: 5 + 6 * k, fBx: -5 - 6 * k, sF: 0.3 + 1.3 * k, eF: 0.35, sB: -0.3 - 1.3 * k, eB: -0.35, lean: 0.2 * k });
        } else if (p.emote === 'wave') {
          Object.assign(q, { sF: 2.75, eF: 0.45 + s(t * 9) * 0.5, look: 0, up: 0.15, sB: -0.25 });
        } else if (p.emote === 'salute') {
          Object.assign(q, { sF: 2.0, eF: 1.95, look: 0, sB: -0.1, eB: 0.05, hipY: 27.5 });
        } else if (p.emote === 'look') {
          Object.assign(q, { up: 0.95, look: 0.15, sF: 0.3, sB: -0.3 });
        } else if (p.emote === 'knock') {
          Object.assign(q, { sF: 1.45, eF: 0.25 + Math.max(0, s(t * 10)) * 0.55, lean: 0.08 });
        } else if (look.pointing) {
          Object.assign(q, { sF: 1.55, eF: 0.04, look: 0.9, lean: 0.05 });
        } else if (p.mode === 'palm') {
          // Balancing on a moving hand.
          const sway = clamp(vx / 520, -1, 1) * this.facing;
          Object.assign(q, { hipY: 25.5, fFx: 7, fBx: -7, sF: 1.05 - sway * 0.6 + s(t * 2.3) * 0.06, eF: 0.2, sB: -1.05 - sway * 0.6 - s(t * 2.1) * 0.06, eB: -0.2, lean: -sway * 0.22, up: 0.25 });
        } else {
          q.hipY = 27 + s(t * 1.8) * 0.4;
        }
        break;
      }
    }
    return q;
  }

  /** Verlet chain for the trailing tether. */
  private updateTether(ax: number, ay: number, dt: number): void {
    const ch = this.chain, pv = this.chainPrev;
    if (!ch.length) return;
    ch[0].x = ax; ch[0].y = ay;
    for (let i = 1; i < ch.length; i++) {
      const vx = (ch[i].x - pv[i].x) * 0.94, vy = (ch[i].y - pv[i].y) * 0.94;
      pv[i].x = ch[i].x; pv[i].y = ch[i].y;
      ch[i].x += vx; ch[i].y += vy + 16 * dt * dt * 60;
    }
    const seg = 7;
    // A jump (a rewind, a new scene) snaps the tether back instead of stretching it.
    if (Math.hypot(ch[1].x - ax, ch[1].y - ay) > 90) {
      for (let i = 1; i < ch.length; i++) { ch[i].x = ax; ch[i].y = ay + i * 2; pv[i].x = ch[i].x; pv[i].y = ch[i].y; }
    }
    for (let it = 0; it < 4; it++) {
      for (let i = 1; i < ch.length; i++) {
        const dx = ch[i].x - ch[i - 1].x, dy = ch[i].y - ch[i - 1].y;
        const d = Math.hypot(dx, dy) || 1;
        const f = (d - seg) / d;
        if (i === 1) { ch[i].x -= dx * f; ch[i].y -= dy * f; }
        else { ch[i].x -= dx * f * 0.5; ch[i].y -= dy * f * 0.5; ch[i - 1].x += dx * f * 0.5; ch[i - 1].y += dy * f * 0.5; }
      }
    }
    // Hard limit, root to tip, so the tether can never be longer than it is.
    for (let i = 1; i < ch.length; i++) {
      const dx = ch[i].x - ch[i - 1].x, dy = ch[i].y - ch[i - 1].y;
      const d = Math.hypot(dx, dy);
      if (d > seg * 1.15) { ch[i].x = ch[i - 1].x + (dx / d) * seg * 1.15; ch[i].y = ch[i - 1].y + (dy / d) * seg * 1.15; }
    }
  }

  draw(ctx: CanvasRenderingContext2D, p: Pilot, t: number, dt: number, look: PilotLook): void {
    if (p.mode === 'gone') return;
    const vx = (p.x - this.lastX) / Math.max(dt, 1e-3), vy = (p.y - this.lastY) / Math.max(dt, 1e-3);
    this.lastX = p.x; this.lastY = p.y;
    if (p.walking) this.walkPhase += dt * 11;
    this.facing += (p.facing - this.facing) * Math.min(1, Math.max(0, dt * 14));
    const tp = this.target(p, t, look, vx, vy);
    const k = Math.min(1, Math.max(0, dt * 13));
    const q = this.pose;
    for (const key of Object.keys(tp) as (keyof Pose)[]) q[key] += (tp[key] - q[key]) * k;

    const f = this.facing >= 0 ? 1 : -1;
    const squash = Math.abs(this.facing);
    const scale = 1.1 * (1 - p.exit * 0.85);
    const sink = p.exit * 16;

    // Tether, attached at the pack.
    const ax = p.x - f * 13 * scale, ay = p.y - (q.hipY + 14) * scale + sink;
    if (!this.chain.length) this.reset(p.x, p.y);
    this.updateTether(ax, ay, dt);
    ctx.save();
    ctx.globalAlpha = look.alpha * (1 - p.exit);
    ctx.strokeStyle = '#ff8a3c';
    ctx.lineWidth = 2.6;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(this.chain[0].x, this.chain[0].y);
    for (let i = 1; i < this.chain.length - 1; i++) {
      const a = this.chain[i], b = this.chain[i + 1];
      ctx.quadraticCurveTo(a.x, a.y, (a.x + b.x) / 2, (a.y + b.y) / 2);
    }
    ctx.stroke();
    // Frayed end.
    const end = this.chain[this.chain.length - 1], bef = this.chain[this.chain.length - 2];
    const ex = end.x - bef.x, ey = end.y - bef.y;
    ctx.lineWidth = 1.2;
    for (const a of [-0.5, 0.45]) {
      ctx.beginPath();
      ctx.moveTo(end.x, end.y);
      ctx.lineTo(end.x + (ex * Math.cos(a) - ey * Math.sin(a)) * 0.8, end.y + (ex * Math.sin(a) + ey * Math.cos(a)) * 0.8);
      ctx.stroke();
    }
    ctx.restore();

    ctx.save();
    ctx.globalAlpha = look.alpha;
    ctx.translate(p.x, p.y + sink);
    ctx.scale(f * Math.max(0.25, squash) * scale, scale);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    const hipY = -q.hipY;
    ctx.save();
    ctx.translate(0, hipY);
    ctx.rotate(q.lean);
    ctx.translate(0, -hipY);
    const shoulderY = hipY - 23;
    const SUIT = '#f4f1ea', SHADE = '#cdc8de', LINE = '#0b0922', GLOVE = '#b9b3cf', SCARF = '#ff6f91';

    const limb = (x0: number, y0: number, x1: number, y1: number, x2: number, y2: number, w: number, col: string, tip: string): void => {
      ctx.strokeStyle = LINE; ctx.lineWidth = w + 2.6;
      ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
      ctx.strokeStyle = col; ctx.lineWidth = w;
      ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
      ctx.fillStyle = tip;
      ctx.beginPath(); ctx.arc(x2, y2, w * 0.62, 0, 6.2832); ctx.fill();
    };
    const arm = (sx: number, a: number, e: number, col: string): void => {
      const L1 = 11, L2 = 10.5;
      const x1 = sx + Math.sin(a) * L1, y1 = shoulderY + 3 + Math.cos(a) * L1;
      const x2 = x1 + Math.sin(a + e) * L2, y2 = y1 + Math.cos(a + e) * L2;
      limb(sx, shoulderY + 3, x1, y1, x2, y2, 7, col, GLOVE);
    };
    const leg = (hx: number, fx: number, fy: number, col: string): void => {
      // Two-bone IK; the knee bends forward.
      const L = 14;
      const tx = fx - hx, ty = fy - hipY;
      const d = Math.min(L * 2 - 0.01, Math.max(1, Math.hypot(tx, ty)));
      const base = Math.atan2(ty, tx);
      const bend = Math.acos(clamp(d / (2 * L), -1, 1));
      const kx = hx + Math.cos(base - bend) * L, ky = hipY + Math.sin(base - bend) * L;
      const ex = hx + (tx / Math.hypot(tx, ty)) * d, ey = hipY + (ty / Math.hypot(tx, ty)) * d;
      limb(hx, hipY, kx, ky, ex, ey, 8, col, GLOVE);
      // Boot.
      ctx.strokeStyle = LINE; ctx.lineWidth = 8.6;
      ctx.beginPath(); ctx.moveTo(ex - 1, ey - 1); ctx.lineTo(ex + 5, ey - 1); ctx.stroke();
      ctx.strokeStyle = GLOVE; ctx.lineWidth = 6;
      ctx.beginPath(); ctx.moveTo(ex - 1, ey - 1); ctx.lineTo(ex + 5, ey - 1); ctx.stroke();
    };

    // Far side first.
    arm(-2, q.sB, q.eB, SHADE);
    leg(-3.5, q.fBx, q.fBy, SHADE);
    // Pack.
    ctx.fillStyle = SHADE; ctx.strokeStyle = LINE; ctx.lineWidth = 1.4;
    ctx.beginPath(); ctx.roundRect(-18, shoulderY + 1, 9, 21, 3); ctx.fill(); ctx.stroke();
    // Pip's scarf: it streams out behind her, further and wilder the faster she moves.
    const sp = Math.min(1, Math.hypot(vx, vy) / 420);
    const lift = clamp(vy / 420, -1, 1) * -9;
    const w1 = Math.sin(t * 8.5) * (1.2 + 2.2 * sp), w2 = Math.sin(t * 8.5 - 1.2) * (1.6 + 3.2 * sp);
    const tail = (width: number, col: string): void => {
      ctx.strokeStyle = col; ctx.lineWidth = width;
      ctx.beginPath();
      ctx.moveTo(-5, shoulderY + 1);
      ctx.quadraticCurveTo(-15 - 5 * sp, shoulderY + 3 + w1 + lift * 0.5, -24 - 9 * sp, shoulderY + 7 + w2 + lift);
      ctx.stroke();
    };
    tail(7.2, LINE);
    tail(4.6, SCARF);
    // Torso.
    ctx.fillStyle = SUIT;
    ctx.beginPath(); ctx.roundRect(-12, shoulderY - 2, 24, 28, 9); ctx.fill(); ctx.stroke();
    // Chest light and one orange band.
    ctx.fillStyle = '#ff8a3c';
    ctx.beginPath(); ctx.roundRect(3, shoulderY + 8, 6, 4, 1.5); ctx.fill();
    ctx.fillStyle = 'rgba(11,9,34,0.18)';
    ctx.beginPath(); ctx.roundRect(-12, shoulderY + 18, 24, 3, 1.5); ctx.fill();
    leg(3.5, q.fFx, q.fFy, SUIT);
    // The scarf's knot at her neck.
    ctx.fillStyle = SCARF; ctx.strokeStyle = LINE; ctx.lineWidth = 1.4;
    ctx.beginPath(); ctx.roundRect(-11, shoulderY - 5, 22, 7, 3.5); ctx.fill(); ctx.stroke();

    // Helmet.
    const hx = 1.5, hy = shoulderY - 12 - q.up * 1.5;
    ctx.fillStyle = SUIT; ctx.strokeStyle = LINE; ctx.lineWidth = 1.6;
    ctx.beginPath(); ctx.arc(hx, hy, 14.5, 0, 6.2832); ctx.fill(); ctx.stroke();
    // Visor.
    const vxo = hx + q.look * 4.5, vyo = hy + 0.5 - q.up * 3.2;
    const visorRx = Math.max(6, 10 - Math.min(1, Math.abs(q.look)) * 1.6);
    const vg = ctx.createLinearGradient(vxo, vyo - 9, vxo, vyo + 9);
    vg.addColorStop(0, '#0d1433');
    vg.addColorStop(1, '#1b2a66');
    ctx.fillStyle = vg;
    ctx.beginPath(); ctx.ellipse(vxo, vyo, visorRx, 8.6, 0, 0, 6.2832); ctx.fill();
    if (look.visorGlow > 0.01) {
      // The palm's light catches the lower half of the visor.
      const gg = ctx.createRadialGradient(vxo, vyo + 8, 0, vxo, vyo + 8, 13);
      gg.addColorStop(0, `rgba(255,205,110,${0.85 * look.visorGlow})`);
      gg.addColorStop(1, 'rgba(255,205,110,0)');
      ctx.fillStyle = gg;
      ctx.beginPath(); ctx.ellipse(vxo, vyo, visorRx, 8.6, 0, 0, 6.2832); ctx.fill();
    }
    if (look.visorFlash > 0.01) {
      ctx.fillStyle = `rgba(255,244,214,${0.8 * look.visorFlash})`;
      ctx.beginPath(); ctx.ellipse(vxo, vyo, visorRx, 8.6, 0, 0, 6.2832); ctx.fill();
    }
    ctx.strokeStyle = 'rgba(255,255,255,0.75)'; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.arc(vxo - 1, vyo - 0.5, 6.2, Math.PI * 1.08, Math.PI * 1.5); ctx.stroke();
    // A round ear-piece and an antenna with a star on it, which bobs as she moves.
    ctx.fillStyle = SCARF; ctx.strokeStyle = LINE; ctx.lineWidth = 1.3;
    ctx.beginPath(); ctx.arc(hx - 11, hy + 1, 4.4, 0, 6.2832); ctx.fill(); ctx.stroke();
    const bob = Math.sin(t * 4.2) * 1.6 + sp * 2.5;
    const ax2 = hx - 6 - bob * 0.6, ay2 = hy - 25 + Math.abs(bob) * 0.3;
    ctx.strokeStyle = LINE; ctx.lineWidth = 1.6;
    ctx.beginPath(); ctx.moveTo(hx - 4, hy - 13.5); ctx.quadraticCurveTo(hx - 4, hy - 20, ax2, ay2); ctx.stroke();
    ctx.fillStyle = '#ffd36a';
    ctx.beginPath();
    for (let i = 0; i < 8; i++) {
      const r = i % 2 ? 1.6 : 4.2, a = (i / 8) * 6.2832 + t * 0.8;
      if (i) ctx.lineTo(ax2 + Math.cos(a) * r, ay2 + Math.sin(a) * r); else ctx.moveTo(ax2 + Math.cos(a) * r, ay2 + Math.sin(a) * r);
    }
    ctx.closePath(); ctx.fill();
    ctx.strokeStyle = LINE; ctx.lineWidth = 0.9; ctx.stroke();

    arm(4, q.sF, q.eF, SUIT);
    ctx.restore();
    ctx.restore();
  }

  /** Where the leaking air leaves the suit, for the particle trail. */
  leakPoint(p: Pilot): Pt {
    const f = p.facing;
    return { x: p.x - f * 15, y: p.y - 46 };
  }
}
