// OpenUI's development build mounts an inspect widget that loads from a CDN.
// The game is self-contained (see server/csp.ts) and has its own inspector, so
// tell the OpenUI runtime the widget is already handled.
globalThis[Symbol.for('openui.devtools.autoMount')] = true;
