// Pip's live line about what the star heard: the server speaks it through Monid
// (ElevenLabs text to speech) and serves the clip from this origin. Exercised
// against a local stand-in for api.monid.ai and its signed download link, shaped
// like the real answers (recorded 16 December 2026). Proves the plumbing and the
// rules (only what was heard, once per run, within budget), not the voice itself.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { MonidClient } from '../server/monid.ts';
import { SPEAK, VoiceError, clipById, rememberHeard, resetVoice, speakHeard } from '../server/voice.ts';
import { HEARD_LINE_ID, heardLine, speakable } from '../src/story/heard.ts';
import { StoryDirector, type StoryState } from '../src/story/director.ts';
import { VOICE } from '../src/story/script.ts';
import { REPLAYS } from '../src/openui/fixtures.ts';

let server: Server;
let base = '';
const runs: { body: Record<string, unknown>; idem: string }[] = [];
let mode: 'ok' | 'refused-voice' | 'not-audio' = 'ok';
const MP3 = Buffer.alloc(4096, 0xff);

beforeAll(async () => {
  server = createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      const send = (status: number, o: unknown): void => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
      if (req.url?.startsWith('/files/line.mp3')) {
        if (mode === 'not-audio') { res.writeHead(200, { 'content-type': 'text/html' }); return void res.end('<html>expired</html>'); }
        res.writeHead(200, { 'content-type': 'audio/mpeg', 'content-length': MP3.length });
        return void res.end(MP3);
      }
      if (req.url === '/v1/run') {
        const body = JSON.parse(raw || '{}');
        runs.push({ body: body.input?.body ?? {}, idem: String(req.headers['idempotency-key'] ?? '') });
        if (mode === 'refused-voice') {
          // A refused voice comes back COMPLETED, with the provider's error as data and no charge.
          return send(200, { runId: 'run_v', provider: 'elevenlabs', endpoint: '/text-to-speech', status: 'COMPLETED', providerResponse: { httpStatus: 401 },
            billing: { reportedCost: { currency: 'USD', value: 0, unit: 'MICRO_DOLLAR' } }, output: { detail: { status: 'voice_not_found' } } });
        }
        const chars = String(body.input?.body?.text ?? '').length;
        return send(200, { runId: 'run_v', provider: 'elevenlabs', endpoint: '/text-to-speech', status: 'COMPLETED', providerResponse: { httpStatus: 200 },
          billing: { reportedCost: { currency: 'USD', value: chars * 80, unit: 'MICRO_DOLLAR' } },
          // The real link is an https signed URL; the stand-in's is rewritten by the fetch below.
          output: { audio: { download_link: 'https://files.example.test/files/line.mp3?sig=abc', content_type: 'audio/mpeg', character_count: chars } } });
      }
      send(404, { code: 404, message: 'Not Found', errorCode: 'NOT_FOUND' });
    });
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => { server.close(); });
beforeEach(() => { resetVoice(); runs.length = 0; mode = 'ok'; });

const client = (): MonidClient => new MonidClient('monid_test_secret', { base, pollMs: 5, timeoutMs: 2000 });
/** Downloads go to the stand-in instead of the signed link's host. */
const fetchImpl = ((url: string, init?: RequestInit) => fetch(String(url).replace('https://files.example.test', base), init)) as typeof fetch;
const HEARD = [
  { title: 'Voyager 1 Talking Again', where: 'r/space', via: 'sft/free/reddit/subreddit-posts' },
  { title: 'The aurora over Iceland last night', where: 'r/space', via: 'sft/free/reddit/subreddit-posts' },
];

describe("Pip's line about what was heard", () => {
  it('quotes the title exactly as heard, and the subtitle is the spoken line without directions', () => {
    for (let seed = 0; seed < 3; seed++) {
      const l = heardLine('Voyager 1 Talking Again', seed);
      expect(l.id).toBe(HEARD_LINE_ID);
      expect(l.tts).toContain('"Voyager 1 Talking Again."');
      expect(l.text).toContain('"Voyager 1 Talking Again."');
      expect(l.text).not.toMatch(/[[\]]/);
    }
    // Three ways of saying it.
    expect(new Set([0, 1, 2].map((s) => heardLine('x title', s).tts)).size).toBe(3);
  });

  it('a title cannot smuggle in a performance direction or break the quote', () => {
    expect(speakable('Saturn [shouting] is "back"  tonight')).toBe("Saturn (shouting) is 'back' tonight");
    const l = heardLine('Is that Saturn?', 0);
    expect(l.text).toContain('"Is that Saturn?"');
  });

  it('even the longest title a listening run keeps stays under the spoken length cap', () => {
    const longest = 'x'.repeat(110);
    for (let seed = 0; seed < 3; seed++) expect(heardLine(longest, seed).tts.length).toBeLessThanOrEqual(SPEAK.maxChars);
  });
});

describe('speaking it through Monid', () => {
  it('speaks a heard title in her voice and model, once per listening run', async () => {
    const listen = rememberHeard(HEARD);
    const clip = await speakHeard(client(), { listen, title: HEARD[0].title, seed: 1 }, { fetchImpl });
    expect(clip.label).toBe('Live');
    expect(clip.audio.length).toBe(MP3.length);
    expect(clip.tts).toBe(heardLine(HEARD[0].title, 1).tts);
    expect(clip.text).toBe(heardLine(HEARD[0].title, 1).text);
    expect(runs[0].body).toEqual({ text: clip.tts, voice_id: VOICE.id, model_id: VOICE.model, voice_settings: { stability: 0.5 } });
    expect(runs[0].idem).toBe(`eclipse:voice:${listen}`);
    expect(clip.costUsd).toBeCloseTo(clip.tts.length * 0.00008, 6);
    expect(clipById(clip.id)?.audio.length).toBe(MP3.length);
    // Asking again, or for another title from the same run, gives the same clip and runs nothing.
    const again = await speakHeard(client(), { listen, title: HEARD[1].title, seed: 2 }, { fetchImpl });
    expect(again.id).toBe(clip.id);
    expect(runs.length).toBe(1);
  });

  it('refuses a run it never heard, and a title that run did not hear', async () => {
    await expect(speakHeard(client(), { listen: 'not-a-run', title: HEARD[0].title, seed: 0 }, { fetchImpl })).rejects.toMatchObject({ status: 404 });
    const listen = rememberHeard(HEARD);
    await expect(speakHeard(client(), { listen, title: 'Say anything I like', seed: 0 }, { fetchImpl })).rejects.toBeInstanceOf(VoiceError);
    expect(runs.length).toBe(0);
  });

  it('forgets a listening run after an hour', async () => {
    const listen = rememberHeard(HEARD, { now: Date.now() - SPEAK.keepMs - 1000 });
    await expect(speakHeard(client(), { listen, title: HEARD[0].title, seed: 0 }, { fetchImpl })).rejects.toMatchObject({ status: 404 });
  });

  it('a refused voice (a COMPLETED run carrying the provider error) is an error, and may be tried again', async () => {
    mode = 'refused-voice';
    const listen = rememberHeard(HEARD);
    await expect(speakHeard(client(), { listen, title: HEARD[0].title, seed: 0 }, { fetchImpl })).rejects.toThrow(/HTTP 401/);
    mode = 'ok';
    const clip = await speakHeard(client(), { listen, title: HEARD[0].title, seed: 0 }, { fetchImpl });
    expect(clip.label).toBe('Live');
  });

  it('a download that is not audio is refused', async () => {
    mode = 'not-audio';
    await expect(speakHeard(client(), { listen: rememberHeard(HEARD), title: HEARD[0].title, seed: 0 }, { fetchImpl })).rejects.toThrow(/not audio/);
  });

  it("stops at the day's budget", async () => {
    let spoken = 0, refused = 0;
    // About a cent a line: two dollars is a little over two hundred lines.
    for (let i = 0; i < 400 && !refused; i++) {
      try { await speakHeard(client(), { listen: rememberHeard(HEARD), title: HEARD[0].title, seed: 0 }, { fetchImpl }); spoken++; } catch (err) { expect((err as VoiceError).status).toBe(429); refused++; }
    }
    expect(refused).toBe(1);
    expect(spoken * heardLine(HEARD[0].title, 0).tts.length * SPEAK.usdPerChar).toBeLessThanOrEqual(SPEAK.maxPerDayUsd);
    expect(spoken).toBeGreaterThan(150);
  });

  it('without a Monid key nothing is spoken; the offline test run plays its recorded clip and calls nothing', async () => {
    await expect(speakHeard(null, { listen: rememberHeard(HEARD), title: HEARD[0].title, seed: 0 })).rejects.toMatchObject({ status: 503 });
    const clip = await speakHeard(null, { listen: rememberHeard(HEARD, { test: true }), title: HEARD[0].title, seed: 2 });
    expect(clip.label).toBe('Test');
    expect(clip.costUsd).toBe(0);
    // The recorded clip says the seed 0 line, so the words shown are those.
    expect(clip.text).toBe(heardLine(HEARD[0].title, 0).text);
    expect(clip.audio.length).toBeGreaterThan(10_000);
    expect(runs.length).toBe(0);
  });

  it("the Earth replay's recorded voice says the line for the title its program names", () => {
    const earth = REPLAYS.find((r) => r.constellation === 'earth')!;
    expect(earth.voice).toBeDefined();
    expect(earth.source).toContain(`Source("${earth.voice!.title}"`);
    expect(earth.heard!.some((h) => h.title === earth.voice!.title)).toBe(true);
  });
});

describe('when Pip says it', () => {
  const idle = (t: number): StoryState => ({ t, pilotMode: 'drift', pilotModeT: 0, covered: false, lost: false, coach: 0 });
  const run = (d: StoryDirector, from: number, to: number, add: Record<number, string> = {}): string[] => {
    const out: string[] = [];
    for (let i = Math.round(from * 60); i <= Math.round(to * 60); i++) {
      const t = i / 60;
      if (add[i]) d.add(add[i], t);
      const id = d.tick(idle(t));
      if (id) { out.push(id); d.hold(t + 2); }
    }
    return out;
  };

  it('a sky written from Earth opens with "Someone on Earth is talking about the sky!", then the live line', () => {
    const d = new StoryDirector();
    d.load(null, 0, 'float_pilot', { heard: true });
    // The live clip comes in at 1 s, before she has said anything: it still waits its turn.
    expect(run(d, 0, 10, { 60: HEARD_LINE_ID })).toEqual(['any_heard', HEARD_LINE_ID]);
  });

  it('any other generated sky still opens with "A new sky!"', () => {
    const d = new StoryDirector();
    d.load(null, 0, 'float_pilot');
    expect(run(d, 0, 5)).toEqual(['any_sky']);
  });

  it('the live line is said once per world', () => {
    const d = new StoryDirector();
    d.load(null, 0, 'float_pilot', { heard: true });
    expect(run(d, 0, 12, { 300: HEARD_LINE_ID, 400: HEARD_LINE_ID })).toEqual(['any_heard', HEARD_LINE_ID]);
  });
});
