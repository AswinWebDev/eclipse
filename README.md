# ECLIPSE

**Cover a word with one hand to rewrite a law of physics, then catch a falling astronaut with the other.**

A browser game by Ash for [Burn The Chat](https://www.burnthechat.com/): Wildcard track, entered for Best Use of Monid. Built with [OpenUI](https://www.openui.com/), listening through [Monid](https://monid.ai).

[![Watch the ECLIPSE trailer](https://img.youtube.com/vi/6Z54G39dDrs/maxresdefault.jpg)](https://youtu.be/6Z54G39dDrs)

**[Watch the trailer (1:41)](https://youtu.be/6Z54G39dDrs)**

A tiny astronaut falls through a star-filled palm. The sky says **YOUR HAND IS NOT SOLID.** Cover **NOT** and the same palm, in the same place, catches her.

Her name is Pip. She is a courier who followed a signal for four hundred days, into an eclipse where a lonely star writes the laws of physics across the sky. It opens with a short cinematic, and Pip talks as you play (voiced, always subtitled): she teaches the first rule herself, cheers, complains, and slowly works out who has been calling.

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

After a rescue the player can pick one of eight constellations (Hand, Bell, Tide, Clock, Gate, Road, Drum, and **Earth**, below) and a model writes a new law as an OpenUI Lang program. It streams into the picker, raw and rendered side by side, goes through the same gate as every chamber, and becomes the next world. **Road** and **Drum** ask the model for the two gestures beyond covering: a numbered-path law the player rewrites by holding up fingers, and a sound law played by striking drums; the model chooses the wording, the starting numeral and the board, and the gate proves the sky needs the gesture. This needs a model key on the server. Without one the game says so and plays labelled replays: eight programs recorded from a real model, unedited (Earth's with its Monid trail) (see `REPLAYS` in [fixtures.ts](src/openui/fixtures.ts)).

1. Copy `.env.example` to `.env.local`.
2. Set `VENICE_API_KEY` (or `ANTHROPIC_API_KEY`, or any OpenAI-compatible service; see the table).
3. Restart the server. The picker now shows a green **Live** badge with the provider and model.

Check it from the terminal before you record:

```bash
npm run sky -- bell
```

That prints the raw model output, the time to first token, and whether the program passed the gate.

| Variable | Purpose | Default |
|---|---|---|
| `VENICE_API_KEY` | [Venice AI](https://venice.ai) key, server side only | none |
| `ANTHROPIC_API_KEY` | Claude API key, server side only | none |
| `ECLIPSE_BASE_URL`, `ECLIPSE_API_KEY` | Any other OpenAI-compatible chat API, such as Nebius Token Factory (also set `ECLIPSE_MODEL`) | none |
| `ECLIPSE_PROVIDER` | `venice`, `anthropic`, `openai-compatible`, `claude-cli` or `none` | the first key found: Claude API, then Venice, then the other |
| `ECLIPSE_MODEL` | Model id | `z-ai-glm-5-3-flash` on Venice, `claude-opus-5-5` on the Claude API |
| `ECLIPSE_RATE_PER_MINUTE` | Requests per address per minute | `12` |
| `ECLIPSE_DAILY_LIMIT` | Requests per day for the whole server | `600` |
| `PORT` | Port for `npm run start` | `4173` |

`ECLIPSE_PROVIDER=claude-cli` asks the Claude Code CLI on the same machine, with every tool and project setting switched off. It is for local development on a machine where `claude` is signed in; it is not for a public server.

The Claude API request enables server-side refusal fallbacks (`fallbacks: "default"`). If the API rejects that parameter, the server asks once more without it.

### Earth: the star listens through Monid

The star has spent the whole game asking whether anyone is out there. Pick **Earth** and it listens, and it **chooses where**. The model plays the star and is given three tools that hear what people on Earth are saying about the sky right now: this week's top posts in a Reddit sky community (r/space, r/astronomy, r/spaceporn, r/nasa, r/astrophotography; free), today's Google News headlines on a topic it picks (about $0.0001), and YouTube titles on a topic it picks (free, slower). It calls one or two at once, say *Google News "aurora borealis" and r/astronomy*; the server runs each through [Monid](https://monid.ai): **discover** the endpoints for it, pick a known one that costs no more than a cent, **inspect** how to call it, **run** it, and keep only titles fit to show (about the sky, no links, usernames or grim words; a search word alone is not enough, so "aurora" cannot bring back a city or a laptop). If its choices bring back fewer than three titles, the star is told what it heard and may choose once more; it never listens in more than three places. Every step streams to the picker as it happens, the star's choices in gold, Monid's steps with their time and cost ([server/listener.ts](server/listener.ts)). The level writer then gets what was heard, chooses one item and the physics that answers it, and names it in an OpenUI component, `Source(title, where, via)`, the optional fourth argument of `Sky`. The gate accepts a `Source` only if it matches an item really heard, character for character, so a model can never invent one; OpenUI renders it under the law: *Heard on Earth "Something hitting earths atmosphere at 22:55 over Galicia, Spain" · r/astronomy · via Monid*. A provider without tool calls (the Claude API and CLI paths here) still listens: the server then chooses Reddit itself and the trail says so.

Then Pip says it aloud. She says "Someone on Earth is talking about the sky!", then a line with the real title in it, spoken **live through Monid** by ElevenLabs in her own voice (the same voice and model as her recorded lines): *They said, "NASA's Voyager 1 is sending data back to Earth again after a 24-day silence." Somebody on Earth is looking up. Just like us.* The server speaks only a title it heard in a listening run it ran itself, once per run, and serves the clip from its own origin. Her bubble says where the voice came from: *live voice · Monid · ElevenLabs*. A line costs about one cent (Eleven v3 through Monid, $0.08 per 1,000 characters); the server stops at $0.20 a sky and $2 a day (`SPEAK` in [server/voice.ts](server/voice.ts)). With the sound off nothing is spoken or spent, and the line appears as words.

- Set `MONID_API_KEY` in `.env.local` (and restart the server). Without it Earth plays its labelled replay: one real listening run, recorded with its trail and Pip's line as Monid spoke it.
- `npm run listen` listens once from the terminal, the model choosing where, and prints the trail and what was heard. `npm run speak` has Pip's line for the replay spoken through Monid and saves it (about one cent).
- Code: [server/listener.ts](server/listener.ts) (the star choosing where to listen), [server/monid.ts](server/monid.ts) (the Monid client, the three sources and `listenAt`), [server/voice.ts](server/voice.ts) (Pip's live line), [src/story/heard.ts](src/story/heard.ts) (its words), [server/api.ts](server/api.ts) (`trail` and `heard` events, `/api/voice`), [src/openui/validate.ts](src/openui/validate.ts) (the `heard` check), [src/ui/App.tsx](src/ui/App.tsx) (`Trail`). Tests against a local stand-in for Monid: [tests/monid.test.ts](tests/monid.test.ts), [tests/listener.test.ts](tests/listener.test.ts) (a scripted model), [tests/voice.test.ts](tests/voice.test.ts).

### Choosing the Venice model

Measured on 16 December 2026 with the production prompt: each model wrote levels for all five constellations, and every answer went through the full gate (parse, schema, grammar, combination, reference solve). Cost is from the token counts Venice reported and its listed prices.

| Model | Valid | Average time | Average cost per level | Distinct laws in 15 |
|---|---|---|---|---|
| `z-ai-glm-5-3-flash` (default) | 20 of 20 | 2.1 s | $0.0003 | 13 |
| `openai-gpt-6-luna` | 20 of 20 | 3.1 s | $0.0003 | 10 |
| `claude-haiku-5-5` | 20 of 20 | 3.4 s | $0.0006 | 14 |
| `kimi-k3-1-pro` | 20 of 20 | 4.6 s | $0.0052 | 11 |
| `zai-org-glm-5-2` | 5 of 5 | 6.0 s | $0.0046 | |
| `deepseek-v4-1-flash` | 5 of 5 | 4.2 s | $0.0009 | |
| `minimax-m3-1-flash` | 4 of 5 | 2.5 s | $0.0004 | |
| `qwen-4-35b-a3b` | 4 of 5 | 6.7 s | $0.0004 | |

GLM 5.3 Flash is the default because it was the fastest and among the cheapest with every answer valid: a dollar is about three thousand levels. A failed answer never reaches the world; the picker shows why it was rejected and offers to try again.

On 17 December, when Road and Drum were offered to the model, `z-ai-glm-5-3-flash` wrote 9 of 10 valid Road skies (the one rejected used a camelCase id) and 10 of 10 valid Drum skies, about 2.4 to 2.9 s each, with different numerals, wordings and boards.

## How to play

| | Hands | Pointer and keyboard |
|---|---|---|
| Change a law | Cover the gold words with a hand. The law lasts while they are covered. A hand covers one word at a time. | Click the gold words, or press Space (first word) or 1 and 2. Click again to restore them. |
| Strike a drum | Where there are drums, slap one with a flat hand: bring it down fast and stop on the drum. | Click a drum, or press A, S or D (left to right). |
| Show a number | Where a law has a number in it, raise a hand and hold up 1, 2, 3 or 5 fingers. The number above your hand fills as it is read; the law keeps it after you lower your hand. | Click the number, or press 1, 2, 3 or 5. |
| Pinch a star | Where stars fall, close thumb and index finger on one to catch it, carry it, and open your fingers inside a ring to set it there. | Press on a falling star and drag it into a ring, or click it and then click the ring. Keys: F catches the star nearest the hand (or lets go), then A, S or D sets it in a ring (left to right). |
| Catch | Hold the other palm under the astronaut. Whenever the astronaut is waiting for a palm, a faint hand shows where it should go. | Move the pointer, or use the arrow keys. The palm stays where you left it while you reach for a word. |
| One hand only | Press **L** or the lock button, then hold a word for about a second to lock it. Return for a third of a second to unlock. | |
| Buttons | Hold a fingertip on a button for about a second. | Click, or Tab and Enter. |

**R** restarts the chamber. **K** opens the sky map. **M** toggles all sound, **B** only the background music. **I** opens the OpenUI inspector. The bar in the corner also has camera off, reduced motion and mirror the board.

Eleven chambers and an ending. The first time each chamber opens, its OpenUI Lang program streams into the OpenUI Renderer and the law is built from it on screen, with the source beside it; the world waits until the whole program is in.

| | Law | Covering the gold words |
|---|---|---|
| I. The catch | YOUR HAND IS **NOT** SOLID. | The ghost palm becomes a platform. |
| II. The bell | YOUR PALM IS **NEVER** BOUNCY. | The palm becomes a trampoline. |
| III. The tide | EVERYTHING **EXCEPT YOU** FLOATS. | The astronaut rises with the debris. |
| IV. The clock | THE BRIDGE MOVES **ONLY IN DARKNESS**. | The bridge sweeps the gap; uncover to stop it level. |
| V. The threshold | THE GATE OPENS **ONLY FOR STARS**. | The gate admits the astronaut. |
| VI. The crossroads | ONLY PATH **ONE** IS SOLID. | Not covered: Pip is lost and asks the way, and you cannot speak, so you hold up fingers. The number you show is written into the law and that path of stars turns solid. One path dips into starlight and breaks; one ends in a dead-end nook. |
| VII. The drum | SOUND **NEVER** MOVES YOU. | A slapped drum's ring of sound throws Pip up to the next ledge. At the top the star drums a pattern; play it back on the same drums and the curtain of light opens. |
| VIII. The relay | THIS HAND IS **NO LONGER** GROUND. THE GATE PARTS **ONLY FOR LIGHT**. | Two laws. Cover the first to board and carry; then move that hand to the second to open the gate. |
| IX. The ascent | YOUR PALM IS **NOT YET** STONE. EVERYTHING **SAVE YOU** RISES. | Board on a solid palm, then hand over to the second law and float up to the bell. |
| X. The leap | YOUR OPEN HAND IS **NEVER** A FLOOR. EVERYTHING **BUT YOU** DRIFTS UPWARD. | As IX, then let go of the second word over the shelf, at the right moment. |
| XI. The lantern | YOU CAN **NEVER** HOLD A STAR. | In the shadow of the eclipse nothing is lit and stars fall past three dark stepping stones. A pinch now holds a falling star; let go of it in the ring beside a stone and the stone lights and holds, and Pip hops on to it. Without the law, stars slip through your fingers. |
| The ending | **NOTHING** CAN ESCAPE THIS WORLD. | A luminous YOU takes its place. |

### The world

The chambers lie in seven regions on Pip's way into the eclipse: the Palm Reaches, the Tide Gardens, the Clockwork Gate, the Wandering Roads, the Rim, the Umbra (the eclipse's shadow, where the only light is what falls) and the Eclipse itself. Each has its own sky, a line of lore on its chapter heading, and life far in the background (a star whale, jellyfish of light, rising embers, an aurora). Every rescue earns up to three stars: one for the rescue, one for no falls, one for finishing under a generous target time. The **sky map** (**K**, or the map button) shows every chamber by region with its best stars and plays any of them again. Stars are kept in this browser's local storage and nowhere else; the unattended modes (`?auto`, `?sim`) never save any. See [src/game/regions.ts](src/game/regions.ts) and [src/app/progress.ts](src/app/progress.ts).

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
- [src/openui/fixtures.ts](src/openui/fixtures.ts) holds the eleven chambers and the ending as OpenUI Lang. They go through the same gate as a model response. Chambers VIII to X have two laws in one `Sky`; only authored chambers may, and the gate also proves that each of the two laws is needed on its own ([layouts.ts](src/game/layouts.ts) `COMPOUNDS`). A model is still held to one law, and to the combinations it is offered (`COMBOS` in layouts.ts), which include the crossroads' counting law (`follow_sign`) and the drum's law (`sound_lifts`). The lantern's law (`hold_star`) is authored only for now (`SOLOS` in layouts.ts): the gate accepts it from a fixture and refuses it from a model.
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
| [src/input/gestures.ts](src/input/gestures.ts) | Reading gestures from the same 21 landmarks: how many fingers a raised hand holds up (held 0.4 s before it counts), a drum strike (a palm that comes down fast and stops on a drum), and a pinch (thumb tip and index tip together, with hysteresis so it never flickers). |
| [src/input/camera.ts](src/input/camera.ts), [tracking.ts](src/input/tracking.ts) | MediaPipe Hand Landmarker on a 1280×720 picture at up to 60 fps (smaller on a slow machine), mirrored once, mapped to the stage. Each hand is smoothed by a One Euro filter (steady when still, no lag when fast), shown where it is going between camera frames, glides on through a short dropout, and keeps its identity by predicted motion. Hand size and reach adapt to the player's distance from the camera, and the game says when to move closer or back. |
| [src/input/handGeometry.ts](src/input/handGeometry.ts) | One hand shape used for drawing, for covering and for the landing surface. |
| [src/render/](src/render) | Two canvases: sky and set pieces under the law text, hands and astronaut above it. |
| [src/audio/audio.ts](src/audio/audio.ts) | Sound: the recorded effects and Pip's voice from `public/audio`, with a synthesised version of each effect when a file is missing or with `?synth`. |
| [src/app/game.ts](src/app/game.ts) | Loop, input routing, scene changes, "Another sky". |
| [src/story/script.ts](src/story/script.ts), [director.ts](src/story/director.ts), [pace.ts](src/story/pace.ts) | Pip's 59 lines; the pure logic that decides when she says which (once per visit, never over herself, story before chatter); and when each word appears in her bubble: as she says it, from word timings measured on the recordings (`public/audio/voice/timings.json`, made by `npm run audio -- align` with ElevenLabs forced alignment), or at a reading pace with the sound off. |
| [src/render/intro.ts](src/render/intro.ts) | The opening's timeline, shared by the renderer, the game and the tests. |
| [src/audio/music.ts](src/audio/music.ts) | The recorded score (two tracks, crossfaded and looped, opening up while a law is rewritten) and a generated score used with `?synth` or when the files cannot load. |
| [scripts/make-audio.ts](scripts/make-audio.ts) | Makes the music and sound effects in `public/audio` with ElevenLabs (`npm run audio`, needs `ELEVENLABS_API_KEY`). Run once; the files are committed and the key is never sent to the browser. |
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
| `?scene=catch` (`bell`, `tide`, `clock`, `threshold`, `crossroads`, `drum`, `relay`, `ascent`, `leap`, `lantern`, `ending`) | Start at that chamber. |
| `?inspect` | Open the inspector. |
| `?mute`, `?nomusic`, `?flip` | Start muted; start without background music; start with the board mirrored. |
| `?nointro`, `?quiet` | Skip the opening cinematic; turn Pip's lines off. `?scene=` also skips the opening. |
| `?synth` | Use the synthesised sound effects and generated music instead of the recorded files. |
| `?auto` | The reference player plays through the pointer path. |
| `?sim`, `?sim=one` | The reference player plays through the hand-tracking path with synthetic hands (two hands, or one hand with locking). No camera. |
| `?noise=12` | With `?sim`: jitter and dropped frames, run through the real identity, smoothing and prediction code. `&simseed=N` picks another pattern of noise. |
| `?hand=2` | With `?sim`: the size of the synthetic hands. A real hand at laptop distance is about 2. |
| `?film` | With `?sim`: for filming. The test player's hands glide in and reach like hands instead of jumping, and in chamber I the palm lets the astronaut fall through once before the word is covered. |
| `?inject=truncated` (`unsupported`, `unreachable`, `mismatch`, `prose`, `delayed`, `heard`) | Ask the server for a deliberately bad response (`heard`: an offline listening run, with a recorded clip for Pip's line). Off in production unless `ECLIPSE_ALLOW_INJECT=1`. Shown with a **Test** label, never as Live. |

The inspector shows the accepted OpenUI source, the parsed tree with each id matched to its measured target, the active target, the rules that are on, the OpenUI renderer state and the frame number. Its text box takes an edited program through the full gate; **Apply** loads it or lists why it was rejected.

The canvases are capped at about 2240 pixels wide (the law text is DOM and stays sharp). If the game cannot hold about 40 frames a second for a few seconds it steps down once to 1600 pixels and then once more by dropping the soft glows.

`window.__eclipse.advance(seconds)` steps the game without waiting for animation frames. The unattended checks use it because a background tab only gets about one frame a second.

## Deploying

Any host that runs Node works: build, then `npm run start` behind HTTPS, with `ANTHROPIC_API_KEY` set in the host's secret store. A static host can serve `dist/` for everything except live generation; the game then offers replays and says why.


## Licence and third-party pieces

ECLIPSE's own code is under the [MIT licence](LICENSE). Third-party libraries, models, sounds and voice lines keep their own terms: see [THIRD_PARTY.md](THIRD_PARTY.md).
