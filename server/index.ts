// Production server: serves the built game from dist/ and the two API routes.
// Run with `npm run start` after `npm run build`. Node runs this TypeScript
// directly; there is no separate server build.
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { dirname, extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { handleApi } from './api.ts';
import { contentSecurityPolicy } from './csp.ts';
import { providerStatus } from './providers.ts';

process.env.NODE_ENV ??= 'production';
const root = join(dirname(fileURLToPath(import.meta.url)), '..', 'dist');
const port = Number(process.env.PORT ?? 4173);

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.json': 'application/json', '.wasm': 'application/wasm',
  '.woff2': 'font/woff2', '.woff': 'font/woff', '.png': 'image/png', '.ico': 'image/x-icon', '.task': 'application/octet-stream', '.mp3': 'audio/mpeg',
};

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url ?? '/', 'http://localhost');
    if (url.pathname.startsWith('/api/')) return await handleApi(req, res);
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); return void res.end(); }
    let file = normalize(join(root, decodeURIComponent(url.pathname)));
    if (file !== root && !file.startsWith(root + sep)) { res.writeHead(403); return void res.end(); }
    let info = await stat(file).catch(() => null);
    if (!info || info.isDirectory()) { file = join(root, 'index.html'); info = await stat(file).catch(() => null); }
    if (!info) { res.writeHead(404); return void res.end('Run `npm run build` first.'); }
    const immutable = file.includes(`${sep}assets${sep}`);
    res.writeHead(200, {
      'content-type': TYPES[extname(file)] ?? 'application/octet-stream',
      'content-length': info.size,
      'cache-control': immutable ? 'public, max-age=31536000, immutable' : 'no-cache',
      // The camera is only ever used by this origin, and nothing may embed the game.
      'permissions-policy': 'camera=(self), microphone=()',
      'x-content-type-options': 'nosniff',
      'content-security-policy': contentSecurityPolicy(false),
      'x-frame-options': 'DENY',
      'referrer-policy': 'no-referrer',
    });
    if (req.method === 'HEAD') return void res.end();
    createReadStream(file).pipe(res);
  } catch {
    if (!res.headersSent) res.writeHead(500);
    res.end();
  }
});

server.listen(port, () => {
  const s = providerStatus();
  console.log(`ECLIPSE is listening on http://localhost:${port}`);
  console.log(s.available ? `Another sky: live through ${s.provider} (${s.model})` : `Another sky: replays only. ${s.reason}`);
});
