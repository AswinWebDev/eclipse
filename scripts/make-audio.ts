// Generates the game's recorded music and sound effects with ElevenLabs and
// saves them to public/audio. Run once on a machine with ELEVENLABS_API_KEY in
// .env.local; the key never reaches the browser and the files are committed.
//
//   npm run audio              generate every file that does not exist yet
//   npm run audio -- bell      (re)generate only the named files
//   npm run audio -- voice     generate Pip's missing voice lines (voice/<id>.mp3)
//   npm run audio -- align     measure when each word is said in Pip's lines that have no
//                              timings yet, or whose words changed (ElevenLabs forced
//                              alignment); `align all` measures every line again
//
// New voice lines are aligned as soon as they are made. Word timings live in
// public/audio/voice/timings.json; the speech bubble shows each word as she says it.
//
// Prints the credits each file used, read from the account before and after.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import '../server/env.ts';
import { LINES, VOICE, subtitle } from '../src/story/script.ts';
import { startsFor, type Aligned } from '../src/story/pace.ts';

const API = 'https://api.elevenlabs.io/v1';
const OUT = join(dirname(fileURLToPath(import.meta.url)), '..', 'public', 'audio');

interface Sfx { kind: 'sfx'; text: string; seconds: number; influence?: number; loop?: boolean }
interface Track { kind: 'music'; prompt: string; seconds: number }
interface Voice { kind: 'voice'; text: string; seconds: number }

/** Pip's lines, from src/story/script.ts. `seconds` is only a size estimate for the checks. */
export const VOICES: Record<string, Voice> = Object.fromEntries(
  LINES.map((l) => [`voice/${l.id}`, { kind: 'voice' as const, text: l.tts, seconds: Math.max(1, l.tts.length / 18) }]),
);

/** Every recorded sound. The game falls back to its synthesised version of any file that is missing. */
export const AUDIO: Record<string, Sfx | Track> = {
  // Sound effects, one per game event that has a sound.
  land: { kind: 'sfx', text: 'A small astronaut lands softly on a cushioned surface: a gentle, low, padded thud, close and dry, no echo.', seconds: 0.6, influence: 0.6 },
  step: { kind: 'sfx', text: 'One soft footstep of a small space boot on smooth stone, close, dry, short.', seconds: 0.5, influence: 0.6 },
  bounce: { kind: 'sfx', text: 'A soft, playful, springy boing, like a small rubber trampoline launching something upward.', seconds: 0.8, influence: 0.5 },
  bell: { kind: 'sfx', text: 'A single strike of a clear bronze bell with a long shimmering decay, in a vast quiet space.', seconds: 3.5, influence: 0.6 },
  gate: { kind: 'sfx', text: 'A shimmering curtain of light parts and opens: rising glassy chimes and a soft airy swell.', seconds: 1.6, influence: 0.5 },
  clack: { kind: 'sfx', text: 'A heavy stone bridge locks into place: one deep, solid clunk with a short low rumble.', seconds: 0.8, influence: 0.6 },
  portal: { kind: 'sfx', text: 'A cosmic portal slowly opens: a deep rising ethereal whoosh with sparkling shimmer, calm and wondrous.', seconds: 3.0, influence: 0.5 },
  vanish: { kind: 'sfx', text: 'A small figure disappears into light: a soft rising magical shimmer that fades into air.', seconds: 1.4, influence: 0.5 },
  rewind: { kind: 'sfx', text: 'Time rewinding: a short reversed airy swirl, like a tape spinning backward, soft and dreamlike.', seconds: 1.0, influence: 0.5 },
  whistle: { kind: 'sfx', text: 'A soft descending whistle of a small thing falling through the air, gentle and slightly comic.', seconds: 1.1, influence: 0.5 },
  inhale: { kind: 'sfx', text: 'A deep soft breath in that swells into an airy ethereal tone, as a shadow slides over the sun.', seconds: 0.6, influence: 0.5 },
  exhale: { kind: 'sfx', text: 'A soft airy breath out, a gentle release.', seconds: 0.5, influence: 0.5 },
  win: { kind: 'sfx', text: 'A gentle magical success chime: three soft ascending glass bell notes, warm and short.', seconds: 1.3, influence: 0.6 },
  pass: { kind: 'sfx', text: 'A ghostly soft whoosh of something passing straight through mist.', seconds: 0.6, influence: 0.5 },
  // The drum chamber: three hand drums made of starlight, and the star answering.
  drum_low: { kind: 'sfx', text: 'One slap of an open palm on a deep hand drum, warm low boom with a short shimmer of starlight, dry and close.', seconds: 0.8, influence: 0.6 },
  drum_mid: { kind: 'sfx', text: 'One slap of an open palm on a medium hand drum, round warm tone with a faint glassy shimmer, dry and close.', seconds: 0.7, influence: 0.6 },
  drum_high: { kind: 'sfx', text: 'One slap of an open palm on a small high hand drum, bright tight tone with a faint glassy shimmer, dry and close.', seconds: 0.6, influence: 0.6 },
  drum_star: { kind: 'sfx', text: 'One enormous distant drum beat from a giant star, deep soft cosmic boom with a long airy reverberating tail.', seconds: 2.0, influence: 0.5 },
  // The lantern: a star caught between finger and thumb, and set in a ring of light.
  star_catch: { kind: 'sfx', text: 'A tiny falling star caught between finger and thumb: one small delicate glassy pluck with a faint crystalline sparkle, close and dry.', seconds: 0.6, influence: 0.6 },
  lamp_light: { kind: 'sfx', text: 'A small star set into a lantern blooms into warm light: a soft rising glassy chime with a gentle airy swell, calm and magical.', seconds: 1.6, influence: 0.5 },

  // Music. One bed for the journey and one for the ending and credits.
  journey: {
    kind: 'music', seconds: 75,
    prompt: 'Slow, calm, cinematic ambient space music for a gentle puzzle game about saving a tiny astronaut. Warm analog synth pads, soft celesta and glass bell melody, distant airy textures, a sense of wonder and quiet hope. No drums, no vocals, no build-ups, steady dynamics so it can loop.',
  },
  ending: {
    kind: 'music', seconds: 45,
    prompt: 'Emotional, tender ambient ending theme for a space game: a lonely star collapses and a tiny astronaut finally escapes. Soft piano and warm string pads over slow evolving synth, bittersweet, resolving to peace. No drums, no vocals.',
  },
};

async function credits(key: string): Promise<number | null> {
  try {
    const r = await fetch(`${API}/user/subscription`, { headers: { 'xi-api-key': key } });
    if (!r.ok) return null;
    const d = (await r.json()) as { character_count?: number };
    return d.character_count ?? null;
  } catch { return null; }
}

async function make(name: string, spec: Sfx | Track | Voice, key: string): Promise<Buffer> {
  const url = spec.kind === 'sfx' ? `${API}/sound-generation?output_format=mp3_44100_128`
    : spec.kind === 'music' ? `${API}/music?output_format=mp3_44100_128`
    : `${API}/text-to-speech/${VOICE.id}?output_format=mp3_44100_128`;
  const body = spec.kind === 'sfx'
    ? { text: spec.text, duration_seconds: spec.seconds, prompt_influence: spec.influence ?? 0.4, loop: spec.loop ?? false, model_id: 'eleven_text_to_sound_v2' }
    : spec.kind === 'music'
      ? { prompt: spec.prompt, music_length_ms: Math.round(spec.seconds * 1000), force_instrumental: true, model_id: 'music_v1' }
      : { text: spec.text, model_id: VOICE.model, voice_settings: { stability: 0.5 } };
  const r = await fetch(url, { method: 'POST', headers: { 'xi-api-key': key, 'content-type': 'application/json', accept: 'audio/mpeg' }, body: JSON.stringify(body) });
  if (!r.ok) throw new Error(`${name}: HTTP ${r.status} ${(await r.text()).slice(0, 300)}`);
  return Buffer.from(await r.arrayBuffer());
}

export const TIMINGS = join(OUT, 'voice', 'timings.json');

function readTimings(): Record<string, Aligned> {
  try { return JSON.parse(readFileSync(TIMINGS, 'utf8')) as Record<string, Aligned>; } catch { return {}; }
}

/** Measures when each word is said in the given lines' recordings, and saves the result. */
async function align(ids: string[], key: string): Promise<void> {
  const timings = readTimings();
  let before = await credits(key);
  for (const id of ids) {
    const line = LINES.find((l) => l.id === id);
    const file = join(OUT, 'voice', `${id}.mp3`);
    if (!line || !existsSync(file)) { console.log(`align ${id}: no recording, skipped`); continue; }
    const text = subtitle(line);
    const form = new FormData();
    form.append('file', new Blob([readFileSync(file)], { type: 'audio/mpeg' }), `${id}.mp3`);
    form.append('text', text);
    const r = await fetch(`${API}/forced-alignment`, { method: 'POST', headers: { 'xi-api-key': key }, body: form });
    if (!r.ok) { console.error(`align ${id}: HTTP ${r.status} ${(await r.text()).slice(0, 200)}`); continue; }
    const data = (await r.json()) as { words?: { text: string; start: number }[] };
    const starts = startsFor(text, data.words ?? []);
    if (!starts) { console.error(`align ${id}: the measured words do not match the subtitle; the game will pace this line itself`); continue; }
    timings[id] = { text, starts: starts.map((x) => Math.round(x * 1000) / 1000) };
    const after = await credits(key);
    console.log(`align ${id}  ${starts.length} words  credits used: ${before != null && after != null ? after - before : 'unknown'}`);
    before = after;
  }
  // Stable order, so the committed file only changes where a line changed.
  const ordered: Record<string, Aligned> = {};
  for (const l of LINES) if (timings[l.id]) ordered[l.id] = timings[l.id];
  writeFileSync(TIMINGS, JSON.stringify(ordered, null, 1) + '\n');
}

/** Lines whose recording has no timings, or whose words changed since they were measured. */
function unaligned(): string[] {
  const t = readTimings();
  return LINES.filter((l) => existsSync(join(OUT, 'voice', `${l.id}.mp3`)) && t[l.id]?.text !== subtitle(l)).map((l) => l.id);
}

async function main(): Promise<void> {
  const key = (process.env.ELEVENLABS_API_KEY ?? '').trim();
  if (!key) { console.error('Set ELEVENLABS_API_KEY in .env.local first.'); process.exit(1); }
  mkdirSync(join(OUT, 'voice'), { recursive: true });
  const ALL: Record<string, Sfx | Track | Voice> = { ...AUDIO, ...VOICES };
  const missing = (n: string): boolean => !existsSync(join(OUT, `${n}.mp3`));
  const args = process.argv.slice(2);
  if (args[0] === 'align') {
    const ids = args[1] === 'all' ? LINES.map((l) => l.id) : args.length > 1 ? args.slice(1) : unaligned();
    if (!ids.length) { console.log('Every voice line already has word timings.'); return; }
    await align(ids, key);
    return;
  }
  const names = !args.length ? Object.keys(ALL).filter(missing)
    : args.flatMap((a) => (a === 'voice' ? Object.keys(VOICES).filter(missing) : [ALL[a] ? a : ALL[`voice/${a}`] ? `voice/${a}` : a]));
  for (const n of names) if (!ALL[n]) { console.error(`Unknown sound "${n}". Known: ${Object.keys(ALL).join(', ')}`); process.exit(1); }
  if (!names.length) { console.log('Every file already exists. Name one to make it again.'); return; }
  let before = await credits(key);
  for (const n of names) {
    const spec = ALL[n];
    const t0 = Date.now();
    let audio: Buffer;
    try { audio = await make(n, spec, key); } catch (err) { console.error(String((err as Error).message)); continue; }
    writeFileSync(join(OUT, `${n}.mp3`), audio);
    const after = await credits(key);
    const used = before != null && after != null ? after - before : null;
    before = after;
    console.log(`${n}.mp3  ${spec.kind}  ${spec.seconds}s  ${(audio.length / 1024).toFixed(0)} KB  ${((Date.now() - t0) / 1000).toFixed(1)} s  credits used: ${used ?? 'unknown'}`);
  }
  // A new or remade line needs its words measured again.
  const remade = names.filter((n) => n.startsWith('voice/')).map((n) => n.slice(6));
  const stale = [...new Set([...remade, ...unaligned()])];
  if (stale.length) await align(stale, key);
}

// Only when run as a command, never when imported (the tests read AUDIO).
if (import.meta.main) await main();
