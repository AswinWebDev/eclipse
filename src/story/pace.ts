// When each word of Pip's line appears in her speech bubble. With her voice on,
// each word appears as she starts to say it, from word timings measured on the
// recording itself (ElevenLabs forced alignment, `npm run audio -- align`,
// saved in public/audio/voice/timings.json). Without a recording, the words
// come at an easy reading pace that breathes at commas and full stops. Pure.

export interface Timed { text: string; at: number }

/** One line's measured word starts, in seconds from the start of its file, and the text they were measured against. */
export interface Aligned { text: string; starts: number[] }

/** A word shows this much before she says it, so reading never trails the voice. */
export const LEAD = 0.05;

/** The share of a line's time on screen over which the words arrive, at reading pace. */
export const READ_SHARE = 0.78;

export const wordsOf = (text: string): string[] => text.split(/\s+/).filter(Boolean);

/**
 * @param text     the subtitle, exactly as shown
 * @param seconds  how long the line stays on screen
 * @param aligned  measured word starts for this line, when the voice is playing
 * @param offset   seconds of leading silence the player skips at the start of the file
 */
export function wordTimes(text: string, seconds: number, aligned?: Aligned | null, offset = 0): Timed[] {
  const words = wordsOf(text);
  if (aligned && aligned.text === text && aligned.starts.length === words.length) {
    let last = 0;
    return words.map((w, i) => {
      // Never earlier than the word before it: a bubble reads left to right.
      last = Math.max(last, aligned.starts[i] - offset - LEAD, 0);
      return { text: w, at: last };
    });
  }
  // Reading pace: by letters, with a short breath after a comma and a longer one after a sentence.
  const pause = (w: string): number => (/[.!?…]["”']?$/.test(w) ? 5 : /[,;:—]["”']?$/.test(w) ? 2.5 : 0);
  const weight = (w: string): number => w.length + 1;
  let total = 0;
  words.forEach((w, i) => { total += weight(w) + (i < words.length - 1 ? pause(w) : 0); });
  const span = Math.max(0.3, seconds * READ_SHARE);
  let acc = 0;
  return words.map((w) => {
    const at = total > 0 ? (acc / total) * span : 0;
    acc += weight(w) + pause(w);
    return { text: w, at };
  });
}

/**
 * Matches forced-alignment tokens to the subtitle's words. The service returns
 * words and the spaces between them as separate tokens, and may split or join
 * words differently, so tokens are consumed until they spell the next word.
 * Returns null when the two cannot be matched, and the game then paces the line itself.
 */
export function startsFor(text: string, tokens: { text: string; start: number }[]): number[] | null {
  const norm = (s: string): string => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
  const words = wordsOf(text).map(norm);
  const toks = tokens.filter((t) => t.text.trim() !== '');
  const out: number[] = [];
  let k = 0;
  for (const w of words) {
    if (!w) { out.push(out.length ? out[out.length - 1] : toks[k]?.start ?? 0); continue; }
    let spelled = '', start = -1;
    while (k < toks.length && spelled.length < w.length) {
      const t = norm(toks[k].text);
      if (start < 0 && t) start = toks[k].start;
      spelled += t;
      k++;
    }
    if (spelled !== w || start < 0) return null;
    out.push(start);
  }
  return out;
}
