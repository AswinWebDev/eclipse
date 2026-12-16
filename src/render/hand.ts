// Draws a synthetic hand from 21 landmarks: soft overlapping shapes with a star
// field clipped inside and a thin lit edge. No camera imagery is ever involved;
// landmarks are the only input.
import type { Pt } from '../game/types.ts';
import { FINGERS, PALM, handBounds, handScale, jointRadius, palmRadius, type Landmarks } from '../input/handGeometry.ts';
import { rng } from '../game/types.ts';

export interface HandStyle {
  /** Interior gradient, top then bottom. */
  fill: [string, string];
  rim: string;
  rimWidth: number;
  glow: string | null;
  alpha: number;
  starAlpha: number;
}

export const HAND_STYLES = {
  solid: { fill: ['#3d2f9c', '#120e3e'], rim: '#f6c768', rimWidth: 3.2, glow: 'rgba(246,199,104,0.85)', alpha: 1, starAlpha: 1 },
  ghost: { fill: ['#2a2a78', '#12113c'], rim: '#9ea6f2', rimWidth: 2, glow: null, alpha: 0.4, starAlpha: 0.5 },
  cover: { fill: ['#07061a', '#020109'], rim: '#ffe6ad', rimWidth: 2.4, glow: 'rgba(255,214,140,0.7)', alpha: 1, starAlpha: 0.22 },
  idle: { fill: ['#241c66', '#0d0a30'], rim: '#b9b4ec', rimWidth: 2.2, glow: null, alpha: 0.78, starAlpha: 0.7 },
  // A hand raised to sign: bright, warm, clearly speaking rather than holding.
  sign: { fill: ['#33298e', '#110d3c'], rim: '#ffe6ad', rimWidth: 2.8, glow: 'rgba(255,214,140,0.65)', alpha: 0.92, starAlpha: 0.95 },
  guide: { fill: ['#1a1650', '#0d0a30'], rim: '#f6c768', rimWidth: 2.4, glow: 'rgba(246,199,104,0.5)', alpha: 0.55, starAlpha: 0.3 },
} satisfies Record<string, HandStyle>;

interface Star { x: number; y: number; r: number; a: number; p: number }

/** How much forearm is drawn past the wrist, in hand scales (wrist to middle knuckle). It was 1.25: a whole arm. */
export const FOREARM = 0.5;

export class HandPainter {
  private layer = document.createElement('canvas');
  private lctx = this.layer.getContext('2d')!;
  private stars: Star[] = [];
  /** Soft glows are the most expensive part of drawing a hand; they are dropped first on a slow machine. */
  glow = true;

  constructor() {
    const r = rng(90210);
    for (let i = 0; i < 420; i++) this.stars.push({ x: r() * 1600, y: r() * 900, r: 0.5 + r() * r() * 1.7, a: 0.35 + r() * 0.65, p: r() * 6.28 });
  }

  private trace(c: CanvasRenderingContext2D, lm: Landmarks, s: number, grow: number, forearm: boolean): void {
    c.lineCap = 'round';
    c.lineJoin = 'round';
    c.beginPath();
    PALM.forEach((i, n) => (n ? c.lineTo(lm[i].x, lm[i].y) : c.moveTo(lm[i].x, lm[i].y)));
    c.closePath();
    c.lineWidth = 2 * (palmRadius(s) + grow);
    c.fill();
    c.stroke();
    for (let f = 0; f < 5; f++) {
      const chain = FINGERS[f];
      for (let j = 0; j < 3; j++) {
        c.beginPath();
        c.moveTo(lm[chain[j]].x, lm[chain[j]].y);
        c.lineTo(lm[chain[j + 1]].x, lm[chain[j + 1]].y);
        c.lineWidth = 2 * ((jointRadius(s, f, j) + jointRadius(s, f, j + 1)) / 2 + grow);
        c.stroke();
      }
    }
    if (forearm) {
      const a = this.forearm(lm, s);
      c.beginPath();
      c.moveTo(a.w.x, a.w.y);
      c.lineTo(a.e.x, a.e.y);
      c.lineWidth = s * 0.62 + grow * 2;
      c.stroke();
    }
  }

  private forearm(lm: Landmarks, s: number): { w: Pt; e: Pt } {
    // Continue past the wrist, away from the knuckles.
    const mx = (lm[5].x + lm[17].x) / 2, my = (lm[5].y + lm[17].y) / 2;
    let ux = lm[0].x - mx, uy = lm[0].y - my;
    const l = Math.hypot(ux, uy) || 1;
    ux /= l; uy /= l;
    const w = { x: lm[0].x - ux * s * 0.12, y: lm[0].y - uy * s * 0.12 };
    // Only a short stub of wrist, fading into the sky: the hand is what plays, not the arm.
    return { w, e: { x: w.x + ux * s * FOREARM, y: w.y + uy * s * FOREARM } };
  }

  /**
   * @param k device pixels per world unit (the main context is already scaled by it)
   * @param fade optional horizontal band in which the hand dissolves (the starlight beam)
   */
  draw(ctx: CanvasRenderingContext2D, lm: Landmarks, style: HandStyle, k: number, t: number, fade?: { x0: number; x1: number }): void {
    const s = handScale(lm);
    const fa = this.forearm(lm, s);
    const b = handBounds(lm);
    const pad = style.rimWidth + 6 + s * 0.35;
    const bx = Math.min(b.x0, fa.e.x) - pad, by = Math.min(b.y0, fa.e.y) - pad;
    const bw = Math.max(b.x1, fa.e.x) + pad - bx, bh = Math.max(b.y1, fa.e.y) + pad - by;
    const pw = Math.max(2, Math.ceil(bw * k)), ph = Math.max(2, Math.ceil(bh * k));
    if (pw > 4096 || ph > 4096) return;
    const L = this.layer, c = this.lctx;
    if (L.width < pw) L.width = pw;
    if (L.height < ph) L.height = ph;

    const begin = (): void => {
      c.setTransform(1, 0, 0, 1, 0, 0);
      c.globalCompositeOperation = 'source-over';
      c.globalAlpha = 1;
      c.clearRect(0, 0, pw, ph);
      c.setTransform(k, 0, 0, k, -bx * k, -by * k);
    };
    const finish = (): void => {
      // Dissolve the forearm into the sky.
      const g = c.createLinearGradient(fa.w.x, fa.w.y, fa.e.x, fa.e.y);
      g.addColorStop(0, 'rgba(0,0,0,0)');
      g.addColorStop(0.08, 'rgba(0,0,0,0)');
      g.addColorStop(0.85, 'rgba(0,0,0,1)');
      c.globalCompositeOperation = 'destination-out';
      c.fillStyle = g;
      c.fillRect(bx, by, bw, bh);
      if (fade) {
        const m = 46;
        const fg = c.createLinearGradient(fade.x0 - m, 0, fade.x1 + m, 0);
        const span = fade.x1 - fade.x0 + 2 * m;
        fg.addColorStop(0, 'rgba(0,0,0,0)');
        fg.addColorStop(Math.min(0.49, (m * 1.6) / span), 'rgba(0,0,0,0.9)');
        fg.addColorStop(Math.max(0.51, 1 - (m * 1.6) / span), 'rgba(0,0,0,0.9)');
        fg.addColorStop(1, 'rgba(0,0,0,0)');
        c.fillStyle = fg;
        c.fillRect(fade.x0 - m, by, span, bh);
      }
      c.globalCompositeOperation = 'source-over';
    };
    const blit = (alpha: number, glow: string | null): void => {
      ctx.save();
      ctx.globalAlpha = alpha;
      if (glow && this.glow) { ctx.shadowColor = glow; ctx.shadowBlur = 20 * k; }
      ctx.drawImage(L, 0, 0, pw, ph, bx, by, pw / k, ph / k);
      ctx.restore();
    };

    // 1. The lit edge: a grown silhouette with the interior cut out.
    begin();
    c.fillStyle = style.rim;
    c.strokeStyle = style.rim;
    this.trace(c, lm, s, style.rimWidth, true);
    c.globalCompositeOperation = 'destination-out';
    c.fillStyle = '#000';
    c.strokeStyle = '#000';
    this.trace(c, lm, s, 0, true);
    finish();
    blit(style.alpha, style.glow);

    // 2. The interior: a window on to a deeper star field.
    begin();
    c.fillStyle = '#fff';
    c.strokeStyle = '#fff';
    this.trace(c, lm, s, 0, true);
    c.globalCompositeOperation = 'source-atop';
    const g = c.createLinearGradient(0, b.y0, 0, b.y1);
    g.addColorStop(0, style.fill[0]);
    g.addColorStop(1, style.fill[1]);
    c.fillStyle = g;
    c.fillRect(bx, by, bw, bh);
    const drift = t * 5;
    for (const st of this.stars) {
      const x = (((st.x + drift) % 1600) + 1600) % 1600, y = st.y;
      if (x < bx || x > bx + bw || y < by || y > by + bh) continue;
      c.globalAlpha = style.starAlpha * st.a * (0.7 + 0.3 * Math.sin(t * 1.7 + st.p));
      c.fillStyle = st.r > 1.5 ? '#ffe9c4' : '#ffffff';
      c.beginPath();
      c.arc(x, y, st.r, 0, 6.2832);
      c.fill();
    }
    c.globalAlpha = 1;
    finish();
    blit(style.alpha, null);
  }

  /** A bright line along the surface the astronaut can stand on. */
  drawContour(ctx: CanvasRenderingContext2D, pts: Pt[], color: string, width: number, alpha: number, k: number): void {
    if (pts.length < 2) return;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    if (this.glow) { ctx.shadowColor = color; ctx.shadowBlur = 12 * k; }
    ctx.beginPath();
    pts.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
    ctx.stroke();
    ctx.restore();
  }
}
