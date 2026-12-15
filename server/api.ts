// /api/status and /api/generate. Used by the Vite dev server and by the
// production server alike. The only data that reaches this file from the
// browser is a constellation name, a seed and a list of ids.
import './env.ts';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { CHAMBERS } from '../src/openui/fixtures.ts';
import { SYSTEM_PROMPT, buildUserMessage, parseSkyRequest } from './prompt.ts';
import { pickProvider, providerStatus } from './providers.ts';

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
  if (url.pathname === '/api/status' && req.method === 'GET') return json(res, 200, providerStatus());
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
      await provider!.stream({
        system: SYSTEM_PROMPT, user: buildUserMessage(sky), signal: abort.signal,
        onText: (text) => send('delta', { text }),
      });
    }
    if (!abort.signal.aborted) send('done', {});
  } catch (err) {
    if (!abort.signal.aborted) send('error', { error: String((err as Error)?.message ?? 'The model request failed.') });
  }
  res.end();
}
