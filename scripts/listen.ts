// Listens to Earth once, live, from the terminal, as the game does: the model (the
// star) chooses where to listen, Monid listens (discover, inspect, run), and the
// trail and what was heard are printed. Needs MONID_API_KEY in .env.local; with no
// model that can call tools, the server chooses Reddit itself.
//
//   npm run listen            (or: npm run listen -- 2   for another seed)
import '../server/env.ts';
import { monidFromEnv } from '../server/monid.ts';
import { agentListen } from '../server/listener.ts';
import { pickProvider } from '../server/providers.ts';

const client = monidFromEnv();
if (!client) { console.error('Set MONID_API_KEY in .env.local first.'); process.exit(1); }
const seed = Number(process.argv[2] ?? Date.now()) % 1_000_000_000;
const provider = pickProvider();
console.log(`chooser  ${provider?.toolTurn ? `${provider.id} · ${provider.model}` : 'the server (no model with tool calls)'}`);
try {
  const { heard, chosenBy } = await agentListen(provider, client, {
    seed,
    onStep: (s) => console.log(`${s.kind.padEnd(8)} ${s.text}${s.costUsd != null ? `  ($${s.costUsd.toFixed(5)})` : ''}${s.ms != null ? `  ${(s.ms / 1000).toFixed(1)} s` : ''}`),
  });
  console.log(`chosen by ${chosenBy}; ${heard.length} heard`);
  for (const h of heard) console.log(`  heard: "${h.title}"  (${h.where}, via Monid ${h.provider}${h.endpoint})`);
} catch (err) {
  console.error(`Listening failed: ${(err as Error).message}`);
  process.exit(1);
}
