// /api/status, /api/generate and /api/voice. Used by the Vite dev server and by
// the production server alike. The only data that reaches this file from the
// browser is a constellation name, a seed and a list of ids, and for Pip's live
// line the id of a listening run and the title it heard.
import './env.ts';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { CHAMBERS } from '../src/openui/fixtures.ts';
import { SYSTEM_PROMPT, buildUserMessage, parseSkyRequest } from './prompt.ts';
import { pickProvider, providerStatus } from './providers.ts';
import { monidFromEnv, type TrailStep } from './monid.ts';
import { AGENT, agentListen, freshHeard, rememberTitle } from './listener.ts';

import { VoiceError, clipById, rememberHeard, speakHeard } from './voice.ts';
import type { HeardItem } from '../src/openui/validate.ts';

/** A heard item and the sky written from it, for the offline check of the listening path (labelled Test in the game). */
const HEARD_TEST: { trail: TrailStep[]; heard: HeardItem[]; text: string } = {
  trail: [
    { kind: 'choose', text: 'the star chose r/space', ms: 1400 },
    { kind: 'discover', text: 'found 5 endpoints for "posts from a subreddit"', ms: 900 },
    { kind: 'inspect', text: 'Simple Free Tools /free/reddit/subreddit-posts: free', provider: 'sft', endpoint: '/free/reddit/subreddit-posts', ms: 500 },
    { kind: 'run', text: 'r/space, top of the week', provider: 'sft', endpoint: '/free/reddit/subreddit-posts', costUsd: 0, ms: 6900 },
    { kind: 'read', text: '2 posts about the sky' },
  ],
  heard: [
    { title: 'Voyager 1 Talking Again', where: 'r/space', via: 'sft/free/reddit/subreddit-posts' },
    { title: 'The aurora over Iceland last night', where: 'r/space', via: 'sft/free/reddit/subreddit-posts' },
  ],
  text: `root = Sky("bell_west", [echo], chime, heard)
echo = Law("echo_law", "YOUR PALM IS ", rarely, " A SPRING.", "bounce_palm")
rarely = EclipseWord("rarely_word", "RARELY", "")
chime = Goal("ring_bell", "high_bell")
heard = Source("Voyager 1 Talking Again", "r/space", "sft/free/reddit/subreddit-posts")`,
};

const WINDOW_MS = 60_000;
const PER_MINUTE = Number(process.env.ECLIPSE_RATE_PER_MINUTE ?? 12);
const DAILY_CAP = Number(process.env.ECLIPSE_DAILY_LIMIT ?? 600);
const hits = new Map<string, number[]>();
let day = '';
let dayCount = 0;

function limited(req: IncomingMessage): string | null {
  const now = Date.now();
  const today = new Date(now).toISOString().slice(0, 10);
  if (today !== day) { day = today; dayCount = 0; }
  if (dayCount >= DAILY_CAP) return 'This server has written its skies for today. Replays still work.';
  const ip = req.socket.remoteAddress ?? 'unknown';
  const recent = (hits.get(ip) ?? []).filter((t) => now - t < WINDOW_MS);
  if (recent.length >= PER_MINUTE) return 'Too many skies at once. Wait a moment and try again.';
  recent.push(now);
  hits.set(ip, recent);
  if (hits.size > 5000) hits.clear();
  dayCount++;
  return null;
}

function json(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(body));
}

async function readBody(req: IncomingMessage): Promise<unknown> {
  let raw = '';
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > 8192) throw new Error('Request too large.');
  }
  return raw ? JSON.parse(raw) : {};
}

/** Deliberately bad outputs for the failure-handling checks. Off in production unless explicitly allowed. */
const FAULTS: Record<string, { text: string; delayMs?: number }> = {
  unsupported: { text: CHAMBERS[1].source.replace('"bounce_palm"', '"antigravity"') },
  truncated: { text: CHAMBERS[1].source.slice(0, 96) },
  unreachable: { text: CHAMBERS[1].source.replace('"high_bell"', '"moon_base"') },
  mismatch: { text: CHAMBERS[1].source.replace('"bell_east"', '"arch_left"') },
  prose: { text: 'I would love to help! Unfortunately I cannot write a sky today.' },
  delayed: { text: CHAMBERS[2].source.replace(/"tide"/, '"slow_tide"').replace(/"exception"/, '"slow_exception"'), delayMs: 6000 },
};
const faultsAllowed = (): boolean => process.env.NODE_ENV !== 'production' || process.env.ECLIPSE_ALLOW_INJECT === '1';

export async function handleApi(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const url = new URL(req.url ?? '/', 'http://localhost');
  if (url.pathname === '/api/status' && req.method === 'GET') return json(res, 200, { ...providerStatus(), monid: monidFromEnv() !== null });
  if (url.pathname === '/api/voice' && req.method === 'POST') return voice(req, res);
  const clip = /^\/api\/voice\/([0-9a-f-]{36})\.mp3$/.exec(url.pathname);
  if (clip && (req.method === 'GET' || req.method === 'HEAD')) return serveClip(clip[1], req, res);
  if (url.pathname !== '/api/generate' || req.method !== 'POST') return json(res, 404, { error: 'Not found.' });

  let body: unknown;
  let sky;
  try {
    body = await readBody(req);
    sky = parseSkyRequest(body);
  } catch (err) {
    return json(res, 400, { error: String((err as Error).message) });
  }
  const inject = (body as { inject?: string }).inject;
  const fault = inject && faultsAllowed() ? FAULTS[inject] : undefined;
  const heardTest = inject === 'heard' && faultsAllowed();
  const monid = sky.listen && !heardTest ? monidFromEnv() : null;
  if (sky.listen && !heardTest && !monid) return json(res, 503, { error: 'Listening to Earth needs MONID_API_KEY on the server.' });
  if (heardTest) return streamHeardTest(res);
  const provider = fault ? null : pickProvider();
  if (!fault && !provider) return json(res, 503, { error: providerStatus().reason });
  if (!fault) {
    const why = limited(req);
    if (why) return json(res, 429, { error: why });
  }

  const abort = new AbortController();
  res.on('close', () => { if (!res.writableEnded) abort.abort(); });
  res.writeHead(200, {
    'content-type': 'text/event-stream; charset=utf-8',
    'cache-control': 'no-store, no-transform',
    connection: 'keep-alive',
    'x-accel-buffering': 'no',
  });
  const send = (event: string, data: unknown): void => { res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`); };
  send('meta', fault ? { provider: 'fault injection', model: inject } : { provider: provider!.id, model: provider!.model });
  try {
    if (fault) {
      if (fault.delayMs) await new Promise((r) => setTimeout(r, fault.delayMs));
      for (let i = 0; i < fault.text.length && !abort.signal.aborted; i += 6) {
        send('delta', { text: fault.text.slice(i, i + 6) });
        await new Promise((r) => setTimeout(r, 25));
      }
    } else {
      // Listening: Monid first, each step shown as it happens; then the model writes from what was heard.
      let heard: HeardItem[] = [];
      if (monid) {
        // The model chooses where to listen (Reddit, Google News, YouTube); Monid listens.
        const r = await agentListen(provider, monid, { seed: sky.seed, signal: abort.signal, onStep: (s) => send('trail', s) });
        // A seeded order and no title a sky was lately written from, so the writer does not pick the same one each time.
        heard = freshHeard(r.heard.slice(0, AGENT.maxHeard).map((h) => ({ title: h.title, where: h.where, via: h.provider + h.endpoint })), sky.seed);
        if (!heard.length) throw new Error('The star heard nothing it could use this time. Try again.');
        // Remembered for a while, so Pip can say the chosen one aloud once the sky is accepted.
        send('heard', { items: heard, listen: rememberHeard(heard) });
      }
      let written = '';
      await provider!.stream({
        system: SYSTEM_PROMPT, user: buildUserMessage(sky, heard), signal: abort.signal,
        onText: (text) => { written += text; send('delta', { text }); },
      });
      // Remember which heard title this sky was written from.
      const chose = /Source\(\s*"((?:[^"\\]|\\.)*)"/.exec(written)?.[1];
      if (chose && heard.some((h) => h.title === chose)) rememberTitle(chose);
    }
    if (!abort.signal.aborted) send('done', {});
  } catch (err) {
    if (!abort.signal.aborted) send('error', { error: String((err as Error)?.message ?? 'The model request failed.') });
  }
  res.end();
}

/** The listening path offline: a recorded-shape trail, two heard items and a sky written from one. */
async function streamHeardTest(res: ServerResponse): Promise<void> {
  res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-store, no-transform', connection: 'keep-alive' });
  const send = (event: string, data: unknown): void => { res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`); };
  const pause = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
  send('meta', { provider: 'fault injection', model: 'heard' });
  for (const step of HEARD_TEST.trail) { await pause(250); send('trail', step); }
  send('heard', { items: HEARD_TEST.heard, listen: rememberHeard(HEARD_TEST.heard, { test: true }) });
  for (let i = 0; i < HEARD_TEST.text.length; i += 8) { send('delta', { text: HEARD_TEST.text.slice(i, i + 8) }); await pause(15); }
  send('done', {});
  res.end();
}

/**
 * POST /api/voice { listen, title, seed }: Pip says the heard title aloud, live,
 * through Monid. Only a title heard in that listening run, once per run.
 */
async function voice(req: IncomingMessage, res: ServerResponse): Promise<void> {
  let body: { listen?: unknown; title?: unknown; seed?: unknown };
  try { body = (await readBody(req)) as typeof body; } catch (err) { return json(res, 400, { error: String((err as Error).message) }); }
  if (typeof body.listen !== 'string' || typeof body.title !== 'string' || body.title.length > 200) return json(res, 400, { error: 'Send a listening run and a heard title.' });
  const seed = typeof body.seed === 'number' && Number.isFinite(body.seed) ? body.seed : 0;
  try {
    const c = await speakHeard(monidFromEnv(), { listen: body.listen, title: body.title, seed });
    return json(res, 200, { url: `/api/voice/${c.id}.mp3`, tts: c.tts, text: c.text, label: c.label, costUsd: c.costUsd, ms: c.ms, chars: c.chars });
  } catch (err) {
    const status = err instanceof VoiceError ? err.status : 502;
    return json(res, status, { error: String((err as Error)?.message ?? 'The line could not be spoken.') });
  }
}

function serveClip(id: string, req: IncomingMessage, res: ServerResponse): void {
  const c = clipById(id);
  if (!c) return json(res, 404, { error: 'Not found.' });
  res.writeHead(200, { 'content-type': 'audio/mpeg', 'content-length': c.audio.length, 'cache-control': 'private, max-age=3600' });
  res.end(req.method === 'HEAD' ? undefined : c.audio);
}
