// Every sound is synthesised here; there are no audio files. Each sound is
// triggered by an engine event that also has a visible cue, so the game reads
// the same on mute. The background music lives in music.ts and plays through
// the same master volume, so muting silences both.
import { MOODS, Music, type MoodName, type MusicCue } from './music.ts';

export type SoundName =
  | 'whistle' | 'inhale' | 'exhale' | 'thump' | 'suit' | 'bounce' | 'bell' | 'rewind' | 'step'
  | 'gate' | 'clack' | 'portal' | 'win' | 'pass' | 'tick' | 'lock' | 'vanish';

export class AudioEngine {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private drone: GainNode | null = null;
  private enabled = true;
  private noiseBuf: AudioBuffer | null = null;
  private music: Music | null = null;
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

    this.music = new Music(ctx, this.master);
    this.music.setMood(MOODS[this.mood]);
    this.music.setEnabled(this.musicOn);
    this.music.setTension(this.tension);
    this.music.start();
  }

  /** Background music on or off. Sound effects are unaffected. */
  setMusic(on: boolean): void {
    this.musicOn = on;
    this.music?.setEnabled(on);
  }

  setMood(name: MoodName): void {
    this.mood = name;
    this.music?.setMood(MOODS[name]);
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
      case 'lock': this.tone('triangle', 880, 880, 0.05, 0.06); this.tone('triangle', 1320, 1320, 0.08, 0.06, 0.06); break;
      case 'vanish': this.tone('sine', 660, 1980, 0.9, 0.07, 0, 0.2); this.noise(3000, 8000, 0.9, 0.03, 2.5, 0, 0.5); break;
    }
  }
}
