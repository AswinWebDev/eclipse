import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { compatibleProvider, pickProvider } from '../server/providers.ts';

// A stand-in for an OpenAI-compatible Chat Completions API. Its behaviour is picked by the model name.
let server: Server;
let base = '';
let lastBody: Record<string, unknown> = {};
let lastAuth = '';

beforeAll(async () => {
  server = createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      lastBody = JSON.parse(raw);
      lastAuth = String(req.headers.authorization ?? '');
      const model = String(lastBody.model);
      if (model === 'status-401') { res.writeHead(401); res.end('{"error":"bad key"}'); return; }
      if (model === 'status-402') { res.writeHead(402); res.end('{"error":"insufficient balance"}'); return; }
      if (model === 'status-404') { res.writeHead(404); res.end('{}'); return; }
      if (model === 'status-429') { res.writeHead(429); res.end('{}'); return; }
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      const ev = (o: unknown): string => `data: ${JSON.stringify(o)}\n\n`;
      const parts = [
        ': keep-alive comment\n\n',
        ev({ choices: [{ delta: { role: 'assistant' } }] }),
        ev({ choices: [{ delta: { content: 'root = Sky(' } }] }),
        ev({ choices: [{ delta: { reasoning_content: 'thinking that must not be shown' } }] }),
        ev({ choices: [{ delta: { content: '"arch_left", [l], g)' }, finish_reason: model === 'cut-off' ? 'length' : 'stop' }] }),
        ev({ choices: [], usage: { prompt_tokens: 1800, completion_tokens: 140, completion_tokens_details: { reasoning_tokens: 60 } } }),
        'data: [DONE]\n\n',
      ];
      // Send it in awkward pieces, splitting lines and even JSON in half.
      const all = parts.join('');
      let i = 0;
      const tick = (): void => {
        if (i >= all.length) { res.end(); return; }
        res.write(all.slice(i, i + 17));
        i += 17;
        setTimeout(tick, 1);
      };
      tick();
    });
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`;
});
afterAll(() => { server.close(); });

const provider = (model: string, venice = true) => compatibleProvider({ id: venice ? 'venice' : 'other', baseUrl: base, key: 'test-key', model, venice });
const run = async (model: string, venice = true) => {
  let text = '';
  const usage = await provider(model, venice).stream({ system: 'S', user: 'U', signal: AbortSignal.timeout(5000), onText: (d) => { text += d; } });
  return { text, usage };
};

describe('OpenAI-compatible provider (Venice, Nebius and others)', () => {
  it('streams the answer text, skips reasoning and comments, and reports token use', async () => {
    const { text, usage } = await run('ok-model');
    expect(text).toBe('root = Sky("arch_left", [l], g)');
    expect(usage).toEqual({ input: 1800, output: 140, reasoning: 60 });
  });

  it('sends the key as a bearer token, the prompt as system and user messages, and a bounded, streamed request', async () => {
    await run('ok-model');
    expect(lastAuth).toBe('Bearer test-key');
    expect(lastBody.messages).toEqual([{ role: 'system', content: 'S' }, { role: 'user', content: 'U' }]);
    expect(lastBody.stream).toBe(true);
    expect(lastBody.max_completion_tokens).toBe(4000);
  });

  it('switches off Venice\'s own system prompt, and sends Venice options only to Venice', async () => {
    await run('ok-model', true);
    expect(lastBody.venice_parameters).toEqual({ include_venice_system_prompt: false, strip_thinking_response: true });
    await run('ok-model', false);
    expect(lastBody.venice_parameters).toBeUndefined();
  });

  it('says so when the model runs out of room', async () => {
    await expect(run('cut-off')).rejects.toThrow(/ran out of room/);
  });

  it('turns HTTP errors into plain sentences', async () => {
    await expect(run('status-401')).rejects.toThrow(/credentials were rejected/);
    await expect(run('status-402')).rejects.toThrow(/out of credit/);
    await expect(run('status-404')).rejects.toThrow(/"status-404" was not found/);
    await expect(run('status-429')).rejects.toThrow(/rate limited/);
  });

  it('says so when the server cannot be reached', async () => {
    const p = compatibleProvider({ id: 'venice', baseUrl: 'http://127.0.0.1:9/api/v1', key: 'k', model: 'm', venice: true });
    await expect(p.stream({ system: 'S', user: 'U', signal: AbortSignal.timeout(5000), onText: () => {} })).rejects.toThrow(/could not reach/);
  });

  it('picks a provider from whichever key is set, and can be told which one', () => {
    const keep = { ...process.env };
    try {
      for (const k of ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'VENICE_API_KEY', 'ECLIPSE_BASE_URL', 'ECLIPSE_API_KEY', 'ECLIPSE_MODEL', 'ECLIPSE_PROVIDER']) delete process.env[k];
      expect(pickProvider()).toBeNull();
      process.env.VENICE_API_KEY = 'v';
      expect(pickProvider()).toMatchObject({ id: 'venice', model: 'z-ai-glm-5-3-flash' });
      process.env.ECLIPSE_MODEL = 'kimi-k3-1-pro';
      expect(pickProvider()?.model).toBe('kimi-k3-1-pro');
      delete process.env.VENICE_API_KEY;
      process.env.ECLIPSE_BASE_URL = 'https://api.tokenfactory.nebius.com/v1/';
      process.env.ECLIPSE_API_KEY = 'n';
      expect(pickProvider()).toMatchObject({ id: 'api.tokenfactory.nebius.com', model: 'kimi-k3-1-pro' });
      process.env.ECLIPSE_PROVIDER = 'none';
      expect(pickProvider()).toBeNull();
    } finally {
      for (const k of Object.keys(process.env)) if (!(k in keep)) delete process.env[k];
      Object.assign(process.env, keep);
    }
  });
});
