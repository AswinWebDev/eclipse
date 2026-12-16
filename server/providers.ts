// Model providers for "Another sky". Keys stay on the server; the browser only
// ever receives streamed text.
//
//   anthropic   the Claude API through the official SDK (needs ANTHROPIC_API_KEY
//               or another credential the SDK resolves)
//   claude-cli  the locally installed Claude Code CLI in print mode, for
//               development on a machine that is signed in but has no API key
//   venice      Venice AI's OpenAI-compatible API (needs VENICE_API_KEY)
//   openai-compatible
//               any other OpenAI-compatible chat API, such as Nebius Token
//               Factory (needs ECLIPSE_BASE_URL and ECLIPSE_API_KEY)
//   none        no live model; the game offers labelled replays instead
import { spawn } from 'node:child_process';
import Anthropic from '@anthropic-ai/sdk';

export interface StreamArgs { system: string; user: string; signal: AbortSignal; onText: (delta: string) => void }
/** Tokens used by one request, when the API reports them. */
export interface Usage { input: number; output: number; reasoning?: number }
export interface Provider {
  id: string;
  model: string;
  stream(args: StreamArgs): Promise<Usage | void>;
  /** One turn of a conversation with tools, not streamed. Absent where this code does not offer the model tools. */
  toolTurn?(args: ToolTurnArgs): Promise<ToolTurn>;
}

/** A tool the model may call, as an OpenAI-compatible function. */
export interface ToolSpec { name: string; description: string; parameters: Record<string, unknown> }
/** One call the model made: its id (to answer it), the tool, and its arguments, parsed. */
export interface ToolCall { id: string; name: string; args: Record<string, unknown> }
/** A message of a conversation with tools, in the Chat Completions shape. */
export type ChatMessage =
  | { role: 'system' | 'user'; content: string }
  | { role: 'assistant'; content: string | null; tool_calls?: { id: string; type: 'function'; function: { name: string; arguments: string } }[] }
  | { role: 'tool'; tool_call_id: string; content: string };
export interface ToolTurnArgs { messages: ChatMessage[]; tools: ToolSpec[]; signal?: AbortSignal; /** Higher for more varied choices. */ temperature?: number }
export interface ToolTurn { text: string; calls: ToolCall[]; usage?: Usage }
export interface ProviderStatus { available: boolean; provider: string; model: string; reason: string }

const DEFAULT_MODEL = 'claude-opus-5-5';
const env = (name: string): string => (process.env[name] ?? '').trim();

function anthropicProvider(): Provider {
  const model = env('ECLIPSE_MODEL') || DEFAULT_MODEL;
  // Zero-argument client: resolves ANTHROPIC_API_KEY, ANTHROPIC_AUTH_TOKEN or a signed-in profile.
  const client = new Anthropic();
  return {
    id: 'anthropic',
    model,
    async stream({ system, user, signal, onText }) {
      const base = {
        model,
        max_tokens: 4000,
        // A four-line program from fixed word lists: low effort keeps the wait short.
        output_config: { effort: 'low' as const },
        system: [{ type: 'text' as const, text: system, cache_control: { type: 'ephemeral' as const } }],
        messages: [{ role: 'user' as const, content: user }],
      };
      const run = async (withFallbacks: boolean): Promise<void> => {
        const stream = withFallbacks
          // If a safety classifier declines, let the API route the request to a fallback model.
          ? client.beta.messages.stream({ ...base, betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' }, { signal })
          : client.messages.stream(base, { signal });
        for await (const event of stream) {
          if (event.type === 'content_block_delta' && event.delta.type === 'text_delta') onText(event.delta.text);
        }
        const final = await stream.finalMessage();
        if (final.stop_reason === 'refusal') throw new Error('The model declined this request.');
        if (final.stop_reason === 'max_tokens') throw new Error('The model ran out of room before finishing the program.');
      };
      try {
        let sent = false;
        const inner = onText;
        onText = (t) => { sent = true; inner(t); };
        try {
          await run(true);
        } catch (err) {
          // An account or model without server-side fallbacks rejects the parameter: ask again without it.
          if (err instanceof Anthropic.BadRequestError && !sent && !signal.aborted) await run(false);
          else throw err;
        }
      } catch (err) {
        if (signal.aborted) return;
        if (err instanceof Anthropic.AuthenticationError) throw new Error('The server\'s model credentials were rejected.');
        if (err instanceof Anthropic.PermissionDeniedError) throw new Error('The server\'s model credentials may not use this model.');
        if (err instanceof Anthropic.NotFoundError) throw new Error(`The model "${model}" was not found.`);
        if (err instanceof Anthropic.RateLimitError) throw new Error('The model is rate limited right now. Try again in a moment.');
        if (err instanceof Anthropic.APIConnectionError) throw new Error('The server could not reach the model.');
        if (err instanceof Anthropic.APIError) throw new Error(`The model request failed (${err.status ?? 'no status'}).`);
        throw err;
      }
    },
  };
}

/** Development only: asks the local Claude Code CLI, with every tool and project setting switched off. */
function cliProvider(): Provider {
  const model = env('ECLIPSE_MODEL') || DEFAULT_MODEL;
  const bin = env('ECLIPSE_CLAUDE_BIN') || 'claude';
  return {
    id: 'claude-cli',
    model,
    stream({ system, user, signal, onText }) {
      return new Promise<void>((resolve, reject) => {
        const args = [
          '-p', user,
          '--system-prompt', system,
          '--model', model,
          '--effort', 'low',
          '--tools', '',
          '--strict-mcp-config',
          '--setting-sources', '',
          '--no-session-persistence',
          '--output-format', 'stream-json',
          '--include-partial-messages',
          '--verbose',
        ];
        // The CLI must use its own sign-in, not whatever this process inherited.
        const childEnv = { ...process.env };
        for (const k of Object.keys(childEnv)) if (k.startsWith('CLAUDE_CODE') || k === 'CLAUDECODE') delete childEnv[k];
        const child = spawn(bin, args, { env: childEnv, stdio: ['ignore', 'pipe', 'pipe'] });
        let buffer = '', stderr = '', sawText = false, finalText = '', failed = '';
        const onAbort = (): void => { child.kill('SIGTERM'); };
        signal.addEventListener('abort', onAbort, { once: true });
        child.stdout.setEncoding('utf8');
        child.stdout.on('data', (chunk: string) => {
          buffer += chunk;
          let nl: number;
          while ((nl = buffer.indexOf('\n')) >= 0) {
            const line = buffer.slice(0, nl).trim();
            buffer = buffer.slice(nl + 1);
            if (!line) continue;
            try {
              const msg = JSON.parse(line) as { type?: string; event?: { type?: string; delta?: { type?: string; text?: string } }; result?: string; is_error?: boolean; subtype?: string };
              if (msg.type === 'stream_event' && msg.event?.type === 'content_block_delta' && msg.event.delta?.type === 'text_delta' && msg.event.delta.text) {
                sawText = true;
                onText(msg.event.delta.text);
              } else if (msg.type === 'result') {
                if (msg.is_error) failed = typeof msg.result === 'string' ? msg.result : 'The CLI reported an error.';
                else if (typeof msg.result === 'string') finalText = msg.result;
              }
            } catch { /* not a JSON line */ }
          }
        });
        child.stderr.setEncoding('utf8');
        child.stderr.on('data', (c: string) => { stderr = (stderr + c).slice(-600); });
        child.on('error', () => { signal.removeEventListener('abort', onAbort); reject(new Error('The Claude Code CLI could not be started on this machine.')); });
        child.on('close', (code) => {
          signal.removeEventListener('abort', onAbort);
          if (signal.aborted) return resolve();
          if (failed) return reject(new Error(`The Claude Code CLI failed: ${failed.slice(0, 200)}`));
          if (code !== 0) return reject(new Error(`The Claude Code CLI exited with code ${code}.${stderr ? ' ' + stderr.trim().split('\n').pop() : ''}`));
          if (!sawText && finalText) onText(finalText);
          if (!sawText && !finalText) return reject(new Error('The Claude Code CLI returned no text.'));
          resolve();
        });
      });
    },
  };
}

export const VENICE_BASE_URL = 'https://api.venice.ai/api/v1';
/** Chosen by measurement: see "Choosing the Venice model" in the README. */
export const VENICE_DEFAULT_MODEL = 'z-ai-glm-5-3-flash';

/**
 * Any OpenAI-compatible Chat Completions API, streamed. Venice is the default;
 * another service is used by setting its base URL and key.
 */
export function compatibleProvider(opts: { id: string; baseUrl: string; key: string; model: string; venice: boolean }): Provider {
  const { id, baseUrl, key, model, venice } = opts;
  return {
    id,
    model,
    async stream({ system, user, signal, onText }) {
      const body: Record<string, unknown> = {
        model,
        messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
        stream: true,
        stream_options: { include_usage: true },
        // Visible output plus any reasoning. A program is four short lines.
        max_completion_tokens: 4000,
        reasoning_effort: 'low',
      };
      // Venice adds a system prompt of its own unless told not to, and can strip reasoning from the text.
      if (venice) body.venice_parameters = { include_venice_system_prompt: false, strip_thinking_response: true };
      let res: Response;
      try {
        res = await fetch(`${baseUrl.replace(/\/$/, '')}/chat/completions`, {
          method: 'POST', signal,
          headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json', accept: 'text/event-stream' },
          body: JSON.stringify(body),
        });
      } catch (err) {
        if (signal.aborted) return;
        throw new Error('The server could not reach the model.', { cause: err });
      }
      if (!res.ok) {
        const detail = (await res.text().catch(() => '')).slice(0, 200);
        if (res.status === 401 || res.status === 403) throw new Error('The server\'s model credentials were rejected.');
        if (res.status === 402) throw new Error('The model account is out of credit.');
        if (res.status === 404) throw new Error(`The model "${model}" was not found.`);
        if (res.status === 429) throw new Error('The model is rate limited right now. Try again in a moment.');
        throw new Error(`The model request failed (${res.status})${detail ? ': ' + detail : ''}.`);
      }
      if (!res.body) throw new Error('The model returned no stream.');
      let usage: Usage | undefined;
      let finish = '';
      let buf = '';
      const decoder = new TextDecoder();
      try {
        for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
          buf += decoder.decode(chunk, { stream: true });
          let nl: number;
          while ((nl = buf.indexOf('\n')) >= 0) {
            const line = buf.slice(0, nl).trim();
            buf = buf.slice(nl + 1);
            if (!line.startsWith('data:')) continue;
            const data = line.slice(5).trim();
            if (data === '[DONE]') continue;
            let ev: { choices?: { delta?: { content?: string | null }; finish_reason?: string | null }[]; usage?: { prompt_tokens?: number; completion_tokens?: number; completion_tokens_details?: { reasoning_tokens?: number } } };
            try { ev = JSON.parse(data); } catch { continue; }
            const c = ev.choices?.[0];
            if (c?.delta?.content) onText(c.delta.content);
            if (c?.finish_reason) finish = c.finish_reason;
            if (ev.usage) usage = { input: ev.usage.prompt_tokens ?? 0, output: ev.usage.completion_tokens ?? 0, reasoning: ev.usage.completion_tokens_details?.reasoning_tokens };
          }
        }
      } catch (err) {
        if (signal.aborted) return;
        throw new Error('The connection to the model was lost.', { cause: err });
      }
      if (finish === 'length') throw new Error('The model ran out of room before finishing the program.');
      if (finish === 'content_filter') throw new Error('The model declined this request.');
      return usage;
    },

    async toolTurn({ messages, tools, signal, temperature }) {
      const body: Record<string, unknown> = {
        model,
        messages,
        tools: tools.map((t) => ({ type: 'function', function: t })),
        tool_choice: 'auto',
        ...(temperature != null ? { temperature } : {}),
        // A turn here is a choice or two, not a program.
        max_completion_tokens: 1500,
        reasoning_effort: 'low',
      };
      if (venice) body.venice_parameters = { include_venice_system_prompt: false, strip_thinking_response: true };
      let res: Response;
      try {
        res = await fetch(`${baseUrl.replace(/\/$/, '')}/chat/completions`, {
          method: 'POST', signal,
          headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json', accept: 'application/json' },
          body: JSON.stringify(body),
        });
      } catch (err) {
        throw new Error('The server could not reach the model.', { cause: err });
      }
      if (!res.ok) {
        const detail = (await res.text().catch(() => '')).slice(0, 200);
        if (res.status === 401 || res.status === 403) throw new Error('The server\'s model credentials were rejected.');
        if (res.status === 402) throw new Error('The model account is out of credit.');
        if (res.status === 429) throw new Error('The model is rate limited right now. Try again in a moment.');
        throw new Error(`The model request failed (${res.status})${detail ? ': ' + detail : ''}.`);
      }
      const json = (await res.json()) as { choices?: { message?: { content?: string | null; tool_calls?: { id?: string; function?: { name?: string; arguments?: string } }[] } }[]; usage?: { prompt_tokens?: number; completion_tokens?: number } };
      const msg = json.choices?.[0]?.message;
      const calls: ToolCall[] = [];
      for (const [i, c] of (msg?.tool_calls ?? []).entries()) {
        const name = c.function?.name;
        if (!name) continue;
        let args: Record<string, unknown> = {};
        // A call whose arguments do not parse is still a call: the tool fills in its defaults.
        try { const a = JSON.parse(c.function?.arguments || '{}'); if (a && typeof a === 'object') args = a; } catch { /* keep {} */ }
        calls.push({ id: c.id || `call_${i}`, name, args });
      }
      return { text: typeof msg?.content === 'string' ? msg.content : '', calls, usage: json.usage ? { input: json.usage.prompt_tokens ?? 0, output: json.usage.completion_tokens ?? 0 } : undefined };
    },
  };
}

const hasAnthropicCredential = (): boolean => !!(env('ANTHROPIC_API_KEY') || env('ANTHROPIC_AUTH_TOKEN'));

const venice = (): Provider =>
  compatibleProvider({ id: 'venice', baseUrl: VENICE_BASE_URL, key: env('VENICE_API_KEY'), model: env('ECLIPSE_MODEL') || VENICE_DEFAULT_MODEL, venice: true });
const otherCompatible = (): Provider | null => {
  const baseUrl = env('ECLIPSE_BASE_URL'), key = env('ECLIPSE_API_KEY'), model = env('ECLIPSE_MODEL');
  if (!baseUrl || !key || !model) return null;
  let host = 'openai-compatible';
  try { host = new URL(baseUrl).hostname; } catch { /* keep the generic name */ }
  return compatibleProvider({ id: host, baseUrl, key, model, venice: false });
};

/**
 * Chosen by ECLIPSE_PROVIDER, or automatically by the first credential found:
 * the Claude API, then Venice, then any other OpenAI-compatible API.
 */
export function pickProvider(): Provider | null {
  const want = env('ECLIPSE_PROVIDER').toLowerCase();
  if (want === 'none') return null;
  if (want === 'claude-cli') return cliProvider();
  if (want === 'anthropic') return anthropicProvider();
  if (want === 'venice') return env('VENICE_API_KEY') ? venice() : null;
  if (want === 'openai-compatible') return otherCompatible();
  if (hasAnthropicCredential()) return anthropicProvider();
  if (env('VENICE_API_KEY')) return venice();
  return otherCompatible();
}

export function providerStatus(): ProviderStatus {
  const want = env('ECLIPSE_PROVIDER').toLowerCase();
  const p = pickProvider();
  if (p) return { available: true, provider: p.id, model: p.model, reason: '' };
  return {
    available: false, provider: 'none', model: '',
    reason: want === 'none' ? 'Live generation is switched off on this server.' : 'No model credential is configured on this server.',
  };
}
