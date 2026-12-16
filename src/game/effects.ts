// The one typed effect registry. Every law a program may declare resolves here,
// and every physical constant the simulation uses is defined here.
import type { EffectId, LawSpec } from './types.ts';

/** World rules that a law can switch. Computed fresh every tick from the covered words. */
export interface WorldFlags {
  /** A free palm supports the astronaut from above. */
  palmSolid: boolean;
  /** Landing on a palm launches the astronaut. */
  palmBouncy: boolean;
  /** The astronaut rises with the debris instead of falling. */
  pilotFloats: boolean;
  /** The bridge travels even though the star is bright. */
  bridgeMoves: boolean;
  /** The gate admits the astronaut. */
  gateOpen: boolean;
  /** The portal may open. Latched by the engine after the first cover. */
  escape: boolean;
  /** Which numbered path of stars is solid; 0 when no law counts. */
  sign: number;
  /** A drum's ring of sound throws the astronaut. */
  soundMoves: boolean;
  /** A pinch can hold a falling star. */
  starsHeld: boolean;
}

export interface EffectDef {
  id: EffectId;
  title: string;
  uncovered: string;
  covered: string;
  /** Whether the effect stays on after the first cover. */
  latches: boolean;
  /**
   * Called once per law per tick. `covered` is the Boolean keyed by the law's EclipseWord id;
   * `value` is the number that word currently reads, for laws a hand rewrites by counting.
   */
  apply(flags: WorldFlags, covered: boolean, value: number): void;
}

export const EFFECTS: Record<EffectId, EffectDef> = {
  solid_palm: {
    id: 'solid_palm', title: 'Solid palm', latches: false,
    uncovered: 'The astronaut passes through the palm.',
    covered: 'One-way support at the visible upper edge of the free palm.',
    apply: (f, c) => { f.palmSolid = c; },
  },
  bounce_palm: {
    id: 'bounce_palm', title: 'Bouncing palm', latches: false,
    uncovered: 'The palm is a stable support.',
    covered: 'Landing on the palm launches the astronaut.',
    apply: (f, c) => { f.palmBouncy = c; },
  },
  float_pilot: {
    id: 'float_pilot', title: 'Floating pilot', latches: false,
    uncovered: 'The astronaut falls while the debris drifts up.',
    covered: 'The astronaut rises at a bounded speed and drifts with the tide.',
    apply: (f, c) => { f.pilotFloats = c; },
  },
  move_bridge: {
    id: 'move_bridge', title: 'Moving bridge', latches: false,
    uncovered: 'The lit bridge holds still.',
    covered: 'The bridge sweeps across the gap and stops when released.',
    apply: (f, c) => { f.bridgeMoves = c; },
  },
  admit_pilot: {
    id: 'admit_pilot', title: 'Open gate', latches: false,
    uncovered: 'The gate blocks the astronaut.',
    covered: 'The gate opens, and stays open once the astronaut has crossed.',
    apply: (f, c) => { f.gateOpen = c; },
  },
  follow_sign: {
    id: 'follow_sign', title: 'Numbered path', latches: false,
    uncovered: 'Only the path named in the law is solid.',
    covered: 'Hold up fingers: the law names that path instead, and it becomes solid.',
    apply: (f, _c, v) => { f.sign = v; },
  },
  sound_lifts: {
    id: 'sound_lifts', title: 'Moving sound', latches: false,
    uncovered: 'A drum rings out, and the astronaut only feels it.',
    covered: 'A drum\'s ring of sound throws the astronaut away from the drum.',
    apply: (f, c) => { f.soundMoves = c; },
  },
  hold_star: {
    id: 'hold_star', title: 'Held star', latches: false,
    uncovered: 'Falling stars slip through any fingers that pinch them.',
    covered: 'A pinch holds a falling star; let go of it in a ring and it lights the dark stone below.',
    apply: (f, c) => { f.starsHeld = c; },
  },
  escape: {
    id: 'escape', title: 'Escape', latches: true,
    uncovered: 'No portal.',
    covered: 'YOU is revealed, the finale latches once and a portal opens on the palm.',
    apply: (f, c) => { f.escape = c; },
  },
};

export function baseFlags(): WorldFlags {
  return { palmSolid: true, palmBouncy: false, pilotFloats: false, bridgeMoves: false, gateOpen: false, escape: false, sign: 0, soundMoves: false, starsHeld: false };
}

/** The signs a hand can make that a law can read. Four is left out: it depends on the thumb. */
export const SIGNS = [1, 2, 3, 5] as const;
const NUMERALS: Record<string, number> = { ONE: 1, TWO: 2, THREE: 3, FOUR: 4, FIVE: 5 };
const NUMERAL_TEXT = ['', 'ONE', 'TWO', 'THREE', 'FOUR', 'FIVE'];
/** The number a numeral word stands for, or 0. */
export const numeralValue = (text: string): number => NUMERALS[text.trim()] ?? 0;
export const numeralText = (n: number): string => NUMERAL_TEXT[n] ?? '';

/** Effects whose word is rewritten by a hand's sign rather than covered. */
export const isSignEffect = (effect: string): boolean => effect === 'follow_sign';

export function computeFlags(laws: LawSpec[], covered: Record<string, boolean>, signs: Record<string, number> = {}): WorldFlags {
  const f = baseFlags();
  for (const law of laws) {
    const id = law.phrase.id;
    EFFECTS[law.effect].apply(f, covered[id] === true, signs[id] ?? numeralValue(law.phrase.text));
  }
  return f;
}

/** Physical constants, world units (1600 x 900) and seconds. */
export const PHYS = {
  gravity: 640,
  terminal: 470,
  airDrag: 0.988,
  /** Launch speed off a bouncing palm. Apex is about 245 units above the palm. */
  bounceSpeed: 560,
  /** Share of an upward palm flick that is added to a bounce, and its cap. */
  bounceLift: 0.35,
  bounceLiftMax: 160,
  floatRise: 105,
  floatEase: 3.2,
  tideEase: 1.6,
  walkSpeed: 112,
  /** A carried astronaut never moves faster than this, which hides tracking jumps. */
  carryMax: 2400,
  /** Astronaut size: total height, and how far the raised hands reach above the feet. */
  pilotHeight: 74,
  pilotReach: 84,
  /** Ticks of steady adjacency before the astronaut steps on to or off a palm. */
  boardTicks: 16,
  alightTicks: 9,
  stepTicks: 24,
  /** Forgiving zones. */
  alightBand: 42,
  boardBand: 38,
  bellHalfWidth: 46,
  /** A drum's ring of sound: how fast it spreads, how far it carries, and how hard it throws. */
  waveSpeed: 760,
  waveReach: 300,
  waveKick: 700,
  /** Ticks between the star's beats when it drums its pattern. */
  beat: 36,
  /** Falling stars: how fast they fall, how often a new one appears, and how they sway. */
  starFall: 62,
  starEvery: 84,
  starSway: 16,
  /** A pinch that closes within this distance of a falling star catches it, if it closed in the last `catchTicks`. */
  catchReach: 58,
  catchTicks: 14,
  /** A star let go within this distance of an unlit ring is set in it. */
  lampReach: 104,
  /** A held star is let go once its pinch has been open (or gone) this long, so a flicker never drops it. */
  releaseTicks: 4,
  /** Hops between stepping stones: the widest gap, the greatest change of height, how long and how high. */
  hopGap: 96,
  hopRise: 90,
  hopTicks: 30,
  hopArc: 44,
} as const;
