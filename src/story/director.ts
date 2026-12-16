// Decides when Pip speaks. Pure: it is told what happened and what time it is
// (game time, in seconds), and answers with the id of a line to say now. It never
// talks over herself, says each line at most once per visit, lets story lines
// jump ahead of chatter, and drops chatter that has gone stale.
import type { EngineEvent } from '../game/types.ts';
import { LINE } from './script.ts';

export interface StoryState {
  t: number;
  /** The astronaut's mode and how long she has been in it, in ticks. */
  pilotMode: string;
  pilotModeT: number;
  /** Any word is covered. */
  covered: boolean;
  /** Tracking is lost and the world is paused. */
  lost: boolean;
  /** Seconds the "a hand goes here" guide has been on screen, or 0. */
  coach: number;
}

interface Pending { id: string; at: number; prio: number; until: number }

/** Story lines (a chamber's opening, its rescue, the ending) wait their turn; chatter expires. */
const STORY = 2, REACT = 1, CHATTER = 0;
/** Lines that ask the player to do something: once Pip is safe they would only confuse, so a rescue drops them. */
const ASKS = new Set(['catch_hint', 'catch_carry', 'crossroads_mute', 'drum_call', 'drum_listen', 'lantern_ask', 'any_wait']);

export class StoryDirector {
  private chamber: string | null = null;
  /** Whose reactions she uses: the chamber's, or for a generated sky those of the chamber that taught its gesture. */
  private voice: string | null = null;
  private said = new Set<string>();
  private queue: Pending[] = [];
  private busyUntil = 0;
  private misses = 0;
  private caught = false;
  private lostAt = -1;
  private lastLostLine = -100;
  private askedWhere = false;

  /**
   * A new world. `chamber` is a campaign id, or null for a generated sky; `effect` is its first law's.
   * `heard`: a generated sky written from something the star heard on Earth.
   */
  load(chamber: string | null, t: number, effect?: string, opts: { heard?: boolean } = {}): void {
    this.chamber = chamber;
    this.voice = chamber ?? (effect === 'follow_sign' ? 'crossroads' : effect === 'sound_lifts' ? 'drum' : null);
    this.said.clear();
    this.queue = [];
    // Nothing said before this world (the opening, the last chamber) holds up its first line.
    this.busyUntil = 0;
    this.misses = 0;
    this.caught = false;
    this.lostAt = -1;
    this.askedWhere = false;
    // After the law has been written into the sky.
    const at = t + 2.2;
    if (chamber === null) {
      this.push(opts.heard ? 'any_heard' : 'any_sky', at, STORY, 20);
      // A gesture she has to ask for: she asks again, in a sky nobody has seen.
      if (this.voice === 'crossroads') this.push('crossroads_mute', at + 0.1, STORY, 30);
      if (this.voice === 'drum') this.push('drum_start', at + 0.1, STORY, 30);
    }
    else if (chamber === 'ending') { this.push('ending_start', at, STORY, 30); this.push('ending_answer', at + 0.1, STORY, 30); }
    else if (chamber === 'crossroads') { this.push('crossroads_start', at, STORY, 20); this.push('crossroads_mute', at + 0.1, STORY, 30); }
    else if (chamber === 'lantern') { this.push('lantern_start', at, STORY, 20); this.push('lantern_ask', at + 0.1, STORY, 30); }
    else this.push(`${chamber}_start`, at, STORY, 20);
  }

  /**
   * A line made during play, not in the script: what Earth said, spoken live. It is
   * story, so it waits its turn behind what she is saying and is never dropped as chatter.
   */
  add(id: string, t: number, life = 20): void {
    if (this.said.has(id)) return;
    this.said.add(id);
    // After any story line already waiting, such as the one that introduces it.
    const at = Math.max(t, ...this.queue.filter((p) => p.prio === STORY).map((p) => p.at + 0.01));
    this.queue.push({ id, at, prio: STORY, until: at + life });
  }

  /** The line now being spoken holds the stage until `t`. */
  hold(t: number): void { this.busyUntil = Math.max(this.busyUntil, t); }

  event(ev: EngineEvent, t: number): void {
    const c = this.voice;
    switch (ev.type) {
      case 'fallthrough': if (c === 'catch') this.push('catch_through', t, REACT, 3); break;
      case 'miss':
        this.misses++;
        if (c === 'crossroads') { this.push('crossroads_broken', t + 0.5, REACT, 4); break; }
        if (this.misses >= (c === 'catch' ? 3 : 2)) this.push('any_miss', t + 0.4, CHATTER, 3);
        break;
      case 'rewind_done':
        // The first lesson, spoken: look up at the law.
        if (c === 'catch' && !this.caught) this.push('catch_hint', t + 0.2, STORY, 8);
        break;
      case 'law_on': if (c === 'catch' && !this.caught) this.push('catch_law', t, REACT, 2); break;
      case 'land':
        if (ev.slot != null && c === 'catch' && !this.caught) { this.caught = true; this.dropAll(); this.push('catch_caught', t + 0.25, STORY, 6); }
        break;
      case 'bounce': if (c === 'bell') this.push('bell_bounce', t, REACT, 2); break;
      case 'wave_feel': if (c === 'drum') this.push('drum_feel', t + 0.2, REACT, 4); break;
      case 'wave_kick': if (c === 'drum') this.push('drum_kick', t + 0.1, REACT, 3); break;
      case 'call': if (c === 'drum') this.push('drum_call', t + 0.2, STORY, 10); break;
      case 'listen': if (c === 'drum') this.push('drum_listen', t, STORY, 10); break;
      case 'echo_miss': if (c === 'drum') this.push('drum_wrong', t + 0.2, REACT, 4); break;
      case 'sign': if (c === 'crossroads') this.push('crossroads_sign', t + 0.3, REACT, 3); break;
      case 'star_slip': if (c === 'lantern') this.push('lantern_slip', t + 0.2, REACT, 4); break;
      case 'lamp_lit': if (c === 'lantern') this.push(this.said.has('lantern_lit') ? 'lantern_more' : 'lantern_lit', t + 0.2, REACT, 4); break;
      case 'alight': if (c === 'crossroads' && ev.id === 'nook') this.push('crossroads_dead', t + 0.3, REACT, 4); break;
      case 'float_on': if (c === 'tide') this.push('tide_float', t + 0.3, REACT, 3); break;
      case 'bridge_lock': if (c === 'clock') this.push('clock_lock', t, REACT, 2); break;
      case 'gate_open': if (c === 'threshold') this.push('threshold_open', t, REACT, 2); break;
      case 'escape_latch': this.dropAll(); this.push('ending_free', t + 0.6, STORY, 12); break;
      case 'salute': this.push('ending_bye', t, STORY, 12); break;
      case 'bell': case 'win': {
        // A chamber's rescue line belongs to the story; a generated sky has none.
        const ch = this.chamber;
        if (ch && ch !== 'ending') { this.dropChatter(); this.queue = this.queue.filter((p) => !ASKS.has(p.id)); this.push(`${ch}_win`, t + 0.3, STORY, 10); }
        break;
      }
    }
  }

  /** Call every frame. Returns the id of a line to start now, or null. */
  tick(s: StoryState): string | null {
    const t = s.t;
    // Asides that depend on how things are, not on one event.
    if (s.lost && this.lostAt < 0) {
      this.lostAt = t;
      // At most one "where did you go" every 20 s, and "there you are" only after one.
      this.askedWhere = t - this.lastLostLine > 20;
      if (this.askedWhere) { this.lastLostLine = t; this.said.delete('any_lost'); this.push('any_lost', t + 0.6, REACT, 4); }
    } else if (!s.lost && this.lostAt >= 0) {
      this.lostAt = -1;
      if (this.askedWhere) { this.said.delete('any_back'); this.push('any_back', t, REACT, 3); }
      this.askedWhere = false;
    }
    if (this.chamber === 'catch' && this.caught && s.pilotMode === 'palm' && s.pilotModeT > 150) this.push('catch_carry', t, CHATTER, 4);
    if (s.coach > 5) this.push('any_wait', t, CHATTER, 4);

    if (t < this.busyUntil) return null;
    this.queue = this.queue.filter((p) => t <= p.until);
    const due = this.queue.filter((p) => p.at <= t).sort((a, b) => b.prio - a.prio || a.at - b.at)[0];
    if (!due) return null;
    this.queue.splice(this.queue.indexOf(due), 1);
    return due.id;
  }

  /** Queue a line unless it does not exist or was already said or queued this visit. */
  private push(id: string, at: number, prio: number, life: number): void {
    if (!LINE[id] || this.said.has(id)) return;
    this.said.add(id);
    this.queue.push({ id, at, prio, until: at + life });
  }

  private dropChatter(): void { this.queue = this.queue.filter((p) => p.prio === STORY); }
  private dropAll(): void { this.queue = this.queue.filter((p) => p.prio === STORY && p.id.endsWith('_start') === false); }
}
