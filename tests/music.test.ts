import { describe, expect, it } from 'vitest';
import { MOODS, bassMidi, chordMidi, degreeMidi, inScale, levelClip, melodyNotes, midiToHz, nextMelody, trackFor } from '../src/audio/music.ts';
import { existsSync, statSync } from 'node:fs';
import { AUDIO } from '../scripts/make-audio.ts';
import { getLayout } from '../src/game/layouts.ts';
import { LAYOUT_IDS, rng } from '../src/game/types.ts';

describe('background music', () => {
  it('has a mood for every kind of place', () => {
    for (const id of LAYOUT_IDS) expect(MOODS[getLayout(id).base], id).toBeDefined();
    expect(MOODS.credits).toBeDefined();
  });

  it('tunes A4 to 440 Hz', () => {
    expect(midiToHz(69)).toBeCloseTo(440, 6);
    expect(midiToHz(57)).toBeCloseTo(220, 6);
  });

  for (const [name, mood] of Object.entries(MOODS)) {
    it(`${name}: every pad, bass and melody note is in the key, and no pad chord has a semitone clash`, () => {
      expect(mood.mode).toHaveLength(7);
      for (const deg of mood.prog) {
        const chord = chordMidi(mood, deg);
        expect(chord.length).toBeGreaterThanOrEqual(3);
        for (const m of chord) { expect(inScale(mood, m)).toBe(true); expect(m).toBeGreaterThanOrEqual(55); expect(m).toBeLessThanOrEqual(72); }
        for (const a of chord) for (const b of chord) if (a !== b) expect(Math.abs(a - b), `${chord}`).not.toBe(1);
        const bass = bassMidi(mood, deg);
        expect(inScale(mood, bass)).toBe(true);
        expect(bass).toBeGreaterThanOrEqual(36);
        expect(bass).toBeLessThan(48);
        expect((((bass - degreeMidi(mood, deg)) % 12) + 12) % 12).toBe(0);
      }
      const notes = melodyNotes(mood);
      expect(notes.length).toBeGreaterThanOrEqual(8);
      for (const m of notes) expect(inScale(mood, m)).toBe(true);
    });
  }

  it('the melody moves by small steps and stays in range', () => {
    const notes = melodyNotes(MOODS.arch);
    const r = rng(7);
    let last = notes[4];
    for (let i = 0; i < 500; i++) {
      const n = nextMelody(notes, last, r);
      expect(notes).toContain(n);
      expect(Math.abs(notes.indexOf(n) - notes.indexOf(last))).toBeLessThanOrEqual(2);
      last = n;
    }
  });

  it('chords change smoothly: on average each new note lies within a third of the chord before', () => {
    for (const mood of Object.values(MOODS)) {
      for (let i = 0; i < mood.prog.length; i++) {
        const a = chordMidi(mood, mood.prog[i]), b = chordMidi(mood, mood.prog[(i + 1) % mood.prog.length]);
        const moves = b.map((m) => Math.min(...a.map((x) => Math.abs(x - m))));
        expect(Math.max(...moves)).toBeLessThanOrEqual(9);
        expect(moves.reduce((s, v) => s + v, 0) / moves.length).toBeLessThanOrEqual(4);
      }
    }
  });
});

describe('recorded audio', () => {
  const tone = (rate: number, lead: number, seconds: number, amp: number): Float32Array => {
    const d = new Float32Array(Math.round(rate * (lead + seconds)));
    for (let i = Math.round(rate * lead); i < d.length; i++) d[i] = amp * Math.sin((2 * Math.PI * 440 * i) / rate);
    return d;
  };
  const rmsDb = (d: Float32Array, from: number, gain: number): number => {
    let s = 0; for (let i = from; i < d.length; i++) s += (d[i] * gain) ** 2;
    return 20 * Math.log10(Math.sqrt(s / (d.length - from)));
  };

  it('skips the silence a clip starts with, and levels it to the asked loudness', () => {
    const rate = 8000;
    const d = tone(rate, 0.5, 1, 0.1);
    const { offset, gain } = levelClip(d, rate, -26);
    expect(offset).toBeGreaterThan(0.49);
    expect(offset).toBeLessThan(0.5);
    expect(rmsDb(d, Math.round(rate * 0.5), gain)).toBeCloseTo(-26, 0);
  });

  it('never boosts a clip past a peak of 0.95, and leaves digital silence alone', () => {
    const rate = 8000;
    const quiet = tone(rate, 0, 1, 0.001);
    const { gain } = levelClip(quiet, rate, -6);
    expect(0.001 * gain).toBeLessThanOrEqual(0.9501);
    expect(levelClip(new Float32Array(100), rate, -20)).toEqual({ offset: 0, gain: 1 });
  });

  it('the ending and the credits have their own track; every other place shares the journey', () => {
    expect(trackFor('collapse')).toBe('ending');
    expect(trackFor('credits')).toBe('ending');
    for (const m of ['arch', 'bell', 'tide', 'clock', 'gate'] as const) expect(trackFor(m)).toBe('journey');
  });

  it('every file the generator lists is in public/audio and is a real recording', () => {
    for (const [name, spec] of Object.entries(AUDIO)) {
      const f = `public/audio/${name}.mp3`;
      expect(existsSync(f), f).toBe(true);
      // About 16 KB a second at 128 kbit/s; a file far smaller than its length is broken.
      expect(statSync(f).size, f).toBeGreaterThan(spec.seconds * 8000);
    }
  });
});
