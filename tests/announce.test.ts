import { describe, expect, it } from 'vitest';
import { eventLine, lawSentence, sceneLine } from '../src/app/announce.ts';
import { Engine } from '../src/game/engine.ts';
import { flatPalm } from '../src/game/bots.ts';
import type { EngineEvent, EngineEventType } from '../src/game/types.ts';
import { CHAMBERS } from '../src/openui/fixtures.ts';
import { validateProgram } from '../src/openui/validate.ts';

const scenes = CHAMBERS.map((c) => {
  const r = validateProgram(c.source, { allowFinale: true });
  if (!r.ok) throw new Error(`${c.id} was rejected`);
  return { id: c.id, title: c.title, scene: r.scene };
});
const scene = (id: string) => scenes.find((s) => s.id === id)!.scene;
const ev = (type: EngineEventType, extra: Partial<EngineEvent> = {}): EngineEvent => ({ type, tick: 0, ...extra });

describe('the status lines for screen readers', () => {
  it('reads every law as a clean sentence, covered and uncovered', () => {
    const read = (id: string) => { const law = scene(id).laws[0]; return [lawSentence(law, false), lawSentence(law, true)]; };
    expect(read('catch')).toEqual(['YOUR HAND IS NOT SOLID.', 'YOUR HAND IS SOLID.']);
    expect(read('bell')).toEqual(['YOUR PALM IS NEVER BOUNCY.', 'YOUR PALM IS BOUNCY.']);
    expect(read('tide')).toEqual(['EVERYTHING EXCEPT YOU FLOATS.', 'EVERYTHING FLOATS.']);
    expect(read('clock')).toEqual(['THE BRIDGE MOVES ONLY IN DARKNESS.', 'THE BRIDGE MOVES.']);
    expect(read('threshold')).toEqual(['THE GATE OPENS ONLY FOR STARS.', 'THE GATE OPENS.']);
    // The ending replaces its word instead of deleting it.
    expect(read('ending')).toEqual(['NOTHING CAN ESCAPE THIS WORLD.', 'YOU CAN ESCAPE THIS WORLD.']);
  });

  it('introduces a scene with its name, its law and what is asked', () => {
    expect(sceneLine('The catch', scene('catch'))).toBe('The catch. YOUR HAND IS NOT SOLID. Carry the astronaut to the broken arch.');
  });

  it('says how the law reads when its word is covered and uncovered', () => {
    expect(eventLine(ev('law_on', { id: 'negation' }), scene('catch'))).toBe('The law now reads: YOUR HAND IS SOLID.');
    expect(eventLine(ev('law_off', { id: 'negation' }), scene('catch'))).toBe('The law reads again: YOUR HAND IS NOT SOLID.');
    expect(eventLine(ev('law_on', { id: 'no_such_word' }), scene('catch'))).toBeNull();
  });

  it('tells a palm landing from a ledge landing, and stays quiet for footsteps', () => {
    expect(eventLine(ev('land', { slot: 0 }), scene('catch'))).toBe('The astronaut lands on your palm.');
    expect(eventLine(ev('land'), scene('catch'))).toBe('The astronaut lands on a ledge.');
    expect(eventLine(ev('footstep'), scene('catch'))).toBeNull();
    expect(eventLine(ev('rewind_done'), scene('catch'))).toBeNull();
  });

  it('does not announce a rescue twice where the bell or the portal already did', () => {
    expect(eventLine(ev('win'), scene('catch'))).toBe('The astronaut is safe, and waves.');
    expect(eventLine(ev('win'), scene('bell'))).toBeNull();
    expect(eventLine(ev('win'), scene('ending'))).toBeNull();
  });

  it('describes the first catch in order: through the palm, then caught on the same palm', () => {
    const e = new Engine(scene('catch'));
    const spawn = e.layout.spawn;
    const said: string[] = [];
    const run = (ticks: number, covered: boolean): void => {
      for (let i = 0; i < ticks; i++) {
        for (const event of e.step({ palms: [flatPalm(spawn.x, 620)], covered: { negation: covered } })) {
          const line = eventLine(event, e.scene);
          if (line) said.push(line);
        }
      }
    };
    run(260, false);
    expect(said).toContain('The astronaut lets go and falls.');
    expect(said).toContain('The astronaut falls through your palm.');
    expect(said).not.toContain('The astronaut lands on your palm.');
    run(420, true);
    expect(said).toContain('The law now reads: YOUR HAND IS SOLID.');
    expect(said).toContain('The astronaut lands on your palm.');
    expect(said.indexOf('The astronaut falls through your palm.')).toBeLessThan(said.indexOf('The astronaut lands on your palm.'));
  });
});
