// Asks the configured provider for one sky and runs it through the full gate.
//   ECLIPSE_PROVIDER=claude-cli node scripts/try-sky.ts bell 42
import '../server/env.ts';
import { SYSTEM_PROMPT, buildUserMessage, parseSkyRequest } from '../server/prompt.ts';
import { pickProvider, providerStatus } from '../server/providers.ts';
import { validateProgram } from '../src/openui/validate.ts';

const [constellation = 'bell', seedArg] = process.argv.slice(2);
const provider = pickProvider();
if (!provider) { console.error(providerStatus().reason); process.exit(2); }
const req = parseSkyRequest({ constellation, seed: Number(seedArg ?? Math.floor(Math.random() * 1e9)), previousIds: ['catch', 'negation', 'bell', 'never'] });
const started = Date.now();
let first = 0, text = '';
await provider.stream({
  system: SYSTEM_PROMPT, user: buildUserMessage(req), signal: new AbortController().signal,
  onText: (d) => { if (!first) first = Date.now() - started; text += d; },
});
const result = validateProgram(text, { previousIds: req.previousIds });
console.log(JSON.stringify({
  provider: provider.id, model: provider.model, constellation: req.constellation, seed: req.seed,
  firstTokenMs: first, totalMs: Date.now() - started, accepted: result.ok,
  ...(result.ok ? { sceneId: result.sceneId, scene: result.scene } : { stage: result.stage, errors: result.errors }),
}, null, 1));
console.log('--- raw model output ---\n' + text);
