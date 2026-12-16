// The two gestures beyond covering (finger signs at the road, drums) are offered
// to the model writing "Another sky", through the same request and the same gate.
import { describe, expect, it } from 'vitest';
import { SYSTEM_PROMPT, buildUserMessage, parseSkyRequest } from '../server/prompt.ts';
import { COMBOS } from '../src/game/layouts.ts';
import { CONSTELLATIONS } from '../src/game/types.ts';
import { REPLAYS } from '../src/openui/fixtures.ts';
import { validateProgram } from '../src/openui/validate.ts';
import { StoryDirector } from '../src/story/director.ts';
import type { EngineEvent, EngineEventType } from '../src/game/types.ts';

const request = (constellation: string): { allowedCombinations: { layoutId: string; effect: string; goal: { type: string; anchorId: string } }[]; words: Record<string, { phrase: string[] }[]> } =>
  JSON.parse(buildUserMessage(parseSkyRequest({ constellation, seed: 7, previousIds: [] })).split('\n').slice(1).join('\n'));

describe('the model may write sign and drum skies', () => {
  it('every constellation in the picker has an allowed combination and a recorded replay that passes the gate', () => {
    for (const c of CONSTELLATIONS) {
      // Earth listens first and may then use any combination; its replay carries what was heard.
      if (c !== 'earth') expect(COMBOS.some((k) => k.constellation === c), c).toBe(true);
      const r = REPLAYS.find((x) => x.constellation === c);
      expect(r, `${c} has no replay`).toBeTruthy();
      expect(r!.note).toMatch(/^recorded: /);
      expect(validateProgram(r!.source, { heard: r!.heard }).ok, c).toBe(true);
      // The star chose where to listen, then each place went through Monid: discover, inspect, run, read.
      if (c === 'earth') {
        const kinds = r!.trail!.map((t) => t.kind);
        expect(kinds[0]).toBe('choose');
        for (const k of ['discover', 'inspect', 'run', 'read'] as const) expect(kinds.filter((x) => x === k).length, k).toBe(2);
      }
    }
  });

  it('the road asks for a numbered-path law on either board, with numerals a hand can show', () => {
    const q = request('road');
    expect(new Set(q.allowedCombinations.map((a) => a.layoutId))).toEqual(new Set(['cross_east', 'cross_west']));
    expect(q.allowedCombinations.every((a) => a.effect === 'follow_sign' && a.goal.type === 'reach_island')).toBe(true);
    expect(q.words.follow_sign[0].phrase).toEqual(['ONE', 'TWO', 'THREE', 'FIVE']);
  });

  it('the drum asks for a sound law on either board', () => {
    const q = request('drum');
    expect(new Set(q.allowedCombinations.map((a) => a.layoutId))).toEqual(new Set(['drum_east', 'drum_west']));
    expect(q.allowedCombinations.every((a) => a.effect === 'sound_lifts' && a.goal.type === 'answer_star')).toBe(true);
  });

  it('the system prompt tells the model what a counted numeral and a sound law mean', () => {
    expect(SYSTEM_PROMPT).toMatch(/follow_sign: EclipseWord\.text is a numeral/);
    expect(SYSTEM_PROMPT).toMatch(/sound_lifts: covering the phrase/);
  });

  it('a model cannot smuggle a gesture into the wrong place, or two laws into one sky', () => {
    const road = REPLAYS.find((r) => r.constellation === 'road')!.source;
    expect(validateProgram(road.replace('"cross_east"', '"bell_east"')).ok).toBe(false);
    expect(validateProgram(road.replace('"follow_sign"', '"solid_palm"')).ok).toBe(false);
    expect(validateProgram(road.replace('[roadmark]', '[roadmark, roadmark]')).ok).toBe(false);
  });
});

describe('Pip in a generated sky', () => {
  const ev = (type: EngineEventType, extra: Partial<EngineEvent> = {}): EngineEvent => ({ type, tick: 0, ...extra });
  const said = (d: StoryDirector, events: Record<number, EngineEvent[]> = {}): string[] => {
    const out: string[] = [];
    for (let i = 0; i <= 60 * 30; i++) {
      const t = i / 60;
      for (const e of events[i] ?? []) d.event(e, t);
      const id = d.tick({ t, pilotMode: 'ground', pilotModeT: 0, covered: false, lost: false, coach: 0 });
      if (id) { out.push(id); d.hold(t + 2); }
    }
    return out;
  };

  it('on a generated road she asks for fingers, and reacts to a sign and a broken path', () => {
    const d = new StoryDirector();
    d.load(null, 0, 'follow_sign');
    const lines = said(d, { 600: [ev('sign', { v: 2 })], 900: [ev('miss')], 1200: [ev('win')] });
    expect(lines.slice(0, 2)).toEqual(['any_sky', 'crossroads_mute']);
    expect(lines).toContain('crossroads_sign');
    expect(lines).toContain('crossroads_broken');
    // The chamber's rescue line belongs to the story, not to a generated sky.
    expect(lines).not.toContain('crossroads_win');
  });

  it('on a generated drum sky she meets the drums, and reacts to the star calling', () => {
    const d = new StoryDirector();
    d.load(null, 0, 'sound_lifts');
    const lines = said(d, { 600: [ev('wave_kick')], 900: [ev('call', { v: 0 })], 1100: [ev('listen')] });
    expect(lines.slice(0, 2)).toEqual(['any_sky', 'drum_start']);
    expect(lines).toEqual(expect.arrayContaining(['drum_kick', 'drum_call', 'drum_listen']));
    expect(lines).not.toContain('drum_win');
  });

  it('on any other generated sky she says only that it is new', () => {
    const d = new StoryDirector();
    d.load(null, 0, 'bounce_palm');
    expect(said(d, { 600: [ev('sign', { v: 2 }), ev('call', { v: 0 })] })).toEqual(['any_sky']);
  });
});
