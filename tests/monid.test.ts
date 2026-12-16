import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { MonidClient, MonidError, costUsd, fitTitles, listenToEarth, monidFromEnv, type TrailStep } from '../server/monid.ts';

// A stand-in for api.monid.ai, shaped like its real answers (recorded 16 December 2026).
let server: Server;
let base = '';
const seen: { method: string; url: string; auth: string; idem: string; body: Record<string, unknown> }[] = [];
let mode: 'sync' | 'async' | 'blocked' | 'refused' = 'sync';
let polls = 0;

const posts = [
  { title: 'Voyager 1 Talking Again', url: 'https://www.reddit.com/r/space/1' },
  { title: 'The aurora over Iceland last night, from my window', url: 'https://www.reddit.com/r/space/2' },
  { title: 'Look at this https://example.com', url: '' },
  { title: 'NSFW: not about the sky', url: '' },
  { title: 'u/someone took this photo', url: '' },
  { title: 'Hi', url: '' },
];

beforeAll(async () => {
  server = createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      const body = raw ? JSON.parse(raw) : {};
      seen.push({ method: req.method ?? '', url: req.url ?? '', auth: String(req.headers.authorization ?? ''), idem: String(req.headers['idempotency-key'] ?? ''), body });
      const send = (status: number, o: unknown): void => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
      if (mode === 'refused') return send(401, { code: 401, message: 'Unauthorized', errorCode: 'UNAUTHENTICATED' });
      if (req.url === '/v1/discover') {
        return send(200, {
          query: body.query, count: 3, results: [
            { provider: 'scrapecreators', providerName: 'ScrapeCreators', endpoint: '/reddit/subreddit-posts', description: 'paid', price: { type: 'PER_CALL', amount: { value: 0.00188, currency: 'USD' } }, metrics: { status: 'healthy' } },
            { provider: 'sft', providerName: 'SFT', endpoint: '/free/reddit/subreddit-posts', description: 'free', price: { type: 'PER_CALL', amount: { value: 0, currency: 'USD' } }, metrics: { status: 'healthy' } },
            { provider: 'pricey', providerName: 'Pricey', endpoint: '/posts', description: 'too dear', price: { type: 'PER_CALL', amount: { value: 0.5, currency: 'USD' } }, metrics: { status: 'healthy' } },
          ],
        });
      }
      if (req.url === '/v1/inspect') {
        return send(200, { provider: body.provider, endpoint: body.endpoint, method: 'POST', price: { type: 'PER_CALL', amount: { value: 0, currency: 'USD' } },
          input: { body: { type: 'object', properties: { subreddit: {}, sort: {}, limit: {}, postedWithin: {} }, required: ['subreddit'] }, bodyType: 'json' } });
      }
      const done = { runId: 'run_1', provider: 'sft', endpoint: '/free/reddit/subreddit-posts', status: 'COMPLETED', providerResponse: { httpStatus: 200 },
        billing: { reportedCost: { currency: 'USD', value: 0, unit: 'MICRO_DOLLAR' } }, output: { subreddit: 'space', posts } };
      if (req.url === '/v1/run') {
        if (mode === 'blocked') return send(200, { ...done, status: 'BLOCKED', output: null });
        if (mode === 'async') { polls = 0; return send(202, { runId: 'run_1', status: 'READY', pollUrl: '/v1/runs/run_1' }); }
        return send(200, done);
      }
      if (req.url === '/v1/runs/run_1') {
        polls++;
        return send(200, polls < 3 ? { runId: 'run_1', status: 'RUNNING' } : done);
      }
      send(404, { code: 404, message: 'Not Found', errorCode: 'NOT_FOUND' });
    });
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => { server.close(); });

const client = (): MonidClient => new MonidClient('monid_test_secret', { base, pollMs: 5, timeoutMs: 2000 });

describe('the Monid client', () => {
  it('finds endpoints, best first, with their price and health', async () => {
    mode = 'sync';
    const cards = await client().discover('posts from a subreddit');
    expect(cards.map((c) => [c.provider, c.price])).toEqual([['scrapecreators', 0.00188], ['sft', 0], ['pricey', 0.5]]);
    expect(cards[1].health).toBe('healthy');
  });

  it('sends the key only as a Bearer header, never in a body', async () => {
    seen.length = 0;
    await client().inspect('sft', '/free/reddit/subreddit-posts');
    expect(seen[0].auth).toBe('Bearer monid_test_secret');
    expect(JSON.stringify(seen[0].body)).not.toContain('monid_test_secret');
  });

  it('a synchronous run comes back finished, with what it cost', async () => {
    mode = 'sync';
    const r = await client().run('sft', '/free/reddit/subreddit-posts', { subreddit: 'space' }, { idempotencyKey: 'k1' });
    expect(r.status).toBe('COMPLETED');
    expect(r.httpStatus).toBe(200);
    expect(r.costUsd).toBe(0);
    expect(seen.at(-1)!.idem).toBe('k1');
    expect(seen.at(-1)!.body).toEqual({ provider: 'sft', endpoint: '/free/reddit/subreddit-posts', input: { body: { subreddit: 'space' } } });
  });

  it('an asynchronous run is polled until it is over', async () => {
    mode = 'async';
    const statuses: string[] = [];
    const r = await client().run('sft', '/free/reddit/subreddit-posts', { subreddit: 'space' }, { onStatus: (s) => statuses.push(s) });
    expect(r.status).toBe('COMPLETED');
    expect(statuses).toEqual(['READY', 'RUNNING', 'COMPLETED']);
    expect(polls).toBe(3);
  });

  it('a blocked run, a refused key and a missing key fail clearly', async () => {
    mode = 'blocked';
    await expect(client().run('sft', '/x', {})).rejects.toMatchObject({ code: 'BLOCKED' });
    mode = 'refused';
    await expect(client().discover('x')).rejects.toThrow(/key was refused/);
    await expect(client().discover('x')).rejects.toBeInstanceOf(MonidError);
    expect(monidFromEnv({})).toBeNull();
    expect(monidFromEnv({ MONID_API_KEY: ' monid_live_x ' })).toBeInstanceOf(MonidClient);
  });

  it('reads costs reported in micro-dollars', () => {
    expect(costUsd({ reportedCost: { value: 3000, unit: 'MICRO_DOLLAR' } })).toBeCloseTo(0.003, 9);
    expect(costUsd({ reportedCost: { value: 0.05 } })).toBe(0.05);
    expect(costUsd(undefined)).toBe(0);
  });
});

describe('listening to Earth', () => {
  it('discovers, inspects and runs the cheapest fitting endpoint, and reports each step', async () => {
    mode = 'sync';
    seen.length = 0;
    const steps: TrailStep[] = [];
    const { heard, trail } = await listenToEarth(client(), { seed: 0, onStep: (s) => steps.push(s) });
    expect(steps.map((s) => s.kind)).toEqual(['discover', 'inspect', 'run', 'read']);
    expect(trail).toEqual(steps);
    // The free endpoint, never the paid or the expensive one.
    const run = seen.find((q) => q.url === '/v1/run')!;
    expect(run.body.provider).toBe('sft');
    expect(run.body.input).toEqual({ body: { subreddit: 'space', limit: 10, sort: 'top', postedWithin: 'this-week' } });
    expect(run.idem).toMatch(/^eclipse:sft\/free\/reddit\/subreddit-posts:space:\d{4}-\d{2}-\d{2}T\d{2}$/);
    expect(heard.map((h) => h.title)).toEqual(['Voyager 1 Talking Again', 'The aurora over Iceland last night, from my window']);
    expect(heard[0]).toMatchObject({ provider: 'sft', where: 'r/space' });
  });

  it('keeps titles off the screen that carry links, usernames, unkind or unsafe words, or are too short', () => {
    const kept = fitTitles({ posts }, 'sft', '/x', 'r/space').map((h) => h.title);
    expect(kept).toHaveLength(2);
    expect(fitTitles({ videos: [{ title: 'Total solar eclipse from the ISS' }] }, 'sft', '/y', 'YouTube')[0].title).toBe('Total solar eclipse from the ISS');
    expect(fitTitles({ posts: [{ title: 'Rocket crash kills crew' }] }, 'sft', '/x', 'r/space')).toEqual([]);
    expect(fitTitles(null, 'sft', '/x', 'r/space')).toEqual([]);
  });
});
