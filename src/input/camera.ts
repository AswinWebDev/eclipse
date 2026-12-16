// Local hand tracking. The camera feeds a video element that is never attached
// to the page and never drawn anywhere; the only thing that leaves this module
// is 21 smoothed landmarks per hand, in world units. Nothing is sent, stored or
// logged, and no microphone is requested.
import type { HandLandmarker } from '@mediapipe/tasks-vision';
import { H, W, type Pt } from '../game/types.ts';
import { palmCenter, type Landmarks } from './handGeometry.ts';
import { DistanceAdapter, GLIDE, HandFilter, glide } from './tracking.ts';

export interface TrackedHand {
  id: number;
  lm: Landmarks;
  lastSeen: number;
  coasting: boolean;
  /** Filtered palm velocity, world units per second: to predict where it is going, and to tell crossing hands apart. */
  vx: number; vy: number;
  /** Camera frames it has been found in, up to `CONFIRM_FRAMES`. Only a confirmed hand is shown. */
  seen?: number;
}

/**
 * A new hand is shown only once it has been found in this many camera frames in a
 * row. A glimpse (MediaPipe seeing a hand in a sleeve or a shadow for a frame) is
 * dropped at once and never coasts, so it can never linger on screen as a hand.
 */
export const CONFIRM_FRAMES = 3;
/** A hand whose palm is this far below the bottom of the stage is resting out of the picture, not playing. */
export const OFF_BOTTOM = 60;

/** Whether a hand is in play: its palm is on the stage, or only just below it. */
export const inPlay = (lm: Landmarks): boolean => palmCenter(lm).y <= H + OFF_BOTTOM;
export type CameraState = 'off' | 'starting' | 'on' | 'denied' | 'unavailable' | 'error';

/** How far outside the camera's centre a hand must reach to touch the stage edge. */
const REACH_GAIN = 1.18;
/** Keep a hand alive this long after the tracker loses it, so a dropped frame never drops the astronaut. */
const COAST_MS = 380;
/**
 * A detection this far (world units) from where a known hand should be is a
 * different hand. Matching against where the hand should be by now (its last
 * position moved on by its velocity) means a fast hand found again after a
 * dropout is well inside this; a jump further than this is another hand, and
 * the one that was there coasts out as before.
 */
const MATCH = 520;

/**
 * The tracker's settings. Lower confidences keep a fast, blurred hand tracked
 * instead of dropping it and searching for it from scratch; the camera is asked
 * for a sharp 16:9 picture (no crop needed for the 16:9 stage) at up to 60 fps.
 */
export const TRACK = {
  minHandDetectionConfidence: 0.5,
  minHandPresenceConfidence: 0.4,
  minTrackingConfidence: 0.35,
  video: { width: { ideal: 1280 }, height: { ideal: 720 }, aspectRatio: { ideal: 16 / 9 }, frameRate: { ideal: 60, max: 60 } },
  /** If one inference takes longer than this (ms) for a while, the camera drops to a smaller picture once. */
  slowMs: 26,
} as const;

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

/**
 * Keeps two hands from frame to frame: matches each detection to where a known
 * hand should be by now (so ids do not swap when hands cross), smooths each with
 * a One Euro filter, and lets a hand that drops out for a moment glide on.
 */
export class HandRegistry {
  hands: TrackedHand[] = [];
  private filters = new Map<number, HandFilter>();
  private nextId = 1;

  /** Where a known hand's palm should be at `now`, had it kept going. */
  private expected(h: TrackedHand, now: number): Pt {
    const c = palmCenter(h.lm);
    const t = Math.min(now - h.lastSeen, GLIDE.coastMs) / 1000;
    return { x: c.x + h.vx * t, y: c.y + h.vy * t };
  }

  update(detections: Landmarks[], now: number): TrackedHand[] {
    const free = new Set(this.hands.map((_, i) => i));
    const pairs: { d: number; det: number; hand: number }[] = [];
    detections.forEach((lm, det) => {
      const c = palmCenter(lm);
      this.hands.forEach((h, hand) => {
        const e = this.expected(h, now);
        pairs.push({ d: Math.hypot(c.x - e.x, c.y - e.y), det, hand });
      });
    });
    pairs.sort((a, b) => a.d - b.d);
    const usedDet = new Set<number>();
    for (const p of pairs) {
      if (usedDet.has(p.det) || !free.has(p.hand) || p.d > MATCH) continue;
      usedDet.add(p.det);
      free.delete(p.hand);
      const h = this.hands[p.hand];
      const f = this.filters.get(h.id)!;
      h.lm = f.filter(detections[p.det], now);
      h.vx = f.velocity.x; h.vy = f.velocity.y;
      h.lastSeen = now;
      h.coasting = false;
      h.seen = Math.min(CONFIRM_FRAMES, (h.seen ?? 0) + 1);
    }
    detections.forEach((lm, det) => {
      if (usedDet.has(det)) return;
      const f = new HandFilter();
      const h: TrackedHand = { id: this.nextId++, lm: f.filter(lm, now), lastSeen: now, coasting: false, vx: 0, vy: 0, seen: 1 };
      this.filters.set(h.id, f);
      this.hands.push(h);
    });
    this.hands = this.hands.filter((h) => {
      if (h.lastSeen === now) return true;
      // A hand not yet confirmed that is missed even once was a glimpse.
      if ((h.seen ?? CONFIRM_FRAMES) < CONFIRM_FRAMES) return false;
      h.coasting = true;
      return now - h.lastSeen < COAST_MS;
    });
    if (this.hands.length > 2) this.hands = this.hands.sort((a, b) => b.lastSeen - a.lastSeen).slice(0, 2);
    for (const id of [...this.filters.keys()]) if (!this.hands.some((h) => h.id === id)) this.filters.delete(id);
    return this.hands;
  }

  /**
   * The hands as they should be shown at `now`: moved on by their velocity since
   * their last detection, for less than a camera frame while tracking, or gliding
   * to a stop through a short dropout.
   */
  view(now: number): TrackedHand[] {
    return this.hands
      .filter((h) => (h.seen ?? CONFIRM_FRAMES) >= CONFIRM_FRAMES)
      .map((h) => ({ ...h, lm: glide(h.lm, { x: h.vx, y: h.vy }, now - h.lastSeen, h.coasting) }));
  }

  clear(): void { this.hands = []; this.filters.clear(); }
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
  /** Hand size and reach, whatever the distance from the camera. */
  readonly distance = new DistanceAdapter();
  /** What the camera actually delivers, for the inspector. */
  resolution = '';
  private slow = 0;
  private steppedDown = false;
  private lastFrameAt = 0;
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
      this.stream = await navigator.mediaDevices.getUserMedia({ video: { ...TRACK.video, facingMode: 'user' }, audio: false });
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
          minHandDetectionConfidence: TRACK.minHandDetectionConfidence,
          minHandPresenceConfidence: TRACK.minHandPresenceConfidence,
          minTrackingConfidence: TRACK.minTrackingConfidence,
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
    this.distance.reset();
    this.slow = 0;
    this.steppedDown = false;
    this.describe();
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
    // A machine that cannot keep up with the sharp picture gets a smaller one, once, before frames are skipped.
    this.slow = this.inferMs > TRACK.slowMs ? this.slow + 1 : 0;
    if (this.slow > 45 && !this.steppedDown) this.stepDown();
    if (detections.length) this.lastDetection = now;
    this.distance.update(detections, this.lastFrameAt ? (now - this.lastFrameAt) / 1000 : 0);
    this.lastFrameAt = now;
    this.registry.update(detections, now);
    this.frames++;
    if (now - this.fpsT > 1000) { this.fps = Math.round((this.frames * 1000) / (now - this.fpsT)); this.frames = 0; this.fpsT = now; }
  };

  hands(): TrackedHand[] {
    // Age out hands even if the camera stalls.
    const now = performance.now();
    this.registry.hands = this.registry.hands.filter((h) => now - h.lastSeen < COAST_MS);
    // Predicted to this moment, then sized and placed for the player's distance from the camera.
    // A hand resting below the picture (fingers peeking up at the bottom edge) is not playing.
    return this.registry.view(now).map((h) => ({ ...h, lm: this.distance.apply(h.lm) })).filter((h) => inPlay(h.lm));
  }

  private stepDown(): void {
    this.steppedDown = true;
    const track = this.stream?.getVideoTracks()[0];
    void track?.applyConstraints({ width: { ideal: 640 }, height: { ideal: 360 }, frameRate: { ideal: 30 } }).then(() => this.describe()).catch(() => { /* keep the picture we have */ });
  }

  private describe(): void {
    const st = this.stream?.getVideoTracks()[0]?.getSettings();
    this.resolution = st ? `${st.width ?? '?'}×${st.height ?? '?'} at ${Math.round(st.frameRate ?? 0)} fps` : '';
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
