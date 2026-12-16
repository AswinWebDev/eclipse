import { describe, expect, it } from 'vitest';
import { CHAMBERS } from '../src/openui/fixtures.ts';
import { validateProgram } from '../src/openui/validate.ts';
import { Engine } from '../src/game/engine.ts';
import { getLayout } from '../src/game/layouts.ts';
import { solve } from '../src/game/bots.ts';
import { PHYS } from '../src/game/effects.ts';
import { PINCH, PinchReader, pinchGap, pinchPoint } from '../src/input/gestures.ts';
import { pinchHand, uprightHand } from '../src/input/handGeometry.ts';
import { eventLine } from '../src/app/announce.ts';
import { LAMP_DELAY, coachCue } from '../src/app/coach.ts';
import { regionOf } from '../src/game/regions.ts';
import { StoryDirector } from '../src/story/director.ts';
import { GRAMMAR } from '../src/openui/grammar.ts';
import type { EngineEvent, InputFrame, PinchInput } from '../src/game/types.ts';

const SOURCE = CHAMBERS.find((c) => c.id === 'lantern')!.source;
const accepted = validateProgram(SOURCE, { allowFinale: true });
if (!accepted.ok) throw new Error('lantern rejected: ' + accepted.errors.join('; '));
const scene = accepted.scene;
const WORD = scene.laws[0].phrase.id;

function run(e: Engine, ticks: number, frame: (e: Engine, i: number) => InputFrame): EngineEvent[] {
  const out: EngineEvent[] = [];
  for (let i = 0; i < ticks && !e.won; i++) out.push(...e.step(frame(e, i)));
  return out;
}
const at = (x: number, y: number, closed: boolean): PinchInput[] => [{ slot: 0, x, y, closed }];
/** A free star high enough to reach, and where it will be next tick. */
function freeStar(e: Engine) {
  const st = e.stars.find((q) => q.held < 0 && q.lamp < 0 && q.slip === 0 && q.y > 300 && q.y < 700);
  if (!st) throw new Error('no free star to catch');
  return st;
}
/** Pinch the star where it is: open beside it for a tick, then closed on it. */
function catchOne(e: Engine, law: boolean): EngineEvent[] {
  const st = freeStar(e);
  const ev = e.step({ palms: [], covered: { [WORD]: law }, pinches: at(st.x, st.y, false) });
  return [...ev, ...e.step({ palms: [], covered: { [WORD]: law }, pinches: at(st.x, st.y + 1, true) })];
}

describe('reading a pinch', () => {
  for (const size of [1, 2]) {
    it(`thumb and index pressed together read as a pinch, and spread apart as open (hand size ${size})`, () => {
      expect(pinchGap(pinchHand(600, 400, true, 1, size))).toBeLessThan(PINCH.close);
      expect(pinchGap(pinchHand(600, 400, false, 1, size))).toBeGreaterThan(PINCH.open);
      expect(pinchGap(uprightHand(600, 400, 1, size))).toBeGreaterThan(PINCH.open);
      // The pinch is where the synthetic hand was asked to put it.
      for (const closed of [true, false]) {
        const p = pinchPoint(pinchHand(600, 400, closed, -1, size));
        expect(Math.hypot(p.x - 600, p.y - 400)).toBeLessThan(0.5);
      }
    });
  }

  it('holds its state between the two thresholds, so jitter never flickers it', () => {
    const r = new PinchReader();
    expect(r.update([{ id: 1, lm: pinchHand(600, 400, false) }])[0].closed).toBe(false);
    expect(r.update([{ id: 1, lm: pinchHand(600, 400, true) }])[0].closed).toBe(true);
    // Part way from closed to open: still closed.
    const a = pinchHand(600, 400, true), b = pinchHand(600, 400, false);
    const half = a.map((p, i) => ({ x: p.x + (b[i].x - p.x) * 0.4, y: p.y + (b[i].y - p.y) * 0.4 }));
    const g = pinchGap(half);
    expect(g).toBeGreaterThan(PINCH.close);
    expect(g).toBeLessThan(PINCH.open);
    expect(r.update([{ id: 1, lm: half }])[0].closed).toBe(true);
    expect(r.update([{ id: 1, lm: b }])[0].closed).toBe(false);
    expect(r.update([{ id: 1, lm: half }])[0].closed).toBe(false);
  });
});

describe('the lantern', () => {
  it('is proven both ways on both boards, and only an authored chamber may use it', () => {
    for (const flip of [false, true]) {
      expect(solve(scene, { flip }).solved).toBe(true);
      expect(solve(scene, { flip, useLaw: false, maxSeconds: 30 }).solved).toBe(false);
    }
    const r = validateProgram(SOURCE);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.join(' ')).toMatch(/authored chamber/);
    expect(validateProgram(SOURCE.replace('"lamp_east"', '"drum_east"'), { allowFinale: true }).ok).toBe(false);
  });

  it('stars keep falling through the dark, evenly, from the moment the world opens', () => {
    const e = new Engine(scene);
    expect(e.stars.length).toBeGreaterThanOrEqual(6);
    const sh = e.layout.shower!;
    run(e, 60 * 20, () => ({ palms: [], covered: {} }));
    expect(e.stars.length).toBeGreaterThanOrEqual(6);
    for (const st of e.stars) { expect(st.x).toBeGreaterThan(sh.x0 - 30); expect(st.x).toBeLessThan(sh.x1 + 30); }
  });

  it('with the word uncovered a pinch closes on a star and it slips through', () => {
    const e = new Engine(scene);
    const events = catchOne(e, false);
    expect(events.map((q) => q.type)).toContain('star_slip');
    expect(e.stars.some((q) => q.held >= 0)).toBe(false);
  });

  it('with the word covered a pinch holds a star, carries it, and lights the stone when let go in its ring', () => {
    const e = new Engine(scene);
    const stone = e.layout.platforms.find((p) => p.id === 'stone_a')!;
    expect(e.stoneLit('stone_a')).toBe(false);
    expect(catchOne(e, true).map((q) => q.type)).toContain('star_catch');
    const ring = e.layout.lamps![0];
    // Carry it to the ring and open the fingers there.
    run(e, 30, (_q, i) => ({ palms: [], covered: { [WORD]: true }, pinches: at(600 + (ring.x - 600) * (i / 29), 500 + (ring.y - 500) * (i / 29), true) }));
    expect(e.stars.find((q) => q.held === 0)?.x).toBeCloseTo(ring.x, 0);
    const lit = run(e, PHYS.releaseTicks + 1, () => ({ palms: [], covered: { [WORD]: true }, pinches: at(ring.x + 20, ring.y, false) }));
    expect(lit.find((q) => q.type === 'lamp_lit')?.v).toBe(0);
    expect(e.lampLit).toEqual([true, false, false]);
    expect(e.stoneLit(stone.id)).toBe(true);
    // A lit ring stays lit, whatever the law says now.
    run(e, 120, () => ({ palms: [], covered: { [WORD]: false } }));
    expect(e.lampLit[0]).toBe(true);
  });

  it('a star let go away from every ring falls again, and a star held when the word is uncovered slips out', () => {
    const e = new Engine(scene);
    catchOne(e, true);
    const drop = run(e, PHYS.releaseTicks + 1, () => ({ palms: [], covered: { [WORD]: true }, pinches: at(1300, 760, false) }));
    expect(drop.map((q) => q.type)).toContain('star_drop');
    expect(e.lampLit.some(Boolean)).toBe(false);
    const e2 = new Engine(scene);
    catchOne(e2, true);
    const slip = e2.step({ palms: [], covered: { [WORD]: false }, pinches: at(700, 500, true) });
    expect(slip.map((q) => q.type)).toContain('star_slip');
    expect(e2.stars.some((q) => q.held >= 0)).toBe(false);
  });

  it('a flicker of the fingers never drops a held star', () => {
    const e = new Engine(scene);
    catchOne(e, true);
    for (let i = 0; i < 40; i++) e.step({ palms: [], covered: { [WORD]: true }, pinches: at(700, 500, i % 9 !== 4) });
    expect(e.stars.some((q) => q.held === 0)).toBe(true);
  });

  it('Pip waits at the edge of the light, then hops from stone to stone as each is lit, and wins', () => {
    const e = new Engine(scene);
    run(e, 300, () => ({ palms: [], covered: {} }));
    expect(e.pilot.platformId).toBe('shore');
    expect(e.pilot.mode).toBe('ground');
    expect(e.waitLamp).toBeGreaterThan(LAMP_DELAY - 100);
    // Light the second stone first: she cannot reach it, so she stays.
    e.lampLit[1] = true;
    run(e, 120, () => ({ palms: [], covered: {} }));
    expect(e.pilot.platformId).toBe('shore');
    e.lampLit[0] = true;
    const hops = run(e, 400, () => ({ palms: [], covered: {} }));
    expect(hops.filter((q) => q.type === 'hop').map((q) => q.id)).toEqual(['stone_a', 'stone_b']);
    expect(e.pilot.platformId).toBe('stone_b');
    expect(e.misses).toBe(0);
    e.lampLit[2] = true;
    run(e, 900, () => ({ palms: [], covered: {} }));
    expect(e.won).toBe(true);
    expect(e.misses).toBe(0);
  });

  it('every stone is a hop from the last, and no stone can be skipped', () => {
    for (const id of ['lamp_east', 'lamp_west'] as const) {
      const L = getLayout(id);
      const order = [...L.platforms].sort((a, b) => (a.x0 - b.x0) * L.dir);
      for (let i = 1; i < order.length; i++) {
        const a = order[i - 1], b = order[i];
        const gap = L.dir > 0 ? b.x0 - a.x1 : a.x0 - b.x1;
        expect(gap).toBeGreaterThan(0);
        expect(gap).toBeLessThanOrEqual(PHYS.hopGap);
        expect(Math.abs(a.y - b.y)).toBeLessThanOrEqual(PHYS.hopRise);
        if (i >= 2) {
          const skip = L.dir > 0 ? b.x0 - order[i - 2].x1 : order[i - 2].x0 - b.x1;
          expect(skip).toBeGreaterThan(PHYS.hopGap);
        }
      }
      // Each ring lights a stone that exists, and the rings come in the order she walks.
      const xs = L.lamps!.map((l) => l.x * L.dir);
      expect([...xs].sort((a, b) => a - b)).toEqual(xs);
      for (const l of L.lamps!) expect(L.platforms.find((p) => p.id === l.stone)?.dark).toBe(true);
    }
  });

  it('guidance, words for screen readers, Pip and the region all know the lantern', () => {
    const e = new Engine(scene);
    run(e, 600, () => ({ palms: [], covered: { [WORD]: true } }));
    const cue = coachCue(e, { holding: false, oneHand: false, locked: false });
    expect(cue?.pinch).toBe(true);
    expect(cue?.text).toMatch(/Pinch a falling star/);
    expect(coachCue(e, { holding: false, oneHand: false, locked: false, pointer: true })?.text).toMatch(/drag it/);
    for (const type of ['star_catch', 'star_slip', 'star_drop', 'lamp_lit', 'hop'] as const) {
      expect(eventLine({ type, tick: 1, v: 0 }, scene)).toBeTruthy();
    }
    expect(eventLine({ type: 'lamp_lit', tick: 1, v: 0 }, scene)).toMatch(/first ring/);
    expect(regionOf('lantern', 'lamp').name).toBe('The Umbra');
    const d = new StoryDirector();
    d.load('lantern', 0);
    const said: string[] = [];
    for (let t = 0; t < 30; t += 0.1) { const id = d.tick({ t, pilotMode: 'ground', pilotModeT: 1, covered: false, lost: false, coach: 0 }); if (id) { said.push(id); d.hold(t + 2); } }
    expect(said).toEqual(['lantern_start', 'lantern_ask']);
    d.event({ type: 'star_slip', tick: 1 }, 31);
    d.event({ type: 'lamp_lit', tick: 2 }, 40);
    d.event({ type: 'lamp_lit', tick: 3 }, 50);
    for (let t = 30; t < 70; t += 0.1) { const id = d.tick({ t, pilotMode: 'ground', pilotModeT: 1, covered: true, lost: false, coach: 0 }); if (id) { said.push(id); d.hold(t + 2); } }
    expect(said.slice(2)).toEqual(['lantern_slip', 'lantern_lit', 'lantern_more']);
  });

  it('a quick rescue drops her request: she never asks for a star once she is across', () => {
    const d = new StoryDirector();
    d.load('lantern', 0);
    const said: string[] = [];
    for (let t = 0; t < 4; t += 0.1) { const id = d.tick({ t, pilotMode: 'ground', pilotModeT: 1, covered: false, lost: false, coach: 0 }); if (id) { said.push(id); d.hold(t + 3); } }
    d.event({ type: 'win', tick: 1 }, 4);
    for (let t = 4; t < 30; t += 0.1) { const id = d.tick({ t, pilotMode: 'ground', pilotModeT: 1, covered: false, lost: false, coach: 0 }); if (id) { said.push(id); d.hold(t + 3); } }
    expect(said).toEqual(['lantern_start', 'lantern_win']);
  });

  it('every way the law can be written reads as a sentence with and without its phrase', () => {
    for (const g of GRAMMAR.hold_star) for (const pre of g.prefixes) for (const ph of g.phrases) for (const suf of g.suffixes) {
      expect((pre + ph + suf).length).toBeLessThanOrEqual(44);
      expect((pre + suf).replace(/\s+/g, ' ')).toMatch(/^(YOU|YOUR HAND|A HAND) CAN (HOLD|CATCH|CARRY)/);
    }
  });
});
