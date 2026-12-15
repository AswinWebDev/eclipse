import { describe, expect, it } from 'vitest';
import { StoryDirector, type StoryState } from '../src/story/director.ts';
import { LINES, LINE, subtitle } from '../src/story/script.ts';
import { CHAMBERS } from '../src/openui/fixtures.ts';
import { Engine } from '../src/game/engine.ts';
import { flatPalm } from '../src/game/bots.ts';
import { validateProgram } from '../src/openui/validate.ts';
import type { EngineEvent, EngineEventType } from '../src/game/types.ts';

const ev = (type: EngineEventType, extra: Partial<EngineEvent> = {}): EngineEvent => ({ type, tick: 0, ...extra });
const idle = (t: number, more: Partial<StoryState> = {}): StoryState => ({ t, pilotMode: 'drift', pilotModeT: 0, covered: false, lost: false, coach: 0, ...more });

/** Runs the director like the game does: every 1/60 s, each line holding the stage for 2 s. */
function play(d: StoryDirector, from: number, to: number, events: Record<number, EngineEvent[]> = {}, state: (t: number) => Partial<StoryState> = () => ({})): { id: string; t: number }[] {
  const out: { id: string; t: number }[] = [];
  for (let i = Math.round(from * 60); i <= Math.round(to * 60); i++) {
    const t = i / 60;
    for (const e of events[i] ?? []) d.event(e, t);
    const id = d.tick(idle(t, state(t)));
    if (id) { out.push({ id, t }); d.hold(t + 2); }
  }
  return out;
}

describe("Pip's script", () => {
  it('every line has a unique id and readable words without performance directions', () => {
    expect(new Set(LINES.map((l) => l.id)).size).toBe(LINES.length);
    for (const l of LINES) {
      const s = subtitle(l);
      expect(s, l.id).not.toMatch(/[[\]]/);
      expect(s.length, l.id).toBeGreaterThan(3);
      expect(s.length, l.id).toBeLessThanOrEqual(80);
    }
    expect(subtitle(LINE.catch_caught)).toBe("You caught me! Hi. I'm Pip.");
  });

  it('every chamber has an opening line, and every chamber but the ending a rescue line', () => {
    for (const c of CHAMBERS) {
      if (c.id === 'ending') { expect(LINE.ending_start).toBeDefined(); continue; }
      expect(LINE[`${c.id}_start`], c.id).toBeDefined();
      expect(LINE[`${c.id}_win`], c.id).toBeDefined();
    }
  });
});

describe('when Pip speaks', () => {
  it('opens a chamber once the law is written, not at once', () => {
    const d = new StoryDirector();
    d.load('catch', 0);
    expect(play(d, 0, 2)).toEqual([]);
    expect(play(d, 2.01, 3).map((x) => x.id)).toEqual(['catch_start']);
  });

  it('the first chamber teaches: after a fall through the palm, she points at the law', () => {
    const d = new StoryDirector();
    d.load('catch', 0);
    const said = play(d, 0, 12, { [5 * 60]: [ev('fallthrough')], [7 * 60]: [ev('miss')], [8 * 60]: [ev('rewind_done')] }).map((x) => x.id);
    expect(said).toEqual(['catch_start', 'catch_through', 'catch_hint']);
  });

  it('the catch is greeted, the carry is encouraged, the rescue is thanked, each once', () => {
    const d = new StoryDirector();
    d.load('catch', 0);
    const land = ev('land', { slot: 0 });
    const said = play(d, 0, 20, { [4 * 60]: [ev('law_on')], [6 * 60]: [land], [6 * 60 + 30]: [land], [16 * 60]: [ev('win')] }, (t) => (t > 6 ? { pilotMode: 'palm', pilotModeT: Math.round((t - 6) * 60) } : {})).map((x) => x.id);
    expect(said).toEqual(['catch_start', 'catch_law', 'catch_caught', 'catch_carry', 'catch_win']);
  });

  it('never talks over herself, and drops chatter that has gone stale', () => {
    const d = new StoryDirector();
    d.load('clock', 0);
    // Two reactions arrive while the opening line is still being spoken.
    const out: string[] = [];
    let busyTill = 0;
    for (let i = 0; i <= 15 * 60; i++) {
      const t = i / 60;
      if (i === 150) { d.event(ev('miss'), t); d.event(ev('miss'), t); d.event(ev('bridge_lock'), t); }
      const id = d.tick(idle(t));
      if (id) { expect(t).toBeGreaterThanOrEqual(busyTill); out.push(id); busyTill = t + 6; d.hold(busyTill); }
    }
    // The opening holds the stage until 8.2 s: the bridge remark (2 s life) and the miss remark (3 s) have expired by then.
    expect(out).toEqual(['clock_start']);
  });

  it('a rescue clears pending chatter and is always said', () => {
    const d = new StoryDirector();
    d.load('bell', 0);
    const said = play(d, 0, 10, { [3 * 60]: [ev('miss'), ev('miss')], [3 * 60 + 1]: [ev('bell'), ev('win')] }).map((x) => x.id);
    expect(said).toEqual(['bell_start', 'bell_win']);
  });

  it('notices lost hands, and their return, but not every time', () => {
    const d = new StoryDirector();
    d.load('tide', 0);
    const said = play(d, 0, 40, {}, (t) => ({ lost: (t > 5 && t < 9) || (t > 12 && t < 14) || (t > 31 && t < 33) })).map((x) => x.id);
    expect(said).toEqual(['tide_start', 'any_lost', 'any_back', 'any_lost', 'any_back']);
  });

  it('asks for a hand when the guide has been up for a while', () => {
    const d = new StoryDirector();
    d.load('threshold', 0);
    const said = play(d, 0, 20, {}, (t) => ({ coach: t > 8 ? t - 8 : 0 })).map((x) => x.id);
    expect(said).toEqual(['threshold_start', 'any_wait']);
  });

  it('the ending: the reveal, the answer, freedom and goodbye, in order', () => {
    const d = new StoryDirector();
    d.load('ending', 0);
    const said = play(d, 0, 30, { [8 * 60]: [ev('escape_latch')], [20 * 60]: [ev('salute'), ev('vanish'), ev('win')] }).map((x) => x.id);
    expect(said).toEqual(['ending_start', 'ending_answer', 'ending_free', 'ending_bye']);
  });

  it('a generated sky gets a greeting and no chamber lines', () => {
    const d = new StoryDirector();
    d.load(null, 0);
    expect(play(d, 0, 10, { [5 * 60]: [ev('win')] }).map((x) => x.id)).toEqual(['any_sky']);
  });

  it('follows a real first catch from the engine', () => {
    const r = validateProgram(CHAMBERS[0].source, { skipPhysics: true });
    if (!r.ok) throw new Error('catch rejected');
    const e = new Engine(r.scene);
    const d = new StoryDirector();
    d.load('catch', 0);
    const said: string[] = [];
    let hold = 0;
    for (let i = 0; i < 60 * 14; i++) {
      const t = i / 60;
      // A palm under the astronaut; the word covered from 4 s on, after the first fall.
      const covered = t > 6;
      for (const x of e.step({ palms: [flatPalm(1060, 620)], covered: { negation: covered } })) d.event(x, t);
      const id = d.tick({ t, pilotMode: e.pilot.mode, pilotModeT: e.pilot.modeT, covered, lost: false, coach: 0 });
      if (id && t >= hold) { said.push(id); hold = t + 1.5; d.hold(hold); }
    }
    expect(said[0]).toBe('catch_start');
    expect(said).toContain('catch_caught');
    expect(said.indexOf('catch_caught')).toBeGreaterThan(said.indexOf('catch_start'));
  });
});

describe('the opening', () => {
  it('lines are in order, inside the opening, and do not overlap', async () => {
    const { INTRO } = await import('../src/render/intro.ts');
    const { statSync } = await import('node:fs');
    let last = -1;
    for (const l of INTRO.lines) {
      expect(LINE[l.id], l.id).toBeDefined();
      expect(l.at).toBeGreaterThan(last);
      last = l.at;
    }
    expect(last).toBeLessThan(INTRO.fade);
    // Every line has a recording, about 16 KB a second at 128 kbit/s; the opening's are long enough to fit between cues.
    for (const line of LINES) expect(statSync(`public/audio/voice/${line.id}.mp3`).size, line.id).toBeGreaterThan(8000);
  });

  it('Pip is in the capsule until it breaks, then comes to rest near the middle', async () => {
    const { INTRO, pipAt, handsUp, fadeOut } = await import('../src/render/intro.ts');
    expect(pipAt(INTRO.crash - 0.01).inShip).toBe(true);
    expect(pipAt(INTRO.crash + 0.01).inShip).toBe(false);
    const rest = pipAt(INTRO.length);
    expect(Math.abs(rest.x - 800)).toBeLessThan(5);
    expect(rest.rot).toBeCloseTo(0, 3);
    expect(handsUp(INTRO.hands - 1)).toBe(0);
    expect(handsUp(INTRO.length)).toBe(1);
    expect(fadeOut(INTRO.fade)).toBe(0);
    expect(fadeOut(INTRO.length)).toBe(1);
  });
});
