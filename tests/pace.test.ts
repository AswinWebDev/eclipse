import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { LEAD, READ_SHARE, startsFor, wordTimes, wordsOf, type Aligned } from '../src/story/pace.ts';
import { LINES, subtitle } from '../src/story/script.ts';

const TIMINGS = JSON.parse(readFileSync('public/audio/voice/timings.json', 'utf8')) as Record<string, Aligned>;

describe('words appear as Pip says them', () => {
  const text = "Oh. You can't talk, can you?";
  const aligned: Aligned = { text, starts: [0.2, 1.06, 1.22, 1.46, 1.92, 2.18] };

  it('each word shows just before its measured start, less the silence the player skips', () => {
    const w = wordTimes(text, 3, aligned, 0.12);
    expect(w.map((x) => x.text)).toEqual(['Oh.', 'You', "can't", 'talk,', 'can', 'you?']);
    expect(w[0].at).toBeCloseTo(0.2 - 0.12 - LEAD, 5);
    expect(w[1].at).toBeCloseTo(1.06 - 0.12 - LEAD, 5);
    // The pause after "Oh." is kept: the second word waits for the voice.
    expect(w[1].at - w[0].at).toBeGreaterThan(0.8);
  });

  it('never shows a word before time zero, and never out of order', () => {
    const w = wordTimes('a b c', 2, { text: 'a b c', starts: [0.01, 0.5, 0.4] }, 0.3);
    expect(w[0].at).toBe(0);
    expect(w[1].at).toBeCloseTo(0.15, 6);
    expect(w[2].at).toBeCloseTo(0.15, 6);
  });

  it('falls back to a reading pace when the timings are for other words', () => {
    const stale = wordTimes(text, 3, { text: 'Something else entirely', starts: [0, 1, 2] });
    const paced = wordTimes(text, 3, null);
    expect(stale).toEqual(paced);
  });

  it('at a reading pace the words arrive in order, inside the time on screen, breathing at stops', () => {
    const w = wordTimes(text, 3, null);
    expect(w[0].at).toBe(0);
    for (let i = 1; i < w.length; i++) expect(w[i].at).toBeGreaterThan(w[i - 1].at);
    expect(w[w.length - 1].at).toBeLessThan(3 * READ_SHARE);
    // The gap after "Oh." (a full stop) is longer than after "can" (no stop), per letter.
    const afterStop = w[1].at - w[0].at, afterWord = w[5].at - w[4].at;
    expect(afterStop / 3).toBeGreaterThan(afterWord / 4);
  });

  it('a line of one word shows at once', () => {
    expect(wordTimes('Teamwork!', 2, null)).toEqual([{ text: 'Teamwork!', at: 0 }]);
  });
});

describe('matching measured words to the subtitle', () => {
  it('skips the spaces the service returns as their own tokens', () => {
    const tokens = [{ text: 'Oh.', start: 0.2 }, { text: ' ', start: 0.38 }, { text: 'You', start: 1.06 }];
    expect(startsFor('Oh. You', tokens)).toEqual([0.2, 1.06]);
  });

  it('joins a word the service split in two, and ignores quotes and punctuation', () => {
    const tokens = [{ text: '"You', start: 0.76 }, { text: 'can', start: 1.0 }, { text: "'t", start: 1.1 }, { text: 'go."', start: 1.3 }];
    expect(startsFor('"You can\'t go."', tokens)).toEqual([0.76, 1.0, 1.3]);
  });

  it('gives up rather than guess when the words do not match', () => {
    expect(startsFor('Hello there', [{ text: 'Goodbye', start: 0 }, { text: 'there', start: 1 }])).toBeNull();
    expect(startsFor('Hello there', [{ text: 'Hello', start: 0 }])).toBeNull();
  });
});

describe('the recorded lines', () => {
  it('every line has word timings measured against its current words', () => {
    for (const line of LINES) {
      const t = TIMINGS[line.id];
      expect(t, `${line.id}: run npm run audio -- align`).toBeTruthy();
      expect(t.text, `${line.id} was reworded after it was measured`).toBe(subtitle(line));
      expect(t.starts).toHaveLength(wordsOf(subtitle(line)).length);
    }
  });

  it('the timings run forward and end inside a plausible length of speech', () => {
    for (const [id, t] of Object.entries(TIMINGS)) {
      for (let i = 1; i < t.starts.length; i++) expect(t.starts[i], id).toBeGreaterThanOrEqual(t.starts[i - 1]);
      expect(t.starts[0], id).toBeLessThan(2);
      expect(t.starts[t.starts.length - 1], id).toBeLessThan(12);
    }
  });
});
