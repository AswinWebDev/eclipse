// The star chooses where to listen: a scripted model (standing in for the
// provider's tool calls) against a local stand-in for api.monid.ai with three
// sources, shaped like their real answers (recorded 16 December 2026). Proves the
// loop's rules (what runs, how often, what the model is told, what falls back),
// not how a real model chooses.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { MonidClient, aboutSky, cleanTopic, fitTitles, newsWhere, type TrailStep } from '../server/monid.ts';
import { AGENT, TOOLS, agentListen, argFor, forgetChoices, freshHeard, inspiration, listenRequest, recentChoices, rememberTitle } from '../server/listener.ts';
import type { ChatMessage, Provider, ToolTurn, ToolTurnArgs } from '../server/providers.ts';

let server: Server;
let base = '';
const runs: { provider: string; endpoint: string; body: Record<string, unknown> }[] = [];
let failNews = false;
let emptyNews = false;

const CARDS: Record<string, { provider: string; providerName: string; endpoint: string; price: number }[]> = {
  'posts from a subreddit': [{ provider: 'sft', providerName: 'SFT', endpoint: '/free/reddit/subreddit-posts', price: 0 }],
  'google news search': [
    { provider: 'everyinfra', providerName: 'Everyinfra', endpoint: '/google_news/search', price: 0.000792 },
    { provider: 'crawl4ai', providerName: 'Crawl4AI', endpoint: '/google/news', price: 0.00012 },
    { provider: 'serpapi', providerName: 'SerpApi', endpoint: '/google/news', price: 0.015 },
  ],
  'youtube search videos': [{ provider: 'sft', providerName: 'SFT', endpoint: '/free/youtube/search', price: 0 }],
};

function output(endpoint: string, body: Record<string, unknown>): unknown {
  if (endpoint === '/free/reddit/subreddit-posts') return { posts: [{ title: `Top of r/${body.subreddit}: a comet over the desk lamp`, url: '' }, { title: 'Jupiter and its moons from my balcony', url: '' }] };
  if (endpoint === '/google/news') {
    if (emptyNews) return { rows: [{ title: 'Quarterly earnings beat expectations', source: 'Wire' }] };
    return { rows: [
      { title: 'Ursid meteor shower 2026: How and when to see it', source: 'BBC' },
      { title: 'One Of 2026’s Best Meteor Showers Peaks: The Night Sky This Week', source: 'Forbes' },
      { title: 'Quarterly earnings beat expectations', source: 'Wire' },
    ] };
  }
  return { videos: [{ title: 'Starlit Night Sky 🌌 | Space Ambient Music', url: '' }, { title: 'How to bake bread', url: '' }] };
}

beforeAll(async () => {
  server = createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      const body = raw ? JSON.parse(raw) : {};
      const send = (status: number, o: unknown): void => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
      if (req.url === '/v1/discover') {
        return send(200, { results: (CARDS[body.query] ?? []).map((c) => ({ ...c, description: '', price: { type: 'PER_CALL', amount: { value: c.price, currency: 'USD' } }, metrics: { status: 'healthy' } })) });
      }
      if (req.url === '/v1/inspect') {
        const price = Object.values(CARDS).flat().find((c) => c.provider === body.provider && c.endpoint === body.endpoint)?.price ?? 0;
        const props = body.endpoint.includes('reddit') ? { subreddit: {}, sort: {}, limit: {}, postedWithin: {} } : body.endpoint.includes('news') ? { query: {}, limit: {}, timeout: {} } : { query: {}, limit: {} };
        return send(200, { method: 'POST', price: { type: 'PER_CALL', amount: { value: price, currency: 'USD' } }, input: { body: { type: 'object', properties: props }, bodyType: 'json' } });
      }
      if (req.url === '/v1/run') {
        const b = body.input?.body ?? {};
        runs.push({ provider: body.provider, endpoint: body.endpoint, body: b });
        if (failNews && body.endpoint === '/google/news') return send(402, { message: 'Insufficient funds', errorCode: 'WALLET_INSUFFICIENT_FUNDS' });
        const price = Object.values(CARDS).flat().find((c) => c.provider === body.provider && c.endpoint === body.endpoint)?.price ?? 0;
        return send(200, { runId: `run_${runs.length}`, provider: body.provider, endpoint: body.endpoint, status: 'COMPLETED', providerResponse: { httpStatus: 200 },
          billing: { reportedCost: { currency: 'USD', value: price * 1e6, unit: 'MICRO_DOLLAR' } }, output: output(body.endpoint, b) });
      }
      send(404, { message: 'Not Found' });
    });
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => { server.close(); });
beforeEach(() => { runs.length = 0; failNews = false; emptyNews = false; forgetChoices(); });

const client = (): MonidClient => new MonidClient('monid_test_secret', { base, pollMs: 5, timeoutMs: 2000 });

/** A model that answers each turn from a script, and remembers what it was shown. */
function scripted(turns: (ToolTurn | Error)[]): Provider & { seen: ChatMessage[][]; tools: string[][] } {
  const seen: ChatMessage[][] = [], tools: string[][] = [];
  let i = 0;
  return {
    id: 'scripted', model: 'test', seen, tools,
    async stream() { /* not used here */ },
    async toolTurn(a: ToolTurnArgs) {
      seen.push(JSON.parse(JSON.stringify(a.messages)));
      tools.push(a.tools.map((t) => t.name));
      const t = turns[i++] ?? { text: 'Enough.', calls: [] };
      if (t instanceof Error) throw t;
      return t;
    },
  };
}
const call = (name: string, args: Record<string, unknown>, id = name): ToolTurn['calls'][number] => ({ id, name, args });

describe('the star chooses where to listen', () => {
  it('offers three tools, runs the two it chooses at once, and stops when it has heard enough', async () => {
    const model = scripted([{ text: '', calls: [call('listen_news', { topic: 'meteor shower' }), call('listen_reddit', { subreddit: 'astronomy' })] }]);
    const steps: TrailStep[] = [];
    const r = await agentListen(model, client(), { seed: 5, onStep: (s) => steps.push(s) });
    expect(model.tools[0]).toEqual(['listen_reddit', 'listen_news', 'listen_youtube']);
    expect(r.chosenBy).toBe('model');
    expect(steps[0]).toMatchObject({ kind: 'choose', text: 'the star chose Google News "meteor shower" and r/astronomy' });
    // Each place: discover, inspect, run, read.
    expect(steps.filter((s) => s.kind === 'run').map((s) => s.text).sort()).toEqual(['headlines about "meteor shower"', 'r/astronomy, top of the week']);
    // The known news endpoint was chosen over a cheaper-looking unknown and a dear one.
    expect(runs.map((x) => x.provider + x.endpoint).sort()).toEqual(['crawl4ai/google/news', 'sft/free/reddit/subreddit-posts']);
    expect(runs.find((x) => x.endpoint === '/google/news')!.body).toEqual({ query: 'meteor shower', limit: 15, timeout: 30 });
    // Four titles heard, taken in turn from each place; the earnings headline is not about the sky.
    expect(r.heard.map((h) => h.where)).toEqual(['BBC, Google News', 'r/astronomy', 'Forbes, Google News', 'r/astronomy']);
    expect(r.heard.some((h) => /earnings/.test(h.title))).toBe(false);
    // Enough heard: the model is not asked again.
    expect(model.seen.length).toBe(1);
  });

  it('asks again when the first choice brings back too little, and tells the model what it heard', async () => {
    emptyNews = true;
    const model = scripted([
      { text: '', calls: [call('listen_news', { topic: 'eclipse' }, 'c1')] },
      { text: '', calls: [call('listen_youtube', { topic: 'aurora' }, 'c2')] },
    ]);
    const steps: TrailStep[] = [];
    const r = await agentListen(model, client(), { seed: 1, onStep: (s) => steps.push(s) });
    expect(steps.filter((s) => s.kind === 'choose').map((s) => s.text)).toEqual(['the star chose Google News "eclipse"', 'the star chose YouTube "aurora"']);
    const second = model.seen[1];
    const toolMsg = second.find((m) => m.role === 'tool') as { tool_call_id: string; content: string };
    expect(toolMsg.tool_call_id).toBe('c1');
    expect(JSON.parse(toolMsg.content)).toEqual({ heard: [], note: 'nothing fit to show' });
    expect(second.at(-1)).toMatchObject({ role: 'user' });
    // The emoji is gone from the title, so Pip can read it and a Source can match it.
    expect(r.heard.map((h) => h.title)).toEqual(['Starlit Night Sky | Space Ambient Music']);
  });

  it('never listens in more than two places at once, or three in all', async () => {
    emptyNews = true;
    const model = scripted([
      { text: '', calls: [call('listen_news', { topic: 'a' }, 'a'), call('listen_news', { topic: 'moon' }, 'b'), call('listen_youtube', { topic: 'comet' }, 'c')] },
      { text: '', calls: [call('listen_youtube', { topic: 'mars' }, 'd'), call('listen_reddit', { subreddit: 'space' }, 'e')] },
    ]);
    await agentListen(model, client(), { seed: 2 });
    expect(runs.length).toBe(AGENT.maxCalls);
    expect(model.seen.length).toBe(2);
  });

  it('keeps what the model asks for safe: only sky subreddits, plain short topics', () => {
    expect(argFor('reddit', { subreddit: 'r/Astronomy' })).toBe('astronomy');
    expect(argFor('reddit', { subreddit: 'politics' })).toBe('space');
    expect(argFor('news', { topic: 'Mars <script>alert(1)</script>' })).toBe('Mars script alert 1 script');
    expect(argFor('news', { topic: 'war in space' })).toBe('night sky');
    expect(argFor('youtube', {})).toBe('night sky');
    expect(cleanTopic('x'.repeat(80)).length).toBe(40);
    expect(TOOLS.find((t) => t.name === 'listen_reddit')!.parameters).toMatchObject({ properties: { subreddit: { enum: ['space', 'astronomy', 'spaceporn', 'nasa', 'astrophotography'] } } });
  });

  it('one place failing is told to the trail and the model; the other still counts', async () => {
    failNews = true;
    const model = scripted([{ text: '', calls: [call('listen_news', { topic: 'comet' }), call('listen_reddit', { subreddit: 'nasa' })] }, { text: 'Content.', calls: [] }]);
    const steps: TrailStep[] = [];
    const r = await agentListen(model, client(), { seed: 3, onStep: (s) => steps.push(s) });
    expect(steps.some((s) => s.kind === 'read' && /Google News "comet": the Monid wallet cannot cover this run/.test(s.text))).toBe(true);
    expect(r.heard.every((h) => h.where === 'r/nasa')).toBe(true);
    // Two titles is not enough, so the model was asked again and was content.
    expect(steps.at(-1)).toMatchObject({ kind: 'choose', text: 'the star has heard enough' });
  });

  it('without tool calls, or when the model fails or chooses nowhere, the server listens on Reddit and says so', async () => {
    const noTools: Provider = { id: 'cli', model: 'x', async stream() { /* unused */ } };
    let steps: TrailStep[] = [];
    let r = await agentListen(noTools, client(), { seed: 4, onStep: (s) => steps.push(s) });
    expect(r.chosenBy).toBe('server');
    expect(steps[0]).toEqual({ kind: 'choose', text: 'the server chose r/astronomy' });
    steps = [];
    r = await agentListen(scripted([new Error('rate limited')]), client(), { seed: 0, onStep: (s) => steps.push(s) });
    expect(r.chosenBy).toBe('server');
    expect(steps[0].text).toMatch(/the model could not choose \(rate limited\); the server chose Reddit/);
    r = await agentListen(scripted([{ text: 'I would rather not.', calls: [call('send_email', {})] }]), client(), { seed: 0 });
    expect(r.chosenBy).toBe('server');
    expect(r.heard.length).toBeGreaterThan(0);
  });
});

describe('reading what each place said', () => {
  it('headlines: about the sky, named by publisher', () => {
    const rows = [
      { title: 'Rare pristine skies over Bay Area tonight for biggest meteor shower of the year', source: 'SFGATE' },
      { title: 'Markets rally on rate cut hopes', source: 'Wire' },
      { title: 'Ursid meteor shower 2026: How and when to see it', source: '' },
    ];
    const h = fitTitles({ rows }, 'crawl4ai', '/google/news', newsWhere, { sky: true });
    expect(h.map((x) => x.where)).toEqual(['SFGATE, Google News', 'Google News']);
    expect(newsWhere({ source: 'BizTimes - Milwaukee Business News' })).toBe('BizTimes - Milwaukee Business, Google News');
  });

  it('a search word alone does not make a title about the sky (real headlines for "aurora", 16 December)', () => {
    for (const t of [
      'Northern Lights Forecast: The Aurora Borealis May Appear In 10 States Thursday Night',
      'Tonight, Earth Will Collide With The Same Space Debris As Every Year',
      'Starlit Night Sky | Space Ambient Music',
      'Mysterious fireball erupts in the night sky over Oregon',
      'Heart Nebula',
    ]) expect(aboutSky(t), t).toBe(true);
    for (const t of [
      'Aurora firefighters rescue woman, dog who fell through ice',
      'Walmart Deals of the Day: Take $900 Off Alienware’s 16-Inch Aurora Gaming Laptop',
      'Aurora Health Care plans expansion of Port Washington clinic',
      'Samsung Galaxy S27 review',
      'Bruno Mars announces tour',
      'Rising star wins award',
    ]) expect(aboutSky(t), t).toBe(false);
  });
});

describe('a different sky each time (Aswin, 16 December: "always the aurora")', () => {
  it('each listening offers the star different ideas, drawn by the seed', () => {
    const draws = [1, 2, 3, 4, 5, 6].map((seed) => inspiration(seed, []).ideas.join('|'));
    expect(new Set(draws).size).toBe(6);
    expect(inspiration(9, []).ideas).toEqual(inspiration(9, []).ideas);
  });

  it('what it listened to lately is not offered again, and it is told to choose elsewhere', () => {
    const lately = ['Google News "aurora borealis"', 'r/astronomy'];
    for (let seed = 0; seed < 40; seed++) {
      const i = inspiration(seed, lately);
      expect(i.ideas).not.toContain('aurora borealis');
      expect(i.subreddit).not.toBe('astronomy');
    }
    expect(listenRequest(3, lately)).toMatch(/You listened lately to Google News "aurora borealis"; r\/astronomy\. Choose other places and other topics this time\./);
  });

  it('the next listening remembers the last choices', async () => {
    await agentListen(scripted([{ text: '', calls: [call('listen_news', { topic: 'aurora borealis' }), call('listen_reddit', { subreddit: 'astronomy' })] }]), client(), { seed: 1 });
    expect(recentChoices()).toEqual(['Google News "aurora borealis"', 'r/astronomy']);
    const next = scripted([{ text: '', calls: [call('listen_news', { topic: 'comet' }), call('listen_reddit', { subreddit: 'nasa' })] }]);
    await agentListen(next, client(), { seed: 2 });
    expect((next.seen[0][1] as { content: string }).content).toContain('You listened lately to Google News "aurora borealis"; r/astronomy.');
  });

  it('the writer gets the heard titles in a seeded order, without ones a sky was lately written from', () => {
    const items = ['a comet', 'the moon', 'a nebula', 'a meteor', 'a rocket'].map((title) => ({ title }));
    expect(freshHeard(items, 1, []).map((h) => h.title)).not.toEqual(freshHeard(items, 2, []).map((h) => h.title));
    rememberTitle('the moon');
    expect(freshHeard(items, 1).map((h) => h.title)).not.toContain('the moon');
    // With too little left, nothing is held back.
    expect(freshHeard(items.slice(0, 3), 1).length).toBe(3);
  });
});
