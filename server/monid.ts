// Monid, for "The star listens to Earth". The star has spent the whole game asking
// whether anyone is out there; in "Another sky" it listens. The level writer finds
// a real data source through Monid (discover), reads how to call it (inspect),
// calls it (run), and writes the next law from what Earth is saying about the sky.
// Server only: the key is read from the environment and never reaches the browser.

export const MONID_BASE = 'https://api.monid.ai';

/** Run lifecycle statuses Monid reports once a run is over. */
const TERMINAL = new Set(['COMPLETED', 'FAILED', 'BLOCKED', 'STOPPED', 'TIMED_OUT']);

/** One endpoint Monid found for a query. */
export interface EndpointCard {
  provider: string;
  endpoint: string;
  /** The provider's display name, e.g. "Reddit" or "SFT". */
  providerName: string;
  description: string;
  /** Price per call in US dollars (0 for a free endpoint). */
  price: number;
  /** "healthy", "stable", "degraded" or "unknown". */
  health: string;
}

/** A finished run. `output` is the provider's answer, as Monid returns it. */
export interface RunResult {
  runId: string;
  provider: string;
  endpoint: string;
  status: string;
  httpStatus: number | null;
  output: unknown;
  /** What the run cost, in US dollars. */
  costUsd: number;
  ms: number;
}

export class MonidError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(message: string, status: number, code: string) { super(message); this.name = 'MonidError'; this.status = status; this.code = code; }
}

export interface MonidOptions {
  base?: string;
  fetchImpl?: typeof fetch;
  /** The longest a run may take, polling included. Free social endpoints take 7 to 27 s. */
  timeoutMs?: number;
  /** First wait between polls of an asynchronous run; it grows to at most 3 s. */
  pollMs?: number;
}

const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

/** A reported cost in US dollars. Monid reports micro-dollars for some runs. */
export function costUsd(billing: unknown): number {
  const c = (billing as { reportedCost?: { value?: unknown; unit?: unknown } } | undefined)?.reportedCost;
  if (!c) return 0;
  return c.unit === 'MICRO_DOLLAR' ? num(c.value) / 1e6 : num(c.value);
}

export class MonidClient {
  private key: string;
  private base: string;
  private fetchImpl: typeof fetch;
  private timeoutMs: number;
  private pollMs: number;

  constructor(key: string, opts: MonidOptions = {}) {
    this.key = key;
    this.base = (opts.base ?? MONID_BASE).replace(/\/$/, '');
    this.fetchImpl = opts.fetchImpl ?? fetch;
    this.timeoutMs = opts.timeoutMs ?? 45_000;
    this.pollMs = opts.pollMs ?? 800;
  }

  private async call(method: 'GET' | 'POST', path: string, body?: unknown, signal?: AbortSignal, headers: Record<string, string> = {}): Promise<{ status: number; json: Record<string, unknown> }> {
    let r: Response;
    try {
      r = await this.fetchImpl(this.base + path, {
        method,
        headers: { authorization: `Bearer ${this.key}`, 'content-type': 'application/json', accept: 'application/json', ...headers },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal,
      });
    } catch (err) {
      if (signal?.aborted) throw new MonidError('cancelled', 0, 'CANCELLED');
      throw new MonidError(`Monid could not be reached: ${String((err as Error)?.message ?? err)}`, 0, 'NETWORK');
    }
    let json: Record<string, unknown> = {};
    try { json = (await r.json()) as Record<string, unknown>; } catch { /* an empty or broken body */ }
    return { status: r.status, json };
  }

  private fail(status: number, json: Record<string, unknown>): never {
    const code = typeof json.errorCode === 'string' ? json.errorCode : `HTTP_${status}`;
    const reason = status === 401 ? 'the Monid key was refused'
      : status === 402 || code === 'WALLET_INSUFFICIENT_FUNDS' ? 'the Monid wallet cannot cover this run'
      : status === 429 ? 'Monid is rate limiting this workspace'
      : typeof json.message === 'string' ? json.message : `Monid answered HTTP ${status}`;
    throw new MonidError(reason, status, code);
  }

  /** Endpoints that fit a plain-language query, best first. */
  async discover(query: string, signal?: AbortSignal): Promise<EndpointCard[]> {
    const { status, json } = await this.call('POST', '/v1/discover', { query }, signal);
    if (status !== 200) this.fail(status, json);
    const results = Array.isArray(json.results) ? (json.results as Record<string, unknown>[]) : [];
    return results.map((c) => ({
      provider: String(c.provider ?? ''),
      endpoint: String(c.endpoint ?? ''),
      providerName: String(c.providerName ?? c.provider ?? ''),
      description: String(c.description ?? ''),
      price: num((c.price as { amount?: { value?: unknown } } | undefined)?.amount?.value),
      health: String((c.metrics as { status?: unknown } | undefined)?.status ?? 'unknown'),
    })).filter((c) => c.provider && c.endpoint);
  }

  /** How to call one endpoint: its input schema (body, query and path parameters) and price. */
  async inspect(provider: string, endpoint: string, signal?: AbortSignal): Promise<{ input: unknown; method: string; price: number }> {
    const { status, json } = await this.call('POST', '/v1/inspect', { provider, endpoint }, signal);
    if (status !== 200) this.fail(status, json);
    return { input: json.input ?? null, method: String(json.method ?? ''), price: num((json.price as { amount?: { value?: unknown } } | undefined)?.amount?.value) };
  }

  /**
   * Runs an endpoint with a JSON body and waits for it to finish: a synchronous
   * run answers at once, an asynchronous one (202) is polled until it is over.
   * The same idempotency key never pays twice for a repeated request.
   */
  async run(provider: string, endpoint: string, body: Record<string, unknown>, opts: { idempotencyKey?: string; signal?: AbortSignal; onStatus?: (status: string) => void } = {}): Promise<RunResult> {
    const t0 = Date.now();
    const headers: Record<string, string> = opts.idempotencyKey ? { 'idempotency-key': opts.idempotencyKey } : {};
    const first = await this.call('POST', '/v1/run', { provider, endpoint, input: { body } }, opts.signal, headers);
    let json = first.json;
    // A provider's own error comes back with the same status and a full run body.
    if (first.status === 408) throw new MonidError('the run took too long', 408, 'TIMED_OUT');
    if (!json.runId) this.fail(first.status, json);
    let status = String(json.status ?? '');
    opts.onStatus?.(status);
    let wait = this.pollMs;
    while (!TERMINAL.has(status)) {
      if (Date.now() - t0 > this.timeoutMs) throw new MonidError('the run took too long', 408, 'TIMED_OUT');
      await new Promise((done) => setTimeout(done, wait));
      if (opts.signal?.aborted) throw new MonidError('cancelled', 0, 'CANCELLED');
      wait = Math.min(3000, wait * 1.5);
      const next = await this.call('GET', `/v1/runs/${encodeURIComponent(String(json.runId))}`, undefined, opts.signal);
      if (next.status !== 200) this.fail(next.status, next.json);
      json = next.json;
      const s = String(json.status ?? '');
      if (s !== status) opts.onStatus?.(s);
      status = s;
    }
    if (status === 'BLOCKED') throw new MonidError('a workspace control (wallet, budget or run cap) blocked the run', 402, 'BLOCKED');
    if (status !== 'COMPLETED') throw new MonidError(`the run ended ${status.toLowerCase().replace('_', ' ')}`, 502, status);
    return {
      runId: String(json.runId),
      provider: String(json.provider ?? provider),
      endpoint: String(json.endpoint ?? endpoint),
      status,
      httpStatus: num((json.providerResponse as { httpStatus?: unknown } | undefined)?.httpStatus) || null,
      output: json.output ?? null,
      costUsd: costUsd(json.billing),
      ms: Date.now() - t0,
    };
  }
}

/** The client for this server, or null when no key is configured. */
export function monidFromEnv(env: Record<string, string | undefined> = process.env): MonidClient | null {
  const key = (env.MONID_API_KEY ?? '').trim();
  return key ? new MonidClient(key) : null;
}

// ---- listening ------------------------------------------------------------

/** One step of the listening, shown to the player as it happens. `choose` is the model deciding where to listen. */
export interface TrailStep { kind: 'choose' | 'discover' | 'inspect' | 'run' | 'read'; text: string; provider?: string; endpoint?: string; costUsd?: number; ms?: number }

/** Something Earth said about the sky: a public post, headline or video title, and where it came from. */
export interface Heard { title: string; url: string; provider: string; endpoint: string; where: string }

/** Where the star listens on Reddit, and the most any one listening may cost. Space and sky communities only. */
export const LISTEN = {
  query: 'posts from a subreddit',
  subreddits: ['space', 'astronomy', 'spaceporn', 'nasa', 'astrophotography'],
  /** Never more than this per run, whatever an endpoint costs. */
  maxCostUsd: 0.01,
} as const;

/** The places the star can listen, each a kind of Monid endpoint this code knows how to ask and read. */
export type SourceId = 'reddit' | 'news' | 'youtube';
export interface ListenSource {
  id: SourceId;
  name: string;
  /** What to ask Monid's discover for. */
  query: string;
  /** Endpoints whose answers this code has read on real runs (provider + endpoint), preferred over others. */
  known: string[];
  /** Results must mention the sky (a subreddit about the sky needs no such check). */
  sky: boolean;
  /** The request body, from the argument and the endpoint's inspected input properties. */
  body(arg: string, props: Record<string, unknown>): Record<string, unknown>;
  /** The run, as the trail says it. */
  label(arg: string): string;
}

export const SOURCES: Record<SourceId, ListenSource> = {
  reddit: {
    id: 'reddit', name: 'Reddit', query: LISTEN.query, known: ['sft/free/reddit/subreddit-posts'], sky: false,
    body: (sub, props) => ({ subreddit: sub, limit: 10, ...('sort' in props ? { sort: 'top' } : {}), ...('postedWithin' in props ? { postedWithin: 'this-week' } : {}) }),
    label: (sub) => `r/${sub}, top of the week`,
  },
  news: {
    // Read on 16 December 2026: rows of { title, source, published, ... }.
    id: 'news', name: 'Google News', query: 'google news search', known: ['crawl4ai/google/news'], sky: true,
    body: (topic, props) => ({ query: topic, ...('limit' in props ? { limit: 15 } : {}), ...('timeout' in props ? { timeout: 30 } : {}) }),
    label: (topic) => `headlines about "${topic}"`,
  },
  youtube: {
    // Read on 16 December 2026: videos of { title, ... }. Free, but often 10 to 25 s.
    id: 'youtube', name: 'YouTube', query: 'youtube search videos', known: ['sft/free/youtube/search'], sky: true,
    body: (topic, props) => ({ query: topic, ...('limit' in props ? { limit: 10 } : {}) }),
    label: (topic) => `videos about "${topic}"`,
  },
};

/** Words that keep a title off the screen. A title is shown to players, so this errs on the side of leaving one out. */
const UNSAFE = /\b(nsfw|nude|naked|sex|porn|kill|killed|dead|death|died|war|bomb|attack|shoot|shooting|suicide|rape|racist|hate|politic|trump|biden|election|crash|disaster|tragedy|victim|weapon|missile|gun|drug)\w*/i;
/**
 * A headline or video found by a search must be about the sky. A search returns
 * whatever shares its words ("aurora" brings back a city, a laptop and a clinic), so
 * a title needs one term that can only mean the sky, or two that usually do.
 */
const SKY_SURE = /\b(meteors?|meteorites?|meteor showers?|comets?|aurora (borealis|australis)|auroras|northern lights|southern lights|eclipses?|nebulae?|nebulas|telescopes?|astronom\w*|astronauts?|cosmonauts?|nasa|esa|spacex|satellites?|asteroids?|milky way|constellations?|solar (system|flares?|storms?|eclipse|wind)|geomagnetic|night sky|full moon|supermoon|new moon|lunar|planets?|exoplanets?|jupiter|saturn|venus|neptune|uranus|pluto|black holes?|supernovae?|galaxies|light[- ]years?|space (station|telescope|debris|junk|probe|mission|launch)|spacecraft|spacewalk|rocket launch|hubble|webb|voyager|observatory|planetarium|stargaz\w*|shooting stars?|starry|starlight|starlit|starscapes?|equinox|solstice)\b/i;
const SKY_MAYBE = /\b(sky|skies|stars?|moon|sun|night|space|cosmic|cosmos|universe|orbit|mars|rocket|aurora|galaxy|heavens)\b/gi;

/** A title about the sky: one sure sign, or two different likely ones. */
export function aboutSky(title: string): boolean {
  if (SKY_SURE.test(title)) return true;
  const maybe = new Set((title.match(SKY_MAYBE) ?? []).map((w) => w.toLowerCase().replace(/s$/, '')));
  return maybe.size >= 2;
}
/** Emoji and their joiners: Pip reads titles aloud, and a sky's Source must match a title exactly. */
const PICTO = /[\p{Extended_Pictographic}\u{FE0F}\u{200D}\u{20E3}]/gu;

/** A topic the model asked for, made safe to send and to show: plain words, at most 40 characters. */
export function cleanTopic(raw: unknown): string {
  const t = String(raw ?? '').replace(/[^\p{L}\p{N} '-]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 40).trim();
  return t.length >= 2 && !UNSAFE.test(t) ? t : 'night sky';
}

/**
 * Titles fit to show: about the sky, short, without personal details or links.
 * Reads posts (Reddit), videos (YouTube) and rows (news). `where` names the place,
 * or, for a headline's publisher, is worked out from each item.
 */
export function fitTitles(output: unknown, provider: string, endpoint: string, where: string | ((item: Record<string, unknown>) => string), opts: { sky?: boolean } = {}): Heard[] {
  const o = output as Record<string, unknown> | null;
  const list = ['posts', 'videos', 'rows', 'results', 'items'].map((k) => o?.[k]).find(Array.isArray) as Record<string, unknown>[] | undefined;
  const out: Heard[] = [];
  for (const it of list ?? []) {
    const title = typeof it?.title === 'string' ? it.title.replace(PICTO, '').replace(/\s+/g, ' ').trim() : '';
    if (title.length < 8 || title.length > 110) continue;
    if (UNSAFE.test(title) || /https?:\/\/|www\.|@\w|u\/\w/i.test(title)) continue;
    if (opts.sky && !aboutSky(title)) continue;
    if (out.some((h) => h.title === title)) continue;
    out.push({ title, url: typeof it.url === 'string' ? it.url : '', provider, endpoint, where: typeof where === 'string' ? where : where(it) });
  }
  return out;
}

/** "BBC, Google News": a headline's publisher, kept short and plain. */
export function newsWhere(it: Record<string, unknown>): string {
  let pub = typeof it.source === 'string' ? it.source.replace(PICTO, '').replace(/[^\p{L}\p{N} .&'-]/gu, '').replace(/\s+/g, ' ').trim() : '';
  // A long name is cut at a word, never in the middle of one.
  if (pub.length > 32) pub = pub.slice(0, 33).replace(/\s+\S*$/, '').replace(/[\s.&'-]+$/, '');
  return pub ? `${pub}, Google News` : 'Google News';
}

/**
 * Listens once, in one place, through Monid: discover where to ask, inspect how,
 * run it, and keep what is fit to show. `arg` is the subreddit for Reddit and the
 * topic for a search. Uses only endpoints that cost no more than `LISTEN.maxCostUsd`.
 */
export async function listenAt(client: MonidClient, source: SourceId, arg: string, opts: { signal?: AbortSignal; onStep?: (s: TrailStep) => void } = {}): Promise<{ heard: Heard[]; trail: TrailStep[]; costUsd: number }> {
  const src = SOURCES[source];
  const trail: TrailStep[] = [];
  const step = (s: TrailStep): void => { trail.push(s); opts.onStep?.(s); };

  let t = Date.now();
  const cards = await client.discover(src.query, opts.signal);
  // Known endpoints first, then the cheapest; healthy first among equals.
  const known = (c: EndpointCard): number => Number(src.known.includes(c.provider + c.endpoint));
  const ok = cards.filter((c) => c.price <= LISTEN.maxCostUsd && c.health !== 'degraded');
  const pick = ok.sort((a, b) => known(b) - known(a) || a.price - b.price || Number(b.health === 'healthy') - Number(a.health === 'healthy'))[0];
  step({ kind: 'discover', text: `found ${cards.length} endpoints for "${src.query}"`, ms: Date.now() - t });
  if (!pick) throw new MonidError(`Monid found nothing affordable to listen with on ${src.name}`, 404, 'NO_ENDPOINT');

  t = Date.now();
  const spec = await client.inspect(pick.provider, pick.endpoint, opts.signal);
  step({ kind: 'inspect', text: `${pick.providerName} ${pick.endpoint}: ${spec.price === 0 ? 'free' : `$${spec.price}`}`, provider: pick.provider, endpoint: pick.endpoint, ms: Date.now() - t });
  if (spec.price > LISTEN.maxCostUsd) throw new MonidError(`${pick.provider}${pick.endpoint} costs more than the star may spend`, 402, 'TOO_DEAR');

  const props = ((spec.input as { body?: { properties?: Record<string, unknown> } } | null)?.body?.properties) ?? {};
  // An hour-long idempotency window: asking again within it never pays twice.
  const hour = new Date().toISOString().slice(0, 13);
  const run = await client.run(pick.provider, pick.endpoint, src.body(arg, props), { signal: opts.signal, idempotencyKey: `eclipse:${pick.provider}${pick.endpoint}:${arg}:${hour}` });
  step({ kind: 'run', text: src.label(arg), provider: run.provider, endpoint: run.endpoint, costUsd: run.costUsd, ms: run.ms });

  const heard = fitTitles(run.output, run.provider, run.endpoint, source === 'reddit' ? `r/${arg}` : source === 'news' ? newsWhere : 'YouTube', { sky: src.sky });
  // Named by kind, so two places listened to at once read apart in the trail.
  const kind = source === 'reddit' ? 'posts' : source === 'news' ? 'headlines' : 'videos';
  step({ kind: 'read', text: heard.length ? `${heard.length} ${kind} about the sky` : `no ${kind} fit to show` });
  return { heard, trail, costUsd: run.costUsd };
}

/**
 * The star listens on Reddit, in a sky community picked by the seed. Used when
 * no model can choose where to listen (a provider without tool calls), and by `npm run listen`.
 */
export async function listenToEarth(client: MonidClient, opts: { seed?: number; signal?: AbortSignal; onStep?: (s: TrailStep) => void } = {}): Promise<{ heard: Heard[]; trail: TrailStep[] }> {
  const seed = Math.abs(Math.floor(opts.seed ?? Date.now()));
  // The first three are the communities the star has always listened to.
  const sub = LISTEN.subreddits[seed % 3];
  const { heard, trail } = await listenAt(client, 'reddit', sub, opts);
  return { heard, trail };
}
