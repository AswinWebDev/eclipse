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

/** One step of the listening, shown to the player as it happens. */
export interface TrailStep { kind: 'discover' | 'inspect' | 'run' | 'read'; text: string; provider?: string; endpoint?: string; costUsd?: number; ms?: number }

/** Something Earth said about the sky: a public post or video title, and where it came from. */
export interface Heard { title: string; url: string; provider: string; endpoint: string; where: string }

/** Where the star listens, and what it asks Monid for. Space and sky communities only. */
export const LISTEN = {
  query: 'posts from a subreddit',
  subreddits: ['space', 'astronomy', 'spaceporn'],
  /** Never more than this per sky, whatever an endpoint costs. */
  maxCostUsd: 0.01,
} as const;

/** Words that keep a title off the screen. A title is shown to players, so this errs on the side of leaving one out. */
const UNSAFE = /\b(nsfw|nude|naked|sex|porn|kill|killed|dead|death|died|war|bomb|attack|shoot|shooting|suicide|rape|racist|hate|politic|trump|biden|election|crash|disaster|tragedy|victim)\w*/i;

/** Titles fit to show: about the sky, short, without personal details or links. */
export function fitTitles(output: unknown, provider: string, endpoint: string, where: string): Heard[] {
  const o = output as { posts?: unknown[]; videos?: unknown[] } | null;
  const items = (o?.posts ?? o?.videos ?? []) as { title?: unknown; url?: unknown }[];
  const out: Heard[] = [];
  for (const it of items) {
    const title = typeof it.title === 'string' ? it.title.replace(/\s+/g, ' ').trim() : '';
    if (title.length < 8 || title.length > 110) continue;
    if (UNSAFE.test(title) || /https?:\/\/|www\.|@\w|u\/\w/i.test(title)) continue;
    out.push({ title, url: typeof it.url === 'string' ? it.url : '', provider, endpoint, where });
  }
  return out;
}

/**
 * Listen to Earth through Monid: discover where people are talking about the sky,
 * inspect how to ask, run it, and keep what is fit to show. `onStep` reports each
 * step as it happens. Uses only endpoints that cost no more than `LISTEN.maxCostUsd`.
 */
export async function listenToEarth(client: MonidClient, opts: { seed?: number; signal?: AbortSignal; onStep?: (s: TrailStep) => void } = {}): Promise<{ heard: Heard[]; trail: TrailStep[] }> {
  const trail: TrailStep[] = [];
  const step = (s: TrailStep): void => { trail.push(s); opts.onStep?.(s); };
  const seed = Math.abs(Math.floor(opts.seed ?? Date.now()));
  const sub = LISTEN.subreddits[seed % LISTEN.subreddits.length];

  let t = Date.now();
  const cards = await client.discover(LISTEN.query, opts.signal);
  // The cheapest that fits, healthy first among equals.
  const ok = cards.filter((c) => c.price <= LISTEN.maxCostUsd && c.health !== 'degraded');
  const pick = ok.sort((a, b) => a.price - b.price || Number(b.health === 'healthy') - Number(a.health === 'healthy'))[0];
  step({ kind: 'discover', text: `found ${cards.length} endpoints for "${LISTEN.query}"`, ms: Date.now() - t });
  if (!pick) throw new MonidError('Monid found nothing affordable to listen with', 404, 'NO_ENDPOINT');

  t = Date.now();
  const spec = await client.inspect(pick.provider, pick.endpoint, opts.signal);
  step({ kind: 'inspect', text: `${pick.providerName} ${pick.endpoint}: ${spec.price === 0 ? 'free' : `$${spec.price}`}`, provider: pick.provider, endpoint: pick.endpoint, ms: Date.now() - t });

  const props = ((spec.input as { body?: { properties?: Record<string, unknown> } } | null)?.body?.properties) ?? {};
  const body: Record<string, unknown> = { subreddit: sub, limit: 10 };
  if ('sort' in props) body.sort = 'top';
  if ('postedWithin' in props) body.postedWithin = 'this-week';
  // An hour-long idempotency window: asking again within it never pays twice.
  const hour = new Date().toISOString().slice(0, 13);
  const run = await client.run(pick.provider, pick.endpoint, body, { signal: opts.signal, idempotencyKey: `eclipse:${pick.provider}${pick.endpoint}:${sub}:${hour}` });
  step({ kind: 'run', text: `r/${sub}, top of the week`, provider: run.provider, endpoint: run.endpoint, costUsd: run.costUsd, ms: run.ms });

  const heard = fitTitles(run.output, run.provider, run.endpoint, `r/${sub}`);
  step({ kind: 'read', text: heard.length ? `${heard.length} titles about the sky` : 'nothing fit to show' });
  return { heard, trail };
}
