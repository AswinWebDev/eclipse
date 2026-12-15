import type { Plugin } from 'vite';
import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import { handleApi } from './server/api.ts';
import { contentSecurityPolicy } from './server/csp.ts';

/** Serves /api/* from the same handler the production server uses. */
function eclipseApi(): Plugin {
  return {
    name: 'eclipse-api',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if (!req.url?.startsWith('/api/')) return next();
        handleApi(req, res).catch((err) => {
          if (!res.headersSent) res.writeHead(500, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ error: String(err?.message ?? err) }));
        });
      });
    },
  };
}

/** Adds the same-origin-only policy to the page in development and in the build. */
function eclipseCsp(): Plugin {
  let dev = false;
  return {
    name: 'eclipse-csp',
    configResolved(config) { dev = config.command === 'serve'; },
    transformIndexHtml() {
      return [{ tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: contentSecurityPolicy(dev) }, injectTo: 'head-prepend' }];
    },
  };
}

export default defineConfig({
  plugins: [react(), eclipseApi(), eclipseCsp()],
  server: { port: 5173, strictPort: false },
  build: { target: 'es2022', chunkSizeWarningLimit: 900 },
  test: { environment: 'node', include: ['tests/**/*.test.ts'] },
});
