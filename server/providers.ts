// Model providers for "Another sky". Keys stay on the server; the browser only
// ever receives streamed text.
//
//   anthropic   the Claude API through the official SDK (needs ANTHROPIC_API_KEY
//               or another credential the SDK resolves)
//   claude-cli  the locally installed Claude Code CLI in print mode, for
//               development on a machine that is signed in but has no API key
//   none        no live model; the game offers labelled replays instead
import { spawn } from 'node:child_process';
import Anthropic from '@anthropic-ai/sdk';

export interface StreamArgs { system: string; user: string; signal: AbortSignal; onText: (delta: string) => void }
export interface Provider { id: string; model: string; stream(args: StreamArgs): Promise<void> }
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

const hasAnthropicCredential = (): boolean => !!(env('ANTHROPIC_API_KEY') || env('ANTHROPIC_AUTH_TOKEN'));

/** Chosen by ECLIPSE_PROVIDER, or automatically: the Claude API when a credential is present. */
export function pickProvider(): Provider | null {
  const want = env('ECLIPSE_PROVIDER').toLowerCase();
  if (want === 'none') return null;
  if (want === 'claude-cli') return cliProvider();
  if (want === 'anthropic') return anthropicProvider();
  return hasAnthropicCredential() ? anthropicProvider() : null;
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
