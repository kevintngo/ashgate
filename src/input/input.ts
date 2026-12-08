import { Emitter } from '../core/events';

export type Action =
  | 'confirm'
  | 'back'
  | 'menu'
  | 'up'
  | 'down'
  | 'left'
  | 'right'
  | 'num1'
  | 'num2'
  | 'num3'
  | 'num4'
  | 'num5'
  | 'num6'
  | 'num7'
  | 'num8'
  | 'num9';

export interface Tap {
  x: number;
  y: number;
  pointer: string;
}

export interface InputEvents extends Record<string, unknown> {
  tap: Tap;
  action: Action;
  gesture: null;
}

const KEY_ACTIONS: Record<string, Action> = {
  Enter: 'confirm',
  NumpadEnter: 'confirm',
  Space: 'confirm',
  Escape: 'back',
  Backspace: 'back',
  KeyM: 'menu',
  ArrowUp: 'up',
  ArrowDown: 'down',
  ArrowLeft: 'left',
  ArrowRight: 'right',
  KeyW: 'up',
  KeyS: 'down',
  KeyA: 'left',
  KeyD: 'right',
};
for (let i = 1; i <= 9; i++) {
  KEY_ACTIONS['Digit' + i] = ('num' + i) as Action;
  KEY_ACTIONS['Numpad' + i] = ('num' + i) as Action;
}

const PAD_ACTIONS: [number, Action][] = [
  [0, 'confirm'],
  [1, 'back'],
  [9, 'menu'],
  [8, 'menu'],
  [12, 'up'],
  [13, 'down'],
  [14, 'left'],
  [15, 'right'],
];

interface Ptr {
  id: number;
  type: string;
  sx: number;
  sy: number;
  x: number;
  y: number;
  t0: number;
  stick: boolean;
}

export class Input {
  readonly axis = { x: 0, y: 0 };
  axisSource: 'none' | 'stick' | 'keys' | 'pad' = 'none';
  fieldEnabled = true;
  readonly events = new Emitter<InputEvents>();
  lastPointer = 'mouse';
  private readonly down = new Set<Action>();
  private readonly edges = new Set<Action>();
  private readonly keys = new Set<string>();
  private readonly ptrs = new Map<number, Ptr>();
  private taps: Tap[] = [];
  private stickPtr: Ptr | null = null;
  private readonly joyBase: HTMLElement;
  private readonly joyKnob: HTMLElement;
  private padPrev: boolean[] = [];
  private gestured = false;
  readonly stickRadius = 54;
  hover: { x: number; y: number } | null = null;
  readonly setCursor: (cursor: string) => void;

  constructor(
    private readonly field: HTMLElement,
    overlay: HTMLElement,
  ) {
    this.joyBase = document.createElement('div');
    this.joyBase.className = 'joy';
    this.joyKnob = document.createElement('div');
    this.joyKnob.className = 'joy-knob';
    this.joyBase.appendChild(this.joyKnob);
    overlay.appendChild(this.joyBase);

    field.style.touchAction = 'none';
    this.setCursor = (c) => {
      if (field.style.cursor !== c) field.style.cursor = c;
    };
    field.addEventListener('pointerdown', (e) => this.onDown(e));
    field.addEventListener('pointermove', (e) => this.onMove(e));
    field.addEventListener('pointerleave', () => (this.hover = null));
    field.addEventListener('pointerup', (e) => this.onUp(e, false));
    field.addEventListener('pointercancel', (e) => this.onUp(e, true));
    field.addEventListener('contextmenu', (e) => e.preventDefault());
    overlay.addEventListener('contextmenu', (e) => e.preventDefault());
    const stop = (e: Event): void => e.preventDefault();
    document.addEventListener('gesturestart', stop, { passive: false });
    document.addEventListener('dblclick', stop, { passive: false });
    window.addEventListener('keydown', (e) => this.onKey(e, true));
    window.addEventListener('keyup', (e) => this.onKey(e, false));
    window.addEventListener('blur', () => {
      this.keys.clear();
      this.down.clear();
      this.endStick();
    });
    const gesture = (): void => {
      if (this.gestured) return;
      this.gestured = true;
      this.events.emit('gesture', null);
    };
    window.addEventListener('pointerdown', gesture, { capture: true });
    window.addEventListener('keydown', gesture, { capture: true });
    window.addEventListener('touchend', gesture, { capture: true });
  }

  pressed(a: Action): boolean {
    return this.edges.has(a);
  }
  held(a: Action): boolean {
    return this.down.has(a);
  }
  consumeTap(): Tap | null {
    return this.taps.shift() ?? null;
  }
  get sticking(): boolean {
    return !!this.stickPtr?.stick;
  }

  consume(a: Action): void {
    this.edges.delete(a);
  }

  fire(a: Action): void {
    this.edges.add(a);
    this.events.emit('action', a);
  }

  injectTap(x: number, y: number): void {
    const t: Tap = { x, y, pointer: 'test' };
    this.taps.push(t);
    this.events.emit('tap', t);
  }

  private onDown(e: PointerEvent): void {
    if (!this.fieldEnabled) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    this.lastPointer = e.pointerType;
    const p: Ptr = { id: e.pointerId, type: e.pointerType, sx: e.clientX, sy: e.clientY, x: e.clientX, y: e.clientY, t0: performance.now(), stick: false };
    this.ptrs.set(e.pointerId, p);
    if (!this.stickPtr) this.stickPtr = p;
    try {
      this.field.setPointerCapture(e.pointerId);
    } catch {
    }
  }

  private onMove(e: PointerEvent): void {
    this.hover = e.pointerType === 'mouse' ? { x: e.clientX, y: e.clientY } : null;
    const p = this.ptrs.get(e.pointerId);
    if (!p) return;
    p.x = e.clientX;
    p.y = e.clientY;
    if (p !== this.stickPtr || !this.fieldEnabled) return;
    const th = p.type === 'mouse' ? 8 : 12;
    if (!p.stick && Math.hypot(p.x - p.sx, p.y - p.sy) > th) {
      p.stick = true;
      this.joyBase.classList.add('on');
    }
    if (p.stick) {
      const R = this.stickRadius;
      let dx = p.x - p.sx;
      let dy = p.y - p.sy;
      const d = Math.hypot(dx, dy);
      if (d > R * 1.35) {
        const k = (d - R * 1.35) / d;
        p.sx += dx * k;
        p.sy += dy * k;
        dx = p.x - p.sx;
        dy = p.y - p.sy;
      }
      this.placeStick(p.sx, p.sy, dx, dy);
    }
  }

  private onUp(e: PointerEvent, cancel: boolean): void {
    const p = this.ptrs.get(e.pointerId);
    this.ptrs.delete(e.pointerId);
    if (!p) return;
    if (p === this.stickPtr) {
      if (!p.stick && !cancel && this.fieldEnabled && performance.now() - p.t0 < 650) {
        const tap = { x: p.x, y: p.y, pointer: p.type };
        this.taps.push(tap);
        this.events.emit('tap', tap);
      }
      this.endStick();
    }
  }

  private placeStick(ox: number, oy: number, dx: number, dy: number): void {
    const R = this.stickRadius;
    const d = Math.hypot(dx, dy);
    const k = d > R ? R / d : 1;
    const kx = dx * k;
    const ky = dy * k;
    this.joyBase.style.transform = `translate(${ox}px, ${oy}px)`;
    this.joyKnob.style.transform = `translate(${kx}px, ${ky}px)`;
    const m = Math.min(1, d / R);
    const mm = m < 0.12 ? 0 : (m - 0.12) / 0.88;
    this.stickAxis.x = d > 0 ? (dx / d) * mm : 0;
    this.stickAxis.y = d > 0 ? (dy / d) * mm : 0;
  }

  private readonly stickAxis = { x: 0, y: 0 };

  private endStick(): void {
    this.stickPtr = null;
    this.stickAxis.x = this.stickAxis.y = 0;
    this.joyBase.classList.remove('on');
    for (const p of this.ptrs.values()) {
      this.stickPtr = p;
      p.sx = p.x;
      p.sy = p.y;
      break;
    }
  }

  private onKey(e: KeyboardEvent, isDown: boolean): void {
    const t = e.target as HTMLElement | null;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
    const a = KEY_ACTIONS[e.code];
    if (isDown) this.keys.add(e.code);
    else this.keys.delete(e.code);
    if (!a) return;
    if (a === 'confirm' || e.code.startsWith('Arrow')) e.preventDefault();
    if (isDown) {
      if (!e.repeat || a === 'up' || a === 'down' || a === 'left' || a === 'right') {
        if (!e.repeat) this.down.add(a);
        this.edges.add(a);
        this.events.emit('action', a);
      }
    } else {
      const still = [...this.keys].some((k) => KEY_ACTIONS[k] === a);
      if (!still) this.down.delete(a);
    }
  }

  update(): void {
    let px = 0;
    let py = 0;
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    let gp: Gamepad | null = null;
    for (const p of pads)
      if (p && p.connected) {
        gp = p;
        break;
      }
    if (gp) {
      const pressed = gp.buttons.map((b) => b.pressed);
      for (const [i, a] of PAD_ACTIONS) {
        if (pressed[i] && !this.padPrev[i]) {
          this.edges.add(a);
          this.down.add(a);
          this.events.emit('action', a);
        } else if (!pressed[i] && this.padPrev[i]) this.down.delete(a);
      }
      this.padPrev = pressed;
      const ax = gp.axes[0] ?? 0;
      const ay = gp.axes[1] ?? 0;
      const m = Math.hypot(ax, ay);
      if (m > 0.18) {
        const k = Math.min(1, (m - 0.18) / 0.72) / m;
        px = ax * k;
        py = ay * k;
      }
    }
    const kx = (this.keyHeld('ArrowRight', 'KeyD') ? 1 : 0) - (this.keyHeld('ArrowLeft', 'KeyA') ? 1 : 0);
    const ky = (this.keyHeld('ArrowDown', 'KeyS') ? 1 : 0) - (this.keyHeld('ArrowUp', 'KeyW') ? 1 : 0);
    if (this.stickAxis.x || this.stickAxis.y) {
      this.axis.x = this.stickAxis.x;
      this.axis.y = this.stickAxis.y;
      this.axisSource = 'stick';
    } else if (kx || ky) {
      const m = Math.hypot(kx, ky);
      this.axis.x = kx / m;
      this.axis.y = ky / m;
      this.axisSource = 'keys';
    } else if (px || py) {
      this.axis.x = px;
      this.axis.y = py;
      this.axisSource = 'pad';
    } else {
      this.axis.x = this.axis.y = 0;
      this.axisSource = 'none';
    }
  }

  private keyHeld(a: string, b: string): boolean {
    return this.keys.has(a) || this.keys.has(b);
  }

  endFrame(): void {
    this.edges.clear();
    this.taps.length = 0;
  }
}
