# ECLIPSE

**Cover a word with one hand to rewrite a law of physics, then catch a falling astronaut with the other.**

A browser game by Aswin Vinod for [Burn The Chat](https://www.burnthechat.com/), Wildcard track. Built with [OpenUI](https://www.openui.com/).

A tiny astronaut falls through a star-filled palm. The sky says **YOUR HAND IS NOT SOLID.** Cover **NOT** and the same palm, in the same place, catches them.

Every law in the game is an OpenUI Lang program. The official OpenUI parser reads it, the official OpenUI renderer draws the sentence, and the simulation takes its physics from the same component tree. There is no chat box and nothing to type.

Everything runs in the browser on your machine. A camera is optional, and no key is needed to play.

## Run it

Needs Node 22.18 or newer (the server is TypeScript that Node runs directly). Built and tested on Node 26.15, macOS, Chromium.

```bash
npm install
```

```bash
npm run dev
```

Open http://localhost:5173 and choose **Use pointer** (no camera) or **Play with hands**.

```bash
npm test
```

```bash
npm run build
```

```bash
npm run start
```

`npm run start` serves the production build at http://localhost:4173. Camera access needs `localhost` or HTTPS.

`npm install` leaves one install script unapproved: `@openuidev/lang-core` runs a telemetry ping on install. It is not needed and this project does not approve it.

## Live generation ("Another sky")

After a rescue the player can pick a constellation and a model writes a new law. This needs a model credential on the server. Without one the game says so and plays labelled replays instead.

1. Copy `.env.example` to `.env.local`.
2. Set `ANTHROPIC_API_KEY`.
3. Restart the server. The picker now shows a green **Live** badge with the provider and model.

Check it from the terminal before you record:

```bash
npm run sky -- bell
```

That prints the raw model output, the time to first token, and whether the program passed the gate.

| Variable | Purpose | Default |
|---|---|---|
| `ANTHROPIC_API_KEY` | Claude API key, server side only | none |
| `ECLIPSE_PROVIDER` | `anthropic`, `claude-cli` or `none` | Claude API when a key is present |
| `ECLIPSE_MODEL` | Model id | `claude-opus-5-5` |
| `ECLIPSE_RATE_PER_MINUTE` | Requests per address per minute | `12` |
| `ECLIPSE_DAILY_LIMIT` | Requests per day for the whole server | `600` |
| `PORT` | Port for `npm run start` | `4173` |

`ECLIPSE_PROVIDER=claude-cli` asks the Claude Code CLI on the same machine, with every tool and project setting switched off. It is for local development on a machine where `claude` is signed in; it is not for a public server.

The Claude API request enables server-side refusal fallbacks (`fallbacks: "default"`). If the API rejects that parameter, the server asks once more without it.

## How to play

| | Hands | Pointer and keyboard |
|---|---|---|
| Change a law | Cover the gold words with a hand. The law lasts while they are covered. A hand covers one word at a time. | Click the gold words, or press Space (first word) or 1 and 2. Click again to restore them. |
| Catch | Hold the other palm under the astronaut. Whenever the astronaut is waiting for a palm, a faint hand shows where it should go. | Move the pointer, or use the arrow keys. The palm stays where you left it while you reach for a word. |
| One hand only | Press **L** or the lock button, then hold a word for about a second to lock it. Return for a third of a second to unlock. | |
| Buttons | Hold a fingertip on a button for about a second. | Click, or Tab and Enter. |

**R** restarts the chamber. **M** toggles all sound, **B** only the background music. **I** opens the OpenUI inspector. The bar in the corner also has camera off, reduced motion and mirror the board.

Eight chambers and an ending. The first time each chamber opens, its OpenUI Lang program streams into the OpenUI Renderer and the law is built from it on screen, with the source beside it; the world waits until the whole program is in.

| | Law | Covering the gold words |
|---|---|---|
| I. The catch | YOUR HAND IS **NOT** SOLID. | The ghost palm becomes a platform. |
| II. The bell | YOUR PALM IS **NEVER** BOUNCY. | The palm becomes a trampoline. |
| III. The tide | EVERYTHING **EXCEPT YOU** FLOATS. | The astronaut rises with the debris. |
| IV. The clock | THE BRIDGE MOVES **ONLY IN DARKNESS**. | The bridge sweeps the gap; uncover to stop it level. |
| V. The threshold | THE GATE OPENS **ONLY FOR STARS**. | The gate admits the astronaut. |
| VI. The relay | THIS HAND IS **NO LONGER** GROUND. THE GATE PARTS **ONLY FOR LIGHT**. | Two laws. Cover the first to board and carry; then move that hand to the second to open the gate. |
| VII. The ascent | YOUR PALM IS **NOT YET** STONE. EVERYTHING **SAVE YOU** RISES. | Board on a solid palm, then hand over to the second law and float up to the bell. |
| VIII. The leap | YOUR OPEN HAND IS **NEVER** A FLOOR. EVERYTHING **BUT YOU** DRIFTS UPWARD. | As VII, then let go of the second word over the shelf, at the right moment. |
| The ending | **NOTHING** CAN ESCAPE THIS WORLD. | A luminous YOU takes its place. |

## Where OpenUI sits

```
OpenUI Lang program ──► official parser ──► validation gate ──► SceneSpec ──► fixed-step engine
        │                                      (schema, grammar,                    ▲
        │                                       combination,                        │ covered[wordId]
        ▼                                       reference solve)                    │
official <Renderer> ──► Sky / Law / EclipseWord / Goal in the DOM ──► word hitbox ──┘
```

- [src/openui/schema.ts](src/openui/schema.ts) defines the four components once. The browser builds a rendering library from it with `@openuidev/react-lang`; the server builds a schema-only library with `@openuidev/lang-core` and generates the model's system prompt from it.
- [src/openui/validate.ts](src/openui/validate.ts) is the gate. A program reaches the world only if it parses, has no unresolved or cyclic references, uses a known effect, reads as a sentence that matches that effect ([grammar.ts](src/openui/grammar.ts)), uses an allowed layout and goal, and is solved by a scripted reference player with the law and not solved without it.
- [src/openui/library.tsx](src/openui/library.tsx) holds the React views. `EclipseWord` registers its own element as the hitbox and mirrors its covered state into the OpenUI renderer's state, keyed by its id.
- [src/openui/fixtures.ts](src/openui/fixtures.ts) holds the eight chambers and the ending as OpenUI Lang. They go through the same gate as a model response. Chambers VI to VIII have two laws in one `Sky`; only authored chambers may, and the gate also proves that each of the two laws is needed on its own ([layouts.ts](src/game/layouts.ts) `COMPOUNDS`). A model is still held to one law.
- On a chamber's first visit the game feeds its program to the `<Renderer>` a few characters at a time with `isStreaming`, so the law is assembled by OpenUI's streaming parser in front of the player, as a live sky is in the picker.
- The first chamber, in full:

```text
root = Sky("arch_left", [catchLaw], exit)
catchLaw = Law("catch", "YOUR HAND IS ", negation, " SOLID.", "solid_palm")
negation = EclipseWord("negation", "NOT", "")
exit = Goal("reach_arch", "west_ledge")
```

Covering a word flips one Boolean keyed by the word's id. The rendered phrase and the physical rule both read that Boolean. Moving a hand never touches the network.

## The rest of the code

| Path | What it is |
|---|---|
| [src/game/engine.ts](src/game/engine.ts) | Deterministic 60 Hz simulation. Swept test of the astronaut's feet against the moving palm contour, carry with a speed clamp, bounce, float, bridge, gate, ending. |
| [src/game/effects.ts](src/game/effects.ts) | The one typed registry of effects and physical constants. |
| [src/game/layouts.ts](src/game/layouts.ts) | Authored layouts, anchors and the combinations a generated sky may use. |
| [src/game/bots.ts](src/game/bots.ts) | Scripted reference players. They prove solvability and drive the unattended checks. |
| [src/game/cover.ts](src/game/cover.ts) | Which words are covered: dwell, grace, deliberate release, one-hand lock. |
| [src/input/camera.ts](src/input/camera.ts) | MediaPipe Hand Landmarker, mirrored once, mapped with the stage's crop, smoothed, identity kept by predicted motion. |
| [src/input/handGeometry.ts](src/input/handGeometry.ts) | One hand shape used for drawing, for covering and for the landing surface. |
| [src/render/](src/render) | Two canvases: sky and set pieces under the law text, hands and astronaut above it. |
| [src/audio/audio.ts](src/audio/audio.ts) | Synthesised sound. No audio files. |
| [src/app/game.ts](src/app/game.ts) | Loop, input routing, scene changes, "Another sky". |
| [src/audio/music.ts](src/audio/music.ts) | Background music generated while you play: pad chords, bass and a sparse melody, one key and mode per kind of place, opening up while a law is rewritten. No audio files. |
| [src/app/coach.ts](src/app/coach.ts) | When to show a player where a hand should go, and in which words. The place itself comes from the engine. |
| [src/app/announce.ts](src/app/announce.ts) | Short lines for a screen-reader log: what the canvases show, taken from the same events as the sound. |
| [server/](server) | `/api/status` and `/api/generate`, the providers, the security policy and the production server. |

## Privacy and the camera

- The camera is requested only after **Play with hands**, video only, never audio.
- The video element is never attached to the page and no frame is ever drawn. The game draws two synthetic hands from 21 landmarks each.
- Landmarks never leave the device. The only thing the browser sends is a constellation name, a seed and a list of ids, and only when the player asks for another sky.
- The page carries a Content-Security-Policy that allows connections to its own origin only ([server/csp.ts](server/csp.ts)). This matters: the hand-tracking library ships a usage logger that posts to a Google endpoint about once a minute, and OpenUI's core ships a telemetry client. The policy blocks both. The blocked attempt appears as an error in the browser console; that is the policy working.
- The hand-tracking runtime and model are served from this origin ([scripts/fetch-assets.mjs](scripts/fetch-assets.mjs) copies the runtime from `node_modules` and downloads the model from Google's model bucket once; the model is committed).
- **Camera off** stops the device track, closes the tracker and continues with the pointer.

## Tools for testing and filming

| URL | Effect |
|---|---|
| `?mode=pointer` | Skip the title and play with the pointer. |
| `?scene=catch` (`bell`, `tide`, `clock`, `threshold`, `relay`, `ascent`, `leap`, `ending`) | Start at that chamber. |
| `?inspect` | Open the inspector. |
| `?mute`, `?nomusic`, `?flip` | Start muted; start without background music; start with the board mirrored. |
| `?auto` | The reference player plays through the pointer path. |
| `?sim`, `?sim=one` | The reference player plays through the hand-tracking path with synthetic hands (two hands, or one hand with locking). No camera. |
| `?noise=12` | With `?sim`: jitter and dropped frames, run through the real identity and smoothing code. |
| `?hand=2` | With `?sim`: the size of the synthetic hands. A real hand at laptop distance is about 2. |
| `?inject=truncated` (`unsupported`, `unreachable`, `mismatch`, `prose`, `delayed`) | Ask the server for a deliberately bad response. Off in production unless `ECLIPSE_ALLOW_INJECT=1`. Shown with a **Test** label, never as Live. |

The inspector shows the accepted OpenUI source, the parsed tree with each id matched to its measured target, the active target, the rules that are on, the OpenUI renderer state and the frame number. Its text box takes an edited program through the full gate; **Apply** loads it or lists why it was rejected.

The canvases are capped at about 2240 pixels wide (the law text is DOM and stays sharp). If the game cannot hold about 40 frames a second for a few seconds it steps down once to 1600 pixels and then once more by dropping the soft glows.

`window.__eclipse.advance(seconds)` steps the game without waiting for animation frames. The unattended checks use it because a background tab only gets about one frame a second.

## Deploying

Any host that runs Node works: build, then `npm run start` behind HTTPS, with `ANTHROPIC_API_KEY` set in the host's secret store. A static host can serve `dist/` for everything except live generation; the game then offers replays and says why.


## Third-party pieces

See [THIRD_PARTY.md](THIRD_PARTY.md). No licence has been chosen for this repository yet.
