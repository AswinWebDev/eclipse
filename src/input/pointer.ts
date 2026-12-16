// Camera-free play. The pointer positions one synthetic palm; words are toggled
// by clicking them or with Space; arrow keys move the palm.
import { H, W, clamp, type Pt } from '../game/types.ts';
import { offeredHand, pinchHand, type Landmarks } from './handGeometry.ts';

export class PointerInput {
  /** Where the palm is drawn and simulated. */
  palm: Pt = { x: W * 0.62, y: 660 };
  /** Last place the pointer paused inside the playfield. */
  private rest: Pt = { x: W * 0.62, y: 660 };
  private pointer: Pt | null = null;
  private stillSince = 0;
  private keys = new Set<string>();
  private keyboardDriving = false;
  active = false;
  /** Set once the player has moved, so the first fall waits for them. */
  engaged = false;
  /** Way the fingers point. */
  dir: 1 | -1 = -1;
  /** In a chamber of falling stars the hand is a pinch... */
  pinchMode = false;
  /** ...closed while the button is held down (or the F key has closed it). */
  pinched = false;
  /** Set by the game each tick: the pinch holds a star. */
  holding = false;
  /** A quick click picked a star up: it stays held until the next click. */
  private sticky = false;
  private upPending = false;
  private downAt: Pt = { x: 0, y: 0 };

  private toWorld: (clientX: number, clientY: number) => Pt;
  private el: HTMLElement;

  constructor(el: HTMLElement, toWorld: (clientX: number, clientY: number) => Pt) {
    this.el = el;
    this.toWorld = toWorld;
    el.addEventListener('pointermove', this.onMove);
    el.addEventListener('pointerdown', this.onMove);
    el.addEventListener('pointerdown', this.onDown);
    window.addEventListener('pointerup', this.onUp);
    window.addEventListener('pointercancel', this.onUp);
    window.addEventListener('keydown', this.onKey);
    window.addEventListener('keyup', this.onKeyUp);
  }

  dispose(): void {
    this.el.removeEventListener('pointermove', this.onMove);
    this.el.removeEventListener('pointerdown', this.onMove);
    window.removeEventListener('keydown', this.onKey);
    window.removeEventListener('keyup', this.onKeyUp);
  }

  private onMove = (ev: PointerEvent): void => {
    if (!this.active) return;
    const p = this.toWorld(ev.clientX, ev.clientY);
    if (this.pointer && Math.hypot(p.x - this.pointer.x, p.y - this.pointer.y) > 3) this.stillSince = performance.now();
    this.pointer = p;
    this.keyboardDriving = false;
    this.engaged = true;
  };

  private onDown = (ev: PointerEvent): void => {
    if (!this.active || !this.pinchMode || ev.button !== 0) return;
    // The hand is where the press is, at once: a pinch closes on the star under the pointer.
    this.palm = this.toWorld(ev.clientX, ev.clientY);
    this.rest = { ...this.palm };
    if (this.sticky) {
      // The second click of click-to-carry lets go, here.
      this.sticky = false;
      this.upPending = true;
      return;
    }
    this.pinched = true;
    this.upPending = false;
    this.downAt = { ...this.palm };
  };
  private onUp = (ev: PointerEvent): void => {
    if (!this.pinchMode || !this.pinched || this.upPending) return;
    // A click (no drag) that caught a star keeps it: click again to set it down. A drag lets go where it ends.
    const up = this.toWorld(ev.clientX, ev.clientY);
    if (this.holding && Math.hypot(up.x - this.downAt.x, up.y - this.downAt.y) < 14) this.sticky = true;
    else this.upPending = true;
  };

  /**
   * Read once per tick: whether the pinch is closed. A press and release that both
   * fall between two ticks still count as one closed tick, so no click is lost.
   */
  readPinch(): boolean {
    const closed = this.pinched;
    if (this.upPending) { this.pinched = false; this.upPending = false; }
    return closed;
  }

  /** Close or open the pinch from the keyboard or an unattended player. */
  setPinch(closed: boolean): void {
    this.pinched = closed;
    this.sticky = false;
    this.upPending = false;
  }

  private onKey = (ev: KeyboardEvent): void => {
    if (!this.active) return;
    if (ev.key.startsWith('Arrow')) { this.keys.add(ev.key); this.keyboardDriving = true; this.engaged = true; ev.preventDefault(); }
  };
  private onKeyUp = (ev: KeyboardEvent): void => { this.keys.delete(ev.key); };

  /**
   * Advance one tick.
   * @param bandY pointer positions above this line are in the law band: the palm
   *              stays where the player left it while they reach for a word.
   */
  update(bandY: number): void {
    const speed = 9;
    if (this.keyboardDriving) {
      if (this.keys.has('ArrowLeft')) this.palm.x -= speed;
      if (this.keys.has('ArrowRight')) this.palm.x += speed;
      if (this.keys.has('ArrowUp')) this.palm.y -= speed;
      if (this.keys.has('ArrowDown')) this.palm.y += speed;
      this.palm.x = clamp(this.palm.x, 40, W - 40);
      this.palm.y = clamp(this.palm.y, bandY, H - 30);
      this.rest = { ...this.palm };
      return;
    }
    const p = this.pointer;
    if (!p) return;
    let target: Pt;
    if (p.y >= bandY) {
      target = p;
      if (performance.now() - this.stillSince > 160) this.rest = { x: p.x, y: p.y };
    } else {
      target = this.rest;
    }
    // Glide, so a jump of the pointer never teleports the palm.
    const dx = target.x - this.palm.x, dy = target.y - this.palm.y;
    const d = Math.hypot(dx, dy), max = 60;
    const k = d > max ? max / d : 1;
    this.palm.x += dx * k;
    this.palm.y += dy * k;
  }

  /** Force the palm somewhere (autoplay and tests). */
  place(x: number, y: number): void {
    this.palm = { x, y };
    this.rest = { x, y };
    this.pointer = null;
    this.engaged = true;
  }

  hand(): Landmarks {
    if (this.pinchMode) return pinchHand(this.palm.x, this.palm.y, this.pinched, this.dir === -1 ? 1 : -1);
    return offeredHand(this.palm.x, this.palm.y, this.dir);
  }
}
