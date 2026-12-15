// One policy for the whole game: the page may only talk to its own origin.
// This is what makes "tracking stays on this device" enforceable. The hand
// tracking library ships a usage logger and OpenUI's core ships a telemetry
// client; under this policy neither can reach its endpoint.
export function contentSecurityPolicy(dev: boolean): string {
  return [
    "default-src 'self'",
    // WebAssembly for hand tracking. Vite's dev client needs inline scripts; the production build does not.
    `script-src 'self' 'wasm-unsafe-eval'${dev ? " 'unsafe-inline'" : ''}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self'",
    "media-src 'self' blob: mediastream:",
    "worker-src 'self' blob:",
    `connect-src 'self'${dev ? ' ws: wss:' : ''}`,
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'none'",
  ].join('; ');
}
