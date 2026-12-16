import { describe, expect, it } from 'vitest';
import { CHAMBERS } from '../src/openui/fixtures.ts';
import { validateProgram } from '../src/openui/validate.ts';
import { Engine } from '../src/game/engine.ts';
import { getLayout } from '../src/game/layouts.ts';
import { pickDrum, solve } from '../src/game/bots.ts';
import { STRIKE, StrikeReader } from '../src/input/gestures.ts';
import { offeredHand } from '../src/input/handGeometry.ts';
import { eventLine } from '../src/app/announce.ts';
import { DRUM_DELAY, coachCue } from '../src/app/coach.ts';
import { DT, type EngineEvent, type InputFrame } from '../src/game/types.ts';

const SOURCE = CHAMBERS.find((c) => c.id === 'drum')!.source;
const accepted = validateProgram(SOURCE, { allowFinale: true });
if (!accepted.ok) throw new Error('drum rejected: ' + accepted.errors.join('; '));
const scene = accepted.scene;
const WORD = scene.laws[0].phrase.id;

function run(e: Engine, ticks: number, frame: (e: Engine, i: number) => InputFrame): EngineEvent[] {
  const out: EngineEvent[] = [];
  for (let i = 0; i < ticks && !e.won; i++) out.push(...e.step(frame(e, i)));
  return out;
}
const quiet = (law: boolean) => (): InputFrame => ({ palms: [], covered: { [WORD]: law } });
/** Stand Pip still on her ledge first: she walks to her waiting place when the world opens. */
function settled(): Engine {
  const e = new Engine(scene);
  run(e, 120, quiet(true));
  expect(e.pilot.mode).toBe('ground');
  expect(e.pilot.walking).toBe(false);
  return e;
}

describe('reading a strike', () => {
  const drums = getLayout('drum_east').drums!;
  const slap = (r: StrikeReader, d: { x: number; y: number }, size: number, from: number, frames: number): number[] => {
    const out: number[] = [];
    const rest = d.y - 60 * size;
    for (let i = 0; i < 12; i++) out.push(...r.update([{ id: 1, lm: offeredHand(d.x, rest - from, -1, size) }], drums, DT));
    for (let i = 1; i <= frames; i++) out.push(...r.update([{ id: 1, lm: offeredHand(d.x, rest - from * (1 - i / frames), -1, size) }], drums, DT));
    for (let i = 0; i < 12; i++) out.push(...r.update([{ id: 1, lm: offeredHand(d.x, rest, -1, size) }], drums, DT));
    return out;
  };

  for (const size of [1, 2]) {
    it(`a fast slap that stops on a drum strikes it once (hand size ${size})`, () => {
      expect(slap(new StrikeReader(), drums[1], size, 190 * size, 6)).toEqual([1]);
    });
  }

  it('a slow lowering of the hand does not strike', () => {
    expect(slap(new StrikeReader(), drums[1], 1, 190, 60)).toEqual([]);
  });

  it('a slap that stops far from every drum does not strike', () => {
    expect(slap(new StrikeReader(), { x: 1300, y: 300 }, 1, 190, 6)).toEqual([]);
  });

  // A real beat does not stop on the drum: it goes through and stops below (Aswin, 16 December).
  const through = (r: StrikeReader, d: { x: number; y: number; r: number }, size: number, dx = 0, frames = 8, from = 200 * size, below = 260 * size): number[] => {
    const out: number[] = [];
    const y0 = d.y - from, y1 = d.y + below;
    for (let i = 0; i < 12; i++) out.push(...r.update([{ id: 1, lm: offeredHand(d.x + dx, y0, -1, size) }], drums, DT));
    for (let i = 1; i <= frames; i++) out.push(...r.update([{ id: 1, lm: offeredHand(d.x + dx, y0 + (y1 - y0) * (i / frames), -1, size) }], drums, DT));
    for (let i = 0; i < 40; i++) out.push(...r.update([{ id: 1, lm: offeredHand(d.x + dx, y1, -1, size) }], drums, DT));
    return out;
  };
  for (const size of [1, 2]) {
    it(`a beat that passes through the drum and stops well below it strikes once (hand size ${size})`, () => {
      expect(through(new StrikeReader(), drums[1], size)).toEqual([1]);
    });
  }

  it('passing fast beside a drum, or starting below it, does not strike', () => {
    expect(through(new StrikeReader(), drums[1], 1, 420)).toEqual([]);
    expect(through(new StrikeReader(), drums[1], 1, 0, 8, -80, 300)).toEqual([]);
  });

  it('beat after beat: a hand that lifts again strikes again', () => {
    const r = new StrikeReader();
    expect([...through(r, drums[0], 1), ...through(r, drums[0], 1)]).toEqual([0, 0]);
  });

  it('the same hand cannot strike twice within the refractory time', () => {
    const r = new StrikeReader();
    expect(slap(r, drums[0], 1, 190, 6)).toEqual([0]);
    expect(STRIKE.refractory).toBeGreaterThan(12);
  });
});

describe('the drum', () => {
  it('a model may write a drum law too, and it is proven both ways on both boards', () => {
    expect(validateProgram(SOURCE).ok).toBe(true);
    expect(validateProgram(SOURCE.replace('"drum_east"', '"gate_east"')).ok).toBe(false);
    for (const flip of [false, true]) {
      expect(solve(scene, { flip }).solved).toBe(true);
      expect(solve(scene, { flip, useLaw: false, maxSeconds: 30 }).solved).toBe(false);
    }
  });

  it('with the word uncovered, a ring reaches Pip and she only feels it', () => {
    const e = new Engine(scene);
    run(e, 120, quiet(false));
    const events = run(e, 60, (_q, i) => ({ palms: [], covered: { [WORD]: false }, strikes: i === 0 ? [0] : [] }));
    expect(events.map((q) => q.type)).toContain('wave_feel');
    expect(events.map((q) => q.type)).not.toContain('wave_kick');
    expect(e.pilot.platformId).toBe('floor');
    expect(eventLine(events.find((q) => q.type === 'wave_feel')!, scene)).toMatch(/does not move/);
  });

  it('each ledge\'s own drum throws her on to the next ledge, all the way to the crown', () => {
    const e = settled();
    for (const [k, to] of [[0, 'step'], [1, 'rise'], [2, 'crown']] as const) {
      expect(pickDrum(e)).toBe(k);
      run(e, 200, (_q, i) => ({ palms: [], covered: { [WORD]: true }, strikes: i === 0 ? [k] : [] }));
      expect(e.pilot.platformId).toBe(to);
      run(e, 150, quiet(true));
    }
    expect(e.misses).toBe(0);
  });

  it('a ring passes under her boots while she walks', () => {
    const e = new Engine(scene);
    // She starts walking to her waiting place at once; strike the drum straight away.
    const events = run(e, 40, (_q, i) => ({ palms: [], covered: { [WORD]: true }, strikes: i === 2 ? [0] : [] }));
    expect(events.map((q) => q.type)).not.toContain('wave_kick');
    expect(e.pilot.platformId).toBe('floor');
  });

  it('on the crown the star drums its pattern; a wrong answer makes it ask again, the right one opens the gate', () => {
    const e = settled();
    const calls: EngineEvent[] = [];
    for (const k of [0, 1, 2]) {
      calls.push(...run(e, 200, (_q, i) => ({ palms: [], covered: { [WORD]: true }, strikes: i === 0 ? [k] : [] })));
      calls.push(...run(e, 150, quiet(true)));
    }
    expect(e.pilot.platformId).toBe('crown');
    calls.push(...run(e, 400, (q) => (q.echo!.phase === 'listen' ? { palms: [], covered: {} } : quiet(true)())));
    const pattern = getLayout(scene.layoutId).echo!.pattern;
    expect(calls.filter((q) => q.type === 'call').map((q) => q.v)).toEqual(pattern);
    expect(e.echo!.phase).toBe('listen');
    expect(eventLine(calls.find((q) => q.type === 'call')!, scene)).toBe('The star beats the first drum.');
    // Wrong.
    const wrong = run(e, 2, (_q, i) => ({ palms: [], covered: {}, strikes: i === 0 ? [pattern[1]] : [] }));
    expect(wrong.map((q) => q.type)).toContain('echo_miss');
    expect(e.echo!.phase).toBe('call');
    // Right, after it asks again: the gate opens and she walks through to the goal.
    let n = 0;
    const end = run(e, 900, (q) => {
      if (q.echo!.phase === 'listen' && n < pattern.length && q.tick % 20 === 0) return { palms: [], covered: {}, strikes: [pattern[n++]] };
      return { palms: [], covered: {} };
    });
    const types = end.map((q) => q.type);
    expect(types).toContain('echo_done');
    expect(types).toContain('gate_open');
    expect(e.won).toBe(true);
  });

  it('a player who stands still too long is shown which drum to slap', () => {
    const e = new Engine(scene);
    run(e, DRUM_DELAY + 120, quiet(false));
    const cue = coachCue(e, { holding: false, oneHand: false, locked: false });
    expect(cue?.drum).toBe(true);
    expect(cue?.text).toMatch(/Cover NEVER first/);
    const d = getLayout(scene.layoutId).drums![0];
    expect([cue!.x, cue!.y]).toEqual([d.x, d.y]);
  });
});
