// Every sound effect: a recorded file from public/audio where there is one, and a
// synthesised version otherwise. Each sound is triggered by an engine event that
// also has a visible cue, so the game reads the same on mute. The background music lives in music.ts and plays through
// the same master volume, so muting silences both.
import { Music, RecordedScore, levelClip, type MoodName, type MusicCue, type Score } from './music.ts';
import type { Aligned } from '../story/pace.ts';

/**
 * Recorded effects (made with ElevenLabs, see scripts/make-audio.ts), with the
 * loudness each is levelled to. Any sound without a file, or whose file fails to
 * load, is synthesised as before. `?synth` uses the synthesised set throughout.
 */
const RECORDED: Partial<Record<SoundName, { file: string; db: number; max?: number; vary?: number }>> = {
  thump: { file: 'land', db: -20 },
  step: { file: 'step', db: -30, max: 0.28, vary: 0.06 },
  bounce: { file: 'bounce', db: -22 },
  bell: { file: 'bell', db: -23 },
  gate: { file: 'gate', db: -25 },
  clack: { file: 'clack', db: -21 },
  portal: { file: 'portal', db: -23 },
  vanish: { file: 'vanish', db: -24 },
  rewind: { file: 'rewind', db: -26 },
  whistle: { file: 'whistle', db: -30 },
  inhale: { file: 'inhale', db: -26 },
  exhale: { file: 'exhale', db: -31 },
  win: { file: 'win', db: -23 },
  pass: { file: 'pass', db: -29 },
  drum0: { file: 'drum_low', db: -19 },
  drum1: { file: 'drum_mid', db: -19 },
  drum2: { file: 'drum_high', db: -19 },
  stardrum: { file: 'drum_star', db: -18 },
  catch: { file: 'star_catch', db: -24 },
  lamp: { file: 'lamp_light', db: -23 },
};
const synthOnly = typeof location !== 'undefined' && new URLSearchParams(location.search).has('synth');

export type SoundName =
  | 'whistle' | 'inhale' | 'exhale' | 'thump' | 'suit' | 'bounce' | 'bell' | 'rewind' | 'step'
  | 'gate' | 'clack' | 'portal' | 'win' | 'pass' | 'tick' | 'lock' | 'vanish'
  | 'drum0' | 'drum1' | 'drum2' | 'stardrum' | 'catch' | 'lamp';

export class AudioEngine {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private drone: GainNode | null = null;
  private enabled = true;
  private noiseBuf: AudioBuffer | null = null;
  private music: Score | null = null;
  /** Music goes through this, so it can dip while Pip speaks. */
  private musicBus: GainNode | null = null;
  private voices = new Map<string, { buffer: AudioBuffer; offset: number; gain: number }>();
  /** When each word is said in each recorded line (public/audio/voice/timings.json). */
  private timings: Record<string, Aligned> = {};
  private voiceSrc: AudioBufferSourceNode | null = null;
  private samples = new Map<SoundName, { buffer: AudioBuffer; offset: number; gain: number }>();
  private musicOn = true;
  private mood: MoodName = 'arch';
  private tension = false;

  /** Must be called from a user gesture. */
  start(): void {
    if (this.ctx) { void this.ctx.resume(); return; }
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    const ctx = new AC();
    this.ctx = ctx;
    this.master = ctx.createGain();
    this.master.gain.value = this.enabled ? 0.9 : 0;
    this.master.connect(ctx.destination);
    const len = ctx.sampleRate;
    this.noiseBuf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = this.noiseBuf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;

    // A low sustained note for the star.
    this.drone = ctx.createGain();
    this.drone.gain.value = 0.0;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 420;
    this.drone.connect(lp).connect(this.master);
    for (const [f, g, type] of [[55, 0.5, 'sine'], [82.5, 0.28, 'sine'], [110.4, 0.16, 'triangle'], [164.8, 0.07, 'sine']] as const) {
      const o = ctx.createOscillator(), og = ctx.createGain();
      o.type = type; o.frequency.value = f; og.gain.value = g;
      const lfo = ctx.createOscillator(), lg = ctx.createGain();
      lfo.frequency.value = 0.05 + Math.random() * 0.08; lg.gain.value = g * 0.4;
      lfo.connect(lg).connect(og.gain);
      o.connect(og).connect(this.drone);
      o.start(); lfo.start();
    }
    this.drone.gain.linearRampToValueAtTime(0.11, ctx.currentTime + 3);

    this.musicBus = ctx.createGain();
    this.musicBus.connect(this.master);
    const master = this.musicBus;
    const use = (score: Score): void => {
      this.music = score;
      score.setMood(this.mood);
      score.setEnabled(this.musicOn);
      score.setTension(this.tension);
      score.start();
    };
    if (synthOnly) use(new Music(ctx, master));
    else {
      // The recorded score; if its files cannot be loaded, the generated one takes over.
      const recorded = new RecordedScore(ctx, master);
      use(recorded);
      void recorded.load().then((ok) => {
        if (ok || this.music !== recorded) return;
        recorded.setEnabled(false);
        use(new Music(ctx, master));
      });
      void this.loadSamples(ctx);
    }
    void this.loadVoices(ctx);
  }

  private async loadVoices(ctx: AudioContext): Promise<void> {
    const { LINES } = await import('../story/script.ts');
    try {
      const r = await fetch('/audio/voice/timings.json');
      if (r.ok) this.timings = (await r.json()) as Record<string, Aligned>;
    } catch { /* without timings the bubble keeps a reading pace */ }
    // Openings first, so the first line a player hears is ready soonest.
    const order = [...LINES].sort((a, b) => Number(!/intro|catch/.test(a.id)) - Number(!/intro|catch/.test(b.id)));
    for (let i = 0; i < order.length; i += 6) {
      await Promise.all(order.slice(i, i + 6).map(async (l) => {
        try {
          const r = await fetch(`/audio/voice/${l.id}.mp3`);
          if (!r.ok) return;
          const buffer = await ctx.decodeAudioData(await r.arrayBuffer());
          const { offset, gain } = levelClip(buffer.getChannelData(0), buffer.sampleRate, -19);
          this.voices.set(l.id, { buffer, offset, gain });
        } catch { /* that line is shown as a subtitle only */ }
      }));
    }
  }

  /**
   * A line of Pip's made during play (what Earth said, spoken live through Monid):
   * decoded and levelled like her recorded lines, then spoken with `speak(id)`.
   * False when it cannot be played (no sound yet, or not audio).
   */
  async addVoice(id: string, data: ArrayBuffer): Promise<boolean> {
    const ctx = this.ctx;
    if (!ctx) return false;
    try {
      const buffer = await ctx.decodeAudioData(data);
      const { offset, gain } = levelClip(buffer.getChannelData(0), buffer.sampleRate, -19);
      this.voices.set(id, { buffer, offset, gain });
      return true;
    } catch { return false; }
  }

  /** Forgets a line made during play, so a new sky never plays the last one's clip. */
  dropVoice(id: string): void { this.voices.delete(id); }

  /** Sound is on and running, so a spoken line would be heard. */
  audible(): boolean { return this.enabled && !!this.ctx; }

  /** How long Pip's recorded line lasts, or null when there is no recording (or sound is off). */
  voiceLength(id: string): number | null {
    const v = this.voices.get(id);
    return v && this.enabled ? v.buffer.duration - v.offset : null;
  }

  /**
   * When each word of a recorded line is said, and the leading silence the
   * player skips, or null when the line will not be heard (no recording, or sound off).
   */
  voiceTiming(id: string): { aligned: Aligned | null; offset: number } | null {
    const v = this.voices.get(id);
    if (!v || !this.enabled || !this.ctx) return null;
    return { aligned: this.timings[id] ?? null, offset: v.offset };
  }

  /** Speaks one of Pip's lines over the music, which dips while she talks. Stops any line still playing. */
  speak(id: string): void {
    const v = this.voices.get(id), ctx = this.ctx, m = this.master, bus = this.musicBus;
    if (!v || !ctx || !m || !this.enabled) return;
    try { this.voiceSrc?.stop(); } catch { /* already stopped */ }
    const t = ctx.currentTime, len = v.buffer.duration - v.offset;
    const src = ctx.createBufferSource();
    src.buffer = v.buffer;
    const g = ctx.createGain();
    g.gain.value = v.gain;
    src.connect(g).connect(m);
    src.start(t, v.offset);
    this.voiceSrc = src;
    if (bus) {
      bus.gain.cancelScheduledValues(t);
      bus.gain.setTargetAtTime(0.4, t, 0.12);
      bus.gain.setTargetAtTime(1, t + len, 0.5);
    }
  }

  /** Stops Pip mid-line, for a skipped scene. */
  hush(): void {
    try { this.voiceSrc?.stop(); } catch { /* already stopped */ }
    this.voiceSrc = null;
    if (this.musicBus && this.ctx) { this.musicBus.gain.cancelScheduledValues(this.ctx.currentTime); this.musicBus.gain.setTargetAtTime(1, this.ctx.currentTime, 0.3); }
  }

  /** Which lines have recordings loaded; for checks. */
  voiced(): string[] { return [...this.voices.keys()]; }

  private async loadSamples(ctx: AudioContext): Promise<void> {
    await Promise.all(Object.entries(RECORDED).map(async ([name, spec]) => {
      try {
        const r = await fetch(`/audio/${spec!.file}.mp3`);
        if (!r.ok) return;
        const buffer = await ctx.decodeAudioData(await r.arrayBuffer());
        const { offset, gain } = levelClip(buffer.getChannelData(0), buffer.sampleRate, spec!.db);
        this.samples.set(name as SoundName, { buffer, offset, gain });
      } catch { /* that sound stays synthesised */ }
    }));
  }

  /** Which sounds are playing from recorded files; for checks. */
  recorded(): SoundName[] { return [...this.samples.keys()]; }

  private sample(name: SoundName): boolean {
    const s = this.samples.get(name), ctx = this.ctx, m = this.master;
    if (!s || !ctx || !m) return false;
    const spec = RECORDED[name]!;
    const t = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = s.buffer;
    if (spec.vary) src.playbackRate.value = 1 + (Math.random() * 2 - 1) * spec.vary;
    const g = ctx.createGain();
    g.gain.value = s.gain;
    src.connect(g).connect(m);
    src.start(t, s.offset);
    if (spec.max) {
      g.gain.setValueAtTime(s.gain, t + spec.max - 0.04);
      g.gain.linearRampToValueAtTime(0.0001, t + spec.max);
      src.stop(t + spec.max + 0.02);
    }
    return true;
  }

  /** Background music on or off. Sound effects are unaffected. */
  setMusic(on: boolean): void {
    this.musicOn = on;
    this.music?.setEnabled(on);
  }

  setMood(name: MoodName): void {
    this.mood = name;
    this.music?.setMood(name);
  }

  setTension(on: boolean): void {
    this.tension = on;
    this.music?.setTension(on);
  }

  musicCue(c: MusicCue): void {
    if (this.enabled && this.musicOn) this.music?.cue(c);
  }

  setEnabled(on: boolean): void {
    this.enabled = on;
    if (this.master && this.ctx) this.master.gain.setTargetAtTime(on ? 0.9 : 0, this.ctx.currentTime, 0.05);
  }

  /** 1 = full drone, 0 = thinned out as the star collapses. */
  setDrone(level: number): void {
    if (this.drone && this.ctx) this.drone.gain.setTargetAtTime(0.11 * level, this.ctx.currentTime, 1.2);
  }

  private tone(type: OscillatorType, f0: number, f1: number, dur: number, gain: number, delay = 0, attack = 0.008): void {
    const ctx = this.ctx, m = this.master;
    if (!ctx || !m) return;
    const t = ctx.currentTime + delay;
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(f0, t);
    if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(m);
    o.start(t);
    o.stop(t + dur + 0.05);
  }

  private noise(f0: number, f1: number, dur: number, gain: number, q = 1.2, delay = 0, rise = 0.5): void {
    const ctx = this.ctx, m = this.master;
    if (!ctx || !m || !this.noiseBuf) return;
    const t = ctx.currentTime + delay;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    src.loop = true;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.value = q;
    bp.frequency.setValueAtTime(f0, t);
    bp.frequency.exponentialRampToValueAtTime(f1, t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + dur * rise);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(bp).connect(g).connect(m);
    src.start(t);
    src.stop(t + dur + 0.05);
  }

  play(name: SoundName): void {
    if (!this.ctx || !this.enabled) return;
    if (this.sample(name)) return;
    switch (name) {
      case 'whistle': this.tone('sine', 1500, 420, 1.1, 0.045, 0, 0.12); break;
      case 'inhale': this.noise(500, 2400, 0.42, 0.16, 1.4, 0, 0.85); break;
      case 'exhale': this.noise(1800, 400, 0.36, 0.09, 1.2, 0, 0.15); break;
      case 'thump': this.tone('sine', 130, 46, 0.22, 0.5); this.noise(900, 200, 0.07, 0.12, 0.8, 0, 0.1); break;
      case 'suit': this.tone('triangle', 1318.5, 1318.5, 0.09, 0.07, 0.16); this.tone('triangle', 1760, 1760, 0.12, 0.07, 0.27); break;
      case 'bounce': this.tone('sine', 190, 560, 0.2, 0.3); this.tone('triangle', 380, 900, 0.14, 0.06, 0.02); break;
      case 'bell':
        for (const [m, g, d] of [[1, 0.3, 3.2], [2.76, 0.14, 2.2], [5.4, 0.07, 1.4], [8.93, 0.035, 0.8]] as const) this.tone('sine', 523.25 * m, 523.25 * m, d, g, 0, 0.004);
        break;
      case 'rewind': this.tone('sawtooth', 220, 1100, 0.6, 0.03, 0, 0.05); this.noise(600, 3200, 0.6, 0.06, 2, 0, 0.7); break;
      case 'step': this.noise(700, 320, 0.05, 0.09, 0.9, 0, 0.1); this.tone('sine', 180, 120, 0.05, 0.05); break;
      case 'gate': for (const [f, dl] of [[659.3, 0], [987.8, 0.07], [1318.5, 0.14]] as const) this.tone('sine', f, f * 1.01, 0.9, 0.06, dl, 0.05); break;
      case 'clack': this.tone('square', 170, 90, 0.06, 0.12); this.tone('sine', 82, 50, 0.3, 0.35, 0.01); break;
      case 'portal': for (const [f, dl] of [[220, 0], [329.6, 0.2], [440, 0.4], [659.3, 0.6], [880, 0.8]] as const) this.tone('sine', f, f * 1.005, 2.6, 0.05, dl, 0.4); this.noise(2000, 6000, 2.4, 0.02, 3, 0, 0.6); break;
      case 'win': for (const [f, dl] of [[880, 0], [1108.7, 0.11], [1318.5, 0.22]] as const) this.tone('triangle', f, f, 0.5, 0.06, dl); break;
      case 'pass': this.tone('sine', 700, 300, 0.3, 0.025, 0, 0.05); break;
      case 'tick': this.tone('sine', 1200, 1200, 0.03, 0.04); break;
      // Hand drums: a pitched body that drops as it decays, and a slap of skin.
      case 'drum0': this.tone('sine', 150, 70, 0.5, 0.45); this.noise(1400, 300, 0.05, 0.12, 1, 0, 0.1); break;
      case 'drum1': this.tone('sine', 205, 100, 0.42, 0.42); this.noise(1700, 400, 0.05, 0.12, 1, 0, 0.1); break;
      case 'drum2': this.tone('sine', 270, 140, 0.36, 0.4); this.noise(2100, 500, 0.05, 0.12, 1, 0, 0.1); break;
      case 'stardrum': this.tone('sine', 82, 40, 1.4, 0.55); this.tone('triangle', 164, 80, 0.8, 0.08); this.noise(600, 120, 0.3, 0.1, 0.8, 0, 0.3); break;
      // A star caught between finger and thumb: a small glassy pluck. Set in a ring: a warm bloom.
      case 'catch': this.tone('sine', 1568, 1760, 0.18, 0.06); this.tone('triangle', 2349, 2349, 0.12, 0.03, 0.03); break;
      case 'lamp': for (const [f, dl] of [[392, 0], [587.3, 0.08], [784, 0.16]] as const) this.tone('sine', f, f * 1.003, 1.4, 0.05, dl, 0.25); this.noise(1200, 3000, 1.2, 0.02, 2, 0, 0.6); break;
      case 'lock': this.tone('triangle', 880, 880, 0.05, 0.06); this.tone('triangle', 1320, 1320, 0.08, 0.06, 0.06); break;
      case 'vanish': this.tone('sine', 660, 1980, 0.9, 0.07, 0, 0.2); this.noise(3000, 8000, 0.9, 0.03, 2.5, 0, 0.5); break;
    }
  }
}
