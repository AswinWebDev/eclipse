import { describe, expect, it } from 'vitest';
import { Engine } from '../src/game/engine.ts';
import { flatPalm } from '../src/game/bots.ts';
import { CHAMBERS } from '../src/openui/fixtures.ts';
import { validateProgram } from '../src/openui/validate.ts';
import { palmContour, uprightHand } from '../src/input/handGeometry.ts';
import { surfaceY } from '../src/game/engine.ts';
import { COACH_DELAY, LAMP_DELAY, ONE_HAND_DELAY, SIGN_DELAY, coachCue, looksOneHanded, sameCue } from '../src/app/coach.ts';
import type { EngineEvent, InputFrame, PalmInput, SceneSpec } from '../src/game/types.ts';

const sceneOf = (id: string): SceneSpec => {
  const c = CHAMBERS.find((q) => q.id === id)!;
  const r = validateProgram(c.source, { allowFinale: true, skipPhysics: true });
  if (!r.ok) throw new Error(r.errors.join('; '));
  return r.scene;
};
const wordOf = (scene: SceneSpec): string => scene.laws[0].phrase.id;

function run(e: Engine, ticks: number, input: (e: Engine) => InputFrame): EngineEvent[] {
  const out: EngineEvent[] = [];
  for (let i = 0; i < ticks; i++) out.push(...e.step(input(e)));
  return out;
}

/** A hand held exactly where the game draws its guide: an open, upright hand with its landing edge on the spot. */
function guideHand(x: number, y: number, size: number, slot = 0): PalmInput {
  const side = x >= 800 ? 1 : -1;
  const at0 = uprightHand(0, 0, side, size);
  const edge = palmContour(at0);
  const mid = (edge[0].x + edge[edge.length - 1].x) / 2;
  const dx = x - mid, dy = y - surfaceY(edge, mid);
  return { slot, pts: palmContour(at0.map((p) => ({ x: p.x + dx, y: p.y + dy }))) };
}

const two = { holding: true, oneHand: false, locked: false };

describe('the first real playtest: one hand on the word, nothing to land on', () => {
  const scene = sceneOf('catch');

  it('the astronaut waits for ever, and says where a palm is wanted', () => {
    const e = new Engine(scene);
    const events = run(e, 600, () => ({ palms: [], covered: { negation: true } }));
    expect(events.map((q) => q.type)).toEqual(['law_on']);
    expect(e.pilot.mode).toBe('drift');
    expect(e.misses).toBe(0);
    expect(e.want).toMatchObject({ x: e.layout.spawn.x, y: e.layout.liftTop + 230, ticks: 600 });
  });

  it('the cue appears after a moment and names the other hand', () => {
    const e = new Engine(scene);
    run(e, COACH_DELAY - 1, () => ({ palms: [], covered: { negation: true } }));
    expect(coachCue(e, two)).toBeNull();
    run(e, 1, () => ({ palms: [], covered: { negation: true } }));
    const cue = coachCue(e, two)!;
    expect(cue).toMatchObject({ x: 1060, y: 560, side: 1 });
    expect(cue.text).toMatch(/other hand/i);
    // With no hand on the word the same spot is offered in plainer words.
    expect(coachCue(e, { ...two, holding: false })!.text).toBe('Hold an open hand here');
  });

  it('a single hand that keeps holding is offered one-hand play; a player with two hands is not', () => {
    const e = new Engine(scene);
    run(e, ONE_HAND_DELAY - 1, () => ({ palms: [], covered: { negation: true } }));
    expect(looksOneHanded(e, { ...two, maxHands: 1 })).toBe(false);
    run(e, 1, () => ({ palms: [], covered: { negation: true } }));
    expect(looksOneHanded(e, { ...two, maxHands: 1 })).toBe(true);
    expect(looksOneHanded(e, { ...two, maxHands: 2 })).toBe(false);
    expect(looksOneHanded(e, { ...two, holding: false, maxHands: 1 })).toBe(false);
    expect(looksOneHanded(e, { ...two, oneHand: true, maxHands: 1 })).toBe(false);
  });

  it('in one-hand play the words follow the lock', () => {
    const e = new Engine(scene);
    run(e, COACH_DELAY, () => ({ palms: [], covered: { negation: true } }));
    expect(coachCue(e, { holding: true, oneHand: true, locked: false })!.text).toBe('Keep holding to lock the word');
    expect(coachCue(e, { holding: true, oneHand: true, locked: true })!.text).toBe('Locked. Now bring your hand here');
  });

  for (const size of [1.3, 2.6]) {
    it(`covering first and then putting the other hand on the guide ends in a catch (hand size ${size})`, () => {
      const e = new Engine(scene);
      run(e, 200, () => ({ palms: [], covered: { negation: true } }));
      const w = e.want!;
      const events = run(e, 240, () => ({ palms: [guideHand(w.x, w.y, size)], covered: { negation: true } }));
      const types = events.map((q) => q.type);
      expect(types).toContain('fall');
      expect(types).toContain('land');
      expect(types).not.toContain('miss');
      expect(types).not.toContain('fallthrough');
      expect(e.pilot.mode).toBe('palm');
      // Caught: nothing is wanted any more, so the guide goes away.
      expect(e.want).toBeNull();
      expect(coachCue(e, two)).toBeNull();
    });
  }

  it('a palm that is in range but not under the astronaut does not hide the guide', () => {
    const e = new Engine(scene);
    run(e, 40, () => ({ palms: [flatPalm(400, 620)], covered: { negation: true } }));
    expect(e.pilot.mode).toBe('drift');
    expect(e.want).toMatchObject({ x: 1060, ticks: 40 });
    // A palm held too high to hold anything does not count either.
    const f = new Engine(scene);
    run(f, 40, () => ({ palms: [flatPalm(1060, 250)], covered: { negation: true } }));
    expect(f.want).toMatchObject({ x: 1060, ticks: 40 });
  });

  it('the guide stays away while a palm is in place, and through a fall and its rewind until they wait again', () => {
    const e = new Engine(scene);
    let seen = 0;
    // The designed order: a palm first, the law still standing. They fall through and come back.
    const events = run(e, 420, (q) => { if (q.want) seen++; return { palms: [flatPalm(1060, 620)], covered: {} }; });
    expect(events.some((q) => q.type === 'fallthrough')).toBe(true);
    expect(events.some((q) => q.type === 'miss')).toBe(true);
    expect(seen).toBe(0);
  });
});

describe('the guide is always a place the astronaut accepts', () => {
  for (const c of CHAMBERS) {
    for (const flip of [false, true]) {
      it(`${c.id}${flip ? ' (mirrored)' : ''}: a hand on the guide is stepped on to or caught on`, () => {
        const scene = sceneOf(c.id);
        const id = wordOf(scene);
        const finale = scene.goal.type === 'escape';
        const e = new Engine(scene, { flip });
        // Left alone, with the ending's word covered once so that its portal may open.
        run(e, 900, (q) => ({ palms: [], covered: { [id]: finale && q.tick < 60 } }));
        if (scene.laws[0].effect === 'move_bridge') {
          // The bridge is stopped by letting go of a word. No palm is ever asked for.
          expect(e.want).toBeNull();
          return;
        }
        if (scene.laws[0].effect === 'sound_lifts') {
          // At the drum a strike is wanted, never a palm; the guide is a flat hand over the drum that throws her higher.
          expect(e.want).toBeNull();
          const cue = coachCue(e, { holding: false, oneHand: false, locked: false });
          expect(cue?.drum).toBe(true);
          return;
        }
        if (scene.laws[0].effect === 'hold_star') {
          // In the dark a star is wanted in a ring, never a palm; the guide is a pinching hand at the ring Pip needs first.
          expect(e.want).toBeNull();
          expect(e.waitLamp).toBeGreaterThan(LAMP_DELAY);
          const cue = coachCue(e, { holding: false, oneHand: false, locked: false });
          expect(cue?.pinch).toBe(true);
          expect(cue!.x).toBe(e.layout.lamps![0].x);
          expect(cue!.text).toMatch(/^Cover NEVER first/);
          return;
        }
        if (scene.laws[0].effect === 'follow_sign') {
          // At the crossroads a sign is wanted, never a palm; the sign guide shows in the sky, clear of the law.
          expect(e.want).toBeNull();
          expect(e.waitSign).toBeGreaterThan(SIGN_DELAY);
          const cue = coachCue(e, { holding: false, oneHand: false, locked: false });
          expect(cue?.sign).toBe(true);
          expect(cue!.x > 800).toBe(e.layout.lawSide === 'left');
          return;
        }
        expect(e.want, 'the astronaut should be waiting for a palm').not.toBeNull();
        const w = e.want!;
        expect(w.ticks).toBeGreaterThan(COACH_DELAY);
        expect(w.y).toBeGreaterThanOrEqual(e.layout.liftTop);
        expect(w.x).toBeGreaterThan(120);
        expect(w.x).toBeLessThan(1480);
        for (const size of [1.3, 2.6]) {
          const f = new Engine(scene, { flip });
          run(f, 900, (q) => ({ palms: [], covered: { [id]: finale && q.tick < 60 } }));
          const solid = scene.laws[0].effect === 'solid_palm';
          const events = run(f, 240, () => ({ palms: [guideHand(w.x, w.y, size)], covered: { [id]: solid } }));
          const types = events.map((q) => q.type);
          expect(types.includes('board') || types.includes('land'), `size ${size}: ${types.join(',')}`).toBe(true);
          expect(types).not.toContain('miss');
        }
      });
    }
  }
});

describe('cue bookkeeping', () => {
  it('compares cues by value, so the screen is only told when something changed', () => {
    const a = { x: 1, y: 2, side: 1 as const, text: 'a' };
    expect(sameCue(null, null)).toBe(true);
    expect(sameCue(a, null)).toBe(false);
    expect(sameCue(a, { ...a })).toBe(true);
    expect(sameCue(a, { ...a, text: 'b' })).toBe(false);
  });

  it('never shows a cue after the rescue', () => {
    const scene = sceneOf('catch');
    const e = new Engine(scene);
    run(e, 300, () => ({ palms: [], covered: {} }));
    expect(coachCue(e, { holding: false, oneHand: false, locked: false })).not.toBeNull();
    e.won = true;
    expect(coachCue(e, { holding: false, oneHand: false, locked: false })).toBeNull();
  });
});
