# Third-party software and assets

ECLIPSE's own code, art and sound were made for this project. The art is drawn in code and the sound is synthesised; there are no image or audio files.

| Piece | Used for | Licence |
|---|---|---|
| [@openuidev/react-lang](https://www.npmjs.com/package/@openuidev/react-lang), [@openuidev/lang-core](https://www.npmjs.com/package/@openuidev/lang-core) | OpenUI Lang parser, prompt generation and React renderer | MIT |
| [@mediapipe/tasks-vision](https://www.npmjs.com/package/@mediapipe/tasks-vision) | Hand Landmarker runtime (WASM), copied to `public/mediapipe/wasm` at install | Apache-2.0 |
| `public/models/hand_landmarker.task` | Hand landmark model (float16, version 1), downloaded from Google's MediaPipe model bucket by `scripts/fetch-assets.mjs` | Apache-2.0 |
| [@anthropic-ai/sdk](https://www.npmjs.com/package/@anthropic-ai/sdk) | Claude API client on the server | Apache-2.0 |
| [React](https://react.dev/), React DOM | Interface shell | MIT |
| [Zod](https://zod.dev/) | Component schemas | MIT |
| [Cinzel](https://fontsource.org/fonts/cinzel) via `@fontsource/cinzel` | Law and title typeface | SIL Open Font License 1.1 |
| [Inter](https://fontsource.org/fonts/inter) via `@fontsource/inter` | Interface typeface | SIL Open Font License 1.1 |
| Vite, TypeScript, Vitest | Build and test tooling | MIT, Apache-2.0, MIT |

Licences were read from each package's own metadata at the pinned versions in `package-lock.json`. Check them again before publishing.
