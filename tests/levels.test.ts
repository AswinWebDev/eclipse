import { describe, expect, it } from 'vitest';
import { CHAMBERS } from '../src/openui/fixtures.ts';
import { validateProgram } from '../src/openui/validate.ts';
import { solve } from '../src/game/bots.ts';
import { COMPOUNDS, findCompound } from '../src/game/layouts.ts';
import { COVER, CoverTracker, type CoverHand, type CoverTarget } from '../src/game/cover.ts';
import { handContains, palmCenter, uprightHand, type Landmarks } from '../src/input/handGeometry.ts';
import { sceneLine } from '../src/app/announce.ts';
import { Engine } from '../src/game/engine.ts';
import { flatPalm } from '../src/game/bots.ts';
import type { EngineEvent } from '../src/game/types.ts';

const RELAY = CHAMBERS.find((c) => c.id === 'relay')!.source;
const compounds = CHAMBERS.filter((c) => (c.source.match(/= Law\(/g) ?? []).length === 2);

describe('chambers with two laws', () => {
  it('the campaign has three of them, before the ending', () => {
    expect(compounds.map((c) => c.id)).toEqual(['relay', 'ascent', 'leap']);
    expect(CHAMBERS[CHAMBERS.length - 1].id).toBe('ending');
    expect(CHAMBERS.map((c) => c.id)).toEqual(['catch', 'bell', 'tide', 'clock', 'threshold', 'crossroads', 'drum', 'relay', 'ascent', 'leap', 'lantern', 'ending']);
  });

  for (const c of compounds) {
    it(`${c.id}: solved with both laws, and unsolved when either word is left alone, on both boards`, () => {
      const r = validateProgram(c.source, { allowFinale: true });
      expect(r.ok, r.ok ? '' : r.errors.join('; ')).toBe(true);
      if (!r.ok) return;
      expect(r.scene.laws).toHaveLength(2);
      expect(r.ids.words).toHaveLength(2);
      for (const flip of [false, true]) {
        expect(solve(r.scene, { flip }).solved).toBe(true);
        expect(solve(r.scene, { flip, useLaw: false, maxSeconds: 30 }).solved).toBe(false);
        for (const law of r.scene.laws) expect(solve(r.scene, { flip, skip: [law.phrase.id], maxSeconds: 30 }).solved, `without ${law.phrase.id}`).toBe(false);
      }
    });
  }

  it('a model may never send two laws: only authored chambers can', () => {
    const r = validateProgram(RELAY);
    expect(r.ok).toBe(false);
    if (!r.ok) { expect(r.stage).toBe('schema'); expect(r.errors.join(' ')).toMatch(/exactly one law/); }
  });

  it('rejects a pair of laws that has not been proven together', () => {
    const r = validateProgram(RELAY.replace('"gate_west"', '"clock_west"'), { allowFinale: true });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.join(' ')).toMatch(/unsupported pair of laws/);
    expect(findCompound('gate_east', ['admit_pilot', 'solid_palm'], 'pass_gate')).not.toBeNull();
    expect(findCompound('gate_east', ['solid_palm', 'solid_palm'], 'pass_gate')).toBeNull();
    expect(findCompound('gate_east', ['solid_palm'], 'pass_gate')).toBeNull();
  });

  it('rejects three laws, and the escape law in company', () => {
    const three = RELAY.replace('[holdLaw, passLaw]', '[holdLaw, passLaw, holdLaw]');
    expect(validateProgram(three, { allowFinale: true }).ok).toBe(false);
    const escape = `root = Sky("collapse", [a, b], way)
a = Law("finale", "", nothing, " CAN ESCAPE THIS WORLD.", "escape")
nothing = EclipseWord("nothing", "NOTHING", "YOU")
b = Law("hold", "THIS HAND IS ", noLonger, " GROUND.", "solid_palm")
noLonger = EclipseWord("no_longer", "NO LONGER", "")
way = Goal("escape", "palm_portal")`;
    const r = validateProgram(escape, { allowFinale: true });
    expect(r.ok).toBe(false);
  });

  it('every listed pair is proven in every layout it names', () => {
    let n = 0;
    for (const c of COMPOUNDS) for (const layout of c.layouts) { expect(findCompound(layout, [...c.effects].reverse(), c.goal)).toBe(c); n++; }
    expect(n).toBe(6);
  });

  it('the screen-reader line reads both laws', () => {
    const r = validateProgram(RELAY, { allowFinale: true });
    if (!r.ok) throw new Error('relay rejected');
    expect(sceneLine('The relay', r.scene)).toBe('The relay. THIS HAND IS NO LONGER GROUND. THE GATE PARTS ONLY FOR LIGHT. Pass through the gate.');
  });

  it('the first law alone lets the astronaut board, but the gate stays shut', () => {
    const r = validateProgram(RELAY, { allowFinale: true, skipPhysics: true });
    if (!r.ok) throw new Error('relay rejected');
    const e = new Engine(r.scene);
    const evs: EngineEvent[] = [];
    // Uncovered: a palm held beside the ledge is passed through, so nobody boards.
    for (let i = 0; i < 240; i++) evs.push(...e.step({ palms: [flatPalm(1600 - 360 - 98, 660)], covered: {} }));
    expect(evs.some((q) => q.type === 'board')).toBe(false);
    for (let i = 0; i < 120; i++) evs.push(...e.step({ palms: [flatPalm(1600 - 360 - 98, 660)], covered: { no_longer: true } }));
    expect(evs.some((q) => q.type === 'board')).toBe(true);
  });
});

describe('one word per hand', () => {
  const asCover = (id: number, lm: Landmarks): CoverHand => {
    const c = palmCenter(lm);
    return { id, cx: c.x, cy: c.y, contains: (x, y) => handContains(lm, x, y) };
  };
  // Two words stacked as the two-law chambers draw them, 128 units apart.
  const A: CoverTarget = { id: 'a', rect: { x: 1213, y: 60, w: 301, h: 49 } };
  const B: CoverTarget = { id: 'b', rect: { x: 1093, y: 188, w: 410, h: 49 } };
  // A real-size hand (twice the tuned size) laid flat across both.
  const big = (id = 1): CoverHand => asCover(id, uprightHand(1330, 170, 1, 2));
  const run = (t: CoverTracker, n: number, hands: CoverHand[], targets = [A, B]): void => { for (let i = 0; i < n; i++) t.update(targets, hands, false); };

  it('a hand big enough to lie across two words covers only one of them', () => {
    const t = new CoverTracker();
    run(t, COVER.activateTicks + 2, [big()]);
    const covered = [t.get('a').covered, t.get('b').covered];
    expect(covered.filter(Boolean)).toHaveLength(1);
  });

  it('two hands cover two words', () => {
    const t = new CoverTracker();
    const onA = asCover(1, uprightHand(A.rect.x + A.rect.w / 2, A.rect.y + 60, 1));
    const onB = asCover(2, uprightHand(B.rect.x + B.rect.w / 2, B.rect.y + 60, -1));
    run(t, COVER.activateTicks + 2, [onA, onB]);
    expect(t.get('a').covered).toBe(true);
    expect(t.get('b').covered).toBe(true);
  });

  it('a hand keeps the word it holds even when it drifts toward the other', () => {
    const t = new CoverTracker();
    run(t, COVER.activateTicks + 2, [asCover(1, uprightHand(A.rect.x + A.rect.w / 2, A.rect.y + 40, 1))]);
    expect(t.get('a').covered).toBe(true);
    run(t, 30, [asCover(1, uprightHand(A.rect.x + A.rect.w / 2, A.rect.y + 110, 1))]);
    expect(t.get('a').covered).toBe(true);
    expect(t.get('b').covered).toBe(false);
  });

  it('a real-size hand moved down from the first word to the second takes the second, and lets the first go', () => {
    const t = new CoverTracker();
    const at = (r: CoverTarget) => asCover(1, uprightHand(r.rect.x + r.rect.w / 2, r.rect.y + r.rect.h / 2 + 60, -1, 2));
    run(t, COVER.activateTicks + 2, [at(A)]);
    expect([t.get('a').covered, t.get('b').covered]).toEqual([true, false]);
    // The fingers of a hand this size still lie across the first word.
    run(t, COVER.activateTicks + COVER.releaseTicks + 2, [at(B)]);
    expect([t.get('a').covered, t.get('b').covered]).toEqual([false, true]);
  });

  it('with a single word nothing changes: the same hand covers it as before', () => {
    const t = new CoverTracker();
    run(t, COVER.activateTicks + 2, [big()], [B]);
    expect(t.get('b').covered).toBe(true);
  });
});
