// Browser side of "Another sky": asks the server for an OpenUI Lang program and
// reads it as it streams. Only the constellation, a seed and the ids already in
// use are sent. No hand or camera data ever goes over the network.
import type { Constellation } from '../game/types.ts';
import type { HeardItem } from '../openui/validate.ts';

/** One step of listening to Earth through Monid, as the server reports it. */
export interface TrailStep { kind: 'discover' | 'inspect' | 'run' | 'read'; text: string; provider?: string; endpoint?: string; costUsd?: number; ms?: number }

export interface SkyRequest { constellation: Constellation; seed: number; previousIds: string[]; /** Listen to Earth through Monid first. */ listen?: boolean; /** Development only: ask the server for a deliberately bad response. */ inject?: string }
export interface SkyMeta { provider: string; model: string; ms: number }
export interface LiveStatus { available: boolean; provider: string; model: string; reason: string; /** Monid is configured, so the star can listen to Earth. */ monid?: boolean }

export async function fetchStatus(): Promise<LiveStatus> {
  try {
    const res = await fetch('/api/status');
    if (!res.ok) throw new Error(String(res.status));
    return (await res.json()) as LiveStatus;
  } catch {
    return { available: false, provider: 'none', model: '', reason: 'The generation server is not reachable.' };
  }
}

export async function streamSky(req: SkyRequest, signal: AbortSignal, onText: (full: string) => void, on: { trail?: (step: TrailStep) => void; heard?: (items: HeardItem[]) => void } = {}): Promise<{ text: string; meta: SkyMeta }> {
  const started = performance.now();
  const res = await fetch('/api/generate', {
    method: 'POST', signal,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(req),
  });
  if (!res.ok || !res.body) {
    let reason = `The server answered ${res.status}.`;
    try { reason = ((await res.json()) as { error?: string }).error ?? reason; } catch { /* keep the status text */ }
    throw new Error(reason);
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '', text = '';
  const meta: SkyMeta = { provider: '', model: '', ms: 0 };
  let finished = false;
  while (!finished) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let cut: number;
    while ((cut = buffer.indexOf('\n\n')) >= 0) {
      const block = buffer.slice(0, cut);
      buffer = buffer.slice(cut + 2);
      let event = 'message', data = '';
      for (const line of block.split('\n')) {
        if (line.startsWith('event:')) event = line.slice(6).trim();
        else if (line.startsWith('data:')) data += line.slice(5).trim();
      }
      if (!data) continue;
      const payload = JSON.parse(data) as { text?: string; provider?: string; model?: string; error?: string; items?: HeardItem[] } & Partial<TrailStep>;
      if (event === 'meta') { meta.provider = payload.provider ?? ''; meta.model = payload.model ?? ''; }
      else if (event === 'delta') { text += payload.text ?? ''; onText(text); }
      else if (event === 'trail') on.trail?.(payload as TrailStep);
      else if (event === 'heard') on.heard?.(payload.items ?? []);
      else if (event === 'error') throw new Error(payload.error ?? 'The model request failed.');
      else if (event === 'done') finished = true;
    }
  }
  if (!finished) throw new Error('The response ended before the program was complete.');
  meta.ms = Math.round(performance.now() - started);
  return { text, meta };
}
