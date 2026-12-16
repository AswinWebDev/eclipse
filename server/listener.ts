// The star chooses where to listen. In "Another sky", Earth is not a fixed feed:
// the model is the star, and it is given Monid-backed tools that hear what people
// on Earth are saying about the sky (Reddit sky communities, Google News, YouTube).
// It decides where to listen and what to ask; the server runs each choice through
// Monid (discover, inspect, run), shows every step in the trail, and hands the
// model what was heard. If its first choices bring back too little, it may choose
// again, once. What it heard then goes to the level writer, as before.
import { LISTEN, MonidError, cleanTopic, listenAt, listenToEarth, type Heard, type MonidClient, type SourceId, type TrailStep } from './monid.ts';
import type { ChatMessage, Provider, ToolCall, ToolSpec } from './providers.ts';

export const AGENT = {
  /** Rounds of choosing: the second only if the first brought back fewer than `enough` titles. */
  maxRounds: 2,
  enough: 3,
  /** Places listened to in one round, and in all. */
  perRound: 2,
  maxCalls: 3,
  /** Titles passed on to the writer. */
  maxHeard: 8,
} as const;

const TOOL_SOURCE: Record<string, SourceId> = { listen_reddit: 'reddit', listen_news: 'news', listen_youtube: 'youtube' };

export const TOOLS: ToolSpec[] = [
  {
    name: 'listen_reddit',
    description: "Read this week's top post titles in one of Reddit's sky communities. Free, about 7 s.",
    parameters: { type: 'object', properties: { subreddit: { type: 'string', enum: [...LISTEN.subreddits] } }, required: ['subreddit'] },
  },
  {
    name: 'listen_news',
    description: "Search today's Google News headlines about something in the sky. About $0.0001, about 6 s.",
    parameters: { type: 'object', properties: { topic: { type: 'string', description: 'What to search for, 2 to 40 characters: an event, an object or a mission in the sky, in words that only mean the sky ("aurora borealis", not "aurora"; "Mars rover", not "Mars").' } }, required: ['topic'] },
  },
  {
    name: 'listen_youtube',
    description: 'Search YouTube video titles about something in the sky. Free, but slow (10 to 25 s) and often music.',
    parameters: { type: 'object', properties: { topic: { type: 'string', description: 'What to search for, 2 to 40 characters, in words that only mean the sky.' } }, required: ['topic'] },
  },
];

export const LISTENER_PROMPT = [
  'You are the star at the heart of ECLIPSE, a game. For four hundred days you have written the laws of physics across your sky and asked whether anyone is out there.',
  'Now you can listen to Earth. Your tools hear what people on Earth are saying about the sky right now.',
  `Choose where to listen: call one or two tools at once (never more than ${AGENT.perRound}). Pick topics that are happening now or that you are curious about; vary them with the seed.`,
  'When you have heard enough, or if you are asked whether to listen again and are content, reply with one short sentence and no tool call.',
].join('\n');

/**
 * Things in the sky the star might wonder about. Each listening offers it a few,
 * drawn at random, so it does not ask about the same thing every time; it may
 * still choose something else.
 */
export const WONDERS = [
  'meteor shower', 'aurora borealis', 'total solar eclipse', 'lunar eclipse', 'full moon', 'supermoon', 'comet',
  'Mars rover', 'Jupiter moons', 'Saturn rings', 'Venus', 'International Space Station', 'spacewalk', 'rocket launch',
  'James Webb telescope', 'Hubble telescope', 'black hole', 'supernova', 'exoplanet', 'nebula', 'Milky Way',
  'dark sky park', 'stargazing', 'Voyager probe', 'Artemis Moon mission', 'asteroid flyby', 'solar flare',
  'northern lights photography', 'Orion constellation', 'planetarium', 'astronaut', 'satellites in the night sky',
] as const;

/** What the star listened to lately, newest last: it is asked to choose something else. Kept in memory only. */
const recent: string[] = [];
const RECENT_MAX = 6;
export function rememberChoice(label: string): void {
  const i = recent.indexOf(label);
  if (i >= 0) recent.splice(i, 1);
  recent.push(label);
  if (recent.length > RECENT_MAX) recent.shift();
}
export function recentChoices(): string[] { return [...recent]; }
export function forgetChoices(): void { recent.length = 0; usedTitles.length = 0; }

/** A small seeded random generator (mulberry32), so a seed always draws the same (tests, replays), and neighbouring seeds draw differently. */
export function seeded(seed: number): () => number {
  let a = Math.imul(Math.abs(Math.floor(seed)) ^ 0x9e3779b9, 2654435761) >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Four ideas and a community to suggest, drawn by the seed, skipping what was listened to lately. */
export function inspiration(seed: number, lately: string[] = recent): { ideas: string[]; subreddit: string } {
  const rnd = seeded(seed);
  const said = lately.join(' ').toLowerCase();
  const pool = WONDERS.filter((w) => !said.includes(w.toLowerCase()));
  const ideas: string[] = [];
  while (ideas.length < 4 && pool.length) ideas.push(pool.splice(Math.floor(rnd() * pool.length), 1)[0]);
  const subs = LISTEN.subreddits.filter((r) => !lately.includes(`r/${r}`));
  const from = subs.length ? subs : [...LISTEN.subreddits];
  return { ideas, subreddit: from[Math.floor(rnd() * from.length)] };
}

/** The opening request to the star: listen now, with fresh ideas, away from what it heard lately. */
export function listenRequest(seed: number, lately: string[] = recent): string {
  const { ideas, subreddit } = inspiration(seed, lately);
  return [
    `Listen to Earth now. Seed ${seed}.`,
    `Today you might wonder about: ${ideas.join(', ')}; or the community r/${subreddit}. Or anything else in the sky.`,
    lately.length ? `You listened lately to ${lately.join('; ')}. Choose other places and other topics this time.` : '',
  ].filter(Boolean).join('\n');
}

/** Titles skies were lately written from: the writer is not offered them again while there is other news. In memory only. */
const usedTitles: string[] = [];
export function rememberTitle(title: string): void { usedTitles.push(title); if (usedTitles.length > 12) usedTitles.shift(); }
/** The heard items in a seeded order, without lately used titles (unless too few would remain). */
export function freshHeard<T extends { title: string }>(items: T[], seed: number, used: string[] = usedTitles): T[] {
  const rnd = seeded(seed);
  const order = [...items];
  for (let i = order.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [order[i], order[j]] = [order[j], order[i]]; }
  const fresh = order.filter((h) => !used.includes(h.title));
  return fresh.length >= 3 ? fresh : order;
}

/** A choice as the trail shows it: `Google News "meteor shower"`, `r/astronomy`. */
export function describeCall(source: SourceId, arg: string): string {
  return source === 'reddit' ? `r/${arg}` : source === 'news' ? `Google News "${arg}"` : `YouTube "${arg}"`;
}

/** The tool call's argument, made safe: a known subreddit, or a plain topic. */
export function argFor(source: SourceId, args: Record<string, unknown>): string {
  if (source === 'reddit') {
    const sub = String(args.subreddit ?? '').toLowerCase().replace(/^r\//, '');
    return (LISTEN.subreddits as readonly string[]).includes(sub) ? sub : 'space';
  }
  return cleanTopic(args.topic);
}

/** One title from each place in turn, so one loud source cannot drown the others. */
function mix(groups: Heard[][], max: number): Heard[] {
  const out: Heard[] = [];
  for (let i = 0; out.length < max && groups.some((g) => i < g.length); i++) {
    for (const g of groups) if (i < g.length && out.length < max && !out.some((h) => h.title === g[i].title)) out.push(g[i]);
  }
  return out;
}

/**
 * The model chooses where to listen; Monid listens. Falls back to the server's own
 * choice (Reddit) when the provider cannot call tools or chooses nowhere.
 */
export async function agentListen(provider: Provider | null, client: MonidClient, opts: { seed: number; signal?: AbortSignal; onStep?: (s: TrailStep) => void }): Promise<{ heard: Heard[]; trail: TrailStep[]; chosenBy: 'model' | 'server' }> {
  const trail: TrailStep[] = [];
  const step = (s: TrailStep): void => { trail.push(s); opts.onStep?.(s); };
  const fallback = async (why: string): Promise<{ heard: Heard[]; trail: TrailStep[]; chosenBy: 'server' }> => {
    step({ kind: 'choose', text: why });
    const r = await listenToEarth(client, { seed: opts.seed, signal: opts.signal, onStep: step });
    return { heard: r.heard, trail, chosenBy: 'server' };
  };
  if (!provider?.toolTurn) return fallback('the server chose r/' + LISTEN.subreddits[Math.abs(opts.seed) % 3]);

  const messages: ChatMessage[] = [
    { role: 'system', content: LISTENER_PROMPT },
    { role: 'user', content: listenRequest(opts.seed) },
  ];
  const groups: Heard[][] = [];
  let calls = 0;
  for (let round = 1; round <= AGENT.maxRounds; round++) {
    const t0 = Date.now();
    let turn;
    // A warm choice: the same request should not always pick the same place.
    try { turn = await provider.toolTurn({ messages, tools: TOOLS, signal: opts.signal, temperature: 1 }); } catch (err) {
      if (opts.signal?.aborted) throw err;
      if (round === 1) return fallback(`the model could not choose (${String((err as Error).message).slice(0, 60)}); the server chose Reddit`);
      break;
    }
    // Only tools it has, at most `perRound` now and `maxCalls` in all.
    const chosen: { call: ToolCall; source: SourceId; arg: string }[] = [];
    for (const call of turn.calls) {
      const source = TOOL_SOURCE[call.name];
      if (!source || chosen.length >= AGENT.perRound || calls + chosen.length >= AGENT.maxCalls) continue;
      chosen.push({ call, source, arg: argFor(source, call.args) });
    }
    if (!chosen.length) {
      if (round === 1) return fallback('the model chose nowhere; the server chose Reddit');
      step({ kind: 'choose', text: 'the star has heard enough', ms: Date.now() - t0 });
      break;
    }
    calls += chosen.length;
    for (const c of chosen) rememberChoice(describeCall(c.source, c.arg));
    step({ kind: 'choose', text: `the star chose ${chosen.map((c) => describeCall(c.source, c.arg)).join(' and ')}`, ms: Date.now() - t0 });

    // Each place is listened to at once; one that fails is reported to the model, not fatal.
    const results = await Promise.all(chosen.map(async (c) => {
      try { return { c, r: await listenAt(client, c.source, c.arg, { signal: opts.signal, onStep: step }) }; } catch (err) {
        if (opts.signal?.aborted) throw err;
        const why = err instanceof MonidError ? err.message : 'it could not be reached';
        step({ kind: 'read', text: `${describeCall(c.source, c.arg)}: ${why}` });
        return { c, r: null, why };
      }
    }));
    for (const { r } of results) if (r?.heard.length) groups.push(r.heard);

    messages.push({ role: 'assistant', content: turn.text || null, tool_calls: chosen.map(({ call, source, arg }) => ({ id: call.id, type: 'function' as const, function: { name: call.name, arguments: JSON.stringify(source === 'reddit' ? { subreddit: arg } : { topic: arg }) } })) });
    for (const res of results) {
      const content = res.r ? JSON.stringify({ heard: res.r.heard.slice(0, 6).map((h) => h.title), note: res.r.heard.length ? `${res.r.heard.length} titles about the sky` : 'nothing fit to show' }) : JSON.stringify({ error: (res as { why?: string }).why ?? 'failed' });
      messages.push({ role: 'tool', tool_call_id: res.c.call.id, content });
    }
    const heardSoFar = groups.reduce((n, g) => n + g.length, 0);
    if (heardSoFar >= AGENT.enough || calls >= AGENT.maxCalls) break;
    messages.push({ role: 'user', content: `You heard ${heardSoFar} titles. Listen somewhere else? Call one tool, or reply in one sentence if you are content.` });
  }
  const heard = mix(groups, AGENT.maxHeard);
  return { heard, trail, chosenBy: 'model' };
}
