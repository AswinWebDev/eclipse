// /api/status and /api/generate. Used by the Vite dev server and by the
// production server alike. The only data that reaches this file from the
// browser is a constellation name, a seed and a list of ids.
import './env.ts';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { CHAMBERS } from '../src/openui/fixtures.ts';
import { SYSTEM_PROMPT, buildUserMessage, parseSkyRequest } from './prompt.ts';
import { pickProvider, providerStatus } from './providers.ts';
import { listenToEarth, monidFromEnv, type TrailStep } from './monid.ts';
import type { HeardItem } from '../src/openui/validate.ts';

/** A heard item and the sky written from it, for the offline check of the listening path (labelled Test in the game). */
const HEARD_TEST: { trail: TrailStep[]; heard: HeardItem[]; text: string } = {
  trail: [
    { kind: 'discover', text: 'found 5 endpoints for "posts from a subreddit"', ms: 900 },
    { kind: 'inspect', text: 'Simple Free Tools /free/reddit/subreddit-posts: free', provider: 'sft', endpoint: '/free/reddit/subreddit-posts', ms: 500 },
    { kind: 'run', text: 'r/space, top of the week', provider: 'sft', endpoint: '/free/reddit/subreddit-posts', costUsd: 0, ms: 6900 },
    { kind: 'read', text: '2 titles about the sky' },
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
        const r = await listenToEarth(monid, { seed: sky.seed, signal: abort.signal, onStep: (s) => send('trail', s) });
        heard = r.heard.slice(0, 6).map((h) => ({ title: h.title, where: h.where, via: h.provider + h.endpoint }));
        send('heard', { items: heard });
        if (!heard.length) throw new Error('The star heard nothing it could use this time. Try again.');
      }
      await provider!.stream({
        system: SYSTEM_PROMPT, user: buildUserMessage(sky, heard), signal: abort.signal,
        onText: (text) => send('delta', { text }),
      });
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
  send('heard', { items: HEARD_TEST.heard });
  for (let i = 0; i < HEARD_TEST.text.length; i += 8) { send('delta', { text: HEARD_TEST.text.slice(i, i + 8) }); await pause(15); }
  send('done', {});
  res.end();
}
