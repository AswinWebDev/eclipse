// What Pip says about something the star heard on Earth. The server speaks this
// line live through Monid (ElevenLabs, in Pip's own voice); the browser shows the
// same words in her bubble, and shows them alone when there is no voice to play.
// One builder for both, so the subtitle is always what she says. Pure.
import { subtitle, type Line } from './script.ts';

/** The id of the live line in the game, the director and the audio player. */
export const HEARD_LINE_ID = 'live_heard';

/** A title as Pip reads it: one line, no performance directions hidden in it, no stray quotes. */
export function speakable(title: string): string {
  return title
    .replace(/\[/g, '(').replace(/\]/g, ')')
    .replace(/["“”]/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * She has just said "Someone on Earth is talking about the sky!" (`any_heard`, recorded);
 * this is what comes next, with the real words in it. Three ways of saying it, picked by the sky's seed.
 */
const SAYINGS: ((quote: string) => string)[] = [
  (q) => `[gasps] Listen! Someone down there wrote, ${q} [softly] They're looking up too.`,
  (q) => `[whispers] I can hear them. ${q} [brightly] Hi, Earth! We're up here!`,
  (q) => `They said, ${q} [laughs] Somebody on Earth is looking up. Just like us.`,
];

/** The line for one heard title: `tts` goes to the voice model, `text` is the subtitle. */
export function heardLine(title: string, seed: number): Line & { text: string } {
  const t = speakable(title);
  // A title that already ends a sentence keeps its own mark.
  const quote = `"${t}${/[.!?…]$/.test(t) ? '' : '.'}"`;
  const say = SAYINGS[Math.abs(Math.floor(seed)) % SAYINGS.length];
  const line = { id: HEARD_LINE_ID, tts: say(quote) };
  return { ...line, text: subtitle(line) };
}
