// Pip says what the star heard, live, from the terminal: speaks the Earth replay's
// line through Monid (ElevenLabs text to speech, her own voice) and saves it as the
// replay's recorded voice, public/audio/voice/heard_replay.mp3. About one cent.
//
//   npm run speak            (or: npm run speak -- "a heard title"   to try another line, saved to the scratch file below)
import '../server/env.ts';
import { writeFile } from 'node:fs/promises';
import { monidFromEnv } from '../server/monid.ts';
import { rememberHeard, speakHeard } from '../server/voice.ts';
import { REPLAYS } from '../src/openui/fixtures.ts';

const client = monidFromEnv();
if (!client) { console.error('Set MONID_API_KEY in .env.local first.'); process.exit(1); }
const earth = REPLAYS.find((r) => r.constellation === 'earth');
if (!earth?.heard || !earth.voice) { console.error('The Earth replay has no heard items or voice.'); process.exit(1); }
const title = process.argv[2] ?? earth.voice.title;
const heard = process.argv[2] ? [{ title, where: 'terminal', via: 'npm run speak' }] : earth.heard;
const out = process.argv[2] ? 'heard_try.mp3' : 'public/audio/voice/heard_replay.mp3';
try {
  const clip = await speakHeard(client, { listen: rememberHeard(heard), title, seed: earth.voice.seed });
  await writeFile(out, clip.audio);
  console.log(`said     ${clip.tts}`);
  console.log(`shown    ${clip.text}`);
  console.log(`cost     $${clip.costUsd.toFixed(5)} for ${clip.chars} characters, ${(clip.ms / 1000).toFixed(1)} s`);
  console.log(`saved    ${out} (${Math.round(clip.audio.length / 1024)} kB)`);
} catch (err) {
  console.error(`Monid: ${(err as Error).message}`);
  process.exit(1);
}
