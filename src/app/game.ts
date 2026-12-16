// The conductor. Owns the fixed-step loop and connects the pieces: input source
// to cover tracker to engine, engine events to sound and picture, and the
// campaign of OpenUI programs to the screen.
import { AudioEngine } from '../audio/audio.ts';
import { makeBot, type Bot } from '../game/bots.ts';
import { CoverTracker, type CoverHand, type CoverTarget } from '../game/cover.ts';
import { Engine } from '../game/engine.ts';
import { getLayout, type LayoutDef } from '../game/layouts.ts';
import { SIGNS, isSignEffect, numeralText, numeralValue } from '../game/effects.ts';
import { regionOf } from '../game/regions.ts';
import { Progress, parSeconds, rate } from './progress.ts';
import { DT, W, H, LISTENING, clamp, hashString, rng, type Constellation, type EngineEvent, type PalmInput, type PinchInput, type Pt } from '../game/types.ts';
import { CameraHands, HandRegistry } from '../input/camera.ts';
import { handContains, offeredHand, palmCenter, palmContour, pinchHand, signHand, uprightHand, type Landmarks } from '../input/handGeometry.ts';
import { PinchReader, SIGN, SignReader, StrikeReader } from '../input/gestures.ts';
import { PointerInput } from '../input/pointer.ts';
import { CHAMBERS, REPLAYS } from '../openui/fixtures.ts';
import { validateProgram, type AcceptedProgram, type ProgramResult } from '../openui/validate.ts';
import { eventLine, sceneLine } from './announce.ts';
import { coachCue, looksOneHanded, sameCue, type CoachCue } from './coach.ts';
import { StoryDirector } from '../story/director.ts';
import { LINE, subtitle, type Line } from '../story/script.ts';
import { HEARD_LINE_ID, heardLine } from '../story/heard.ts';
import { wordTimes } from '../story/pace.ts';
import { SceneRenderer, type HandView, type View } from '../render/scene.ts';
import { INTRO, pipAt } from '../render/intro.ts';
import { fetchClip, fetchStatus, requestVoice, streamSky, type SpokenLine } from './generate.ts';
import { IDLE_GEN, Store, type Origin, type ProgramInfo, type UIState } from './store.ts';

/** What the OpenUI components need from the game. */
export interface LawRuntime {
  /** True inside the streaming candidate view, where nothing may register or act. */
  preview: boolean;
  register(id: string, el: HTMLElement): void;
  unregister(id: string, el: HTMLElement): void;
  subscribe(id: string, cb: () => void): () => void;
  isCovered(id: string): boolean;
  toggle(id: string): void;
  /** For a word a hand rewrites by counting: the numeral it reads now. Null for a word that is covered instead. */
  signText(id: string): string | null;
}

interface Hand { id: number; lm: Landmarks }
interface Elements { stage: HTMLElement; bg: HTMLCanvasElement; fg: HTMLCanvasElement; top: HTMLCanvasElement; world: HTMLElement; ui: HTMLElement }

const LAST_SKY_KEY = 'eclipse.lastSky';
/**
 * How an incoming program is shown in the picker, live or replayed: `chars` every
 * `every` seconds of game time, so the Renderer can be seen building the law. A
 * fast model can send the whole program in a tenth of a second; the text then
 * follows at this pace, never more than `catchUp` seconds behind the model. A slow
 * model is shown as it arrives.
 */
const SHOW = { chars: 4, every: 0.02, catchUp: 1.5 };

/** A press with a hand: held for `ticks` simulation steps; the fingertip may be `slack` px outside the button. */
const DWELL = { ticks: 54, slack: 8 };

/** localStorage, or null where the browser refuses it. */
function safeStorage(): Pick<Storage, 'getItem' | 'setItem'> | null {
  try { return typeof localStorage === 'undefined' ? null : localStorage; } catch { return null; }
}
const params = new URLSearchParams(typeof location === 'undefined' ? '' : location.search);

export class Game {
  readonly store: Store<UIState>;
  readonly audio = new AudioEngine();
  readonly cover = new CoverTracker();
  readonly runtime: LawRuntime;
  readonly previewRuntime: LawRuntime;
  engine: Engine | null = null;
  camera: CameraHands;

  private els: Elements | null = null;
  private renderer: SceneRenderer | null = null;
  private pointer: PointerInput | null = null;
  private auto: { bot: Bot | null; style: 'pointer' | 'hands' | 'onehand' } | null = null;
  private scale = 1;
  private targets = new Map<string, HTMLElement>();
  private wordSubs = new Map<string, Set<() => void>>();
  private coveredCache: Record<string, boolean> = {};
  private lockedCache: Record<string, boolean> = {};
  private slots = new Map<number, number>();
  private hands: Hand[] = [];
  private busy = new Set<number>();
  private raf = 0;
  private last = 0;
  private acc = 0;
  private t = 0;
  private frameNo = 0;
  private fps = 60;
  private wipe: { phase: 'none' | 'out' | 'in'; u: number; then: (() => void) | null } = { phase: 'none', u: 0, then: null };
  private hint = -1;
  private hintQueued = false;
  private afterWin = -1;
  private autoT = 0;
  private credits = 0;
  /** Most hands seen at once in this session; used to suggest one-hand play. */
  private maxHands = 0;
  private noHandTicks = 0;
  private handsBackTicks = 0;
  private countdownTicks = 0;
  /** Test hook: synthetic hands vanish, as if tracking were lost. */
  blind = false;
  private lastAutoHands: Hand[] = [];
  private timers: { t: number; done: () => void }[] = [];
  private renderFailed = false;
  private lastSaid = { text: '', t: -10, n: 0 };
  private slowFrames = 0;
  /** Development: ?noise=<px> adds tracking jitter and dropouts to the synthetic hands. */
  noise = Number(params.get('noise') ?? 0) || 0;
  /**
   * Development: ?hand=<scale> sizes the synthetic hands. 1 is the size the game was first tuned with;
   * a real hand at laptop distance measured about 2 in the first camera playtest.
   */
  handSize = clamp(Number(params.get('hand') ?? 1) || 1, 0.5, 3);
  private simRegistry = new HandRegistry();
  private simRandom = rng(Number(params.get('simseed')) || 20261215);
  private simNow = 0;
  private simDrop: number[] = [0, 0];
  /** Development: ?inject=<fault> sends requests to the server even without a provider. */
  readonly forceLive = params.has('inject');
  /** Development: which deliberately bad response to ask the server for. */
  inject: string | null = params.get('inject');
  private genSeq = 0;
  private genAbort: AbortController | null = null;
  private usedIds: string[] = [];
  private resumeChamber = 1;
  private chambers: AcceptedProgram[] = [];
  private dwell = new Map<Element, number>();
  /** Fingertips over the menus this frame, for the top layer; null when no button is on screen. */
  private menu: View['menu'] = null;
  /** Signs shown to the current world, keyed by the word they rewrite. */
  private signs: Record<string, number> = {};
  private signReader = new SignReader();
  /** Best stars per chamber, on this machine only. Unattended runs keep theirs in memory. */
  readonly progress = new Progress(params.has('auto') || params.has('sim') ? null : safeStorage());
  private strikeReader = new StrikeReader();
  /** Drums struck since the last tick, from any input. */
  private pendingStrikes: number[] = [];
  /** The synthetic players' slap: which drum, and how far through the movement. */
  private simStrike: { drum: number; t: number } | null = null;
  private pinchReader = new PinchReader();
  /** Keyboard play in the dark: ticks until the pinch the A, S or D key set in a ring opens. */
  private keyRelease = 0;
  /** Characters of the current program streamed into the Renderer so far, or null when it is all in. */
  private revealN: number | null = null;
  /** Chambers whose program has already been streamed this session; they appear at once after that. */
  private revealed = new Set<string>();
  readonly story = new StoryDirector();
  /** Lines made during play (what Earth said, spoken live), by id, beside the script's. */
  private liveLines = new Map<string, Line>();
  /** Where the voice of the live line came from, for its label in the bubble; null when it is shown without a voice. */
  private heardVia: SpokenLine['label'] | null = null;
  private dialogueN = 0;
  private dialogueEnd = -1;
  private coachSince = -1;
  /** Seconds into the opening cinematic, or -1 when it is not playing. */
  private introT = -1;
  private introSaid = new Set<string>();
  private introSeen = false;
  /** Development: ?quiet turns Pip's lines off. */
  private storyOn = !params.has('quiet');
  private ro: ResizeObserver | null = null;

  constructor() {
    const reduced = typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.store = new Store<UIState>({
      screen: 'title', inputMode: null, camera: 'off', cameraMessage: '', program: null, interlude: null, picker: false,
      gen: IDLE_GEN, tracking: { lost: false, countdown: 0 }, sound: !params.has('mute'), music: !params.has('nomusic'), reducedMotion: reduced, flip: params.has('flip'),
      inspector: params.has('inspect'), oneHand: false, solved: [], live: null,
      debug: { tick: 0, frame: 0, fps: 60, pilot: '', flags: null, covered: {}, activeTarget: null, hands: 0, palms: 0, trackFps: 0, camera: '', misses: 0 },
      openui: {}, notice: null, hintSeen: false, loadNo: 0, suggestOneHand: false, coach: null, reveal: null, dialogue: null, announce: [],
      rating: null, map: false, distanceHint: null,
    });
    this.camera = new CameraHands(() => this.store.set({ camera: this.camera.state, cameraMessage: this.camera.message }));
    const make = (preview: boolean): LawRuntime => ({
      preview,
      register: (id, el) => { if (!preview) this.targets.set(id, el); },
      unregister: (id, el) => { if (!preview && this.targets.get(id) === el) this.targets.delete(id); },
      subscribe: (id, cb) => {
        let set = this.wordSubs.get(id);
        if (!set) { set = new Set(); this.wordSubs.set(id, set); }
        set.add(cb);
        return () => { set!.delete(cb); };
      },
      isCovered: (id) => !preview && this.coveredCache[id] === true,
      toggle: (id) => { if (!preview) this.toggleWord(id); },
      signText: (id) => {
        const law = this.store.get().program?.scene.laws.find((l) => l.phrase.id === id && isSignEffect(l.effect));
        if (!law) return null;
        return numeralText(preview ? numeralValue(law.phrase.text) : this.signs[id] ?? numeralValue(law.phrase.text));
      },
    });
    this.runtime = make(false);
    this.previewRuntime = make(true);
    // Every authored program goes through the same gate as a model response.
    for (const c of CHAMBERS) {
      const r = validateProgram(c.source, { allowFinale: true });
      if (!r.ok) throw new Error(`Fixture "${c.id}" was rejected: ${r.errors.join('; ')}`);
      this.chambers.push(r);
      this.usedIds.push(...r.ids.laws, ...r.ids.words);
    }
    this.audio.setEnabled(this.store.get().sound);
    this.audio.setMusic(this.store.get().music);
    void fetchStatus().then((live) => this.store.set({ live }));
  }

  // ---- lifecycle ---------------------------------------------------------

  attach(els: Elements): void {
    this.els = els;
    this.renderer = new SceneRenderer(els.bg, els.fg, els.top);
    this.pointer = new PointerInput(els.stage, (x, y) => this.toWorld(x, y));
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(els.stage);
    this.resize();
    document.addEventListener('visibilitychange', this.onVisibility);
    window.addEventListener('pagehide', this.onLeave);
    window.addEventListener('keydown', this.onKey);
    els.stage.addEventListener('pointerdown', this.onStagePointer);
    // Unattended modes: ?auto plays through the pointer path, ?sim through the hand-tracking path.
    if (params.has('auto')) this.auto = { bot: null, style: 'pointer' };
    else if (params.has('sim')) this.auto = { bot: null, style: params.get('sim') === 'one' ? 'onehand' : 'hands' };
    if (this.auto && this.auto.style !== 'pointer') this.store.set({ inputMode: 'hands', screen: 'play', oneHand: this.auto.style === 'onehand' });
    this.showChamber(this.startChamber(), false);
    this.last = performance.now();
    this.raf = requestAnimationFrame(this.frame);
    if (this.auto?.style === 'pointer' || params.get('mode') === 'pointer') void this.begin('pointer');
  }

  detach(): void {
    cancelAnimationFrame(this.raf);
    this.ro?.disconnect();
    this.pointer?.dispose();
    this.camera.stop();
    document.removeEventListener('visibilitychange', this.onVisibility);
    window.removeEventListener('pagehide', this.onLeave);
    window.removeEventListener('keydown', this.onKey);
    this.els?.stage.removeEventListener('pointerdown', this.onStagePointer);
  }

  /** With the pointer, a click on a drum strikes it. */
  private onStagePointer = (ev: PointerEvent): void => {
    const drums = this.engine?.layout.drums;
    if (!drums || this.store.get().inputMode !== 'pointer') return;
    const p = this.toWorld(ev.clientX, ev.clientY);
    const k = drums.findIndex((d) => Math.hypot(p.x - d.x, p.y - d.y) <= d.r + 34);
    if (k >= 0) this.strike(k);
  };

  /**
   * Keyboard play in the dark. F catches the falling star nearest the hand, or lets
   * go of the one it holds; A, S and D carry a held star to the first, second or
   * third ring from the left of the screen and let go of it there.
   */
  private keyPinch(key: string): void {
    const e = this.engine, ptr = this.pointer;
    if (!e || !ptr || this.wipe.phase !== 'none') return;
    const holding = e.stars.some((st) => st.held === 0);
    if (key === 'f') {
      if (holding || ptr.pinched) { ptr.setPinch(false); return; }
      let best: Pt | null = null, bd = Infinity;
      for (const st of e.stars) {
        if (st.held >= 0 || st.lamp >= 0 || st.slip > 0) continue;
        const d = Math.hypot(st.x - ptr.palm.x, st.y - ptr.palm.y);
        if (d < bd) { bd = d; best = st; }
      }
      if (best) ptr.place(best.x, best.y);
      ptr.setPinch(true);
      return;
    }
    if (!holding) return;
    const lamps = e.layout.lamps ?? [];
    const order = lamps.map((l, k) => ({ x: l.x, k })).sort((a, b) => a.x - b.x);
    const pick = order['asd'.indexOf(key)];
    if (!pick) return;
    ptr.place(lamps[pick.k].x, lamps[pick.k].y);
    this.keyRelease = 3;
  }

  /** Development: pinch at a point in the world, closed or open, as the pointer would. */
  pinch(x: number, y: number, closed: boolean): void {
    if (!this.pointer) return;
    this.pointer.place(x, y);
    this.pointer.setPinch(closed);
  }

  /** Strike a drum. The engine hears it on the next tick. */
  strike(k: number): void {
    if (this.store.get().screen !== 'play' || this.wipe.phase !== 'none') return;
    this.pendingStrikes.push(k);
  }

  private startChamber(): number {
    const want = params.get('scene');
    const i = want ? CHAMBERS.findIndex((c) => c.id === want) : 0;
    return i >= 0 ? i : 0;
  }

  private onVisibility = (): void => {
    // Rebase time when the tab comes back, so the world never jumps.
    this.last = performance.now();
    this.acc = 0;
  };
  private onLeave = (): void => { this.camera.stop(); };
  private onKey = (ev: KeyboardEvent): void => {
    const tag = (ev.target as HTMLElement | null)?.tagName;
    if (tag === 'TEXTAREA' || tag === 'INPUT') return;
    if (this.store.get().screen === 'intro' && (ev.key === ' ' || ev.key === 'Enter' || ev.key === 'Escape')) { ev.preventDefault(); this.skipIntro(); return; }
    if (ev.key === 'i' || ev.key === 'I') this.store.set((s) => ({ inspector: !s.inspector }));
    else if (ev.key === 'r' || ev.key === 'R') this.restart();
    else if (ev.key === 'm' || ev.key === 'M') this.setSound(!this.store.get().sound);
    else if (ev.key === 'b' || ev.key === 'B') this.setMusic(!this.store.get().music);
    else if (ev.key === 'l' || ev.key === 'L') this.store.set((s) => ({ oneHand: !s.oneHand, suggestOneHand: false }));
    else if (ev.key === 'k' || ev.key === 'K') this.toggleMap();
    else if (ev.key === 'Escape' && this.store.get().map) this.toggleMap(false);
    else if (/^[fasdFASD]$/.test(ev.key) && this.engine?.layout.lamps && this.store.get().screen === 'play' && this.store.get().inputMode === 'pointer') {
      ev.preventDefault();
      this.keyPinch(ev.key.toLowerCase());
    } else if (/^[asdASD]$/.test(ev.key) && this.engine?.layout.drums && this.store.get().screen === 'play') {
      // A, S and D are the drums from left to right on the screen, whichever way the board faces.
      const drums = this.engine.layout.drums;
      const order = drums.map((d, k) => ({ x: d.x, k })).sort((a, b) => a.x - b.x);
      const pick = order['asd'.indexOf(ev.key.toLowerCase())];
      if (pick) { ev.preventDefault(); this.strike(pick.k); }
    } else if (/^[1-5]$/.test(ev.key) && this.signWords().length && (ev.target === document.body || ev.target === this.els?.stage || (ev.target as HTMLElement | null)?.dataset?.word)) {
      // Where a law counts, the number keys are the signs: 4 reads as an open hand, like a real one.
      if (this.store.get().screen === 'play') { ev.preventDefault(); this.setSign(Number(ev.key) === 4 ? 5 : Number(ev.key)); }
    } else if ((ev.key === ' ' || /^[1-9]$/.test(ev.key)) && (ev.target === document.body || ev.target === this.els?.stage)) {
      // Space with nothing focused toggles the first word; 1, 2 toggle the first or second.
      const n = ev.key === ' ' ? 0 : Number(ev.key) - 1;
      const id = this.store.get().program?.ids.words[n];
      if (id && this.store.get().screen === 'play') { ev.preventDefault(); this.toggleWord(id); }
    }
  };

  private resize(): void {
    const els = this.els;
    if (!els) return;
    const r = els.stage.getBoundingClientRect();
    this.scale = r.width / W;
    els.world.style.transform = `scale(${this.scale})`;
    els.ui.style.transform = `scale(${this.scale})`;
    this.renderer?.resize(r.width, r.height);
  }

  private toWorld(clientX: number, clientY: number): Pt {
    const r = this.els!.stage.getBoundingClientRect();
    return { x: (clientX - r.left) / this.scale, y: (clientY - r.top) / this.scale };
  }

  // ---- player actions ----------------------------------------------------

  async begin(mode: 'hands' | 'pointer'): Promise<void> {
    this.audio.start();
    this.audio.play('tick');
    if (mode === 'hands') {
      this.store.set({ inputMode: 'hands', notice: null });
      const ok = await this.camera.start();
      if (!ok) {
        // Denied or missing: pointer play is offered straight away.
        this.store.set({ inputMode: null, notice: `${this.camera.message} You can play with the pointer instead.` });
        return;
      }
    } else {
      this.camera.stop();
      this.store.set({ inputMode: 'pointer', notice: null });
    }
    if (this.pointer) this.pointer.active = mode === 'pointer';
    const from = this.store.get().screen;
    if (from === 'title' && this.wantsIntro()) this.startIntro();
    else if (from !== 'play' && from !== 'intro') {
      this.store.set({ screen: 'play' });
      this.showChamber(this.startChamber(), false);
    }
  }

  // ---- the opening ---------------------------------------------------------

  /** The opening plays once per visit, unless a test or a link asks to start somewhere else. */
  private wantsIntro(): boolean {
    return !this.introSeen && !this.auto && !params.has('scene') && !params.has('nointro');
  }

  private startIntro(): void {
    this.introT = 0;
    this.introSaid.clear();
    this.audio.setMood('arch');
    this.store.set({ screen: 'intro', dialogue: null });
  }

  /** Skip button, or Space, Enter or Escape during the opening. */
  skipIntro(): void {
    if (this.store.get().screen === 'intro') this.endIntro();
  }

  private endIntro(): void {
    this.introSeen = true;
    this.introT = -1;
    this.audio.hush();
    this.store.set({ screen: 'play', dialogue: null });
    this.showChamber(this.startChamber(), false);
  }

  /** Camera off: release the device and carry on with the pointer. */
  cameraOff(): void {
    this.camera.stop();
    this.store.set({ inputMode: 'pointer', tracking: { lost: false, countdown: 0 } });
    if (this.pointer) this.pointer.active = true;
    this.slots.clear();
  }

  setSound(on: boolean): void {
    this.audio.start();
    this.audio.setEnabled(on);
    this.store.set({ sound: on });
  }

  setMusic(on: boolean): void {
    this.audio.start();
    this.audio.setMusic(on);
    this.store.set({ music: on });
  }

  setFlip(flip: boolean): void {
    this.store.set({ flip });
    this.restart();
  }

  restart(): void {
    const p = this.store.get().program;
    if (!p || this.store.get().screen === 'title') return;
    const acc = this.accepted(p);
    this.transition(() => this.load(acc, p));
  }

  /** Back to the title, from the closing card. */
  toTitle(): void {
    this.transition(() => {
      this.credits = 0;
      this.store.set({ screen: 'title', inputMode: null, solved: [] });
      this.camera.stop();
      if (this.pointer) this.pointer.active = false;
      this.showChamber(0, false);
    });
  }

  goChamber(i: number): void {
    if (this.store.get().screen === 'title') return;
    this.store.set({ map: false });
    this.transition(() => { this.credits = 0; this.store.set({ screen: 'play' }); this.showChamber(i, false); });
  }

  /** The sky map: every chamber, its region and its best stars. */
  toggleMap(open = !this.store.get().map): void {
    if (this.store.get().screen === 'title' || this.store.get().screen === 'intro') return;
    this.audio.play('tick');
    this.store.set({ map: open, picker: false });
  }

  onward(): void {
    const p = this.store.get().program;
    if (!p) return;
    const next = p.chamber >= 0 ? p.chamber + 1 : this.resumeChamber;
    this.audio.play('tick');
    this.goChamber(clamp(next, 0, CHAMBERS.length - 1));
  }

  replaySky(): void {
    const p = this.store.get().program;
    if (!p) return;
    this.transition(() => this.load(this.accepted(p), { ...p, origin: p.chamber >= 0 ? p.origin : 'Replay' }));
  }

  openPicker(): void { this.audio.play('tick'); this.store.set({ picker: true, gen: IDLE_GEN }); }
  closePicker(): void { this.cancelGeneration(); this.store.set({ picker: false, gen: IDLE_GEN }); }

  toggleWord(id: string): void {
    if (this.store.get().screen !== 'play' || this.wipe.phase !== 'none') return;
    if (this.signWords().includes(id)) {
      // Clicking a numeral steps through the signs: one, two, three, five.
      const now = this.engine?.flags.sign ?? 1;
      const i = SIGNS.indexOf(now as (typeof SIGNS)[number]);
      this.setSign(SIGNS[(i + 1) % SIGNS.length]);
      return;
    }
    this.cover.toggle(id);
    this.audio.play('lock');
  }

  /**
   * A hand that is speaking, not holding: raised into the sky where a law counts,
   * or any free hand where there are drums to strike.
   */
  private isGesturing(h: Hand): boolean {
    // In the dark every hand, the pointer's too, is a pinch and never a palm.
    if (this.engine?.layout.lamps) return true;
    if (this.store.get().inputMode !== 'hands') return false;
    if (this.engine?.layout.drums) return true;
    return this.signWords().length > 0 && palmCenter(h.lm).y < SIGN.skyY;
  }

  /** The words in the current world that a hand rewrites by counting. */
  private signWords(): string[] {
    return this.store.get().program?.scene.laws.filter((l) => isSignEffect(l.effect)).map((l) => l.phrase.id) ?? [];
  }

  /** Show a sign to every counting word. The engine reads it on the next tick. */
  setSign(n: number): void {
    if (this.store.get().screen !== 'play' || this.wipe.phase !== 'none') return;
    for (const id of this.signWords()) if (this.signs[id] !== n) this.signs[id] = n;
  }

  /** The inspector's "apply": the edited program goes through the full gate. */
  applySource(source: string): ProgramResult {
    const r = validateProgram(source, { allowFinale: true });
    if (r.ok) this.transition(() => this.load(r, { origin: 'Edited', title: 'Edited sky', chamber: -1 }));
    return r;
  }

  lastSky(): { source: string; constellation: Constellation } | null {
    try {
      const raw = localStorage.getItem(LAST_SKY_KEY);
      return raw ? (JSON.parse(raw) as { source: string; constellation: Constellation }) : null;
    } catch { return null; }
  }

  // ---- another sky -------------------------------------------------------

  cancelGeneration(): void {
    this.genSeq++;
    this.genAbort?.abort();
    this.genAbort = null;
  }

  /**
   * @param source 'live' asks the provider; 'replay' plays a checked-in program;
   *               'last' replays the most recent live sky exactly.
   */
  async generate(constellation: Constellation, source: 'live' | 'replay' | 'last' = 'live'): Promise<void> {
    this.cancelGeneration();
    const requestId = this.genSeq;
    const seed = Math.floor(Math.random() * 1e9);
    const abort = new AbortController();
    this.genAbort = abort;
    let label: 'Live' | 'Replay' | 'Test' = source === 'live' ? 'Live' : 'Replay';
    const patch = (g: Partial<UIState['gen']>): void => { if (requestId === this.genSeq) this.store.set((s) => ({ gen: { ...s.gen, ...g } })); };
    this.store.set({ gen: { ...IDLE_GEN, status: 'streaming', constellation, label, requestId, seed } });
    // A replay is never described as a model at work.
    this.say(source === 'live' ? 'Writing the law.' : 'Replaying a stored law.');
    const campaignIds = this.chambers.flatMap((c) => [...c.ids.laws, ...c.ids.words]);
    // Earth: the star listens through Monid first, and the model writes from what it heard.
    const listen = constellation === LISTENING;
    let trail: UIState['gen']['trail'] = [], heard: UIState['gen']['heard'] = [];
    let listenId: string | null = null;
    try {
      let text = '';
      let provider = 'checked-in replay', model = '';
      let replayVoice: (typeof REPLAYS)[number]['voice'] | undefined;
      let ms = 0;
      if (source === 'live') {
        // What has arrived, and how much of it is shown: the text follows the model at SHOW's pace.
        let arrived = '', shown = 0, ended = false;
        const follow = (async () => {
          // Paced in game time, whatever the frame rate: characters a second, raised once the model has finished.
          let rate = SHOW.chars / SHOW.every, last = this.t, due = 0, finishing = false;
          while (requestId === this.genSeq && !abort.signal.aborted && (!ended || shown < arrived.length)) {
            if (ended && !finishing) { finishing = true; rate = Math.max(rate, (arrived.length - shown) / SHOW.catchUp); }
            due += (this.t - last) * rate; last = this.t;
            if (shown < arrived.length && due >= 1) {
              shown = Math.min(arrived.length, shown + Math.floor(due));
              due -= Math.floor(due);
              patch({ text: arrived.slice(0, shown) });
            } else if (shown >= arrived.length) due = 0;
            await this.wait(SHOW.every);
          }
        })();
        let out: Awaited<ReturnType<typeof streamSky>>;
        try {
          out = await streamSky({ constellation, seed, previousIds: this.usedIds, listen, inject: this.inject ?? undefined }, abort.signal, (full) => { arrived = full; }, {
            trail: (step) => { trail = [...trail, step]; patch({ trail }); this.say(`Monid ${step.kind}: ${step.text}.`); },
            heard: (items, listen) => { heard = items; listenId = listen; patch({ heard }); },
          });
          arrived = out.text;
        } catch (err) {
          // Nothing more is shown once the stream has failed.
          arrived = arrived.slice(0, shown);
          throw err;
        } finally { ended = true; }
        await follow;
        text = out.text; provider = out.meta.provider; model = out.meta.model; ms = out.meta.ms;
        // Injected faults are never presented as live model output.
        if (provider === 'fault injection') { label = 'Test'; patch({ label }); }
      } else {
        const stored = source === 'last' ? this.lastSky() : null;
        const replay = REPLAYS.find((r) => r.constellation === constellation);
        const src = stored?.source ?? replay?.source ?? '';
        if (stored) provider = 'your last live sky';
        // A recorded listening run replays its Monid trail and what was heard, as they happened.
        if (!stored) replayVoice = replay?.voice;
        if (!stored && replay?.trail) {
          for (const step of replay.trail) { if (requestId !== this.genSeq) return; trail = [...trail, step]; patch({ trail }); await this.wait(0.45); }
          heard = replay.heard ?? [];
          patch({ heard });
        }
        // Replays stream too, so the candidate view behaves the same way.
        for (let i = 0; i < src.length && requestId === this.genSeq; i += SHOW.chars) {
          text = src.slice(0, i + SHOW.chars);
          patch({ text });
          await this.wait(SHOW.every);
        }
      }
      if (requestId !== this.genSeq) return;
      patch({ status: 'checking', text, provider, model, ms });
      const result = validateProgram(text, { previousIds: source === 'live' ? this.usedIds : campaignIds, heard: heard.length ? heard : undefined });
      if (!result.ok) {
        patch({ status: 'failed', errors: [`Rejected at the ${result.stage} check.`, ...result.errors] });
        this.say('This sky was not accepted. The current world is unchanged.');
        return;
      }
      patch({ status: 'accepted', chosen: result.heard ?? null });
      this.say(result.heard ? `Accepted. Written from what the star heard on Earth: ${result.heard.title}.` : 'Accepted. The sky is turning.');
      if (source === 'live' && label === 'Live') {
        this.usedIds.push(...result.ids.laws, ...result.ids.words);
        try { localStorage.setItem(LAST_SKY_KEY, JSON.stringify({ source: result.source, constellation })); } catch { /* storage is optional */ }
      }
      // Pip will say what was heard. The clip is asked for now, while the sky turns.
      const voice = result.heard ? this.heardVoice(result.heard.title, { source, label, seed, listenId, replayVoice }) : null;
      await this.wait(1.1);
      if (requestId !== this.genSeq) return;
      const cur = this.store.get().program;
      if (cur && cur.chamber >= 0) this.resumeChamber = cur.chamber + (this.store.get().solved.includes(CHAMBERS[cur.chamber].id) ? 1 : 0);
      // World and law are swapped together, at a tick boundary, under the eclipse.
      this.transition(() => {
        this.load(result, { origin: label, title: result.heard ? 'Another sky: heard on Earth' : `Another sky: ${constellation}`, chamber: -1, provider, model, constellation, seed });
        this.store.set({ picker: false });
        if (voice) void this.sayHeard(voice, this.store.get().loadNo);
      });
    } catch (err) {
      if (abort.signal.aborted || requestId !== this.genSeq) return;
      patch({ status: 'failed', errors: [String((err as Error)?.message ?? err)] });
      this.say('This sky could not be written. The current world is unchanged.');
    }
  }

  /**
   * Pip's line about what the star heard, and its voice when there is one: spoken
   * live through Monid for a live sky (only with the sound on, so a muted game
   * spends nothing), the recording of a real run for the replay, and none for a
   * stored sky. The words are the same either way (`heardLine`).
   */
  private heardVoice(title: string, o: { source: 'live' | 'replay' | 'last'; label: 'Live' | 'Replay' | 'Test'; seed: number; listenId: string | null; replayVoice?: { title: string; seed: number; file: string } }): { line: Line & { text: string }; clip: Promise<SpokenLine & { audio: ArrayBuffer } | null> } {
    const fail = (err: unknown): null => { this.say(`Pip's live voice is not available: ${String((err as Error)?.message ?? err)}`); return null; };
    if (o.source === 'live' && o.listenId && this.audio.audible()) {
      const clip = requestVoice({ listen: o.listenId, title, seed: o.seed }).catch(fail);
      return { line: o.label === 'Test' ? heardLine(title, 0) : heardLine(title, o.seed), clip };
    }
    if (o.source === 'replay' && o.replayVoice?.title === title && this.audio.audible()) {
      const rv = o.replayVoice;
      const clip = fetchClip(rv.file).then((audio) => ({ url: rv.file, ...heardLine(title, rv.seed), label: 'Replay' as const, audio })).catch(fail);
      return { line: heardLine(title, rv.seed), clip };
    }
    return { line: heardLine(title, o.replayVoice?.title === title ? o.replayVoice.seed : o.seed), clip: Promise.resolve(null) };
  }

  /**
   * Once the sky written from Earth is in: hands Pip her line about what was heard,
   * with its voice if it came in time, otherwise as words in her bubble. Dropped
   * if the player has moved on to another world.
   */
  private async sayHeard(v: { line: Line & { text: string }; clip: Promise<SpokenLine & { audio: ArrayBuffer } | null> }, loadNo: number): Promise<void> {
    this.audio.dropVoice(HEARD_LINE_ID);
    let clip: (SpokenLine & { audio: ArrayBuffer }) | null = null;
    // A live line takes about 5 to 9 s through Monid; after 20 s she says it without a voice.
    clip = await Promise.race([v.clip, new Promise<null>((done) => setTimeout(() => done(null), 20_000))]);
    if (this.store.get().loadNo !== loadNo) return;
    const voiced = clip ? await this.audio.addVoice(HEARD_LINE_ID, clip.audio) : false;
    if (this.store.get().loadNo !== loadNo) return;
    this.liveLines.set(HEARD_LINE_ID, { id: HEARD_LINE_ID, tts: voiced && clip ? clip.tts || v.line.tts : v.line.tts });
    this.heardVia = voiced && clip ? clip.label : null;
    if (voiced && clip?.label === 'Live') this.say(`Pip's line was spoken live through Monid by ElevenLabs${clip.costUsd ? `, $${clip.costUsd.toFixed(4)}` : ''}.`);
    this.story.add(HEARD_LINE_ID, this.t);
  }

  /**
   * For screen readers: the canvases are hidden from them, so what happens in
   * the world is added to a polite log as a short line.
   */
  private say(text: string | null): void {
    if (!text) return;
    // The same line again within a few seconds (a gate bumped repeatedly) is not repeated.
    if (text === this.lastSaid.text && this.t - this.lastSaid.t < 4) return;
    const n = this.lastSaid.n + 1;
    this.lastSaid = { text, t: this.t, n };
    // Each line is its own node, so two events in one tick are both read, in order.
    this.store.set((s) => ({ announce: [...s.announce.slice(-5), { n, text }] }));
  }

  // ---- scenes ------------------------------------------------------------

  private accepted(p: ProgramInfo): AcceptedProgram {
    return { ok: true, source: p.source, scene: p.scene, tree: p.tree, ids: p.ids, sceneId: p.sceneId, solveTicks: p.solveTicks };
  }

  private showChamber(i: number, _fromTransition: boolean): void {
    const c = CHAMBERS[i];
    this.load(this.chambers[i], { origin: 'Fixture', title: c.title, chamber: i });
  }

  private load(acc: AcceptedProgram, info: Partial<ProgramInfo> & { origin: Origin; title: string; chamber: number }): void {
    const st = this.store.get();
    this.engine = new Engine(acc.scene, { flip: st.flip });
    this.cover.reset();
    for (const id of Object.keys(this.coveredCache)) this.notifyWord(id, false);
    this.coveredCache = {};
    this.lockedCache = {};
    this.signs = {};
    this.signReader.reset();
    this.strikeReader.reset();
    this.pendingStrikes = [];
    this.simStrike = null;
    this.pinchReader.reset();
    this.keyRelease = 0;
    this.slots.clear();
    this.hint = -1;
    this.hintQueued = false;
    this.afterWin = -1;
    this.credits = 0;
    const seed = info.seed ?? hashString(acc.sceneId) % 100000;
    if (this.pointer) {
      this.pointer.dir = handDir(this.engine.layout);
      this.pointer.engaged = false;
      const sp = this.engine.layout.spawn;
      this.pointer.place(clamp(sp.x + (sp.mode === 'drift' ? 0 : this.engine.layout.dir * 240), 160, W - 160), 690);
      this.pointer.engaged = false;
      // In the dark the pointer is a pinch, held closed while the button is down.
      this.pointer.pinchMode = !!this.engine.layout.lamps;
      this.pointer.setPinch(false);
    }
    if (this.auto) this.auto.bot = makeBot(acc.scene, true, st.flip);
    // The first time a chamber opens, its program streams into the OpenUI Renderer and the
    // law assembles from it. The world waits until the whole program is in.
    const stream = info.origin === 'Fixture' && st.screen === 'play' && !this.revealed.has(acc.sceneId);
    if (stream) this.revealed.add(acc.sceneId);
    this.revealN = stream ? 0 : null;
    this.story.load(info.chamber >= 0 ? CHAMBERS[info.chamber].id : null, this.t, acc.scene.laws[0]?.effect, { heard: !!acc.heard });
    this.dialogueEnd = -1;
    this.audio.setDrone(acc.scene.goal.type === 'escape' ? 0.55 : 1);
    // Each kind of place has its own key; a new law over the same place keeps it.
    this.audio.setMood(this.engine.layout.base);
    this.audio.setTension(false);
    this.store.set({
      program: { ...acc, seed, ...info, source: acc.source, scene: acc.scene, tree: acc.tree, ids: acc.ids, sceneId: acc.sceneId, solveTicks: acc.solveTicks },
      interlude: null, gen: IDLE_GEN, tracking: { lost: false, countdown: 0 }, loadNo: st.loadNo + 1, coach: null, reveal: this.revealN, dialogue: null,
      rating: null, map: false,
    });
    if (this.store.get().screen === 'play') this.say(sceneLine(info.title, acc.scene));
  }

  private transition(then: () => void): void {
    if (this.store.get().interlude) this.store.set({ interlude: null });
    if (this.store.get().reducedMotion) { then(); return; }
    this.wipe = { phase: 'out', u: this.wipe.u, then };
  }

  // ---- loop --------------------------------------------------------------

  private frame = (now: number): void => {
    this.raf = requestAnimationFrame(this.frame);
    // A frame timestamp can be slightly older than the last rebase; time never runs backwards.
    const dt = Math.min(0.1, Math.max(0, (now - this.last) / 1000));
    this.last = now;
    if (document.hidden) return;
    this.fps += (1 / Math.max(dt, 1e-3) - this.fps) * 0.05;
    this.govern(dt);
    this.update(dt);
    try {
      this.render(dt);
    } catch (err) {
      // A drawing error must never stop the game; report it once and carry on.
      if (!this.renderFailed) { this.renderFailed = true; console.error('ECLIPSE render error', err); }
    }
    if (this.store.get().inspector && this.frameNo % 12 === 0) this.publishDebug();
  };

  /** Steps the picture quality down if the machine cannot hold about 40 frames a second. */
  private govern(dt: number): void {
    // Frames of 0.09 s or more mean a background tab, not a slow machine.
    if (dt <= 0 || dt >= 0.09 || !this.renderer || this.renderer.quality === 0) return;
    this.slowFrames = dt > 1 / 40 ? this.slowFrames + 1 : Math.max(0, this.slowFrames - 2);
    if (this.slowFrames > 150) {
      this.slowFrames = 0;
      this.renderer.setQuality(this.renderer.quality - 1);
      this.resize();
    }
  }

  /**
   * For unattended checks: run the loop for a span of game time regardless of
   * how the browser is throttling animation frames, then draw once.
   */
  advance(seconds: number): Record<string, unknown> {
    const n = Math.max(1, Math.round(seconds / DT));
    for (let i = 0; i < n; i++) { this.update(DT); if (i % 2 === 1) this.render(DT * 2); }
    this.render(DT);
    this.last = performance.now();
    return this.snapshot();
  }

  /** A pause measured in game time, so it also runs under `advance`. */
  private wait(seconds: number): Promise<void> {
    return new Promise((done) => { this.timers.push({ t: seconds, done }); });
  }

  private update(dt: number): void {
    this.t += dt;
    this.frameNo++;
    const st = this.store.get();
    if (this.timers.length) {
      for (const tm of this.timers) tm.t -= dt;
      const due = this.timers.filter((tm) => tm.t <= 0);
      this.timers = this.timers.filter((tm) => tm.t > 0);
      due.forEach((tm) => tm.done());
    }

    // Transition eclipse.
    if (this.wipe.phase === 'out') {
      this.wipe.u = Math.min(1, this.wipe.u + dt / 0.42);
      if (this.wipe.u >= 1) { const f = this.wipe.then; this.wipe = { phase: 'in', u: 1, then: null }; f?.(); }
    } else if (this.wipe.phase === 'in') {
      this.wipe.u = Math.max(0, this.wipe.u - dt / 0.6);
      if (this.wipe.u <= 0) this.wipe.phase = 'none';
    }
    if (this.hint >= 0) { this.hint += dt / 1.7; if (this.hint >= 1) this.hint = -1; }
    this.credits += ((st.screen === 'credits' ? 1 : 0) - this.credits) * Math.min(1, dt * 1.2);

    // Interlude countdown to the next chamber.
    if (st.interlude && !st.picker && st.gen.status === 'idle' && this.wipe.phase === 'none') {
      this.autoT -= dt;
      const left = Math.ceil(this.autoT);
      if (left !== st.interlude.auto) this.store.set({ interlude: { auto: Math.max(0, left) } });
      if (this.autoT <= 0) this.onward();
    }

    // The opening: Pip's lines on cue, then the first chamber.
    if (st.screen === 'intro' && this.introT >= 0) {
      this.introT += dt;
      for (const l of INTRO.lines) if (this.introT >= l.at && !this.introSaid.has(l.id)) { this.introSaid.add(l.id); this.speak(l.id); }
      if (this.introT >= INTRO.length) this.endIntro();
    }

    // The chamber's program streams in at about 110 characters a second, taking at most 1.8 s.
    if (this.revealN !== null && this.wipe.phase !== 'out') {
      const total = st.program?.source.length ?? 0;
      const was = Math.floor(this.revealN);
      this.revealN += dt * Math.max(110, total / 1.8);
      if (this.revealN >= total) { this.revealN = null; this.store.set({ reveal: null }); }
      else if (Math.floor(this.revealN) - was >= 1) this.store.set({ reveal: Math.floor(this.revealN) });
    }

    this.acc += dt;
    let n = 0;
    while (this.acc >= DT - 1e-9 && n < 5) { this.tick(); this.acc -= DT; n++; }
    if (n === 5) this.acc = 0; // capped catch-up after a long frame
    this.direct();
  }

  private sampleHands(st: UIState): Hand[] {
    const e = this.engine;
    // The closing title keeps the palm, and its bootprints, on screen.
    if (st.screen === 'title' || !e) return [];
    if (this.auto?.bot) return this.autoHands(e);
    if (st.inputMode === 'pointer' && this.pointer) {
      // Where stars fall, the hand goes anywhere in the sky; elsewhere it stays below the law.
      this.pointer.update(e.layout.lamps ? 0 : e.layout.liftTop + 6);
      return this.pointer.engaged ? [{ id: 0, lm: this.pointer.hand() }] : [];
    }
    if (st.inputMode === 'hands') return this.camera.hands().map((h) => ({ id: h.id, lm: h.lm }));
    return [];
  }

  /** Unattended play: the reference player drives the same input path a person uses. */
  private autoHands(e: Engine): Hand[] {
    const a = this.auto!;
    // While the world is frozen the reference player holds still, like a person would.
    const tr = this.store.get().tracking;
    if (this.blind && a.style !== 'pointer') return [];
    if (tr.lost || tr.countdown > 0) return this.lastAutoHands;
    const f = a.bot!(e);
    const out: Hand[] = [];
    const pts = f.palms[0]?.pts;
    const palmAt = pts ? { x: (pts[0].x + pts[pts.length - 1].x) / 2, y: pts[0].y } : null;
    const words = e.scene.laws.map((l) => l.phrase.id);
    const pinch = f.pinches?.[0] ?? null;
    if (a.style === 'pointer') {
      if (palmAt && this.pointer) { this.pointer.place(palmAt.x, palmAt.y); out.push({ id: 0, lm: this.pointer.hand() }); }
      else if (pinch && this.pointer) { this.pinch(pinch.x, pinch.y, pinch.closed); out.push({ id: 0, lm: this.pointer.hand() }); }
      if (!e.escapeLatched) for (const id of words) if (f.covered[id] != null && this.cover.get(id).covered !== (f.covered[id] === true)) this.cover.toggle(id);
      for (const n of Object.values(f.signs ?? {})) this.setSign(n);
      for (const k of f.strikes ?? []) this.strike(k);
      return out;
    }
    // The word a hand should be on: in one-hand play, the first whose lock is not yet what is wanted;
    // with two hands, the latest word that is wanted covered (a hand moves on from the first law to the second).
    const wordId = a.style === 'onehand'
      ? words.find((id) => this.cover.get(id).locked !== (f.covered[id] === true))
      : words.filter((id) => f.covered[id] === true).pop();
    const want = wordId ? f.covered[wordId] === true : false;
    // Hands: synthetic upright hands go through the tracking path.
    if (this.blind) return [];
    const size = this.handSize;
    const probe = palmContour(uprightHand(0, 0, 1, size));
    const mid = (probe[0].x + probe[probe.length - 1].x) / 2;
    const top = probe[Math.floor(probe.length / 2)].y;
    const el = wordId ? this.targets.get(wordId) : null;
    const overWord = (id: number, side: 1 | -1): void => {
      const r = this.rectOf(el!);
      out.push({ id, lm: uprightHand(r.x + r.w / 2, r.y + r.h / 2 + 30 * size, side, size) });
    };
    // A slap on a drum: hover high above it, come down hard, stop just above the skin.
    const drums = e.layout.drums;
    if (drums && !this.simStrike && f.strikes?.length && !(a.style === 'onehand' && el && wordId)) this.simStrike = { drum: f.strikes[0], t: 0 };
    let slap: Landmarks | null = null;
    if (drums && this.simStrike) {
      const d = drums[this.simStrike.drum], t = this.simStrike.t++;
      const rest = d.y - 60 * size, lift = 190 * size;
      const y = t < 12 ? rest - lift : t < 18 ? rest - lift * (1 - (t - 11) / 6) : rest;
      slap = offeredHand(d.x, y, e.layout.dir === 1 ? -1 : 1, size);
      if (t > 32) this.simStrike = null;
    }
    // A pinch: thumb and index finger meet where the reference player's hand is.
    const pinched = pinch ? pinchHand(pinch.x, pinch.y, pinch.closed, 1, size) : null;
    if (a.style === 'onehand') {
      // One hand does both jobs: dwell on the word until it locks, then go and catch.
      if (el && wordId && !e.escapeLatched) overWord(1, 1);
      else if (slap) out.push({ id: 1, lm: slap });
      else if (pinched) out.push({ id: 1, lm: pinched });
      else if (palmAt) out.push({ id: 1, lm: uprightHand(palmAt.x - mid, palmAt.y - top, 1, size) });
    } else {
      if (slap) out.push({ id: 1, lm: slap });
      if (pinched) out.push({ id: 1, lm: pinched });
      if (palmAt) out.push({ id: 1, lm: uprightHand(palmAt.x - mid, palmAt.y - top, 1, size) });
      // Filming (?film): in the first chamber the steady palm lets Pip fall through once before the other hand covers the word.
      const holdBack = params.has('film') && e.scene.laws.length === 1 && e.scene.laws[0]?.effect === 'solid_palm' && e.misses === 0;
      if (want && el && !holdBack) overWord(2, -1);
    }
    // A sign is a hand raised into the sky, its fingers counted by the same reader a camera hand goes through.
    const sign = Object.values(f.signs ?? {})[0];
    if (sign) out.push({ id: 3, lm: signHand(W - 300, 300, sign, -1, size) });
    const shown = params.has('film') ? this.glide(out) : out;
    this.lastAutoHands = this.noise > 0 ? this.throughTracker(shown) : shown;
    return this.lastAutoHands;
  }

  /** Filming: where each synthetic hand is drawn, and whether it is still on its way. */
  private filmHands = new Map<number, { x: number; y: number; going: boolean }>();

  /**
   * Filming (?film): the reference player's hands move like hands. A new hand
   * rises in from below the frame; a jump across the sky becomes a reach that
   * eases in; small moves (carrying, slapping, pinching) are followed exactly,
   * so the play is unchanged once a hand has arrived.
   */
  private glide(hands: Hand[]): Hand[] {
    const out: Hand[] = [];
    const seen = new Set<number>();
    for (const h of hands) {
      seen.add(h.id);
      const a = h.lm[9] ?? h.lm[0];
      let g = this.filmHands.get(h.id);
      if (!g) { g = { x: a.x + (h.id === 2 ? -260 : 0), y: Math.max(a.y, 700) + 560, going: true }; this.filmHands.set(h.id, g); }
      const dx = a.x - g.x, dy = a.y - g.y, d = Math.hypot(dx, dy);
      if (!g.going && d > 90) g.going = true;
      if (g.going) {
        // A covering hand reaches slowly and deliberately; the others more briskly.
        const k = h.id === 2 ? 0.075 : 0.16;
        g.x += dx * k; g.y += dy * k;
        if (Math.hypot(a.x - g.x, a.y - g.y) < 1.5) { g.x = a.x; g.y = a.y; g.going = false; }
      } else { g.x = a.x; g.y = a.y; }
      const ox = g.x - a.x, oy = g.y - a.y;
      out.push(ox || oy ? { id: h.id, lm: h.lm.map((q) => ({ ...q, x: q.x + ox, y: q.y + oy })) } : h);
    }
    for (const id of [...this.filmHands.keys()]) if (!seen.has(id)) this.filmHands.delete(id);
    return out;
  }

  /**
   * Makes the synthetic hands behave like camera detections: every landmark
   * jitters, a hand occasionally drops out for a few frames, and the result goes
   * through the same identity matching, smoothing and coasting as real tracking.
   */
  private throughTracker(hands: Hand[]): Hand[] {
    const r = this.simRandom;
    const n = this.noise;
    this.simNow += 1000 / 60;
    const dets: Landmarks[] = [];
    hands.forEach((h, i) => {
      if (this.simDrop[i] > 0) { this.simDrop[i]--; return; }
      if (r() < 0.012) { this.simDrop[i] = 1 + Math.floor(r() * 7); return; }
      const ox = (r() - 0.5) * n * 1.5, oy = (r() - 0.5) * n * 1.5;
      dets.push(h.lm.map((p) => ({ x: p.x + ox + (r() - 0.5) * n, y: p.y + oy + (r() - 0.5) * n })));
    });
    this.simRegistry.update(dets, this.simNow);
    return this.simRegistry.view(this.simNow).map((h) => ({ id: h.id, lm: h.lm }));
  }

  private rectOf(el: HTMLElement): { x: number; y: number; w: number; h: number } {
    const s = this.els!.stage.getBoundingClientRect(), r = el.getBoundingClientRect();
    return { x: (r.left - s.left) / this.scale, y: (r.top - s.top) / this.scale, w: r.width / this.scale, h: r.height / this.scale };
  }

  private measureTargets(): CoverTarget[] {
    const out: CoverTarget[] = [];
    const current = this.store.get().program?.ids.words ?? [];
    // A counting word is rewritten by a sign, never covered.
    const signs = this.signWords();
    for (const [id, el] of this.targets) if (el.isConnected && current.includes(id) && !signs.includes(id)) out.push({ id, rect: this.rectOf(el) });
    return out;
  }

  private tick(): void {
    const st = this.store.get();
    const e = this.engine;
    const hands = this.sampleHands(st);
    this.hands = hands;
    if (st.inputMode === 'hands' && st.screen !== 'title') this.updateDwell(hands);
    else this.menu = null;
    // Advice on distance, only from a real camera.
    const hint = st.inputMode === 'hands' && !this.auto && this.camera.state === 'on' && st.screen === 'play' ? this.camera.distance.hint : null;
    if (hint !== st.distanceHint) {
      this.store.set({ distanceHint: hint });
      if (hint) this.say(hint === 'closer' ? 'Your hands look far away. Move a little closer to the camera.' : 'Your hands are very close to the camera. Move back a little.');
    }
    const blocked = st.screen === 'title' || st.screen === 'intro' || !e || this.wipe.phase !== 'none' || st.picker || st.map || this.revealN !== null;
    if (blocked) {
      // The title keeps the astronaut adrift; nothing else moves.
      if (e && st.screen === 'title') e.step({ palms: [], covered: {} });
      this.pendingStrikes = [];
      this.updateCoach(null);
      return;
    }
    // A frozen world has its own, larger prompt.
    if (st.inputMode === 'hands' && st.screen === 'play' && this.trackingFrozen(hands, e)) { this.updateCoach(null); return; }

    // Which words are covered.
    const targets = this.measureTargets();
    const asCover: CoverHand[] = st.inputMode === 'hands' ? hands.map((h) => {
      const c = palmCenter(h.lm);
      return { id: h.id, cx: c.x, cy: c.y, contains: (x, y) => handContains(h.lm, x, y) };
    }) : [];
    this.maxHands = Math.max(this.maxHands, hands.length);
    // A second hand has turned up, so the one-hand suggestion no longer applies.
    if (hands.length >= 2 && st.suggestOneHand) this.store.set({ suggestOneHand: false });
    // Hold to cover by default; in one-hand play a long hold locks the word instead.
    this.busy = this.cover.update(targets, asCover, st.inputMode === 'hands' && st.oneHand);
    this.syncWords();

    // Free hands become palms.
    const live = new Set(hands.map((h) => h.id));
    for (const id of [...this.slots.keys()]) if (!live.has(id)) this.slots.delete(id);
    const palms: PalmInput[] = [];
    for (const h of hands) {
      if (this.busy.has(h.id) || this.isGesturing(h)) continue;
      const slot = this.slotFor(h.id, e);
      if (slot >= 0) palms.push({ slot, pts: palmContour(h.lm) });
    }
    // A raised hand's fingers are a sign, wherever a law counts.
    if (st.inputMode === 'hands' && this.signWords().length) {
      const v = this.signReader.update(hands);
      if (v) this.setSign(v);
    }
    // A free hand that comes down hard on a drum strikes it.
    if (st.inputMode === 'hands' && e.layout.drums) {
      this.pendingStrikes.push(...this.strikeReader.update(hands.filter((h) => !this.busy.has(h.id)), e.layout.drums, DT));
    }
    const strikes = this.pendingStrikes;
    this.pendingStrikes = [];
    // In the dark, free hands pinch: a camera hand through the pinch reader, the pointer while its button is down.
    let pinches: PinchInput[] = [];
    if (e.layout.lamps) {
      if (st.inputMode === 'hands') {
        pinches = this.pinchReader.update(hands.filter((h) => !this.busy.has(h.id)))
          .map((q) => ({ slot: this.slotFor(q.id, e), x: q.x, y: q.y, closed: q.closed }))
          .filter((q) => q.slot >= 0);
      } else if (st.inputMode === 'pointer' && this.pointer?.engaged) {
        if (this.keyRelease > 0 && --this.keyRelease === 0) this.pointer.setPinch(false);
        this.pointer.holding = e.stars.some((q) => q.held === 0);
        pinches = [{ slot: 0, x: this.pointer.palm.x, y: this.pointer.palm.y, closed: this.pointer.readPinch() }];
      }
    }
    const events = e.step({ palms, covered: this.cover.covered(), signs: this.signs, strikes, pinches });
    if (events.length) this.onEvents(events, e);
    this.updateCoach(e);

    if (this.afterWin > 0 && --this.afterWin === 0) this.afterRescue(e);
  }

  /**
   * Shows where a hand should go once the astronaut has waited a moment for one.
   * Hands only: a pointer is a palm from the first move, so it needs no telling.
   */
  private updateCoach(e: Engine | null): void {
    const st = this.store.get();
    let cue: CoachCue | null = null;
    if (e && st.screen === 'play' && !st.interlude && st.inputMode === 'pointer') {
      // A pointer is a palm from the first move; it only ever needs telling how to sign.
      cue = coachCue(e, { holding: false, oneHand: false, locked: false, pointer: true });
    } else if (e && st.inputMode === 'hands' && st.screen === 'play' && !st.interlude) {
      const wordId = e.scene.laws[0]?.phrase.id;
      const s = { holding: this.busy.size > 0, oneHand: st.oneHand, locked: wordId ? this.cover.get(wordId).locked : false, maxHands: this.maxHands };
      cue = coachCue(e, s);
      // One hand on the word and never a second one in view: two-hand play cannot go on from here.
      if (!st.suggestOneHand && looksOneHanded(e, s)) this.store.set({ suggestOneHand: true });
    }
    if (sameCue(cue, st.coach)) return;
    this.store.set({ coach: cue });
    if (cue) this.say(cue.sign || cue.pinch ? `${cue.text}.` : `${cue.text}: ${cue.y < 450 ? 'beside' : 'below'} the astronaut.`);
  }

  /** Lets the story director speak, and clears a finished line. Runs in game time, so it also runs under `advance`. */
  private direct(): void {
    const st = this.store.get(), e = this.engine;
    if (st.dialogue && this.t >= this.dialogueEnd) this.store.set({ dialogue: null });
    // Her last lines may run on over the closing card.
    if (!e || (st.screen !== 'play' && st.screen !== 'credits') || !this.storyOn) return;
    this.coachSince = st.coach ? (this.coachSince < 0 ? this.t : this.coachSince) : -1;
    const id = this.story.tick({
      t: this.t, pilotMode: e.pilot.mode, pilotModeT: e.pilot.modeT, covered: Object.values(e.covered).some(Boolean),
      lost: st.tracking.lost, coach: this.coachSince < 0 ? 0 : this.t - this.coachSince,
    });
    if (id) this.speak(id);
  }

  /** Puts Pip's bubble above her, or below her when she is near the top, where it would cover her and the law. */
  private placeBubble(x: number, y: number): void {
    const ui = this.els?.ui;
    if (!ui) return;
    ui.style.setProperty('--pip-x', x.toFixed(1));
    ui.style.setProperty('--pip-y', y.toFixed(1));
    const below = y < 330 ? 'true' : 'false';
    if (ui.dataset.pipBelow !== below) ui.dataset.pipBelow = below;
  }

  private speak(id: string): void {
    const line = LINE[id] ?? this.liveLines.get(id);
    if (!line) return;
    const text = subtitle(line);
    // Long enough to read even with the sound off.
    const seconds = Math.max(this.audio.voiceLength(id) ?? 0, 1.4 + text.length * 0.055);
    // Each word appears as she says it; with no voice to follow, at a reading pace.
    const timing = this.audio.voiceTiming(id);
    const words = wordTimes(text, seconds, timing?.aligned, timing?.offset ?? 0);
    this.audio.speak(id);
    this.dialogueEnd = this.t + seconds + 0.9;
    this.story.hold(this.t + seconds + 0.5);
    const via = id === HEARD_LINE_ID && timing ? this.heardVia ?? undefined : undefined;
    this.store.set({ dialogue: { n: ++this.dialogueN, id, text, seconds, words, ...(via ? { via } : {}) } });
    this.say(`Pip: ${text}`);
  }

  private slotFor(id: number, e: Engine): number {
    const have = this.slots.get(id);
    if (have != null) return have;
    const taken = new Set(this.slots.values());
    // A returning hand takes over the slot that is carrying the astronaut.
    const carrying = e.pilot.mode === 'palm' || e.pilot.mode === 'exit' ? e.pilot.slot : -1;
    const slot = carrying >= 0 && !taken.has(carrying) ? carrying : !taken.has(0) ? 0 : !taken.has(1) ? 1 : -1;
    if (slot >= 0) this.slots.set(id, slot);
    return slot;
  }

  /**
   * Freeze on tracking loss; resume with a short countdown once a hand is back.
   * The camera module already coasts a lost hand for about 0.4 s, so an empty
   * list here means the hand has really gone.
   */
  private trackingFrozen(hands: Hand[], e: Engine): boolean {
    const st = this.store.get();
    if (e.won) return false;
    const tr = st.tracking;
    const seen = hands.length > 0;
    this.noHandTicks = seen ? 0 : this.noHandTicks + 1;
    // The hand that was carrying the astronaut has vanished (not merely moved to a word).
    const carrierGone = e.pilot.mode === 'palm' && ![...this.slots.entries()].some(([id, slot]) => slot === e.pilot.slot && hands.some((h) => h.id === id));
    // Only freeze when it matters: the astronaut is falling, being carried, or waiting to let go.
    // A chamber that needs no palm (a bridge to stop, a gate to hold) plays on with no hand in view.
    // Where no palm can hold (the crossroads, the drum) nothing is at risk without a hand.
    const atRisk = e.layout.liftTop < H && (e.pilot.mode === 'air' || e.pilot.mode === 'palm' || e.pilot.mode === 'step' || e.pilot.mode === 'drift');
    if (!tr.lost && tr.countdown === 0) {
      if ((this.noHandTicks > 18 && atRisk) || carrierGone) { this.handsBackTicks = 0; this.store.set({ tracking: { lost: true, countdown: 0 } }); this.say('Show a hand to continue. The world is paused. Nothing is lost.'); return true; }
      return false;
    }
    if (tr.lost) {
      this.handsBackTicks = seen ? this.handsBackTicks + 1 : 0;
      if (this.handsBackTicks > 18) { this.countdownTicks = 0; this.store.set({ tracking: { lost: false, countdown: 3 } }); this.audio.play('tick'); }
      return true;
    }
    // Counting down.
    if (this.noHandTicks > 12) { this.handsBackTicks = 0; this.store.set({ tracking: { lost: true, countdown: 0 } }); return true; }
    this.countdownTicks++;
    const left = 3 - Math.floor(this.countdownTicks / 26);
    if (left <= 0) {
      // Hand the astronaut to whichever free hand came back.
      for (const id of [...this.slots.keys()]) if (!hands.some((h) => h.id === id)) this.slots.delete(id);
      this.store.set({ tracking: { lost: false, countdown: 0 } });
      this.say('The world moves again.');
      return false;
    }
    if (left !== tr.countdown) { this.store.set({ tracking: { lost: false, countdown: left } }); this.audio.play('tick'); }
    return true;
  }

  /**
   * In hands mode, holding the index fingertip over a button presses it. Only the fingertip
   * counts, and each hand presses one button at most: the one under it, or the nearest
   * within a few pixels. The fingertips are drawn above the menus, so you see what presses.
   */
  private updateDwell(hands: Hand[]): void {
    this.menu = null;
    const world = this.els?.ui;
    if (!world) return;
    const buttons = [...world.querySelectorAll<HTMLElement>('[data-dwell]')];
    if (!buttons.length) { this.dwell.clear(); return; }
    const rects = buttons.map((b) => this.rectOf(b));
    const under = hands.map((h) => {
      const tip = h.lm[8];
      let best = -1, bestD = DWELL.slack;
      rects.forEach((r, i) => {
        if (r.w <= 0 || r.h <= 0) return;
        const d = Math.hypot(Math.max(r.x - tip.x, 0, tip.x - r.x - r.w), Math.max(r.y - tip.y, 0, tip.y - r.y - r.h));
        if (d < bestD || (best < 0 && d <= bestD)) { best = i; bestD = d; }
      });
      return best;
    });
    buttons.forEach((b, i) => {
      const v = under.includes(i) ? (this.dwell.get(b) ?? 0) + 1 : 0;
      this.dwell.set(b, v);
      b.style.setProperty('--dwell', String(clamp(v / DWELL.ticks, 0, 1)));
      if (v === DWELL.ticks) { this.dwell.set(b, -40); b.click(); }
    });
    const st = this.store.get();
    this.menu = {
      tips: hands.map((h, j) => ({ x: h.lm[8].x, y: h.lm[8].y, k: under[j] >= 0 ? clamp((this.dwell.get(buttons[under[j]]) ?? 0) / DWELL.ticks, 0, 1) : 0 })),
      above: st.picker || st.map,
    };
  }

  private notifyWord(id: string, covered: boolean): void {
    this.coveredCache[id] = covered;
    this.wordSubs.get(id)?.forEach((f) => f());
  }

  /** Push the tracker's state to the word elements; play the sound that goes with a change. */
  private syncWords(): void {
    for (const [id, el] of this.targets) {
      const w = this.cover.get(id);
      el.style.setProperty('--dwell', w.covered ? '1' : w.progress.toFixed(3));
      el.style.setProperty('--lock', w.lockProgress.toFixed(3));
      if (el.dataset.locked !== String(w.locked)) el.dataset.locked = String(w.locked);
      const active = w.hand >= 0 || w.covered;
      if (el.dataset.active !== String(active)) el.dataset.active = String(active);
      if ((this.coveredCache[id] === true) !== w.covered) {
        this.notifyWord(id, w.covered);
        this.audio.play(w.covered ? 'inhale' : 'exhale');
        if (w.covered) { this.hint = -1; this.store.set({ hintSeen: true }); }
      }
      if ((this.lockedCache[id] === true) !== w.locked) {
        this.lockedCache[id] = w.locked;
        if (w.locked && this.store.get().inputMode === 'hands') this.audio.play('lock');
      }
    }
  }

  private onEvents(events: EngineEvent[], e: Engine): void {
    this.renderer?.onEvents(events, e);
    for (const ev of events) {
      this.story.event(ev, this.t);
      this.say(eventLine(ev, e.scene));
      switch (ev.type) {
        case 'law_on': case 'law_off':
          if (ev.type === 'law_on') this.audio.musicCue('law_on');
          this.audio.setTension(Object.values(e.covered).some(Boolean));
          break;
        case 'fall': this.audio.play('whistle'); break;
        case 'land': this.audio.play('thump'); this.audio.play('suit'); if (ev.slot != null) this.audio.musicCue('catch'); break;
        case 'fallthrough': this.audio.play('pass'); break;
        case 'bounce': this.audio.play('bounce'); break;
        case 'miss':
          this.audio.play('rewind');
          this.audio.musicCue('miss');
          this.hintQueued = true;
          // Someone playing with a single hand keeps losing the law when they reach for the catch.
          if (this.store.get().inputMode === 'hands' && !this.store.get().oneHand && this.maxHands <= 1 && e.misses >= 2) this.store.set({ suggestOneHand: true });
          break;
        case 'rewind_done': {
          // After a miss with the law still standing, a small eclipse crosses the word.
          const id = e.scene.laws[0]?.phrase.id;
          if (this.hintQueued && id && !this.cover.get(id).covered) this.hint = 0;
          this.hintQueued = false;
          break;
        }
        case 'footstep': case 'board': case 'alight': case 'path_enter': this.audio.play('step'); break;
        case 'sign':
          if (ev.id) this.wordSubs.get(ev.id)?.forEach((f) => f());
          this.audio.play('inhale');
          this.audio.musicCue('law_on');
          break;
        case 'path_crumble': this.audio.play('pass'); break;
        case 'strike': this.audio.play((['drum0', 'drum1', 'drum2'] as const)[ev.v ?? 0] ?? 'drum0'); break;
        case 'call': this.audio.play('stardrum'); break;
        case 'wave_kick': this.audio.play('bounce'); break;
        case 'echo_hit': this.audio.play('lock'); break;
        case 'echo_miss': this.audio.play('pass'); break;
        case 'star_catch': this.audio.play('catch'); break;
        case 'star_slip': case 'star_drop': this.audio.play('pass'); break;
        case 'lamp_lit': this.audio.play('lamp'); this.audio.musicCue('catch'); break;
        case 'hop': this.audio.play('step'); break;
        case 'bell': this.audio.play('bell'); break;
        case 'gate_open': this.audio.play('gate'); break;
        case 'bridge_start': this.audio.play('tick'); break;
        case 'bridge_lock': this.audio.play('clack'); break;
        case 'escape_latch': {
          const id = e.scene.laws[0]?.phrase.id;
          if (id) this.cover.latch(id);
          this.audio.play('portal');
          this.audio.setDrone(0.25);
          break;
        }
        case 'salute': this.audio.play('suit'); break;
        case 'vanish': this.audio.play('vanish'); this.audio.play('step'); break;
        case 'win': {
          if (e.scene.goal.type !== 'escape' && e.scene.goal.type !== 'ring_bell') this.audio.play('win');
          this.audio.musicCue('win');
          this.afterWin = e.scene.goal.type === 'escape' ? 150 : 120;
          break;
        }
      }
    }
  }

  private afterRescue(e: Engine): void {
    const p = this.store.get().program;
    if (!p) return;
    const solved = p.chamber >= 0 ? [...new Set([...this.store.get().solved, CHAMBERS[p.chamber].id])] : this.store.get().solved;
    if (e.scene.goal.type === 'escape') {
      this.audio.setDrone(0);
      this.audio.setMood('credits');
      this.store.set({ solved, screen: 'credits' });
      this.say('ECLIPSE, by Ash. Built with OpenUI.');
      return;
    }
    this.autoT = this.auto ? 2.5 : 12;
    // Stars: rescued, no falls, and quick. Campaign chambers only; a generated sky is its own reward.
    let rating: UIState['rating'] = null;
    if (p.chamber >= 0) {
      const r = rate(e.misses, e.winTick / 60, parSeconds(p.solveTicks));
      const { best, improved } = this.progress.record(CHAMBERS[p.chamber].id, r, e.misses);
      rating = { ...r, best: best.stars, improved };
      this.say(`${r.stars} of 3 stars: rescued${r.noFalls ? ', no falls' : ''}${r.quick ? `, under ${r.par} seconds` : ''}.`);
    }
    this.store.set({ solved, interlude: { auto: Math.ceil(this.autoT) }, rating });
    const next = p.chamber < 0 ? 'Back to the journey' : p.chamber === CHAMBERS.length - 1 ? 'Finish' : 'Onward';
    this.say(`What next: ${next}, or Another sky.`);
  }

  private render(dt: number): void {
    const st = this.store.get();
    const e = this.engine;
    const views: HandView[] = [];
    if (st.screen !== 'title') {
      for (const h of this.hands) {
        const busy = this.busy.has(h.id);
        const slot = this.slots.get(h.id) ?? -1;
        if (!busy && this.isGesturing(h)) { views.push({ id: h.id, lm: h.lm, role: 'sign', slot: -1, contour: null }); continue; }
        views.push({ id: h.id, lm: h.lm, role: busy ? 'cover' : slot >= 0 ? 'palm' : 'idle', slot, contour: !busy && slot >= 0 ? palmContour(h.lm) : null });
      }
    }
    const targets = this.measureTargets().map((t) => ({ ...t, covered: this.coveredCache[t.id] === true }));
    const view: View = {
      t: this.t, dt, engine: e, hands: views, targets, reducedMotion: st.reducedMotion,
      wipe: easeInOut(this.wipe.u), hint: this.hint, lost: st.tracking.lost || st.tracking.countdown > 0, guide: st.coach,
      credits: this.credits, seed: st.program?.seed ?? 1,
      region: e ? regionOf(st.program && st.program.chamber >= 0 ? CHAMBERS[st.program.chamber]?.id ?? null : null, e.layout.base) : null,
      sign: st.inputMode === 'hands' && this.signWords().length && this.signReader.at
        ? { x: this.signReader.at.x, y: this.signReader.at.y, n: this.signReader.showing, k: this.signReader.progress, read: this.signReader.value }
        : null,
      menu: st.screen !== 'title' ? this.menu : null,
    };
    if (st.screen === 'intro' && this.introT >= 0) {
      this.renderer?.drawIntro({ ...view, engine: null, hands: [], targets: [], guide: null, lost: false, wipe: 0 }, this.introT);
      // The bubble hangs over the capsule, then over Pip.
      const p = pipAt(this.introT);
      this.placeBubble(p.x, p.inShip ? p.y - 10 : p.y - 30);
      return;
    }
    this.renderer?.draw(view);
    // The word and the astronaut's visor pulse together.
    this.els?.world.style.setProperty('--pulse', String(Math.max(0, Math.sin(this.t * 3.2)) ** 3));
    // Pip's speech bubble follows her.
    if (e && this.els && st.dialogue) this.placeBubble(e.pilot.x, e.pilot.y);
  }

  private publishDebug(): void {
    const e = this.engine;
    const active = [...this.targets.keys()].find((id) => this.cover.get(id).hand >= 0 || this.cover.get(id).covered) ?? null;
    this.store.set({
      debug: {
        tick: e?.tick ?? 0, frame: this.frameNo, fps: Math.round(this.fps), pilot: e?.pilot.mode ?? '', flags: e?.flags ?? null,
        covered: this.cover.covered(), activeTarget: active, hands: this.hands.length, palms: e?.palms.filter(Boolean).length ?? 0,
        trackFps: this.camera.fps, misses: e?.misses ?? 0,
        camera: this.camera.state === 'on'
          ? `${this.camera.resolution} · ${this.camera.inferMs.toFixed(1)} ms per frame · hand ${Math.round(this.camera.distance.scale)} · reach ×${this.camera.distance.gain.toFixed(2)}`
          : '',
      },
    });
  }

  /** Snapshot for automated checks. Contains no camera data. */
  snapshot(): Record<string, unknown> {
    const e = this.engine, st = this.store.get();
    return {
      screen: st.screen, mode: st.inputMode, chamber: st.program?.chamber, title: st.program?.title, origin: st.program?.origin,
      tick: e?.tick, pilot: e ? { mode: e.pilot.mode, x: Math.round(e.pilot.x), y: Math.round(e.pilot.y), emote: e.pilot.emote } : null,
      won: e?.won, misses: e?.misses, flags: e?.flags, covered: this.cover.covered(), solved: st.solved,
      lamps: e?.layout.lamps ? { lit: e.lampLit.filter(Boolean).length, held: e.stars.some((q) => q.held >= 0), falling: e.stars.filter((q) => q.held < 0 && q.lamp < 0).length } : undefined,
      targets: this.measureTargets().map((t) => ({ id: t.id, x: Math.round(t.rect.x), y: Math.round(t.rect.y), w: Math.round(t.rect.w), h: Math.round(t.rect.h) })),
      coach: st.coach, want: e?.want ?? null, suggestOneHand: st.suggestOneHand, oneHand: st.oneHand,
      hands: this.hands.length, interlude: st.interlude, gen: st.gen.status, fps: Math.round(this.fps), camera: st.camera, quality: this.renderer?.quality,
    };
  }
}

const easeInOut = (u: number): number => u * u * (3 - 2 * u);

/** Fingers point toward the ledge the astronaut boards from or steps on to. */
function handDir(L: LayoutDef): 1 | -1 {
  const p = L.platforms.find((q) => q.board || q.alight) ?? L.platforms[0];
  return p && (p.x0 + p.x1) / 2 > W / 2 ? 1 : -1;
}

export { H as WORLD_H, W as WORLD_W, getLayout, offeredHand };
