// Authored layouts and anchors. A program can only choose from these, so every
// generated sky lands on geometry that has been played and solved.
import { H, W, type Constellation, type EffectId, type GoalType, type LayoutId, type Pt } from './types.ts';

export interface Platform {
  id: string;
  x0: number; x1: number; y: number;
  /** The open end, where the astronaut steps on to or off a palm. */
  edge: 'left' | 'right';
  /** The astronaut will step from this ledge on to an adjacent palm. */
  board?: boolean;
  /** Boarding only becomes possible once the finale has latched. */
  boardWhen?: 'escape';
  /** The astronaut will step from a palm on to this ledge. */
  alight?: boolean;
  /** Where the astronaut waits when there is nowhere to walk yet. */
  waitX?: number;
  /** A stone in the dark: it holds only once the ring that lights it has a star in it. */
  dark?: boolean;
}

export type Anchor =
  | { kind: 'ledge'; platformId: string; standX: number }
  | { kind: 'bell'; x: number; rimY: number }
  | { kind: 'palm' };

/** One end of a path of stars: a point on top of an island. */
export interface PathEnd { platformId: string; x: number; y: number }

/**
 * A numbered path of stars between two islands, drawn as a quadratic curve
 * from `a` through the pull of `c` to `b`. It is solid only while the law
 * names its number. Where it passes through starlight it is broken.
 */
export interface StarPath { id: string; n: number; a: PathEnd; b: PathEnd; c: Pt }

/** A drum of starlight floating in the open. */
export interface Drum { x: number; y: number; r: number }

/** A ring in the dark where a held star can be set. It lights the stone named beside it. */
export interface Lamp { x: number; y: number; stone: string }

export type BaseLayout = 'arch' | 'bell' | 'tide' | 'clock' | 'gate' | 'cross' | 'drum' | 'lamp' | 'collapse';

export interface LayoutDef {
  id: LayoutId;
  base: BaseLayout;
  mirrored: boolean;
  /** Direction of travel toward the goal. */
  dir: 1 | -1;
  lawSide: 'left' | 'right';
  spawn: { x: number; y: number; mode: 'drift' | 'stand'; platformId?: string; facing: 1 | -1 };
  platforms: Platform[];
  anchors: Record<string, Anchor>;
  /** Palms only hold above nothing: no support higher than this line. */
  liftTop: number;
  /** Horizontal current that carries a floating astronaut. */
  tideX: number;
  /** A column of starlight that washes a palm out (and a path of stars, below `y0`). */
  beam?: { x0: number; x1: number; y0?: number };
  /** Numbered paths of stars that a sign makes solid. */
  paths?: StarPath[];
  /** Drums a hand can strike. */
  drums?: Drum[];
  /** On this ledge the star drums a pattern, and the gate opens when it is played back. */
  echo?: { platformId: string; pattern: number[] };
  /** Rings where a held star lights a dark stone, in the order the astronaut needs them. */
  lamps?: Lamp[];
  /** Where stars fall: from y0 down, anywhere between x0 and x1. */
  shower?: { x0: number; x1: number; y0: number };
  /** A clock-hand bridge that sweeps around a pivot. */
  bridge?: { px: number; py: number; half: number; omega: number; theta0: number; tol: number };
  gate?: { x: number };
  sun: { x: number; y: number; r: number; bright?: boolean };
  debris?: boolean;
}

const LIFT_TOP = 330;

const BASES: Record<BaseLayout, Omit<LayoutDef, 'id' | 'mirrored'>> = {
  // Chamber 1. The astronaut falls on the right; the broken arch waits on the left.
  arch: {
    base: 'arch', dir: -1, lawSide: 'left',
    spawn: { x: 1060, y: 170, mode: 'drift', facing: -1 },
    platforms: [{ id: 'arch', x0: 150, x1: 420, y: 600, edge: 'right', alight: true }],
    anchors: { west_ledge: { kind: 'ledge', platformId: 'arch', standX: 292 } },
    liftTop: LIFT_TOP, tideX: -60,
    sun: { x: 1290, y: 250, r: 104 },
  },
  // Chamber 2. A bell hangs just beyond lifting range.
  bell: {
    base: 'bell', dir: 1, lawSide: 'left',
    spawn: { x: 292, y: 600, mode: 'stand', platformId: 'arch', facing: 1 },
    platforms: [{ id: 'arch', x0: 150, x1: 420, y: 600, edge: 'right', board: true, waitX: 394 }],
    anchors: { high_bell: { kind: 'bell', x: 1090, rimY: 122 } },
    liftTop: LIFT_TOP, tideX: 60,
    sun: { x: 1090, y: 210, r: 122 },
  },
  // Chamber 3. Everything drifts up toward a shelf the palm cannot reach.
  tide: {
    base: 'tide', dir: 1, lawSide: 'left',
    spawn: { x: 240, y: 640, mode: 'stand', platformId: 'start', facing: 1 },
    platforms: [
      { id: 'start', x0: 110, x1: 380, y: 640, edge: 'right', board: true, waitX: 354 },
      { id: 'shelf', x0: 1140, x1: 1490, y: 215, edge: 'left' },
    ],
    anchors: { east_shelf: { kind: 'ledge', platformId: 'shelf', standX: 1330 } },
    liftTop: LIFT_TOP, tideX: 60,
    sun: { x: 820, y: 420, r: 96 },
    debris: true,
  },
  // Chamber 4. A beam of starlight pins the bridge and dissolves any palm inside it.
  clock: {
    base: 'clock', dir: 1, lawSide: 'left',
    spawn: { x: 300, y: 520, mode: 'stand', platformId: 'near', facing: 1 },
    platforms: [
      { id: 'near', x0: 0, x1: 560, y: 520, edge: 'right', alight: true, waitX: 528 },
      { id: 'far', x0: 1040, x1: 1600, y: 520, edge: 'left', alight: true },
    ],
    anchors: { far_ledge: { kind: 'ledge', platformId: 'far', standX: 1270 } },
    liftTop: LIFT_TOP, tideX: 60,
    beam: { x0: 560, x1: 1040 },
    bridge: { px: 800, py: 520, half: 262, omega: 0.56, theta0: Math.PI / 2, tol: 0.23 },
    sun: { x: 800, y: 150, r: 88, bright: true },
  },
  // Chamber 5. A curtain of light that only stars may cross.
  gate: {
    base: 'gate', dir: 1, lawSide: 'left',
    spawn: { x: 230, y: 660, mode: 'stand', platformId: 'start', facing: 1 },
    platforms: [
      { id: 'start', x0: 100, x1: 360, y: 660, edge: 'right', board: true, waitX: 334 },
      { id: 'walk', x0: 620, x1: 1600, y: 470, edge: 'left', alight: true },
    ],
    anchors: { beyond_gate: { kind: 'ledge', platformId: 'walk', standX: 1330 } },
    liftTop: LIFT_TOP, tideX: 60,
    gate: { x: 1080 },
    sun: { x: 1380, y: 230, r: 100 },
  },
  // The crossroads. Pip cannot see the way and you cannot speak, so you show her a
  // number. Hands hold nothing here (the lift line is off the bottom of the sky):
  // the only way across is a path of stars, and the law decides which one is solid.
  // Path one dips into the starlight under the sun and is broken there; three ends
  // in a nook with no other way out; two then five reach the far island.
  cross: {
    base: 'cross', dir: 1, lawSide: 'left',
    spawn: { x: 170, y: 610, mode: 'stand', platformId: 'home', facing: 1 },
    platforms: [
      { id: 'home', x0: 70, x1: 330, y: 610, edge: 'right', waitX: 200 },
      { id: 'nook', x0: 440, x1: 580, y: 790, edge: 'left', waitX: 520 },
      { id: 'fork', x0: 600, x1: 860, y: 470, edge: 'right', waitX: 690 },
      { id: 'far', x0: 1170, x1: 1540, y: 400, edge: 'left' },
    ],
    anchors: { far_island: { kind: 'ledge', platformId: 'far', standX: 1380 } },
    liftTop: H, tideX: 60,
    beam: { x0: 950, x1: 1030, y0: 530 },
    paths: [
      { id: 'path_2', n: 2, a: { platformId: 'home', x: 290, y: 610 }, b: { platformId: 'fork', x: 640, y: 470 }, c: { x: 440, y: 420 } },
      { id: 'path_3', n: 3, a: { platformId: 'home', x: 326, y: 610 }, b: { platformId: 'nook', x: 470, y: 790 }, c: { x: 420, y: 620 } },
      { id: 'path_1', n: 1, a: { platformId: 'fork', x: 856, y: 470 }, b: { platformId: 'far', x: 1174, y: 400 }, c: { x: 1000, y: 760 } },
      { id: 'path_5', n: 5, a: { platformId: 'fork', x: 760, y: 470 }, b: { platformId: 'far', x: 1250, y: 400 }, c: { x: 1000, y: 120 } },
    ],
    sun: { x: 990, y: 470, r: 58 },
  },
  // The drum. Ledges climb toward the star; under the open end of each one floats a
  // drum. Struck while sound may move her, a drum's ring throws Pip up and away from
  // it, on to the next ledge. On the crown the star drums a pattern; play it back
  // and the curtain of light opens. Hands hold nothing here: they are drumsticks.
  drum: {
    base: 'drum', dir: 1, lawSide: 'left',
    // A staircase: each ledge 380 along and 170 up from the last, its drum just off its open end.
    spawn: { x: 340, y: 680, mode: 'stand', platformId: 'floor', facing: 1 },
    platforms: [
      { id: 'floor', x0: 210, x1: 460, y: 680, edge: 'left', waitX: 256 },
      { id: 'step', x0: 592, x1: 802, y: 510, edge: 'left', waitX: 636 },
      { id: 'rise', x0: 972, x1: 1182, y: 340, edge: 'left', waitX: 1016 },
      { id: 'crown', x0: 1352, x1: 1600, y: 170, edge: 'left', waitX: 1396 },
    ],
    anchors: { star_crown: { kind: 'ledge', platformId: 'crown', standX: 1560 } },
    liftTop: H, tideX: 60,
    drums: [{ x: 152, y: 758, r: 44 }, { x: 532, y: 588, r: 44 }, { x: 912, y: 418, r: 44 }],
    echo: { platformId: 'crown', pattern: [0, 2, 1] },
    gate: { x: 1490 },
    sun: { x: 760, y: 210, r: 78 },
  },
  // The lantern. In the shadow of the eclipse nothing is lit: three stepping stones
  // lie in the dark between Pip's shore and the far one, and stars fall past them.
  // Pinch a falling star, carry it, and let go of it in the ring beside a stone:
  // the stone lights and holds, and Pip hops on to it. Hands hold nothing here.
  lamp: {
    base: 'lamp', dir: 1, lawSide: 'left',
    spawn: { x: 200, y: 560, mode: 'stand', platformId: 'shore', facing: 1 },
    platforms: [
      { id: 'shore', x0: 60, x1: 360, y: 560, edge: 'right' },
      // Each stone a hop from the last: 80 across, up or down by no more than 80.
      { id: 'stone_a', x0: 440, x1: 600, y: 610, edge: 'right', dark: true },
      { id: 'stone_b', x0: 680, x1: 840, y: 540, edge: 'right', dark: true },
      { id: 'stone_c', x0: 920, x1: 1080, y: 600, edge: 'right', dark: true },
      { id: 'far', x0: 1160, x1: 1560, y: 520, edge: 'left' },
    ],
    anchors: { far_shore: { kind: 'ledge', platformId: 'far', standX: 1420 } },
    liftTop: H, tideX: 60,
    lamps: [{ x: 520, y: 455, stone: 'stone_a' }, { x: 760, y: 390, stone: 'stone_b' }, { x: 1000, y: 445, stone: 'stone_c' }],
    shower: { x0: 430, x1: 1330, y0: 220 },
    sun: { x: 1330, y: 250, r: 70 },
  },
  // The ending. The sky folds inward and the only way out is through the palm.
  collapse: {
    base: 'collapse', dir: -1, lawSide: 'left',
    spawn: { x: 1250, y: 470, mode: 'stand', platformId: 'last', facing: -1 },
    platforms: [{ id: 'last', x0: 1010, x1: 1600, y: 470, edge: 'left', board: true, boardWhen: 'escape', waitX: 1036 }],
    anchors: { palm_portal: { kind: 'palm' } },
    liftTop: LIFT_TOP, tideX: -60,
    sun: { x: 800, y: 330, r: 132 },
  },
};

const VARIANTS: Record<LayoutId, { base: BaseLayout; mirrored: boolean }> = {
  arch_left: { base: 'arch', mirrored: false }, arch_right: { base: 'arch', mirrored: true },
  bell_east: { base: 'bell', mirrored: false }, bell_west: { base: 'bell', mirrored: true },
  tide_east: { base: 'tide', mirrored: false }, tide_west: { base: 'tide', mirrored: true },
  clock_east: { base: 'clock', mirrored: false }, clock_west: { base: 'clock', mirrored: true },
  gate_east: { base: 'gate', mirrored: false }, gate_west: { base: 'gate', mirrored: true },
  cross_east: { base: 'cross', mirrored: false }, cross_west: { base: 'cross', mirrored: true },
  drum_east: { base: 'drum', mirrored: false }, drum_west: { base: 'drum', mirrored: true },
  lamp_east: { base: 'lamp', mirrored: false }, lamp_west: { base: 'lamp', mirrored: true },
  collapse: { base: 'collapse', mirrored: false },
};

const flipName = (name: string): string =>
  name.startsWith('west_') ? 'east_' + name.slice(5) : name.startsWith('east_') ? 'west_' + name.slice(5) : name;

function mirror(def: Omit<LayoutDef, 'id' | 'mirrored'>): Omit<LayoutDef, 'id' | 'mirrored'> {
  const mx = (x: number): number => W - x;
  const anchors: Record<string, Anchor> = {};
  for (const [name, a] of Object.entries(def.anchors)) {
    anchors[flipName(name)] =
      a.kind === 'ledge' ? { ...a, standX: mx(a.standX) } : a.kind === 'bell' ? { ...a, x: mx(a.x) } : a;
  }
  return {
    ...def,
    dir: (def.dir * -1) as 1 | -1,
    lawSide: def.lawSide === 'left' ? 'right' : 'left',
    spawn: { ...def.spawn, x: mx(def.spawn.x), facing: (def.spawn.facing * -1) as 1 | -1 },
    platforms: def.platforms.map((p) => ({
      ...p, x0: mx(p.x1), x1: mx(p.x0), edge: p.edge === 'left' ? 'right' : 'left',
      waitX: p.waitX == null ? undefined : mx(p.waitX),
    })),
    anchors,
    tideX: -def.tideX,
    beam: def.beam && { ...def.beam, x0: mx(def.beam.x1), x1: mx(def.beam.x0) },
    drums: def.drums?.map((d) => ({ ...d, x: mx(d.x) })),
    lamps: def.lamps?.map((l) => ({ ...l, x: mx(l.x) })),
    shower: def.shower && { ...def.shower, x0: mx(def.shower.x1), x1: mx(def.shower.x0) },
    paths: def.paths?.map((q) => ({
      ...q, a: { ...q.a, x: mx(q.a.x) }, b: { ...q.b, x: mx(q.b.x) }, c: { ...q.c, x: mx(q.c.x) },
    })),
    bridge: def.bridge && { ...def.bridge, px: mx(def.bridge.px), omega: -def.bridge.omega, theta0: Math.PI - def.bridge.theta0 },
    gate: def.gate && { x: mx(def.gate.x) },
    sun: { ...def.sun, x: mx(def.sun.x) },
  };
}

const cache = new Map<string, LayoutDef>();

/** `flip` is the player's "mirror the board" preference; it composes with mirrored variants. */
export function getLayout(id: LayoutId, flip = false): LayoutDef {
  const key = id + (flip ? ':flip' : '');
  let def = cache.get(key);
  if (!def) {
    const v = VARIANTS[id];
    let body = BASES[v.base];
    if (v.mirrored) body = mirror(body);
    if (flip) {
      // A flipped board keeps the anchor names the program used.
      const names = Object.keys(body.anchors);
      const flipped = mirror(body);
      const anchors: Record<string, Anchor> = {};
      Object.values(flipped.anchors).forEach((a, i) => { anchors[names[i]] = a; });
      body = { ...flipped, anchors };
    }
    def = { id, mirrored: v.mirrored !== flip, ...body };
    cache.set(key, def);
  }
  return def;
}

export interface Combo {
  constellation: Constellation;
  effect: EffectId;
  goal: GoalType;
  layouts: LayoutId[];
}

/** Combinations a generated sky may use. Each one is proven by a reference solve before play. */
export const COMBOS: Combo[] = [
  { constellation: 'hand', effect: 'solid_palm', goal: 'reach_arch', layouts: ['arch_left', 'arch_right'] },
  { constellation: 'bell', effect: 'bounce_palm', goal: 'ring_bell', layouts: ['bell_east', 'bell_west'] },
  { constellation: 'bell', effect: 'bounce_palm', goal: 'reach_shelf', layouts: ['tide_east', 'tide_west'] },
  { constellation: 'tide', effect: 'float_pilot', goal: 'reach_shelf', layouts: ['tide_east', 'tide_west'] },
  { constellation: 'tide', effect: 'float_pilot', goal: 'ring_bell', layouts: ['bell_east', 'bell_west'] },
  { constellation: 'clock', effect: 'move_bridge', goal: 'cross_bridge', layouts: ['clock_east', 'clock_west'] },
  { constellation: 'gate', effect: 'admit_pilot', goal: 'pass_gate', layouts: ['gate_east', 'gate_west'] },
  // The two gestures beyond covering: a numeral rewritten by holding up fingers, and drums struck with a flat hand.
  { constellation: 'road', effect: 'follow_sign', goal: 'reach_island', layouts: ['cross_east', 'cross_west'] },
  { constellation: 'drum', effect: 'sound_lifts', goal: 'answer_star', layouts: ['drum_east', 'drum_west'] },
];

/**
 * Skies with two laws, each switched by its own word. Authored chambers only:
 * never offered to the model. Each one is proven like a single law, and also
 * unsolved when either word is left alone, so both laws are needed.
 */
export interface Compound { effects: [EffectId, EffectId]; goal: GoalType; layouts: LayoutId[] }
export const COMPOUNDS: Compound[] = [
  // Cover one word to catch and carry; then cover the other to open the gate.
  { effects: ['solid_palm', 'admit_pilot'], goal: 'pass_gate', layouts: ['gate_east', 'gate_west'] },
  // Cover one word to board and carry; hand over to the other to float away.
  { effects: ['solid_palm', 'float_pilot'], goal: 'ring_bell', layouts: ['bell_east', 'bell_west'] },
  { effects: ['solid_palm', 'float_pilot'], goal: 'reach_shelf', layouts: ['tide_east', 'tide_west'] },
];

export function findCompound(layoutId: LayoutId, effects: EffectId[], goal: GoalType): Compound | null {
  if (effects.length !== 2 || effects[0] === effects[1]) return null;
  return COMPOUNDS.find((c) => c.goal === goal && c.layouts.includes(layoutId) && effects.every((e) => c.effects.includes(e))) ?? null;
}

/**
 * Single-law skies that only authored chambers may use: mechanics the model is
 * not offered yet. Proven like every other combination.
 */
export const SOLOS: { effect: EffectId; goal: GoalType; layouts: LayoutId[] }[] = [
  // Pinch a falling star and set it in a ring to light a stone.
  { effect: 'hold_star', goal: 'light_way', layouts: ['lamp_east', 'lamp_west'] },
];

export function findSolo(layoutId: LayoutId, effect: EffectId, goal: GoalType): (typeof SOLOS)[number] | null {
  return SOLOS.find((c) => c.effect === effect && c.goal === goal && c.layouts.includes(layoutId)) ?? null;
}

/** The authored combination for the ending. Never offered to the model. */
export const FINALE_COMBO = { effect: 'escape' as EffectId, goal: 'escape' as GoalType, layout: 'collapse' as LayoutId };

export function anchorsFor(layoutId: LayoutId, goal: GoalType): string[] {
  const L = getLayout(layoutId);
  return Object.entries(L.anchors)
    .filter(([, a]) =>
      goal === 'ring_bell' ? a.kind === 'bell' : goal === 'escape' ? a.kind === 'palm' : a.kind === 'ledge')
    .map(([name]) => name);
}

export function findCombo(layoutId: LayoutId, effect: EffectId, goal: GoalType): Combo | null {
  return COMBOS.find((c) => c.effect === effect && c.goal === goal && c.layouts.includes(layoutId)) ?? null;
}

export const edgeX = (p: Platform): number => (p.edge === 'right' ? p.x1 : p.x0);
/** +1 when open space lies to the right of the ledge's open end. */
export const outward = (p: Platform): 1 | -1 => (p.edge === 'right' ? 1 : -1);

/** A point on a path of stars, `u` from 0 at `a` to 1 at `b`. */
export function pathPoint(q: StarPath, u: number): Pt {
  const v = 1 - u;
  return { x: v * v * q.a.x + 2 * u * v * q.c.x + u * u * q.b.x, y: v * v * q.a.y + 2 * u * v * q.c.y + u * u * q.b.y };
}

/** The direction of travel along a path at `u`, in world units per unit of `u`. */
export function pathTangent(q: StarPath, u: number): Pt {
  return { x: 2 * (1 - u) * (q.c.x - q.a.x) + 2 * u * (q.b.x - q.c.x), y: 2 * (1 - u) * (q.c.y - q.a.y) + 2 * u * (q.b.y - q.c.y) };
}

/** Whether starlight washes out a path at this point. */
export function inBeam(L: LayoutDef, p: Pt): boolean {
  const b = L.beam;
  return !!b && p.x > b.x0 && p.x < b.x1 && p.y > (b.y0 ?? -Infinity);
}

/** A path that passes through starlight can never be walked end to end. */
export function pathBroken(L: LayoutDef, q: StarPath): boolean {
  for (let i = 1; i < 48; i++) if (inBeam(L, pathPoint(q, i / 48))) return true;
  return false;
}
