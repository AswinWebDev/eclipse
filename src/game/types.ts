// Shared game types. No DOM, no React: this file is imported by the browser, the
// server and the tests, so it must stay erasable TypeScript only.

/** Logical world size. Everything (canvas, law overlay, hands) maps into this space. */
export const W = 1600;
export const H = 900;
/** Fixed physics step, 60 Hz. */
export const DT = 1 / 60;

export const EFFECT_IDS = ['solid_palm', 'bounce_palm', 'float_pilot', 'move_bridge', 'admit_pilot', 'follow_sign', 'sound_lifts', 'hold_star', 'escape'] as const;
export type EffectId = (typeof EFFECT_IDS)[number];

export const GOAL_TYPES = ['reach_arch', 'ring_bell', 'reach_shelf', 'cross_bridge', 'pass_gate', 'reach_island', 'answer_star', 'light_way', 'escape'] as const;
export type GoalType = (typeof GOAL_TYPES)[number];

export const LAYOUT_IDS = [
  'arch_left', 'arch_right',
  'bell_east', 'bell_west',
  'tide_east', 'tide_west',
  'clock_east', 'clock_west',
  'gate_east', 'gate_west',
  'cross_east', 'cross_west',
  'drum_east', 'drum_west',
  'lamp_east', 'lamp_west',
  'collapse',
] as const;
export type LayoutId = (typeof LAYOUT_IDS)[number];

export const CONSTELLATIONS = ['hand', 'bell', 'tide', 'clock', 'gate', 'road', 'drum', 'earth'] as const;
/** The constellation that listens to Earth through Monid first; the model then chooses the physics. */
export const LISTENING: Constellation = 'earth';
export type Constellation = (typeof CONSTELLATIONS)[number];

export interface Pt { x: number; y: number }

export interface WordSpec { id: string; text: string; replacement: string }
export interface LawSpec { id: string; prefix: string; phrase: WordSpec; suffix: string; effect: EffectId }
export interface GoalSpec { type: GoalType; anchorId: string }
/** The physical reading of one validated OpenUI program. */
export interface SceneSpec { layoutId: LayoutId; laws: LawSpec[]; goal: GoalSpec }

/** Upper contour of one free (non-covering) hand, sorted by ascending x, in world units. */
export interface PalmInput { slot: number; pts: Pt[] }
/** Everything the simulation is allowed to know about the player for one tick. */
export interface InputFrame {
  palms: PalmInput[];
  covered: Record<string, boolean>;
  /** Signs the player is showing, keyed by the word they rewrite: how many fingers (1, 2, 3 or 5). */
  signs?: Record<string, number>;
  /** Drums struck on this tick, by index into the layout's drums. */
  strikes?: number[];
  /** Pinches: where thumb meets finger on each hand (or would), and whether they are closed. */
  pinches?: PinchInput[];
}

/** One hand's pinch, in world units. `slot` keeps a held star with the same hand from tick to tick. */
export interface PinchInput { slot: number; x: number; y: number; closed: boolean }

export type EngineEventType =
  | 'fall' | 'land' | 'fallthrough' | 'slip' | 'bounce' | 'miss' | 'rewind_done'
  | 'board' | 'alight' | 'footstep' | 'bell' | 'win'
  | 'law_on' | 'law_off' | 'float_on' | 'float_off'
  | 'bridge_start' | 'bridge_stop' | 'bridge_lock'
  | 'gate_open' | 'gate_close' | 'gate_latch' | 'gate_bump'
  | 'sign' | 'path_enter' | 'path_crumble'
  | 'strike' | 'wave_kick' | 'wave_feel' | 'call' | 'listen' | 'echo_hit' | 'echo_miss' | 'echo_done'
  | 'star_catch' | 'star_slip' | 'star_drop' | 'lamp_lit' | 'hop'
  | 'escape_latch' | 'portal' | 'salute' | 'vanish';

export interface EngineEvent { type: EngineEventType; tick: number; x?: number; y?: number; slot?: number; id?: string; v?: number }

export const clamp = (v: number, a: number, b: number): number => (v < a ? a : v > b ? b : v);
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

/** Small deterministic PRNG (mulberry32) so scenes are reproducible from a seed. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function hashString(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
