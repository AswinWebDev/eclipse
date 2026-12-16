// The generation endpoint, exercised over real HTTP against a local stand-in
// for the Messages API. This proves the plumbing (request, streaming relay,
// cancellation, failure paths); it does not prove a real model's behaviour.
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CHAMBERS } from '../src/openui/fixtures.ts';
import { validateProgram } from '../src/openui/validate.ts';

let upstream: Server, app: Server;
let appUrl = '';
const seen: { path: string; body: any; headers: Record<string, unknown> }[] = [];
let upstreamAborted = 0;
let mode: 'ok' | 'slow' | 'reject-fallbacks' | 'auth' = 'ok';
const PROGRAM = `root = Sky("tide_west", [springLaw], shelf)
springLaw = Law("spring", "THIS PALM IS ", rarely, " A SPRING.", "bounce_palm")
rarely = EclipseWord("rarely", "RARELY", "")
shelf = Goal("reach_shelf", "west_shelf")`;

const sse = (event: string, data: unknown): string => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;

beforeAll(async () => {
  upstream = createServer(async (req, res) => {
    let raw = '';
    for await (const c of req) raw += c;
    const body = JSON.parse(raw || '{}');
    seen.push({ path: req.url ?? '', body, headers: req.headers });
    if (mode === 'auth') { res.writeHead(401, { 'content-type': 'application/json' }); return void res.end(JSON.stringify({ type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } })); }
    if (mode === 'reject-fallbacks' && body.fallbacks) { res.writeHead(400, { 'content-type': 'application/json' }); return void res.end(JSON.stringify({ type: 'error', error: { type: 'invalid_request_error', message: 'fallbacks: not supported' } })); }
    res.on('close', () => { if (!res.writableEnded) upstreamAborted++; });
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    res.write(sse('message_start', { type: 'message_start', message: { id: 'msg_test', type: 'message', role: 'assistant', model: body.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 0 } } }));
    res.write(sse('content_block_start', { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }));
    for (let i = 0; i < PROGRAM.length; i += 9) {
      res.write(sse('content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: PROGRAM.slice(i, i + 9) } }));
      if (mode === 'slow') await new Promise((r) => setTimeout(r, 60));
    }
    res.write(sse('content_block_stop', { type: 'content_block_stop', index: 0 }));
    res.write(sse('message_delta', { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 60 } }));
    res.write(sse('message_stop', { type: 'message_stop' }));
    res.end();
  });
  await new Promise<void>((r) => upstream.listen(0, '127.0.0.1', r));
  process.env.ANTHROPIC_BASE_URL = `http://127.0.0.1:${(upstream.address() as AddressInfo).port}`;
  process.env.ANTHROPIC_API_KEY = 'test-key-not-real';
  process.env.ECLIPSE_PROVIDER = 'anthropic';
  delete process.env.ECLIPSE_MODEL;
  const { handleApi } = await import('../server/api.ts');
  app = createServer((req, res) => { void handleApi(req, res); });
  await new Promise<void>((r) => app.listen(0, '127.0.0.1', r));
  appUrl = `http://127.0.0.1:${(app.address() as AddressInfo).port}`;
});

afterAll(() => { upstream.close(); app.close(); });

async function generate(body: unknown, signal?: AbortSignal): Promise<{ status: number; text: string; events: string[]; error?: string; meta?: any }> {
  const res = await fetch(`${appUrl}/api/generate`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal });
  if (!res.ok) return { status: res.status, text: '', events: [], error: (await res.json()).error };
  const raw = await res.text();
  let text = '', error: string | undefined, meta: any;
  const events: string[] = [];
  for (const block of raw.split('\n\n')) {
    const ev = /event: (\w+)/.exec(block)?.[1], data = /data: (.*)/.exec(block)?.[1];
    if (!ev || !data) continue;
    events.push(ev);
    const d = JSON.parse(data);
    if (ev === 'delta') text += d.text;
    if (ev === 'error') error = d.error;
    if (ev === 'meta') meta = d;
  }
  return { status: 200, text, events, error, meta };
}

describe('/api/generate', () => {
  it('relays a streamed program that then passes the full gate', async () => {
    mode = 'ok';
    const out = await generate({ constellation: 'bell', seed: 7, previousIds: ['catch', 'negation'] });
    expect(out.status).toBe(200);
    expect(out.events[0]).toBe('meta');
    expect(out.events.at(-1)).toBe('done');
    expect(out.events.filter((e) => e === 'delta').length).toBeGreaterThan(5);
    expect(out.meta).toEqual({ provider: 'anthropic', model: 'claude-opus-5-5' });
    const v = validateProgram(out.text, { previousIds: ['catch', 'negation'] });
    expect(v.ok).toBe(true);
  });

  it('sends the model only the constellation, a seed, ids and the allowed combinations', async () => {
    const last = seen.at(-1)!;
    expect(last.path).toContain('/v1/messages');
    expect(last.body.model).toBe('claude-opus-5-5');
    expect(last.body.stream).toBe(true);
    expect(last.body.system[0].text).toContain('Sky(layoutId:');
    const user = last.body.messages[0].content as string;
    const payload = JSON.parse(user.slice(user.indexOf('{')));
    expect(Object.keys(payload).sort()).toEqual(['allowedCombinations', 'constellation', 'previousIds', 'seed', 'words']);
    expect(payload.allowedCombinations.every((c: any) => c.effect === 'bounce_palm')).toBe(true);
    expect(JSON.stringify(last.body)).not.toMatch(/landmark|camera|video/i);
  });

  it('asks again without the fallback parameter when the API rejects it', async () => {
    mode = 'reject-fallbacks';
    const before = seen.length;
    const out = await generate({ constellation: 'bell', seed: 8, previousIds: [] });
    expect(out.events.at(-1)).toBe('done');
    expect(seen.length - before).toBe(2);
    expect(seen.at(-1)!.body.fallbacks).toBeUndefined();
    expect(validateProgram(out.text).ok).toBe(true);
  });

  it('reports a credential failure as an error event, never as a program', async () => {
    mode = 'auth';
    const out = await generate({ constellation: 'bell', seed: 9, previousIds: [] });
    expect(out.text).toBe('');
    expect(out.error).toMatch(/credentials/);
    expect(out.events).not.toContain('done');
  });

  it('cancels the upstream request when the player cancels', async () => {
    mode = 'slow';
    const before = upstreamAborted;
    const ac = new AbortController();
    const pending = generate({ constellation: 'bell', seed: 10, previousIds: [] }, ac.signal).catch(() => null);
    await new Promise((r) => setTimeout(r, 250));
    ac.abort();
    await pending;
    await new Promise((r) => setTimeout(r, 300));
    expect(upstreamAborted).toBe(before + 1);
  });

  it('rejects a bad request and serves the status route', async () => {
    mode = 'ok';
    expect((await generate({ constellation: 'banana' })).status).toBe(400);
    const st = await (await fetch(`${appUrl}/api/status`)).json();
    expect(st).toMatchObject({ available: true, provider: 'anthropic', model: 'claude-opus-5-5' });
  });

  it('every injected fault is stopped by the gate before it can touch the world', async () => {
    for (const inject of ['unsupported', 'truncated', 'unreachable', 'mismatch', 'prose']) {
      const out = await generate({ constellation: 'bell', seed: 1, previousIds: [], inject });
      expect(out.events.at(-1), inject).toBe('done');
      const v = validateProgram(out.text, { previousIds: CHAMBERS.flatMap(() => []) });
      expect(v.ok, `${inject}: ${out.text.slice(0, 40)}`).toBe(false);
    }
  });

  it("the offline listening check names its run, and Pip's line about it comes back as a clip from this origin", async () => {
    const res = await fetch(`${appUrl}/api/generate`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ constellation: 'earth', seed: 3, previousIds: [], listen: true, inject: 'heard' }) });
    const raw = await res.text();
    const heard = JSON.parse(/event: heard\ndata: (.*)/.exec(raw)![1]) as { items: { title: string }[]; listen: string };
    expect(heard.listen).toMatch(/^[0-9a-f-]{36}$/);
    const ask = (title: string): Promise<Response> => fetch(`${appUrl}/api/voice`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ listen: heard.listen, title, seed: 3 }) });
    expect((await ask('Anything at all')).status).toBe(400);
    const r = await ask(heard.items[0].title);
    expect(r.status).toBe(200);
    const line = await r.json() as { url: string; label: string; text: string; costUsd: number };
    expect(line).toMatchObject({ label: 'Test', costUsd: 0 });
    expect(line.url).toMatch(/^\/api\/voice\/[0-9a-f-]{36}\.mp3$/);
    expect(line.text).toContain(heard.items[0].title);
    const mp3 = await fetch(appUrl + line.url);
    expect(mp3.headers.get('content-type')).toBe('audio/mpeg');
    expect((await mp3.arrayBuffer()).byteLength).toBeGreaterThan(10_000);
    expect((await fetch(`${appUrl}/api/voice/00000000-0000-0000-0000-000000000000.mp3`)).status).toBe(404);
  });

  it('says so when no provider is configured', async () => {
    process.env.ECLIPSE_PROVIDER = 'none';
    const out = await generate({ constellation: 'bell', seed: 1, previousIds: [] });
    expect(out.status).toBe(503);
    expect(out.error).toMatch(/switched off/);
    process.env.ECLIPSE_PROVIDER = 'anthropic';
  });
});
