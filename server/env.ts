// Loads .env.local and .env from the project root, if present, before anything
// reads process.env. Real secrets live only in those untracked files.
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
for (const name of ['.env.local', '.env']) {
  const file = join(root, name);
  if (existsSync(file)) {
    try { process.loadEnvFile(file); } catch { /* an unreadable env file is treated as absent */ }
  }
}
// OpenUI's core package can send usage telemetry from servers; this project opts out.
process.env.OPENUI_TELEMETRY_DISABLED ??= '1';
