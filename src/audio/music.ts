// Background music, generated while you play: slow pad chords, a soft bass and
// a sparse glass-like melody, each chamber in its own key and mode. Nothing is
// recorded or sampled, so there is nothing to license. The theory half (scales,
// chords, voicing) is pure and tested; the Music class only schedules notes.

export interface Mood {
  /** MIDI note of the key's root, around the third octave. */
  root: number;
  /** Seven semitone offsets from the root. */
  mode: readonly number[];
  /** Chord roots as scale degrees (0 = tonic), one chord every two bars. */
  prog: readonly number[];
  bpm: number;
  /** Chance that a beat carries a melody note, 0..1. */
  density: number;
  /** Pad brightness: low-pass cut-off in Hz before any law is covered. */
  bright: number;
}

const IONIAN = [0, 2, 4, 5, 7, 9, 11] as const;
const LYDIAN = [0, 2, 4, 6, 7, 9, 11] as const;
const MIXOLYDIAN = [0, 2, 4, 5, 7, 9, 10] as const;
const DORIAN = [0, 2, 3, 5, 7, 9, 10] as const;
const AEOLIAN = [0, 2, 3, 5, 7, 8, 10] as const;

export type MoodName = 'arch' | 'bell' | 'tide' | 'clock' | 'gate' | 'cross' | 'drum' | 'lamp' | 'collapse' | 'credits';

/** One mood per kind of place, so the same room keeps its key when a new law is written over it. */
export const MOODS: Record<MoodName, Mood> = {
  // Hope, under a broken arch.
  arch: { root: 50, mode: IONIAN, prog: [0, 5, 3, 4], bpm: 62, density: 0.42, bright: 760 },
  // Bright and lifted: the raised fourth of Lydian.
  bell: { root: 52, mode: LYDIAN, prog: [0, 1, 0, 4], bpm: 66, density: 0.5, bright: 900 },
  // Weightless, never quite landing on the tonic.
  tide: { root: 48, mode: MIXOLYDIAN, prog: [0, 6, 3, 0], bpm: 58, density: 0.38, bright: 820 },
  // Minor, with time pressing on it.
  clock: { root: 45, mode: AEOLIAN, prog: [0, 5, 2, 6], bpm: 72, density: 0.46, bright: 680 },
  // Patient and warm.
  gate: { root: 53, mode: DORIAN, prog: [0, 3, 0, 4], bpm: 60, density: 0.4, bright: 720 },
  // Choosing a way: curious, a question left open.
  cross: { root: 47, mode: DORIAN, prog: [0, 4, 5, 3], bpm: 64, density: 0.44, bright: 840 },
  // The star's own rhythm: pulsing, expectant.
  drum: { root: 45, mode: DORIAN, prog: [0, 6, 4, 0], bpm: 76, density: 0.5, bright: 780 },
  // In the dark, carrying light: hushed and slow, with a raised fourth for wonder.
  lamp: { root: 48, mode: LYDIAN, prog: [0, 4, 1, 0], bpm: 56, density: 0.3, bright: 620 },
  // The star folds in: sparse, falling.
  collapse: { root: 50, mode: AEOLIAN, prog: [0, 5, 3, 4], bpm: 54, density: 0.24, bright: 560 },
  // After the escape: home, resolved.
  credits: { root: 50, mode: IONIAN, prog: [3, 4, 0, 0], bpm: 56, density: 0.3, bright: 1000 },
};

export const midiToHz = (m: number): number => 440 * 2 ** ((m - 69) / 12);

/** The MIDI note of scale degree `d` (any integer; 7 is the octave). */
export function degreeMidi(mood: Mood, d: number): number {
  const oct = Math.floor(d / 7), i = ((d % 7) + 7) % 7;
  return mood.root + 12 * oct + mood.mode[i];
}

/** All MIDI notes of the mood's scale. */
export function inScale(mood: Mood, midi: number): boolean {
  const pc = (((midi - mood.root) % 12) + 12) % 12;
  return mood.mode.includes(pc);
}

/**
 * The pad voicing of the chord on degree `d`: root, third, fifth and an added
 * ninth, each moved by octaves to sit between G3 and C5, so chords move little
 * from one to the next. Any two notes a semitone apart are thinned out.
 */
export function chordMidi(mood: Mood, d: number): number[] {
  const raw = [d, d + 2, d + 4, d + 8].map((q) => degreeMidi(mood, q));
  const lo = 55, hi = 72;
  const placed = raw.map((m) => { let x = m; while (x < lo) x += 12; while (x > hi) x -= 12; return x; });
  const notes = [...new Set(placed)].sort((a, b) => a - b);
  // A ninth folded down next to the root or third can land a semitone away: drop it.
  return notes.filter((m, i) => !notes.some((o, j) => j !== i && Math.abs(o - m) === 1 && placed.indexOf(m) === 3));
}

/** The bass note under the chord on degree `d`, in the second octave. */
export function bassMidi(mood: Mood, d: number): number {
  let m = degreeMidi(mood, d);
  while (m >= 48) m -= 12;
  while (m < 36) m += 12;
  return m;
}

/** The notes the melody may use: a five-note subset of the mode, across two octaves from C5. */
export function melodyNotes(mood: Mood): number[] {
  const minor = mood.mode[2] === 3;
  const pick = minor ? [0, 2, 3, 4, 6] : [0, 1, 2, 4, 5];
  const out: number[] = [];
  for (let oct = 0; oct < 6; oct++) for (const d of pick) out.push(degreeMidi(mood, d + 7 * oct));
  return out.filter((m) => m >= 72 && m <= 91).sort((a, b) => a - b);
}

/** Next melody note: a small step from the last one, sometimes a rest. Deterministic for a given random source. */
export function nextMelody(notes: number[], last: number, r: () => number): number {
  let i = notes.indexOf(last);
  if (i < 0) i = Math.floor(notes.length / 2);
  const step = r() < 0.6 ? (r() < 0.5 ? -1 : 1) : (r() < 0.5 ? -2 : 2);
  i = Math.max(0, Math.min(notes.length - 1, i + step));
  return notes[i];
}

export type MusicCue = 'law_on' | 'catch' | 'miss' | 'win';

/** What the audio engine needs from a score, generated or recorded. */
export interface Score {
  start(): void;
  setEnabled(on: boolean): void;
  setMood(name: MoodName): void;
  setTension(on: boolean): void;
  cue(c: MusicCue): void;
}

/** The recorded track for a place: the ending and the credits have their own. */
export function trackFor(mood: MoodName): 'journey' | 'ending' {
  return mood === 'collapse' || mood === 'credits' ? 'ending' : 'journey';
}

/**
 * Where a recorded clip really starts, and the gain that brings it to a target
 * loudness without letting its peak pass 0.95. Pure, so it is tested.
 */
export function levelClip(data: Float32Array, rate: number, targetRmsDb: number): { offset: number; gain: number } {
  let peak = 0;
  for (let i = 0; i < data.length; i++) peak = Math.max(peak, Math.abs(data[i]));
  if (peak < 1e-5) return { offset: 0, gain: 1 };
  const gate = Math.max(peak * 0.05, 0.003);
  let start = 0;
  while (start < data.length && Math.abs(data[start]) < gate) start++;
  start = Math.max(0, start - Math.round(rate * 0.004));
  let sum = 0;
  for (let i = start; i < data.length; i++) sum += data[i] * data[i];
  const rms = Math.sqrt(sum / Math.max(1, data.length - start));
  const rmsDb = 20 * Math.log10(Math.max(rms, 1e-6));
  const gain = Math.min(10 ** ((targetRmsDb - rmsDb) / 20), 0.95 / peak);
  return { offset: start / rate, gain };
}

/**
 * The recorded score (made with ElevenLabs, see scripts/make-audio.ts): one bed
 * for the journey and one for the ending, looped with a crossfade. It reacts
 * the way the generated score does: a covered word opens its filter, a miss
 * muffles it for a moment.
 */
export class RecordedScore implements Score {
  private ctx: AudioContext;
  private out: GainNode;
  private filter: BiquadFilterNode;
  private tracks = new Map<'journey' | 'ending', { buffer: AudioBuffer; offset: number; gain: number }>();
  private playing: { name: 'journey' | 'ending'; src: AudioBufferSourceNode; env: GainNode } | null = null;
  private want: 'journey' | 'ending' = 'journey';
  private on = true;
  private started = false;
  private tension = false;
  private timer = 0;

  constructor(ctx: AudioContext, destination: AudioNode) {
    this.ctx = ctx;
    this.filter = ctx.createBiquadFilter();
    this.filter.type = 'lowpass';
    this.filter.frequency.value = 4200;
    this.filter.Q.value = 0.5;
    this.out = ctx.createGain();
    this.out.gain.value = 0;
    this.out.connect(this.filter).connect(destination);
  }

  /** Fetches and levels both tracks. False when either cannot be loaded, so the caller can fall back. */
  async load(base = '/audio'): Promise<boolean> {
    try {
      for (const name of ['journey', 'ending'] as const) {
        const r = await fetch(`${base}/${name}.mp3`);
        if (!r.ok) return false;
        const buffer = await this.ctx.decodeAudioData(await r.arrayBuffer());
        const { offset, gain } = levelClip(buffer.getChannelData(0), buffer.sampleRate, -27);
        this.tracks.set(name, { buffer, offset, gain });
      }
    } catch { return false; }
    if (this.started) this.play(this.want, this.ctx.currentTime + 0.1);
    return true;
  }

  start(): void {
    this.started = true;
    this.out.gain.setTargetAtTime(this.on ? 1 : 0, this.ctx.currentTime, 1.2);
    if (!this.playing && this.tracks.size) this.play(this.want, this.ctx.currentTime + 0.1);
  }

  setEnabled(on: boolean): void {
    this.on = on;
    this.out.gain.setTargetAtTime(on ? 1 : 0, this.ctx.currentTime, on ? 1.2 : 0.3);
  }

  setMood(name: MoodName): void {
    this.want = trackFor(name);
    if (this.started && this.playing && this.playing.name !== this.want) this.play(this.want, this.ctx.currentTime + 0.05);
  }

  setTension(on: boolean): void {
    if (on === this.tension) return;
    this.tension = on;
    this.filter.frequency.setTargetAtTime(on ? 16000 : 4200, this.ctx.currentTime, 0.7);
  }

  cue(c: MusicCue): void {
    if (c !== 'miss') return;
    const t = this.ctx.currentTime, back = this.tension ? 16000 : 4200;
    this.filter.frequency.setTargetAtTime(700, t, 0.12);
    this.filter.frequency.setTargetAtTime(back, t + 1.2, 0.8);
  }

  /** Starts a track at `when`, fading out whatever was playing, and queues its own loop. */
  private play(name: 'journey' | 'ending', when: number): void {
    const track = this.tracks.get(name);
    if (!track) return;
    const XFADE = 4;
    const ctx = this.ctx;
    if (this.playing) {
      const old = this.playing;
      old.env.gain.cancelScheduledValues(when);
      old.env.gain.setValueAtTime(old.env.gain.value, when);
      old.env.gain.linearRampToValueAtTime(0.0001, when + XFADE);
      old.src.stop(when + XFADE + 0.1);
    }
    const src = ctx.createBufferSource();
    src.buffer = track.buffer;
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, when);
    env.gain.linearRampToValueAtTime(track.gain, when + XFADE);
    src.connect(env).connect(this.out);
    src.start(when, track.offset);
    this.playing = { name, src, env };
    // Crossfade into the start of the same track a few seconds before it ends.
    const length = track.buffer.duration - track.offset;
    const next = when + Math.max(XFADE * 2, length - XFADE);
    window.clearTimeout(this.timer);
    this.timer = window.setTimeout(() => {
      if (this.playing?.src === src) this.play(this.want, Math.max(ctx.currentTime + 0.05, next));
    }, Math.max(0, (next - ctx.currentTime - 1.5) * 1000));
  }
}

export class Music implements Score {
  private ctx: AudioContext;
  private out: GainNode;
  private padFilter: BiquadFilterNode;
  /** Input of the hall. */
  private verb: ConvolverNode;
  private delayIn: GainNode;
  private shimmerOsc: OscillatorNode[] = [];
  private shimmer: GainNode;
  private timer = 0;
  private on = true;
  private mood: Mood = MOODS.arch;
  private nextMood: Mood | null = null;
  private beat = 0;
  private nextBeatAt = 0;
  private lastNote = 0;
  private tension = 0;
  private chordDeg = 0;
  private rand = Math.random;

  constructor(ctx: AudioContext, destination: AudioNode) {
    this.ctx = ctx;
    this.out = ctx.createGain();
    this.out.gain.value = 0;
    this.out.connect(destination);

    // A soft hall: a generated impulse response, no recording.
    const verb = ctx.createConvolver();
    verb.buffer = this.impulse(3.4, 2.1);
    this.verb = verb;
    const wet = ctx.createGain();
    wet.gain.value = 0.55;
    verb.connect(wet).connect(this.out);

    // Melody echo, darkened on every repeat.
    const delay = ctx.createDelay(2);
    delay.delayTime.value = 0.7;
    const fb = ctx.createGain();
    fb.gain.value = 0.34;
    const dark = ctx.createBiquadFilter();
    dark.type = 'lowpass';
    dark.frequency.value = 2600;
    this.delayIn = ctx.createGain();
    this.delayIn.gain.value = 0.5;
    this.delayIn.connect(delay);
    delay.connect(dark).connect(fb).connect(delay);
    dark.connect(this.out);
    dark.connect(verb);

    this.padFilter = ctx.createBiquadFilter();
    this.padFilter.type = 'lowpass';
    this.padFilter.Q.value = 0.6;
    this.padFilter.frequency.value = this.mood.bright;
    this.padFilter.connect(this.out);
    this.padFilter.connect(verb);
    // The filter breathes slowly.
    const lfo = ctx.createOscillator(), lg = ctx.createGain();
    lfo.frequency.value = 0.06;
    lg.gain.value = 140;
    lfo.connect(lg).connect(this.padFilter.frequency);
    lfo.start();

    // A high, quiet fifth that glows while a law is rewritten.
    this.shimmer = ctx.createGain();
    this.shimmer.gain.value = 0;
    this.shimmer.connect(verb);
    this.shimmer.connect(this.out);
    for (const [ratio, g] of [[4, 1], [6, 0.6]] as const) {
      const o = ctx.createOscillator(), og = ctx.createGain(), trem = ctx.createOscillator(), tg = ctx.createGain();
      o.type = 'sine';
      o.frequency.value = midiToHz(MOODS.arch.root) * ratio;
      og.gain.value = 0.012 * g;
      trem.frequency.value = 3.1 + ratio * 0.2;
      tg.gain.value = 0.006 * g;
      trem.connect(tg).connect(og.gain);
      o.connect(og).connect(this.shimmer);
      o.start(); trem.start();
      this.shimmerOsc.push(o);
    }
  }

  private impulse(seconds: number, decay: number): AudioBuffer {
    const rate = this.ctx.sampleRate, len = Math.floor(rate * seconds);
    const buf = this.ctx.createBuffer(2, len, rate);
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch);
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, decay);
    }
    return buf;
  }

  start(): void {
    if (this.timer) return;
    this.nextBeatAt = this.ctx.currentTime + 0.4;
    this.beat = 0;
    this.out.gain.setTargetAtTime(this.on ? 0.34 : 0, this.ctx.currentTime, 1.5);
    this.timer = window.setInterval(() => this.schedule(), 90);
  }

  stop(): void {
    window.clearInterval(this.timer);
    this.timer = 0;
  }

  setEnabled(on: boolean): void {
    this.on = on;
    this.out.gain.setTargetAtTime(on ? 0.34 : 0, this.ctx.currentTime, on ? 1.2 : 0.3);
  }

  /** A new place: the new key starts on the next chord change, under the old pad's release. */
  setMood(name: MoodName): void {
    const mood = MOODS[name];
    if (mood === this.mood && !this.nextMood) return;
    this.nextMood = mood;
  }

  /** While any law is rewritten the pad opens up and a high fifth glows. */
  setTension(on: boolean): void {
    const v = on ? 1 : 0;
    if (v === this.tension) return;
    this.tension = v;
    const t = this.ctx.currentTime;
    this.padFilter.frequency.setTargetAtTime(this.mood.bright * (on ? 2.3 : 1), t, 0.6);
    this.shimmer.gain.setTargetAtTime(v, t, 0.8);
  }

  cue(c: MusicCue): void {
    const t = this.ctx.currentTime;
    if (c === 'law_on') {
      this.note(degreeMidi(this.mood, 4) + 24, t + 0.05, 0.03, 2.4);
      this.note(degreeMidi(this.mood, 7) + 24, t + 0.32, 0.026, 2.8);
    } else if (c === 'catch') {
      // The chord of the moment, arpeggiated softly upward.
      chordMidi(this.mood, this.chordDeg).slice(0, 3).forEach((m, i) => this.note(m + 12, t + 0.18 + i * 0.09, 0.028, 1.8));
    } else if (c === 'miss') {
      this.padFilter.frequency.setTargetAtTime(this.mood.bright * 0.45, t, 0.15);
      this.padFilter.frequency.setTargetAtTime(this.mood.bright * (this.tension ? 2.3 : 1), t + 1.2, 0.8);
    } else if (c === 'win') {
      [0, 2, 4, 7, 9].forEach((d, i) => this.note(degreeMidi(this.mood, d) + 24, t + 0.25 + i * 0.16, 0.04, 3.2));
    }
  }

  /** Schedules everything due in the next quarter second. */
  private schedule(): void {
    const ctx = this.ctx;
    if (ctx.state !== 'running' || !this.on || document.hidden) { this.nextBeatAt = Math.max(this.nextBeatAt, ctx.currentTime + 0.1); return; }
    while (this.nextBeatAt < ctx.currentTime + 0.25) {
      this.playBeat(this.nextBeatAt);
      this.nextBeatAt += 60 / this.mood.bpm;
      this.beat++;
    }
  }

  private playBeat(t: number): void {
    const beatLen = 60 / this.mood.bpm;
    if (this.beat % 8 === 0) {
      if (this.nextMood) {
        this.mood = this.nextMood;
        this.nextMood = null;
        this.padFilter.frequency.setTargetAtTime(this.mood.bright * (this.tension ? 2.3 : 1), t, 1);
        this.shimmerOsc.forEach((o, i) => o.frequency.setTargetAtTime(midiToHz(this.mood.root) * (i === 0 ? 4 : 6), t, 0.5));
      }
      const deg = this.mood.prog[Math.floor(this.beat / 8) % this.mood.prog.length];
      this.chordDeg = deg;
      const dur = beatLen * 8;
      for (const m of chordMidi(this.mood, deg)) this.pad(m, t, dur);
      this.bass(bassMidi(this.mood, deg), t, dur);
    }
    // Melody: rests are as important as notes. Busier while a law is rewritten.
    const p = this.mood.density * (this.tension ? 1.35 : 1) * (this.beat % 8 === 0 ? 0.4 : 1);
    if (this.rand() < p) {
      const notes = melodyNotes(this.mood);
      this.lastNote = nextMelody(notes, this.lastNote, this.rand);
      const off = this.rand() < 0.3 ? beatLen / 2 : 0;
      this.note(this.lastNote, t + off, 0.045, 2.2 + this.rand() * 1.4);
      if (this.rand() < 0.18) this.note(nextMelody(notes, this.lastNote, this.rand), t + off + beatLen / 2, 0.03, 1.8);
    }
  }

  private pad(midi: number, t: number, dur: number): void {
    const ctx = this.ctx;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(0.034, t + 2.4);
    g.gain.setValueAtTime(0.034, t + dur - 0.2);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur + 3.2);
    g.connect(this.padFilter);
    for (const [type, cents] of [['triangle', -6], ['sine', 7]] as const) {
      const o = ctx.createOscillator();
      o.type = type;
      o.frequency.value = midiToHz(midi);
      o.detune.value = cents;
      o.connect(g);
      o.start(t);
      o.stop(t + dur + 3.4);
    }
  }

  private bass(midi: number, t: number, dur: number): void {
    const ctx = this.ctx;
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = 'sine';
    o.frequency.value = midiToHz(midi);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(0.07, t + 1.6);
    g.gain.setValueAtTime(0.07, t + dur - 0.3);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur + 2);
    o.connect(g).connect(this.padFilter);
    o.start(t);
    o.stop(t + dur + 2.2);
  }

  /** A glass-like note: a sine with two soft overtones, into the echo and the hall. */
  private note(midi: number, t: number, gain: number, decay: number): void {
    const ctx = this.ctx;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, t + decay);
    g.connect(this.out);
    g.connect(this.delayIn);
    g.connect(this.verb);
    for (const [ratio, level] of [[1, 1], [2, 0.28], [3.01, 0.08]] as const) {
      const o = ctx.createOscillator(), og = ctx.createGain();
      o.type = 'sine';
      o.frequency.value = midiToHz(midi) * ratio;
      og.gain.value = level;
      o.connect(og).connect(g);
      o.start(t);
      o.stop(t + decay + 0.05);
    }
  }
}
