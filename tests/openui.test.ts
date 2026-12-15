import { describe, expect, it } from 'vitest';
import { Engine } from '../src/game/engine.ts';
import { CHAMBERS } from '../src/openui/fixtures.ts';
import { coreLibrary, validateProgram } from '../src/openui/validate.ts';
import { flatPalm } from '../src/game/bots.ts';

const FIXTURE = CHAMBERS[0].source;

describe('the OpenUI gate', () => {
  it('accepts the checked-in fixture and derives the scene from the component tree', () => {
    const r = validateProgram(FIXTURE);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.tree.typeName).toBe('Sky');
    expect(r.scene).toEqual({
      layoutId: 'arch_left',
      laws: [{ id: 'catch', prefix: 'YOUR HAND IS ', suffix: ' SOLID.', effect: 'solid_palm', phrase: { id: 'negation', text: 'NOT', replacement: '' } }],
      goal: { type: 'reach_arch', anchorId: 'west_ledge' },
    });
    expect(r.ids.words).toEqual(['negation']);
    expect(r.solveTicks).toBeGreaterThan(0);
  });

  it('accepts every chamber and the ending', () => {
    for (const c of CHAMBERS) {
      const r = validateProgram(c.source, { allowFinale: true });
      expect(r.ok, `${c.id}: ${r.ok ? '' : r.errors.join('; ')}`).toBe(true);
    }
  });

  it('accepts a fenced response with a line of prose around it', () => {
    const r = validateProgram('Here is your sky:\n```openui\n' + FIXTURE + '\n```\nEnjoy.');
    expect(r.ok).toBe(true);
  });

  it('rejects an unsupported law', () => {
    const r = validateProgram(FIXTURE.replace('"solid_palm"', '"antigravity"'));
    expect(r.ok).toBe(false);
    if (!r.ok) { expect(r.stage).toBe('schema'); expect(r.errors.join(' ')).toMatch(/type-mismatch|effect/); }
  });

  it('rejects an unknown component', () => {
    const r = validateProgram(FIXTURE.replace('Goal("reach_arch", "west_ledge")', 'Laser("reach_arch", "west_ledge")'));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.stage).toBe('schema');
  });

  it('rejects truncated output at every cut point without activating anything', () => {
    for (let cut = 1; cut < FIXTURE.length - 1; cut += 7) {
      const r = validateProgram(FIXTURE.slice(0, cut));
      expect(r.ok, `cut at ${cut}: ${JSON.stringify(FIXTURE.slice(0, cut).slice(-24))}`).toBe(false);
    }
  });

  it('rejects cyclic and unresolved references', () => {
    const cyc = validateProgram(`root = Sky("arch_left", [a], g)\na = Law("catch", "YOUR HAND IS ", a, " SOLID.", "solid_palm")\ng = Goal("reach_arch", "west_ledge")`);
    expect(cyc.ok).toBe(false);
    const missing = validateProgram(`root = Sky("arch_left", [a], g)\na = Law("catch", "YOUR HAND IS ", w, " SOLID.", "solid_palm")\ng = Goal("reach_arch", "west_ledge")`);
    expect(missing.ok).toBe(false);
  });

  it('rejects an unreachable goal', () => {
    const anchor = validateProgram(FIXTURE.replace('"west_ledge"', '"moon_base"'));
    expect(anchor.ok).toBe(false);
    if (!anchor.ok) { expect(anchor.stage).toBe('rules'); expect(anchor.errors.join(' ')).toMatch(/unreachable goal/); }
    // A ghost-palm law in the bell layout: the bell stays out of reach either way.
    const combo = validateProgram(`root = Sky("bell_east", [a], g)\na = Law("catch", "YOUR HAND IS ", w, " SOLID.", "solid_palm")\nw = EclipseWord("negation", "NOT", "")\ng = Goal("ring_bell", "high_bell")`);
    expect(combo.ok).toBe(false);
    if (!combo.ok) expect(combo.errors.join(' ')).toMatch(/unsupported combination/);
  });

  it('rejects text that does not match the physics it switches', () => {
    const r = validateProgram(FIXTURE.replace('"solid_palm"', '"bounce_palm"'));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.stage).toBe('rules');
    const long = validateProgram(FIXTURE.replace('" SOLID."', '" SOLID AND ALSO EXTREMELY LONG WINDED TODAY."'));
    expect(long.ok).toBe(false);
  });

  it('rejects reused ids, extra laws and the ending law', () => {
    expect(validateProgram(FIXTURE, { previousIds: ['negation'] }).ok).toBe(false);
    expect(validateProgram(FIXTURE.replace('"negation"', '"catch"')).ok).toBe(false);
    const two = validateProgram(`root = Sky("arch_left", [a, b], g)\na = Law("catch", "YOUR HAND IS ", w, " SOLID.", "solid_palm")\nw = EclipseWord("negation", "NOT", "")\nb = Law("catch2", "YOUR PALM IS ", v, " REAL.", "solid_palm")\nv = EclipseWord("never", "NEVER", "")\ng = Goal("reach_arch", "west_ledge")`);
    expect(two.ok).toBe(false);
    expect(validateProgram(CHAMBERS.find((c) => c.id === 'ending')!.source).ok).toBe(false);
    expect(validateProgram(CHAMBERS.find((c) => c.id === 'ending')!.source, { allowFinale: true }).ok).toBe(true);
  });

  it('follows the program: changing the effect and its matching text changes the physics', () => {
    const edited = `root = Sky("bell_east", [l], g)\nl = Law("catch", "YOUR PALM IS ", negation, " BOUNCY.", "bounce_palm")\nnegation = EclipseWord("negation", "NOT", "")\ng = Goal("ring_bell", "high_bell")`;
    const a = validateProgram(FIXTURE), b = validateProgram(edited);
    expect(a.ok && b.ok).toBe(true);
    if (!a.ok || !b.ok) return;
    const ea = new Engine(a.scene), eb = new Engine(b.scene);
    const input = { palms: [flatPalm(800, 600)], covered: { negation: true } };
    ea.step(input); eb.step(input);
    expect(ea.flags.palmSolid).toBe(true);
    expect(ea.flags.palmBouncy).toBe(false);
    expect(eb.flags.palmBouncy).toBe(true);
    const off = { palms: [flatPalm(800, 600)], covered: { negation: false } };
    ea.step(off); eb.step(off);
    expect(ea.flags.palmSolid).toBe(false);
    expect(eb.flags.palmSolid).toBe(true);
    expect(eb.flags.palmBouncy).toBe(false);
  });

  it('generates model instructions from the same schema', () => {
    const prompt = coreLibrary.prompt({ examples: [FIXTURE] });
    expect(prompt).toContain('Sky(layoutId:');
    expect(prompt).toContain('Law(id: string, prefix: string, phrase: EclipseWord, suffix: string, effect:');
    expect(prompt).toContain('EclipseWord(id: string, text: string, replacement: string)');
    expect(prompt).toContain('"solid_palm"');
  });
});
