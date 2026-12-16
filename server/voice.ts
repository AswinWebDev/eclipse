// Pip says what the star heard, live, in her own voice. After a sky written from
// something heard on Earth is accepted, the browser asks for one short line about
// it; the server has it spoken through Monid (ElevenLabs text to speech, the same
// voice and model as her recorded lines), downloads the MP3 and serves it from
// this origin, so the page's same-origin policy stays as it is.
//
// The server only speaks a title it really heard in a listening run it ran itself,
// at most once per run, and never spends more than SPEAK allows.
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MonidError, type MonidClient } from './monid.ts';
import { VOICE } from '../src/story/script.ts';
import { heardLine } from '../src/story/heard.ts';
import type { HeardItem } from '../src/openui/validate.ts';

export const SPEAK = {
  provider: 'elevenlabs',
  endpoint: '/text-to-speech',
  /** Pip's voice: ElevenLabs "Jessica" on Eleven v3, as in her recorded lines. */
  voiceId: VOICE.id,
  model: VOICE.model,
  /** Monid's listed price for Eleven v3: $0.08 per 1,000 characters. */
  usdPerChar: 0.08 / 1000,
  /** A line is about 60 to 170 characters; anything longer is refused. */
  maxChars: 300,
  /** Per listening run (one sky) and per day for the whole server. */
  maxPerSkyUsd: 0.2,
  maxPerDayUsd: 2,
  /** An MP3 line is about 100 kB; a larger download is refused. */
  maxBytes: 3_000_000,
  /** How long a listening run can still be spoken about. */
  keepMs: 60 * 60_000,
} as const;

/** A spoken line, ready to play. */
export interface Clip { id: string; audio: Buffer; tts: string; text: string; label: 'Live' | 'Test'; costUsd: number; ms: number; chars: number }

interface Listening { items: HeardItem[]; at: number; test: boolean; spentUsd: number; clip?: Promise<Clip> }

const listenings = new Map<string, Listening>();
const clips = new Map<string, Clip>();
let day = '';
let daySpentUsd = 0;

function spendToday(usd: number): void {
  const today = new Date().toISOString().slice(0, 10);
  if (today !== day) { day = today; daySpentUsd = 0; }
  daySpentUsd += usd;
}
function spentToday(): number {
  return new Date().toISOString().slice(0, 10) === day ? daySpentUsd : 0;
}

/** Remembers what one listening run heard, so a line about it can be asked for. Returns the run's id. */
export function rememberHeard(items: HeardItem[], opts: { test?: boolean; now?: number } = {}): string {
  const now = opts.now ?? Date.now();
  for (const [id, l] of listenings) if (now - l.at > SPEAK.keepMs) listenings.delete(id);
  if (listenings.size >= 200) listenings.delete(listenings.keys().next().value!);
  const id = randomUUID();
  listenings.set(id, { items: items.map((h) => ({ ...h })), at: now, test: !!opts.test, spentUsd: 0 });
  return id;
}

export class VoiceError extends Error {
  readonly status: number;
  constructor(message: string, status: number) { super(message); this.name = 'VoiceError'; this.status = status; }
}

/** The recorded test clip, for the offline check of this path (labelled Test, costs nothing). */
const TEST_CLIP = join(dirname(fileURLToPath(import.meta.url)), '..', 'public', 'audio', 'voice', 'heard_test.mp3');

/**
 * One line about one heard title, spoken through Monid. The same listening run
 * always gets the same clip back: asking twice never pays twice.
 */
export function speakHeard(client: MonidClient | null, req: { listen: string; title: string; seed: number }, opts: { now?: number; fetchImpl?: typeof fetch; testClip?: string } = {}): Promise<Clip> {
  const l = listenings.get(req.listen);
  if (!l || (opts.now ?? Date.now()) - l.at > SPEAK.keepMs) return Promise.reject(new VoiceError('That listening run is unknown or too old to speak about.', 404));
  const item = l.items.find((h) => h.title === req.title);
  if (!item) return Promise.reject(new VoiceError('Only something the star really heard can be spoken.', 400));
  if (l.clip) return l.clip;
  // The offline test plays a recorded clip, made with seed 0; its words must match it.
  const line = heardLine(item.title, l.test ? 0 : req.seed);
  const chars = line.tts.length;
  if (chars > SPEAK.maxChars) return Promise.reject(new VoiceError('That line is too long to speak.', 400));
  const estimate = chars * SPEAK.usdPerChar;
  if (!l.test) {
    if (!client) return Promise.reject(new VoiceError('Speaking needs MONID_API_KEY on the server.', 503));
    if (l.spentUsd + estimate > SPEAK.maxPerSkyUsd) return Promise.reject(new VoiceError('This sky has spent its voice budget.', 429));
    if (spentToday() + estimate > SPEAK.maxPerDayUsd) return Promise.reject(new VoiceError("Pip's live voice has spent today's budget. Her line is still shown.", 429));
  }
  const job = (async (): Promise<Clip> => {
    const t0 = Date.now();
    if (l.test) {
      const audio = await readFile(opts.testClip ?? TEST_CLIP);
      return keep({ id: randomUUID(), audio, tts: line.tts, text: line.text, label: 'Test', costUsd: 0, ms: Date.now() - t0, chars });
    }
    // Counted before the run, so two runs at once cannot both slip under the cap.
    l.spentUsd += estimate;
    spendToday(estimate);
    const run = await client!.run(SPEAK.provider, SPEAK.endpoint, {
      text: line.tts, voice_id: SPEAK.voiceId, model_id: SPEAK.model, voice_settings: { stability: 0.5 },
    }, { idempotencyKey: `eclipse:voice:${req.listen}` });
    // A refused voice or an exhausted quota comes back COMPLETED, with the provider's error as data.
    const out = run.output as { audio?: { download_link?: unknown; content_type?: unknown; character_count?: unknown } } | null;
    const link = out?.audio?.download_link;
    if (run.httpStatus && (run.httpStatus < 200 || run.httpStatus >= 300)) throw new MonidError(`ElevenLabs answered HTTP ${run.httpStatus}`, 502, 'PROVIDER');
    if (typeof link !== 'string' || !/^https:\/\//.test(link)) throw new MonidError('ElevenLabs returned no audio', 502, 'NO_AUDIO');
    const audio = await download(link, opts.fetchImpl ?? fetch);
    // The real cost replaces the estimate once Monid reports it.
    const cost = run.costUsd || estimate;
    l.spentUsd += cost - estimate;
    spendToday(cost - estimate);
    return keep({ id: randomUUID(), audio, tts: line.tts, text: line.text, label: 'Live', costUsd: cost, ms: Date.now() - t0, chars });
  })();
  l.clip = job;
  // A failed attempt may be retried; a finished one is kept.
  job.catch(() => { if (l.clip === job) l.clip = undefined; });
  return job;
}

async function download(link: string, fetchImpl: typeof fetch): Promise<Buffer> {
  let r: Response;
  try { r = await fetchImpl(link, { redirect: 'follow' }); } catch { throw new MonidError('the spoken line could not be downloaded', 502, 'DOWNLOAD'); }
  if (!r.ok) throw new MonidError(`the spoken line could not be downloaded (HTTP ${r.status})`, 502, 'DOWNLOAD');
  const type = r.headers.get('content-type') ?? '';
  if (type && !/^audio\/|^application\/octet-stream/.test(type)) throw new MonidError('the download was not audio', 502, 'DOWNLOAD');
  const declared = Number(r.headers.get('content-length') ?? 0);
  if (declared > SPEAK.maxBytes) throw new MonidError('the spoken line was too large', 502, 'DOWNLOAD');
  const buf = Buffer.from(await r.arrayBuffer());
  if (buf.length > SPEAK.maxBytes || buf.length < 1000) throw new MonidError('the spoken line was empty or too large', 502, 'DOWNLOAD');
  return buf;
}

function keep(c: Clip): Clip {
  if (clips.size >= 40) clips.delete(clips.keys().next().value!);
  clips.set(c.id, c);
  return c;
}

/** A spoken line by its id, for GET /api/voice/<id>.mp3. */
export function clipById(id: string): Clip | undefined { return clips.get(id); }

/** For tests: forget every listening run, clip and the day's spending. */
export function resetVoice(): void { listenings.clear(); clips.clear(); day = ''; daySpentUsd = 0; }
