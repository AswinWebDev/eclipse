// Listens to Earth once through Monid, live, from the terminal: discover, inspect,
// run, then print the trail and what was heard. Needs MONID_API_KEY in .env.local.
//
//   npm run listen            (or: npm run listen -- 2   to pick another subreddit)
import '../server/env.ts';
import { listenToEarth, monidFromEnv } from '../server/monid.ts';

const client = monidFromEnv();
if (!client) { console.error('Set MONID_API_KEY in .env.local first.'); process.exit(1); }
const seed = Number(process.argv[2] ?? Date.now());
try {
  const { heard } = await listenToEarth(client, {
    seed,
    onStep: (s) => console.log(`${s.kind.padEnd(8)} ${s.text}${s.costUsd != null ? `  ($${s.costUsd.toFixed(5)})` : ''}${s.ms != null ? `  ${(s.ms / 1000).toFixed(1)} s` : ''}`),
  });
  for (const h of heard.slice(0, 5)) console.log(`  heard: "${h.title}"  (${h.where}, via Monid ${h.provider}${h.endpoint})`);
} catch (err) {
  console.error(`Monid: ${(err as Error).message}`);
  process.exit(1);
}
