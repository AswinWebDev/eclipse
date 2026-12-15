// Local hand tracking. The camera feeds a video element that is never attached
// to the page and never drawn anywhere; the only thing that leaves this module
// is 21 smoothed landmarks per hand, in world units. Nothing is sent, stored or
// logged, and no microphone is requested.
import type { HandLandmarker } from '@mediapipe/tasks-vision';
import { H, W, type Pt } from '../game/types.ts';
import { palmCenter, type Landmarks } from './handGeometry.ts';

export interface TrackedHand { id: number; lm: Landmarks; lastSeen: number; coasting: boolean; /** Palm velocity per update, used to tell crossing hands apart. */ vx: number; vy: number }
export type CameraState = 'off' | 'starting' | 'on' | 'denied' | 'unavailable' | 'error';

/** How far outside the camera's centre a hand must reach to touch the stage edge. */
const REACH_GAIN = 1.18;
/** Keep a hand alive this long after the tracker loses it, so a dropped frame never drops the astronaut. */
const COAST_MS = 380;

/**
 * Maps a normalised camera landmark to world units. Mirrors x exactly once and
 * applies the same crop-to-fill transform the 16:9 stage uses.
 */
export function mapLandmark(nx: number, ny: number, videoW: number, videoH: number): Pt {
  const scale = Math.max(W / videoW, H / videoH);
  const x = (1 - nx) * videoW * scale - (videoW * scale - W) / 2;
  const y = ny * videoH * scale - (videoH * scale - H) / 2;
  return { x: (x - W / 2) * REACH_GAIN + W / 2, y: (y - H / 2) * REACH_GAIN + H / 2 };
}

/** Matches new detections to where each known hand was heading, so ids do not swap when hands cross. */
export class HandRegistry {
  hands: TrackedHand[] = [];
  private nextId = 1;

  update(detections: Landmarks[], now: number): TrackedHand[] {
    const free = new Set(this.hands.map((_, i) => i));
    const pairs: { d: number; det: number; hand: number }[] = [];
    detections.forEach((lm, det) => {
      const c = palmCenter(lm);
      this.hands.forEach((h, hand) => {
        const hc = palmCenter(h.lm);
        pairs.push({ d: Math.hypot(c.x - (hc.x + h.vx), c.y - (hc.y + h.vy)), det, hand });
      });
    });
    pairs.sort((a, b) => a.d - b.d);
    const usedDet = new Set<number>();
    for (const p of pairs) {
      if (usedDet.has(p.det) || !free.has(p.hand) || p.d > 520) continue;
      usedDet.add(p.det);
      free.delete(p.hand);
      const h = this.hands[p.hand];
      const was = palmCenter(h.lm), now2 = palmCenter(detections[p.det]);
      const step = Math.hypot(now2.x - was.x, now2.y - was.y);
      h.vx = h.vx * 0.4 + (now2.x - was.x) * 0.6;
      h.vy = h.vy * 0.4 + (now2.y - was.y) * 0.6;
      // Light adaptive smoothing: steady hands are filtered more than fast ones.
      const alpha = Math.min(0.9, 0.35 + step / 120);
      h.lm = h.lm.map((q, i) => ({ x: q.x + (detections[p.det][i].x - q.x) * alpha, y: q.y + (detections[p.det][i].y - q.y) * alpha }));
      h.lastSeen = now;
      h.coasting = false;
    }
    detections.forEach((lm, det) => {
      if (!usedDet.has(det)) this.hands.push({ id: this.nextId++, lm: lm.map((q) => ({ ...q })), lastSeen: now, coasting: false, vx: 0, vy: 0 });
    });
    this.hands = this.hands.filter((h) => {
      if (h.lastSeen === now) return true;
      h.coasting = true;
      h.vx *= 0.5; h.vy *= 0.5;
      return now - h.lastSeen < COAST_MS;
    });
    if (this.hands.length > 2) this.hands = this.hands.sort((a, b) => b.lastSeen - a.lastSeen).slice(0, 2);
    return this.hands;
  }

  clear(): void { this.hands = []; }
}

export class CameraHands {
  state: CameraState = 'off';
  message = '';
  registry = new HandRegistry();
  /** Milliseconds since any hand was actually detected (not coasting). */
  lastDetection = 0;
  /** Measured inference rate. */
  fps = 0;
  private video: HTMLVideoElement | null = null;
  private stream: MediaStream | null = null;
  private landmarker: HandLandmarker | null = null;
  private raf = 0;
  private lastVideoTime = -1;
  private frames = 0;
  private fpsT = 0;
  private parity = false;
  /** Smoothed cost of one inference, in milliseconds. */
  inferMs = 0;
  private onState: () => void;

  constructor(onState: () => void) { this.onState = onState; }

  private set(state: CameraState, message = ''): void {
    this.state = state;
    this.message = message;
    this.onState();
  }

  async start(): Promise<boolean> {
    if (this.state === 'on' || this.state === 'starting') return true;
    this.set('starting');
    if (!navigator.mediaDevices?.getUserMedia) { this.set('unavailable', 'This browser cannot open a camera here.'); return false; }
    try {
      // Video only. No audio is ever requested.
      this.stream = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 640 }, height: { ideal: 480 }, facingMode: 'user' }, audio: false });
    } catch (err) {
      const name = (err as DOMException)?.name ?? '';
      if (name === 'NotAllowedError' || name === 'SecurityError') this.set('denied', 'Camera permission was not granted.');
      else if (name === 'NotFoundError' || name === 'OverconstrainedError') this.set('unavailable', 'No camera was found.');
      else this.set('error', 'The camera could not be started.');
      return false;
    }
    try {
      const vision = await import('@mediapipe/tasks-vision');
      const files = await vision.FilesetResolver.forVisionTasks('/mediapipe/wasm');
      const make = (delegate: 'GPU' | 'CPU'): Promise<HandLandmarker> =>
        vision.HandLandmarker.createFromOptions(files, {
          baseOptions: { modelAssetPath: '/models/hand_landmarker.task', delegate },
          runningMode: 'VIDEO', numHands: 2,
          minHandDetectionConfidence: 0.5, minHandPresenceConfidence: 0.5, minTrackingConfidence: 0.5,
        });
      try { this.landmarker = await make('GPU'); } catch { this.landmarker = await make('CPU'); }
      // A private, detached element: it is never added to the document.
      const video = document.createElement('video');
      video.muted = true;
      video.playsInline = true;
      video.srcObject = this.stream;
      await video.play();
      this.video = video;
    } catch {
      this.stop();
      this.set('error', 'Hand tracking could not be loaded.');
      return false;
    }
    this.lastDetection = performance.now();
    this.set('on');
    this.loop();
    return true;
  }

  private loop = (): void => {
    if (this.state !== 'on') return;
    this.raf = requestAnimationFrame(this.loop);
    const video = this.video, lmk = this.landmarker;
    if (!video || !lmk || video.readyState < 2) return;
    // Only run inference on a new frame; stale frames are skipped, never queued.
    if (video.currentTime === this.lastVideoTime) return;
    // When inference is slow (no GPU), run it on every other frame so the game keeps its frame rate.
    this.parity = !this.parity;
    if (this.inferMs > 24 && this.parity) return;
    this.lastVideoTime = video.currentTime;
    const now = performance.now();
    let detections: Landmarks[] = [];
    try {
      const res = lmk.detectForVideo(video, now);
      detections = (res.landmarks ?? []).map((hand) => hand.map((p) => mapLandmark(p.x, p.y, video.videoWidth, video.videoHeight)));
    } catch { /* a failed frame is simply a frame with no hands */ }
    this.inferMs += (performance.now() - now - this.inferMs) * 0.1;
    if (detections.length) this.lastDetection = now;
    this.registry.update(detections, now);
    this.frames++;
    if (now - this.fpsT > 1000) { this.fps = Math.round((this.frames * 1000) / (now - this.fpsT)); this.frames = 0; this.fpsT = now; }
  };

  hands(): TrackedHand[] {
    // Age out hands even if the camera stalls.
    const now = performance.now();
    this.registry.hands = this.registry.hands.filter((h) => now - h.lastSeen < COAST_MS);
    return this.registry.hands;
  }

  /** Releases the camera. Safe to call at any time, including on page exit. */
  stop(): void {
    cancelAnimationFrame(this.raf);
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    if (this.video) { this.video.pause(); this.video.srcObject = null; this.video = null; }
    try { this.landmarker?.close(); } catch { /* already closed */ }
    this.landmarker = null;
    this.registry.clear();
    if (this.state !== 'off') this.set('off');
  }
}
