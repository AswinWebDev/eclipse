import { describe, expect, it } from 'vitest';
import { MOODS, bassMidi, chordMidi, degreeMidi, inScale, melodyNotes, midiToHz, nextMelody } from '../src/audio/music.ts';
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
