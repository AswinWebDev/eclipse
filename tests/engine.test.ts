import { describe, expect, it } from 'vitest';
import { Engine } from '../src/game/engine.ts';
import { flatPalm, makeBot, solve } from '../src/game/bots.ts';
import { COMBOS, anchorsFor } from '../src/game/layouts.ts';
import { GRAMMAR } from '../src/openui/grammar.ts';
import { CHAMBERS, REPLAYS } from '../src/openui/fixtures.ts';
import { validateProgram } from '../src/openui/validate.ts';
import type { EngineEvent, InputFrame, SceneSpec } from '../src/game/types.ts';

const sceneOf = (source: string, allowFinale = true): SceneSpec => {
  const r = validateProgram(source, { allowFinale, skipPhysics: true });
  if (!r.ok) throw new Error(r.errors.join('; '));
  return r.scene;
};
const catchScene = sceneOf(CHAMBERS[0].source);

function run(e: Engine, ticks: number, input: (e: Engine) => InputFrame): EngineEvent[] {
  const out: EngineEvent[] = [];
  for (let i = 0; i < ticks; i++) out.push(...e.step(input(e)));
  return out;
}

describe('reference solves', () => {
  for (const c of CHAMBERS) {
    it(`${c.id}: solved with the law, unsolved without it, on both board orientations`, () => {
      const scene = sceneOf(c.source);
      for (const flip of [false, true]) {
        const a = solve(scene, { flip });
        expect(a.solved, `with law, flip=${flip}`).toBe(true);
        expect(solve(scene, { useLaw: false, flip, maxSeconds: 30 }).solved, `without law, flip=${flip}`).toBe(false);
      }
    });
  }

  it('every permitted combination has a solution in every layout it lists', () => {
    let n = 0;
    for (const combo of COMBOS) {
      const g = GRAMMAR[combo.effect][0];
      for (const layout of combo.layouts) {
        for (const anchor of anchorsFor(layout, combo.goal)) {
          const src = `root = Sky("${layout}", [l], g)\nl = Law("law_a", "${g.prefixes[0]}", w, "${g.suffixes[0]}", "${combo.effect}")\nw = EclipseWord("word_a", "${g.phrases[0]}", "")\ng = Goal("${combo.goal}", "${anchor}")`;
          const r = validateProgram(src);
          expect(r.ok, `${layout} ${combo.effect} ${combo.goal}: ${r.ok ? '' : r.errors.join('; ')}`).toBe(true);
          n++;
        }
      }
    }
    expect(n).toBeGreaterThanOrEqual(14);
  });

  it('every replay passes the full gate', () => {
    for (const r of REPLAYS) {
      const v = validateProgram(r.source, { heard: r.heard });
      expect(v.ok, `${r.constellation}: ${v.ok ? '' : v.errors.join('; ')}`).toBe(true);
    }
  });
});

describe('the catch', () => {
  const palm = (covered: boolean): InputFrame => ({ palms: [flatPalm(1060, 620)], covered: { negation: covered } });

  it('passes through the palm, then lands on exactly the same surface once NOT is covered', () => {
    const e = new Engine(catchScene);
    const first = run(e, 400, () => palm(false));
    expect(first.some((ev) => ev.type === 'fallthrough')).toBe(true);
    expect(first.some((ev) => ev.type === 'miss')).toBe(true);
    expect(first.some((ev) => ev.type === 'land')).toBe(false);
    const second = run(e, 500, () => palm(true));
    expect(second.some((ev) => ev.type === 'land')).toBe(true);
    expect(e.pilot.mode).toBe('palm');
    expect(e.pilot.y).toBeCloseTo(620, 3);
    // Uncover: the same palm stops holding.
    const third = run(e, 30, () => palm(false));
    expect(third.some((ev) => ev.type === 'fallthrough')).toBe(true);
    expect(e.pilot.mode).toBe('air');
  });

  it('rewinds to the start after a miss and lets go again', () => {
    const e = new Engine(catchScene);
    const evs = run(e, 900, () => palm(false));
    expect(evs.filter((ev) => ev.type === 'miss').length).toBeGreaterThanOrEqual(2);
    expect(evs.filter((ev) => ev.type === 'rewind_done').length).toBeGreaterThanOrEqual(2);
    expect(evs.filter((ev) => ev.type === 'fall').length).toBeGreaterThanOrEqual(3);
  });

  it('does not start the first fall until a palm is present', () => {
    const e = new Engine(catchScene);
    const evs = run(e, 600, () => ({ palms: [], covered: {} }));
    expect(evs.some((ev) => ev.type === 'fall')).toBe(false);
    expect(e.pilot.mode).toBe('drift');
  });

  it('still catches when input only arrives every sixth tick (10 fps tracking)', () => {
    const e = new Engine(catchScene);
    const bot = makeBot(catchScene);
    let held: InputFrame = { palms: [], covered: {} };
    for (let i = 0; i < 60 * 40 && !e.won; i++) {
      const fresh = bot(e);
      if (i % 6 === 0) held = fresh;
      e.step(held);
    }
    expect(e.won).toBe(true);
    expect(e.misses).toBe(0);
  });

  it('carries a landed astronaut with the palm and survives a tracking jump', () => {
    const e = new Engine(catchScene);
    run(e, 400, () => palm(true));
    expect(e.pilot.mode).toBe('palm');
    // Teleport the palm 500 units: the astronaut follows at a bounded speed and stays on.
    const far: InputFrame = { palms: [flatPalm(560, 500)], covered: { negation: true } };
    e.step(far);
    expect(Math.abs(e.pilot.x - 1060)).toBeLessThan(45);
    run(e, 40, () => far);
    expect(e.pilot.mode).toBe('palm');
    expect(e.pilot.x).toBeCloseTo(560 + (e.pilot.rel - 0.5) * 176, 3);
    expect(e.pilot.y).toBeCloseTo(500, 3);
  });

  it('is deterministic', () => {
    const a = new Engine(catchScene), b = new Engine(catchScene);
    const ba = makeBot(catchScene), bb = makeBot(catchScene);
    for (let i = 0; i < 1200; i++) { a.step(ba(a)); b.step(bb(b)); }
    expect(a.pilot).toEqual(b.pilot);
    expect(a.tick).toBe(b.tick);
  });
});

describe('the ending', () => {
  it('latches once and wins once however often the word is covered', () => {
    const scene = sceneOf(CHAMBERS.find((c) => c.id === 'ending')!.source);
    const e = new Engine(scene);
    const bot = makeBot(scene);
    const evs: EngineEvent[] = [];
    for (let i = 0; i < 60 * 40; i++) {
      const f = bot(e);
      // Keep flapping the cover long after the latch.
      f.covered = { nothing: f.covered.nothing || (i > 100 && i % 37 < 12) };
      evs.push(...e.step(f));
    }
    expect(evs.filter((ev) => ev.type === 'escape_latch').length).toBe(1);
    expect(evs.filter((ev) => ev.type === 'portal').length).toBe(1);
    expect(evs.filter((ev) => ev.type === 'vanish').length).toBe(1);
    expect(evs.filter((ev) => ev.type === 'win').length).toBe(1);
    expect(e.bootprints.length).toBe(2);
    expect(e.pilot.mode).toBe('gone');
  });
});
