// Camera-free play. The pointer positions one synthetic palm; words are toggled
// by clicking them or with Space; arrow keys move the palm.
import { H, W, clamp, type Pt } from '../game/types.ts';
import { offeredHand, type Landmarks } from './handGeometry.ts';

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

  private toWorld: (clientX: number, clientY: number) => Pt;
  private el: HTMLElement;

  constructor(el: HTMLElement, toWorld: (clientX: number, clientY: number) => Pt) {
    this.el = el;
    this.toWorld = toWorld;
    el.addEventListener('pointermove', this.onMove);
    el.addEventListener('pointerdown', this.onMove);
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
    return offeredHand(this.palm.x, this.palm.y, this.dir);
  }
}
