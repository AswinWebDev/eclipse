import { describe, expect, it } from 'vitest';
import { Progress, parSeconds, rate } from '../src/app/progress.ts';
import { REGIONS, chambersIn, regionOf } from '../src/game/regions.ts';
import { CHAMBERS } from '../src/openui/fixtures.ts';

function memory(): Pick<Storage, 'getItem' | 'setItem'> & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => { data.set(k, v); } };
}

describe('stars for a rescue', () => {
  it('one for the rescue, one for no falls, one for being quick', () => {
    expect(rate(0, 20, 30)).toMatchObject({ stars: 3, noFalls: true, quick: true });
    expect(rate(2, 20, 30)).toMatchObject({ stars: 2, noFalls: false, quick: true });
    expect(rate(0, 45, 30)).toMatchObject({ stars: 2, noFalls: true, quick: false });
    expect(rate(1, 99, 30).stars).toBe(1);
  });

  it('the target time is generous: well above what the reference player needs, never under 25 s', () => {
    expect(parSeconds(600)).toBe(35);
    expect(parSeconds(60)).toBe(25);
    expect(parSeconds(742)).toBeGreaterThan(742 / 60 * 2);
  });

  it('keeps the best result per chamber on this machine, and survives a reload', () => {
    const store = memory();
    const p = new Progress(store);
    expect(p.record('catch', rate(1, 40, 30), 1)).toMatchObject({ improved: true, best: { stars: 1 } });
    expect(p.record('catch', rate(0, 20, 30), 0)).toMatchObject({ improved: true, best: { stars: 3 } });
    expect(p.record('catch', rate(0, 50, 30), 0)).toMatchObject({ improved: false, best: { stars: 3 } });
    p.record('bell', rate(0, 50, 30), 0);
    expect(p.total()).toBe(5);
    const again = new Progress(store);
    expect(again.best('catch')).toEqual({ stars: 3, seconds: 20, misses: 0 });
    expect(again.total()).toBe(5);
  });

  it('a broken or missing store costs nothing but memory', () => {
    const broken = { getItem: () => '{not json', setItem: () => { throw new Error('full'); } };
    const p = new Progress(broken);
    expect(p.total()).toBe(0);
    expect(p.record('tide', rate(0, 10, 30), 0).improved).toBe(true);
    expect(new Progress(null).best('tide')).toBeNull();
  });
});

describe('regions', () => {
  it('every chamber belongs to exactly one region, in campaign order', () => {
    const order = REGIONS.flatMap((r) => chambersIn(r.id));
    expect(order).toEqual(CHAMBERS.map((c) => c.id));
  });

  it('a generated sky takes the region of its kind of place', () => {
    expect(regionOf(null, 'tide').id).toBe('gardens');
    expect(regionOf(null, 'gate').id).toBe('works');
    expect(regionOf('drum', 'drum').name).toBe('The Wandering Roads');
  });

  it('every region has a name, a line of lore and its own sky', () => {
    const skies = new Set(REGIONS.map((r) => r.sky.join()));
    expect(skies.size).toBe(REGIONS.length);
    for (const r of REGIONS) { expect(r.name).toMatch(/^The /); expect(r.lore.length).toBeGreaterThan(10); }
  });
});
