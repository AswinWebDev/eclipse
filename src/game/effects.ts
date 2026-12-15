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
}

export interface EffectDef {
  id: EffectId;
  title: string;
  uncovered: string;
  covered: string;
  /** Whether the effect stays on after the first cover. */
  latches: boolean;
  /** Called once per law per tick. `covered` is the Boolean keyed by the law's EclipseWord id. */
  apply(flags: WorldFlags, covered: boolean): void;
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
  escape: {
    id: 'escape', title: 'Escape', latches: true,
    uncovered: 'No portal.',
    covered: 'YOU is revealed, the finale latches once and a portal opens on the palm.',
    apply: (f, c) => { f.escape = c; },
  },
};

export function baseFlags(): WorldFlags {
  return { palmSolid: true, palmBouncy: false, pilotFloats: false, bridgeMoves: false, gateOpen: false, escape: false };
}

export function computeFlags(laws: LawSpec[], covered: Record<string, boolean>): WorldFlags {
  const f = baseFlags();
  for (const law of laws) EFFECTS[law.effect].apply(f, covered[law.phrase.id] === true);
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
} as const;
