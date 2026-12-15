import { describe, expect, it } from 'vitest';
import { COVER, CoverTracker, coverFraction, type CoverHand, type CoverTarget } from '../src/game/cover.ts';
import { handContains, offeredHand, palmCenter, palmContour, uprightHand, type Landmarks } from '../src/input/handGeometry.ts';
import { surfaceY } from '../src/game/engine.ts';
import { HandRegistry, mapLandmark } from '../src/input/camera.ts';

const asCover = (id: number, lm: Landmarks): CoverHand => {
  const c = palmCenter(lm);
  return { id, cx: c.x, cy: c.y, contains: (x, y) => handContains(lm, x, y) };
};
const NOT: CoverTarget = { id: 'negation', rect: { x: 470, y: 70, w: 120, h: 62 } };
const on = (id = 0): CoverHand => asCover(id, uprightHand(530, 110, 1));
const away = (id = 0): CoverHand => asCover(id, uprightHand(1100, 620, 1));
const tick = (t: CoverTracker, n: number, hands: CoverHand[], oneHand: boolean): Set<number> => {
  let busy = new Set<number>();
  for (let i = 0; i < n; i++) busy = t.update([NOT], hands, oneHand);
  return busy;
};

describe('hand geometry', () => {
  it('an upright hand over the word covers most of it; a distant hand covers none', () => {
    expect(coverFraction(NOT.rect, on())).toBeGreaterThan(0.8);
    expect(coverFraction(NOT.rect, away())).toBe(0);
  });

  it('the offered palm gives a flat landing surface at the pointer', () => {
    const pts = palmContour(offeredHand(800, 600, -1));
    expect(pts.length).toBeGreaterThanOrEqual(2);
    for (let i = 1; i < pts.length; i++) expect(pts[i].x).toBeGreaterThan(pts[i - 1].x);
    expect(Math.abs(surfaceY(pts, 800) - 600)).toBeLessThan(3);
    expect(Math.abs(surfaceY(pts, 760) - 600)).toBeLessThan(4);
    expect(pts[pts.length - 1].x - pts[0].x).toBeGreaterThan(150);
    // Mirrored: fingers to the right.
    const m = palmContour(offeredHand(800, 600, 1));
    expect(Math.abs(surfaceY(m, 800) - 600)).toBeLessThan(3);
  });

  it('an upright hand is caught at the base of the fingers, not on the fingertips', () => {
    const lm = uprightHand(800, 600, 1);
    const pts = palmContour(lm);
    const top = surfaceY(pts, 800);
    expect(top).toBeGreaterThan(lm[12].y + 60);
    expect(top).toBeLessThan(lm[0].y);
    expect(pts[pts.length - 1].x - pts[0].x).toBeGreaterThanOrEqual(120);
  });
});

describe('covering a word', () => {
  it('activates after a short dwell and releases after a slightly longer grace', () => {
    const t = new CoverTracker();
    tick(t, COVER.activateTicks - 1, [on()], false);
    expect(t.get('negation').covered).toBe(false);
    expect(t.get('negation').progress).toBeGreaterThan(0.5);
    const busy = tick(t, 1, [on()], false);
    expect(t.get('negation').covered).toBe(true);
    expect(busy.has(0)).toBe(true);
    // The hand drops out of tracking: the law is held for the full grace period.
    tick(t, COVER.releaseTicks - 1, [], false);
    expect(t.get('negation').covered).toBe(true);
    tick(t, 1, [], false);
    expect(t.get('negation').covered).toBe(false);
  });

  it('a hand that visibly leaves the word releases it within about a tenth of a second', () => {
    const t = new CoverTracker();
    tick(t, 30, [on()], false);
    tick(t, 5, [away()], false);
    expect(t.get('negation').covered).toBe(true);
    tick(t, 1, [away()], false);
    expect(t.get('negation').covered).toBe(false);
  });

  it('a brief flicker of the hand neither triggers nor drops the law', () => {
    const t = new CoverTracker();
    tick(t, 4, [on()], false);
    tick(t, 3, [away()], false);
    expect(t.get('negation').covered).toBe(false);
    tick(t, 20, [on()], false);
    tick(t, 6, [], false);
    tick(t, 3, [on()], false);
    expect(t.get('negation').covered).toBe(true);
  });

  it('with two hands a long hold never locks', () => {
    const t = new CoverTracker();
    tick(t, 300, [on(0), away(1)], false);
    expect(t.get('negation').locked).toBe(false);
    tick(t, COVER.releaseTicks, [away(0), away(1)], false);
    expect(t.get('negation').covered).toBe(false);
  });

  it('with one hand a dwell locks, and unlocking needs a leave and a second dwell', () => {
    const t = new CoverTracker();
    tick(t, COVER.lockTicks, [on()], true);
    expect(t.get('negation').locked).toBe(true);
    // Staying on the word must not unlock it.
    tick(t, 200, [on()], true);
    expect(t.get('negation').locked).toBe(true);
    // The hand leaves to catch: the law holds and the hand is free.
    const busy = tick(t, 120, [away()], true);
    expect(t.get('negation').covered).toBe(true);
    expect(busy.size).toBe(0);
    // Return and dwell briefly to unlock; the hand must leave before it can cover again.
    tick(t, COVER.unlockTicks - 1, [on()], true);
    expect(t.get('negation').locked).toBe(true);
    tick(t, 1, [on()], true);
    expect(t.get('negation').locked).toBe(false);
    expect(t.get('negation').covered).toBe(false);
    tick(t, 60, [on()], true);
    expect(t.get('negation').covered).toBe(false);
  });

  it('pointer toggle locks and unlocks; a latched word stays covered', () => {
    const t = new CoverTracker();
    expect(t.toggle('negation')).toBe(true);
    tick(t, 200, [], false);
    expect(t.get('negation').covered).toBe(true);
    expect(t.toggle('negation')).toBe(false);
    t.latch('negation');
    tick(t, 200, [], false);
    expect(t.toggle('negation')).toBe(true);
    expect(t.covered().negation).toBe(true);
  });
});

describe('two hands', () => {
  it('a lock made with one hand becomes a plain hold once a second hand is in play', () => {
    const t = new CoverTracker();
    tick(t, COVER.lockTicks, [on(0)], true);
    expect(t.get('negation').locked).toBe(true);
    // The second hand arrives while the first is still on the word.
    tick(t, 10, [on(0), away(1)], false);
    expect(t.get('negation').locked).toBe(false);
    expect(t.get('negation').covered).toBe(true);
    tick(t, COVER.releaseTicks, [away(0), away(1)], false);
    expect(t.get('negation').covered).toBe(false);
  });

  it('a stale lock can always be cleared by returning to the word', () => {
    const t = new CoverTracker();
    tick(t, COVER.lockTicks, [on(0)], true);
    tick(t, 60, [away(0), away(1)], false);
    expect(t.get('negation').covered).toBe(true);
    tick(t, 3, [on(0), away(1)], false);
    tick(t, COVER.releaseTicks, [away(0), away(1)], false);
    expect(t.get('negation').covered).toBe(false);
  });
});

describe('camera mapping and hand identity', () => {
  it('mirrors x exactly once and fills the 16:9 stage from a 4:3 camera', () => {
    const centre = mapLandmark(0.5, 0.5, 640, 480);
    expect(centre.x).toBeCloseTo(800, 5);
    expect(centre.y).toBeCloseTo(450, 5);
    // A hand on the camera's left (the player's right) appears on the right, like a mirror.
    expect(mapLandmark(0.2, 0.5, 640, 480).x).toBeGreaterThan(800);
    expect(mapLandmark(0.8, 0.5, 640, 480).x).toBeLessThan(800);
    // The word band (world y 60..120) is reachable well inside the camera frame.
    const top = mapLandmark(0.5, 0.24, 640, 480);
    expect(top.y).toBeGreaterThan(40);
    expect(top.y).toBeLessThan(140);
    // A 16:9 camera maps the same way with no vertical crop.
    expect(mapLandmark(0.5, 0.5, 1280, 720).y).toBeCloseTo(450, 5);
  });

  it('keeps each hand its id when two hands cross, and coasts a hand through a dropped frame', () => {
    const reg = new HandRegistry();
    let t = 1000;
    const frame = (ax: number, bx: number | null): { id: number; x: number }[] => {
      t += 33;
      const det = [uprightHand(ax, 500, 1)];
      if (bx != null) det.push(uprightHand(bx, 500, -1));
      // Detections arrive in no particular order.
      return reg.update(t % 2 ? det : det.reverse(), t).map((h) => ({ id: h.id, x: palmCenter(h.lm).x }));
    };
    frame(300, 1300);
    const ids = reg.hands.map((h) => ({ id: h.id, left: palmCenter(h.lm).x < 800 }));
    const leftId = ids.find((h) => h.left)!.id, rightId = ids.find((h) => !h.left)!.id;
    // Sweep the hands past each other.
    for (let i = 1; i <= 30; i++) frame(300 + i * 30, 1300 - i * 30);
    const after = reg.hands.map((h) => ({ id: h.id, x: palmCenter(h.lm).x }));
    expect(after.find((h) => h.id === leftId)!.x).toBeGreaterThan(1000);
    expect(after.find((h) => h.id === rightId)!.x).toBeLessThan(600);
    // One hand drops out for three frames: it is still reported, then recovers with the same id.
    for (let i = 0; i < 3; i++) frame(1200, null);
    expect(reg.hands.some((h) => h.id === rightId && h.coasting)).toBe(true);
    frame(1200, 400);
    expect(reg.hands.find((h) => h.id === rightId)!.coasting).toBe(false);
    expect(reg.hands.length).toBe(2);
    // Gone for good after the coast window.
    for (let i = 0; i < 16; i++) frame(1200, null);
    expect(reg.hands.length).toBe(1);
  });
});
