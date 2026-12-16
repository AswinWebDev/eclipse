import type { TrailStep } from './generate.ts';
import type { HeardItem } from '../openui/validate.ts';
// A tiny observable store for the React shell. The simulation never reads it.
import type { ElementNode } from '@openuidev/lang-core';
import type { WorldFlags } from '../game/effects.ts';
import type { Constellation, SceneSpec } from '../game/types.ts';
import type { ProgramIds } from '../openui/validate.ts';
import type { CameraState } from '../input/camera.ts';
import type { CoachCue } from './coach.ts';

export type Origin = 'Fixture' | 'Live' | 'Replay' | 'Edited' | 'Test';

export interface ProgramInfo {
  source: string;
  origin: Origin;
  title: string;
  sceneId: string;
  seed: number;
  scene: SceneSpec;
  ids: ProgramIds;
  tree: ElementNode;
  /** Index into the campaign, or -1 for a generated or edited sky. */
  chamber: number;
  solveTicks: number;
  provider?: string;
  model?: string;
  constellation?: Constellation;
}

export interface GenState {
  status: 'idle' | 'streaming' | 'checking' | 'accepted' | 'failed';
  constellation: Constellation | null;
  /** Raw OpenUI Lang as it arrives. */
  text: string;
  label: 'Live' | 'Replay' | 'Test';
  provider: string;
  model: string;
  /** Milliseconds from request to the last token. */
  ms: number;
  errors: string[];
  requestId: number;
  seed: number;
  /** Listening to Earth through Monid: each step as it happened, and what was heard. */
  trail: TrailStep[];
  heard: HeardItem[];
  /** The heard item the accepted sky was written from. */
  chosen: HeardItem | null;
}

export interface Debug {
  tick: number;
  frame: number;
  fps: number;
  pilot: string;
  flags: WorldFlags | null;
  covered: Record<string, boolean>;
  activeTarget: string | null;
  hands: number;
  palms: number;
  trackFps: number;
  /** The camera's real picture, one inference's cost, the typical hand size and how much reach is magnified. */
  camera: string;
  misses: number;
}

export interface UIState {
  screen: 'title' | 'intro' | 'play' | 'credits';
  inputMode: 'pointer' | 'hands' | null;
  camera: CameraState;
  cameraMessage: string;
  program: ProgramInfo | null;
  /** Set a moment after a rescue; drives the "Onward / Another sky" choice. */
  interlude: { auto: number } | null;
  picker: boolean;
  gen: GenState;
  tracking: { lost: boolean; countdown: number };
  sound: boolean;
  /** Background music; sound effects keep playing when it is off. */
  music: boolean;
  reducedMotion: boolean;
  flip: boolean;
  inspector: boolean;
  oneHand: boolean;
  solved: string[];
  live: { available: boolean; provider: string; model: string; reason: string; monid?: boolean } | null;
  debug: Debug;
  openui: Record<string, unknown>;
  notice: string | null;
  /** Increments on every scene load, so the law layer remounts even for the same program. */
  loadNo: number;
  hintSeen: boolean;
  /** Set when a hands player seems to be using one hand and keeps missing. */
  suggestOneHand: boolean;
  /**
   * While a chamber's OpenUI Lang program is being read into the Renderer: how
   * many characters of it are in so far. Null once the whole program is in.
   */
  reveal: number | null;
  /** Where the game is showing that a hand should go, or null. */
  coach: CoachCue | null;
  /**
   * The line Pip is saying, shown in a bubble above her. `n` changes with every line.
   * `via`: her line about what Earth said, voiced through Monid (ElevenLabs): live, a recording of a live run, or the offline test clip.
   */
  dialogue: { n: number; id: string; text: string; seconds: number; words: { text: string; at: number }[]; via?: 'Live' | 'Replay' | 'Test' } | null;
  /** The latest lines for the screen-reader log, oldest first. */
  announce: { n: number; text: string }[];
  /** The stars this rescue earned, shown with the "Onward" choice. Campaign chambers only. */
  rating: { stars: number; noFalls: boolean; quick: boolean; seconds: number; par: number; best: number; improved: boolean } | null;
  /** The sky map is open. */
  map: boolean;
  /** With the camera on: the player's hands look too small (too far) or too big (too close) for precise tracking. */
  distanceHint: 'closer' | 'back' | null;
}

export class Store<T> {
  private state: T;
  private subs = new Set<() => void>();
  constructor(initial: T) { this.state = initial; }
  get = (): T => this.state;
  set(patch: Partial<T> | ((s: T) => Partial<T>)): void {
    const p = typeof patch === 'function' ? patch(this.state) : patch;
    this.state = { ...this.state, ...p };
    this.subs.forEach((f) => f());
  }
  subscribe = (f: () => void): (() => void) => {
    this.subs.add(f);
    return () => { this.subs.delete(f); };
  };
}

export const IDLE_GEN: GenState = { status: 'idle', constellation: null, text: '', label: 'Live', provider: '', model: '', ms: 0, errors: [], requestId: 0, seed: 0, trail: [], heard: [], chosen: null };
