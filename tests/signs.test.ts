import { describe, expect, it } from 'vitest';
import { CHAMBERS } from '../src/openui/fixtures.ts';
import { validateProgram } from '../src/openui/validate.ts';
import { Engine } from '../src/game/engine.ts';
import { pathBroken, getLayout } from '../src/game/layouts.ts';
import { SIGN, SignReader, countFingers, signOf } from '../src/input/gestures.ts';
import { signHand, uprightHand } from '../src/input/handGeometry.ts';
import { eventLine } from '../src/app/announce.ts';
import type { EngineEvent, InputFrame, SceneSpec } from '../src/game/types.ts';

const SOURCE = CHAMBERS.find((c) => c.id === 'crossroads')!.source;
const accepted = validateProgram(SOURCE, { allowFinale: true });
if (!accepted.ok) throw new Error('crossroads rejected: ' + accepted.errors.join('; '));
const scene: SceneSpec = accepted.scene;

function run(e: Engine, ticks: number, frame: (e: Engine) => InputFrame): EngineEvent[] {
  const out: EngineEvent[] = [];
  for (let i = 0; i < ticks && !e.won; i++) out.push(...e.step(frame(e)));
  return out;
}
const showing = (n: number) => (): InputFrame => ({ palms: [], covered: {}, signs: n ? { count: n } : {} });

describe('reading fingers', () => {
  for (const size of [1, 2]) for (const side of [1, -1] as const) {
    it(`counts 0 to 5 on a ${side > 0 ? 'right' : 'left'} hand at size ${size}`, () => {
      for (let n = 0; n <= 5; n++) expect(countFingers(signHand(600, 300, n, side, size))).toBe(n);
      expect(countFingers(uprightHand(600, 300, side, size))).toBe(5);
    });
  }

  it('reads four as an open hand, and a fist as nothing', () => {
    expect([0, 1, 2, 3, 4, 5].map(signOf)).toEqual([0, 1, 2, 3, 5, 5]);
  });

  it('a count is read only after it has held, and stays after the hand goes down', () => {
    const r = new SignReader();
    const two = [{ lm: signHand(1300, 260, 2, -1, 2) }];
    for (let i = 1; i < SIGN.commitTicks; i++) expect(r.update(two)).toBeNull();
    expect(r.update(two)).toBe(2);
    expect(r.progress).toBe(1);
    expect(r.update([])).toBe(2);
    expect(r.at).toBeNull();
  });

  it('a hand on its way from one count to another says nothing until it settles', () => {
    const r = new SignReader();
    for (let i = 0; i < 40; i++) r.update([{ lm: signHand(1300, 260, 1 + (i % 3), -1, 2) }]);
    expect(r.value).toBeNull();
  });

  // Real hands: the thumb is rarely tucked neatly across the palm. A relaxed thumb
  // beside a raised finger or two must not add to the count.
  const relaxed = (n: number, side: 1 | -1, size: number, out = true) => {
    const lm = signHand(1300, 260, n, side, size);
    if (out) { const open = uprightHand(1300, 260, side, size); for (const i of [1, 2, 3, 4]) lm[i] = open[i]; }
    return lm;
  };

  it('reads 1, 2 and 3 with the thumb relaxed out to the side, on either hand', () => {
    for (const side of [1, -1] as const) for (const n of [1, 2, 3]) {
      const r = new SignReader();
      for (let i = 0; i < SIGN.commitTicks; i++) r.update([{ lm: relaxed(n, side, 1.6) }]);
      expect(r.value, `${n} on side ${side}`).toBe(n);
    }
  });

  it('a thumb that keeps slipping in and out does not stop 1 or 2 being read', () => {
    for (const n of [1, 2]) {
      const r = new SignReader();
      // Out one tick in five: tracking noise at the edge of the old thumb threshold.
      for (let i = 0; i < 40 && r.value === null; i++) r.update([{ lm: relaxed(n, -1, 1.6, i % 5 === 0) }]);
      expect(r.value, String(n)).toBe(n);
    }
  });

  it('a stray reading or two does not restart the count, but a hand that will not settle says nothing', () => {
    const r = new SignReader();
    const two = signHand(1300, 260, 2, -1, 2), three = signHand(1300, 260, 3, -1, 2);
    for (let i = 0; i < 28 && r.value === null; i++) r.update([{ lm: i % 7 === 3 ? three : two }]);
    expect(r.value).toBe(2);
    const s2 = new SignReader();
    for (let i = 0; i < 60; i++) s2.update([{ lm: i % 2 ? three : two }]);
    expect(s2.value).toBeNull();
  });

  it('only a raised hand signs: a palm held low to catch never does', () => {
    const r = new SignReader();
    for (let i = 0; i < 60; i++) r.update([{ lm: signHand(700, 800, 3, 1, 2) }]);
    expect(r.value).toBeNull();
    // With two raised hands, the higher one speaks.
    for (let i = 0; i < 30; i++) r.update([{ lm: signHand(700, 420, 3, 1, 1) }, { lm: signHand(1200, 250, 5, -1, 1) }]);
    expect(r.value).toBe(5);
  });
});

describe('the crossroads', () => {
  const L = getLayout(scene.layoutId);

  it('a model may write a sign law too, but never a numeral the hand cannot make reliably', () => {
    expect(validateProgram(SOURCE).ok).toBe(true);
    const four = validateProgram(SOURCE.replace('"ONE"', '"FOUR"'));
    expect(four.ok).toBe(false);
    if (!four.ok) expect(four.errors.join(' ')).toMatch(/not a sentence/);
    // Whichever numeral it starts on, the sky is solved with signs and not without them.
    for (const n of ['TWO', 'THREE', 'FIVE']) expect(validateProgram(SOURCE.replace('"ONE"', `"${n}"`)).ok, n).toBe(true);
  });

  it('every path end sits on top of its island, and only path one is broken by the starlight', () => {
    for (const flip of [false, true]) {
      const M = getLayout(scene.layoutId, flip);
      for (const q of M.paths!) {
        for (const end of [q.a, q.b]) {
          const plat = M.platforms.find((p) => p.id === end.platformId)!;
          expect(end.y).toBe(plat.y);
          expect(end.x).toBeGreaterThanOrEqual(plat.x0);
          expect(end.x).toBeLessThanOrEqual(plat.x1);
        }
      }
      expect(M.paths!.filter((q) => pathBroken(M, q)).map((q) => q.n)).toEqual([1]);
    }
  });

  it('Pip waits at home while the law says ONE: no path from there is named', () => {
    const e = new Engine(scene);
    run(e, 400, showing(0));
    expect(e.pilot.mode).toBe('ground');
    expect(e.pilot.platformId).toBe('home');
    expect(e.waitSign).toBeGreaterThan(300);
    expect(e.pilot.emote).toBe('look');
  });

  it('two then five takes her across; the sign is announced in the words of the law', () => {
    const e = new Engine(scene);
    const events = run(e, 2000, (q) => showing(q.pilot.platformId === 'fork' || q.pilot.mode === 'path' && q.pilot.path?.id === 'path_5' ? 5 : 2)());
    expect(e.won).toBe(true);
    expect(e.misses).toBe(0);
    const sign = events.find((q) => q.type === 'sign')!;
    expect(eventLine(sign, scene)).toBe('The law now reads: ONLY PATH TWO IS SOLID.');
  });

  it('path one breaks in the starlight; after the fall she will not try it again until the sign changes', () => {
    const e = new Engine(scene);
    run(e, 1200, (q) => showing(q.pilot.platformId === 'home' || (q.pilot.mode === 'path' && q.pilot.path?.id === 'path_2') ? 2 : 1)());
    expect(e.misses).toBe(1);
    expect(e.pilot.platformId).toBe('fork');
    // Back on the fork with ONE still named, she stays put.
    run(e, 300, showing(1));
    expect(e.misses).toBe(1);
    expect(e.pilot.mode).toBe('ground');
    expect(e.pilot.platformId).toBe('fork');
    // A new sign is a new chance.
    run(e, 1200, showing(5));
    expect(e.won).toBe(true);
  });

  it('path three ends in a nook; with three still shown she comes back the way she went', () => {
    const e = new Engine(scene);
    const events = run(e, 900, showing(3));
    expect(events.some((q) => q.type === 'alight' && q.id === 'nook')).toBe(true);
    expect(events.filter((q) => q.type === 'path_enter').length).toBeGreaterThanOrEqual(2);
    expect(e.misses).toBe(0);
  });

  it('changing the sign under her lets the path fade; changing it back in time saves her', () => {
    const quick = new Engine(scene);
    let k = 0;
    run(quick, 900, (q) => {
      if (q.pilot.mode === 'path') k++;
      // Halfway along, show THREE for a moment, then TWO again.
      return showing(k > 90 && k < 110 ? 3 : 2)();
    });
    expect(quick.misses).toBe(0);
    expect(quick.pilot.platformId).toBe('fork');

    const slow = new Engine(scene);
    k = 0;
    const events = run(slow, 900, (q) => {
      if (q.pilot.mode === 'path') k++;
      return showing(k > 90 ? 3 : 2)();
    });
    expect(events.some((q) => q.type === 'path_crumble')).toBe(true);
  });
});
