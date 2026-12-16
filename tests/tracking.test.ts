import { describe, expect, it } from 'vitest';
import { HandRegistry } from '../src/input/camera.ts';
import { DISTANCE, DistanceAdapter, GLIDE, HandFilter } from '../src/input/tracking.ts';
import { handScale, palmCenter, signHand, offeredHand, uprightHand, type Landmarks } from '../src/input/handGeometry.ts';
import { countFingers, StrikeReader } from '../src/input/gestures.ts';
import { DT, H, W, rng } from '../src/game/types.ts';

const shift = (lm: Landmarks, dx: number, dy: number): Landmarks => lm.map((p) => ({ x: p.x + dx, y: p.y + dy }));
const std = (xs: number[]): number => { const m = xs.reduce((a, b) => a + b, 0) / xs.length; return Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / xs.length); };

describe('the filter', () => {
  it('holds a still hand steady: jitter is cut by more than half', () => {
    const r = rng(7), f = new HandFilter(), base = uprightHand(800, 450, 1, 1.6);
    const raw: number[] = [], out: number[] = [];
    for (let i = 0; i < 120; i++) {
      const j = shift(base, (r() - 0.5) * 12, (r() - 0.5) * 12);
      raw.push(palmCenter(j).x);
      out.push(palmCenter(f.filter(j, 1000 + i * 33)).x);
    }
    expect(std(out.slice(30))).toBeLessThan(std(raw.slice(30)) * 0.5);
  });

  for (const fps of [30, 60]) {
    it(`follows a fast hand closely at ${fps} fps`, () => {
      const f = new HandFilter(), dt = 1000 / fps, speed = 1500;
      let lm = uprightHand(300, 450, 1, 1.6), out = lm;
      for (let i = 0; i < fps / 2; i++) { lm = shift(lm, speed * dt / 1000, 0); out = f.filter(lm, 1000 + i * dt); }
      const lag = palmCenter(lm).x - palmCenter(out).x;
      expect(lag).toBeGreaterThanOrEqual(0);
      expect(lag).toBeLessThan(28);
    });
  }
});

/** Feeds the registry a hand moving along x, at 30 fps. */
function sweep(reg: HandRegistry, from: number, speed: number, frames: number, t0: number): { t: number; x: number } {
  let x = from, t = t0;
  for (let i = 0; i < frames; i++) { t += 33; x += speed * 0.033; reg.update([uprightHand(x, 450, 1, 1.6)], t); }
  return { t, x };
}

describe('between frames and through dropouts', () => {
  it('a moving hand is shown where it is going between camera frames, not where it was', () => {
    const reg = new HandRegistry();
    const { t, x } = sweep(reg, 300, 1200, 20, 1000);
    const stored = palmCenter(reg.hands[0].lm).x;
    const shown = palmCenter(reg.view(t + 16)[0].lm).x;
    expect(shown).toBeGreaterThan(stored + 12);
    expect(Math.abs(shown - (x + 1200 * 0.016))).toBeLessThan(Math.abs(stored - (x + 1200 * 0.016)));
  });

  it('a hand that stops does not sail on past where it stopped', () => {
    const reg = new HandRegistry();
    let { t, x } = sweep(reg, 300, 1500, 15, 1000);
    for (let i = 0; i < 4; i++) { t += 33; reg.update([uprightHand(x, 450, 1, 1.6)], t); }
    const shown = palmCenter(reg.view(t + GLIDE.predictMs)[0].lm).x;
    expect(shown - x).toBeLessThan(handScale(uprightHand(0, 0, 1, 1.6)) * 0.15);
  });

  it('a hand lost while moving fast glides on, slowing, then holds; it is found again with the same id', () => {
    const reg = new HandRegistry();
    const { t, x } = sweep(reg, 300, 1500, 15, 1000);
    const id = reg.hands[0].id;
    reg.update([], t + 33);
    expect(reg.hands[0].coasting).toBe(true);
    const a = palmCenter(reg.view(t + 60)[0].lm).x, b = palmCenter(reg.view(t + 120)[0].lm).x, c = palmCenter(reg.view(t + 300)[0].lm).x;
    expect(a).toBeGreaterThan(x);
    expect(b).toBeGreaterThan(a);
    expect(c).toBeCloseTo(b, 0);
    expect(c - x).toBeLessThanOrEqual(handScale(reg.hands[0].lm) * GLIDE.maxHands + 1);
    // Found again after 165 ms, a long way on: still the same hand.
    reg.update([uprightHand(x + 1500 * 0.165, 450, 1, 1.6)], t + 165);
    expect(reg.hands).toHaveLength(1);
    expect(reg.hands[0].id).toBe(id);
    expect(reg.hands[0].coasting).toBe(false);
  });
});

describe('any distance from the camera', () => {
  const settle = (d: DistanceAdapter, size: number): void => { for (let i = 0; i < 120; i++) d.update([uprightHand(800, 450, 1, size)], 1 / 30); };

  it('at a comfortable distance nothing changes', () => {
    const d = new DistanceAdapter();
    settle(d, DISTANCE.ref / handScale(uprightHand(0, 0, 1, 1)));
    const lm = uprightHand(500, 300, 1, 1.7);
    expect(d.gain).toBeCloseTo(1, 2);
    expect(d.hint).toBeNull();
    expect(d.apply(lm)).toEqual(lm);
  });

  it('far away: hands are played at a usable size, reach is magnified, and the player is asked to come closer', () => {
    const d = new DistanceAdapter();
    settle(d, 0.7);
    expect(d.hint).toBe('closer');
    expect(d.gain).toBe(DISTANCE.maxGain);
    const raw = uprightHand(W / 2 + 100, H / 2, 1, 0.7);
    const lm = d.apply(raw);
    expect(handScale(lm)).toBeCloseTo(DISTANCE.minScale, 0);
    // The palm moves out from the centre of the stage by the gain.
    expect(palmCenter(lm).x - W / 2).toBeCloseTo((palmCenter(raw).x - W / 2) * DISTANCE.maxGain, 3);
    expect(palmCenter(lm).y - H / 2).toBeCloseTo((palmCenter(raw).y - H / 2) * DISTANCE.maxGain, 3);
  });

  it('very close: hands are kept to a playable size and the player is asked to move back', () => {
    const d = new DistanceAdapter();
    settle(d, 3.4);
    expect(d.hint).toBe('back');
    expect(d.gain).toBe(1);
    expect(handScale(d.apply(uprightHand(800, 450, 1, 3.4)))).toBeCloseTo(DISTANCE.maxScale, 0);
  });

  it('the advice does not flicker at the edge, and the mapping never jumps', () => {
    const d = new DistanceAdapter();
    settle(d, 0.7);
    const g = d.gain;
    d.update([uprightHand(800, 450, 1, 1.6)], 1 / 30);
    expect(d.gain).toBeGreaterThan(g - 0.05);
    for (let i = 0; i < 4; i++) d.update([uprightHand(800, 450, 1, DISTANCE.far * 1.05 / 140)], 1 / 30);
    expect(d.hint).toBe('closer');
    settle(d, 1.6);
    expect(d.hint).toBeNull();
  });

  it('a far hand still signs and drums correctly once it is sized for play', () => {
    const d = new DistanceAdapter();
    settle(d, 0.7);
    for (const n of [1, 2, 3, 5]) expect(countFingers(d.apply(signHand(900, 200, n, -1, 0.7)))).toBe(n);
    // A slap that moves 120 px down in 6 frames, by a hand 0.7 the usual size.
    const drums = [{ x: 800, y: 600, r: 44 }];
    const r = new StrikeReader();
    const at = (y: number): Landmarks => d.apply(offeredHand(W / 2 + (800 - W / 2) / d.gain, H / 2 + (y - H / 2) / d.gain, -1, 0.7));
    const out: number[] = [];
    for (let i = 0; i < 10; i++) out.push(...r.update([{ id: 1, lm: at(380) }], drums, DT));
    for (let i = 1; i <= 6; i++) out.push(...r.update([{ id: 1, lm: at(380 + i * 20) }], drums, DT));
    for (let i = 0; i < 10; i++) out.push(...r.update([{ id: 1, lm: at(500) }], drums, DT));
    expect(out).toEqual([0]);
  });
});
