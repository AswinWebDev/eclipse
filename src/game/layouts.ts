// Authored layouts and anchors. A program can only choose from these, so every
// generated sky lands on geometry that has been played and solved.
import { W, type Constellation, type EffectId, type GoalType, type LayoutId } from './types.ts';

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
}

export type Anchor =
  | { kind: 'ledge'; platformId: string; standX: number }
  | { kind: 'bell'; x: number; rimY: number }
  | { kind: 'palm' };

export type BaseLayout = 'arch' | 'bell' | 'tide' | 'clock' | 'gate' | 'collapse';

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
  /** A column of starlight that washes a palm out. */
  beam?: { x0: number; x1: number };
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
    beam: def.beam && { x0: mx(def.beam.x1), x1: mx(def.beam.x0) },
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
