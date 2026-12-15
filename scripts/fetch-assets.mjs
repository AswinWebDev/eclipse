// Copies the MediaPipe WASM runtime out of node_modules and downloads the hand
// landmark model from Google's official model bucket, so tracking runs from
// this origin with no third-party request at play time.
import { cp, mkdir, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const MODEL_URL = 'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';
const modelPath = join(root, 'public/models/hand_landmarker.task');

await mkdir(join(root, 'public/mediapipe'), { recursive: true });
await cp(join(root, 'node_modules/@mediapipe/tasks-vision/wasm'), join(root, 'public/mediapipe/wasm'), { recursive: true });
console.log('copied MediaPipe WASM runtime to public/mediapipe/wasm');

const exists = await stat(modelPath).then((s) => s.size > 1_000_000, () => false);
if (exists && !process.argv.includes('--force')) {
  console.log('hand_landmarker.task already present');
} else {
  await mkdir(dirname(modelPath), { recursive: true });
  const res = await fetch(MODEL_URL);
  if (!res.ok) throw new Error(`model download failed: ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  await writeFile(modelPath, buf);
  console.log(`downloaded hand_landmarker.task (${(buf.length / 1e6).toFixed(1)} MB)`);
}
