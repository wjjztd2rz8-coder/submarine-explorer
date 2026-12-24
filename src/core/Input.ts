/**
 * Keyboard + mouse + gamepad abstraction, built on a remappable **action map**.
 *
 * Consumers never read raw keys; they read the normalised {@link InputState}:
 *
 *     throttle  -1 (full reverse) .. +1 (full ahead)
 *     yaw       -1 (port)         .. +1 (starboard)
 *     pitch     -1 (nose down)    .. +1 (nose up)
 *     ballast   -1 (dive)         .. +1 (surface)
 *
 * so a gamepad stick, a key, or a future touch control are interchangeable.
 *
 * Bindings live in {@link Input.actions}: an ordered list of action
 * descriptors, each with a label, a category and the `KeyboardEvent.code`s
 * bound to it. A settings screen can render that list verbatim, call
 * {@link Input.rebind}, and the change is persisted to `localStorage` under
 * {@link BINDINGS_STORAGE_KEY} (versioned, so a future action rename can
 * migrate or discard cleanly).
 *
 * Gamepads use the W3C "standard" mapping and take over the moment a control is
 * actually deflected, so you can pick a pad up mid-dive without a mode switch.
 */

export interface InputState {
  throttle: number;
  yaw: number;
  pitch: number;
  /**
   * Touch only: a target attitude in -1 (nose down, to the sub's touch limit) .. +1 (nose up).
   * Unlike `pitch` (a rate that leaves the attitude where it was) the sub steers to it, so
   * 0 means level. null for keyboard and gamepad, which fly pitch by rate.
   */
  pitchAim?: number | null;
  ballast: number;
  /** Camera drag or pointer-lock delta since the previous frame, in pixels. */
  lookDx: number;
  lookDy: number;
  /** Edge-triggered actions; cleared by {@link Input.endFrame}. */
  toggleCamera: boolean;
  resetCamera?: boolean;
  toggleSonar: boolean;
  /** Headlight input edge; the atmosphere system owns the lights. */
  toggleLights: boolean;
  /** Record the offered subject while held. Level-triggered, not an edge. */
  scan: boolean;
  /** Cycle the sim-speed multiplier 1x -> 2x -> 3x -> 1x. */
  cycleSimSpeed: boolean;
  /** Cycle the camera into and out of free-orbit photo mode. */
  togglePhotoMode: boolean;
  /** Enter or Space captures the current photo-mode frame. */
  capturePhoto?: boolean;
  /**
   * Open/close the field guide. Edge-triggered. Optional so existing
   * hand-built InputState literals (tests, Submarine's locked input) still type.
   */
  toggleGuide?: boolean;
  /** The ping control went down. Edge-triggered. */
  ping?: boolean;
  /** The ping control is down: held near a subject, it records. */
  pingHeld?: boolean;
}

/** One rebindable thing the player can do. */
export interface ActionBinding {
  id: ActionId;
  label: string;
  category: 'Piloting' | 'Systems' | 'View';
  /** `KeyboardEvent.code` values. First entry is the "primary" binding. */
  keys: string[];
  /** Human-readable gamepad hint, for the settings screen. Not rebindable yet. */
  pad?: string;
}

export type ActionId =
  | 'thrustForward'
  | 'thrustReverse'
  | 'yawPort'
  | 'yawStarboard'
  | 'pitchUp'
  | 'pitchDown'
  | 'ballastBlow'
  | 'ballastFlood'
  | 'toggleCamera'
  | 'resetCamera'
  | 'toggleSonar'
  | 'toggleLights'
  | 'ping'
  | 'scan'
  | 'cycleSimSpeed'
  | 'togglePhotoMode'
  | 'capturePhoto'
  | 'toggleSettings'
  | 'toggleGuide'
  | 'toggleJournal';

/** Factory, not a constant: callers get their own mutable copy. */
export function defaultActions(): ActionBinding[] {
  return [
    {
      id: 'thrustForward',
      label: 'Ahead',
      category: 'Piloting',
      keys: ['KeyW', 'ArrowUp'],
      pad: 'Left stick up',
    },
    {
      id: 'thrustReverse',
      label: 'Astern',
      category: 'Piloting',
      keys: ['KeyS', 'ArrowDown'],
      pad: 'Left stick down',
    },
    {
      id: 'yawPort',
      label: 'Yaw port',
      category: 'Piloting',
      keys: ['KeyA', 'ArrowLeft'],
      pad: 'Left stick left',
    },
    {
      id: 'yawStarboard',
      label: 'Yaw starboard',
      category: 'Piloting',
      keys: ['KeyD', 'ArrowRight'],
      pad: 'Left stick right',
    },
    {
      id: 'pitchUp',
      label: 'Nose up',
      category: 'Piloting',
      keys: ['KeyR'],
      pad: 'Right stick up',
    },
    {
      id: 'pitchDown',
      label: 'Nose down',
      category: 'Piloting',
      keys: ['KeyF'],
      pad: 'Right stick down',
    },
    {
      id: 'ballastBlow',
      label: 'Blow ballast (rise)',
      category: 'Piloting',
      keys: ['Space'],
      pad: 'A / cross',
    },
    {
      id: 'ballastFlood',
      label: 'Flood ballast (dive)',
      category: 'Piloting',
      keys: ['KeyC', 'ControlLeft', 'ControlRight'],
      pad: 'B / circle',
    },
    { id: 'toggleLights', label: 'Headlights', category: 'Systems', keys: ['KeyL'], pad: 'X' },
    {
      id: 'ping',
      label: 'Ping (tap), record (hold)',
      category: 'Systems',
      keys: ['KeyE'],
      pad: 'Left bumper',
    },
    {
      id: 'scan',
      label: 'Record (hold)',
      category: 'Systems',
      keys: ['KeyG'],
      pad: 'Right bumper',
    },
    {
      id: 'cycleSimSpeed',
      label: 'Sim speed',
      category: 'Systems',
      keys: ['KeyT'],
      pad: 'D-pad up',
    },
    { id: 'toggleCamera', label: 'Camera view', category: 'View', keys: ['KeyQ'], pad: 'Y' },
    {
      id: 'resetCamera',
      label: 'Reset camera',
      category: 'View',
      keys: ['KeyX'],
      pad: 'D-pad down',
    },
    { id: 'toggleSonar', label: 'Sonar map', category: 'View', keys: ['KeyM'], pad: 'Back' },
    { id: 'togglePhotoMode', label: 'Photo mode', category: 'View', keys: ['KeyP'], pad: 'Start' },
    {
      id: 'capturePhoto',
      label: 'Capture photo',
      category: 'View',
      keys: ['Enter'],
      pad: 'Left bumper',
    },
    { id: 'toggleJournal', label: 'Journal', category: 'View', keys: ['KeyJ'], pad: 'D-pad left' },
  ];
}

export const BINDINGS_STORAGE_KEY = 'subexplorer.bindings.v3';
export const PREVIOUS_BINDINGS_STORAGE_KEY = 'subexplorer.bindings.v2';
export const LEGACY_BINDINGS_STORAGE_KEY = 'subexplorer.bindings.v1';
const V2_DEFAULTS: Record<string, string[]> = Object.fromEntries(
  defaultActions()
    .filter((a) => a.id !== 'resetCamera')
    .map((a) => [a.id, a.id === 'pitchDown' ? ['KeyV'] : a.id === 'scan' ? ['KeyF'] : a.keys]),
);

const V1_DEFAULTS: Record<string, string[]> = {
  thrustForward: ['KeyW', 'ArrowUp'],
  thrustReverse: ['KeyS', 'ArrowDown'],
  yawPort: ['KeyA', 'ArrowLeft'],
  yawStarboard: ['KeyD', 'ArrowRight'],
  pitchUp: ['KeyR'],
  pitchDown: ['KeyF'],
  ballastBlow: ['Space'],
  ballastFlood: ['ShiftLeft', 'ShiftRight'],
  toggleLights: ['KeyL'],
  scan: ['KeyG'],
  cycleSimSpeed: ['KeyT'],
  toggleCamera: ['KeyC'],
  toggleSonar: ['KeyM'],
  togglePhotoMode: ['KeyP'],
  toggleSettings: ['KeyO'],
  toggleGuide: ['KeyJ'],
};

const DEAD_ZONE = 0.15;

function applyDeadZone(v: number): number {
  return Math.abs(v) < DEAD_ZONE ? 0 : v;
}

/** Minimal storage shape, so tests can inject a stub and Node has no globals. */
export interface BindingStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

interface InputOptions {
  /** Element that receives mouse events (usually the canvas). */
  target?: HTMLElement | null;
  /** Defaults to `window.localStorage` when it exists. */
  storage?: BindingStore | null;
  /** Pointer lock is opt-in; drag works by default. */
  mouseLook?: boolean;
}

export const POINTER_LOOK_STORAGE_KEY = 'subexplorer.pointerLook.v1';

/** Browser lock requests are useful only during an unobstructed dive. */
export function shouldRequestPointerLook(
  enabled: boolean,
  diving: boolean,
  overlayOpen: boolean,
  locked: boolean,
): boolean {
  return enabled && diving && !overlayOpen && !locked;
}

/** An unexpected lock loss is the browser's exit gesture. */
export function shouldPauseAfterPointerLookLoss(
  enabled: boolean,
  wasLocked: boolean,
  diving: boolean,
  overlayOpen: boolean,
): boolean {
  return enabled && wasLocked && diving && !overlayOpen;
}

export class Input {
  readonly state: InputState = {
    throttle: 0,
    yaw: 0,
    pitch: 0,
    pitchAim: null,
    ballast: 0,
    lookDx: 0,
    lookDy: 0,
    toggleCamera: false,
    resetCamera: false,
    toggleSonar: false,
    toggleLights: false,
    scan: false,
    cycleSimSpeed: false,
    togglePhotoMode: false,
    toggleGuide: false,
  };

  /** The live, rebindable action map. Read it to render a controls screen. */
  readonly actions: ActionBinding[] = defaultActions();

  /** True while a gamepad last supplied the axes, so the UI can swap glyphs. */
  gamepadActive = false;

  private keys = new Set<string>();
  private byId = new Map<ActionId, ActionBinding>();
  private mouseDown = false;
  private mouseLook: boolean;
  private pointerLookPreference = false;
  get pointerLookEnabled(): boolean {
    return this.pointerLookPreference;
  }
  get pointerLookActive(): boolean {
    return this.mouseLook;
  }
  private disposers: Array<() => void> = [];
  private readonly target: HTMLElement | null;
  private readonly storage: BindingStore | null;
  private protectedBindings = false;
  private readonly edgeArmed = new Set<ActionId>();
  private padIndex: number | null = null;
  private padPressed = new Set<number>();
  private padSuspended = false;
  private padNeedsBaseline = false;
  wheelDelta = 0;

  // Touch controls ----------------------------------------------------------
  /**
   * Analog axes written by the on-screen controls (`ui/TouchControls.ts`). A
   * non-zero axis overrides the keyboard value, like a deflected gamepad stick.
   */
  readonly touchAxes = { throttle: 0, yaw: 0, pitch: 0, ballast: 0 };
  /** Level-triggered actions held by an on-screen button (`scan`). */
  readonly touchHeld = new Set<ActionId>();
  /** True while the touch controls are the player's primary input. */
  touchActive = false;

  /** Arm an edge action from an on-screen button (same path as a key press). */
  touchEdge(id: ActionId): void {
    this.edgeArmed.add(id);
  }

  /** Add a camera-look delta from a touch drag (pixels, like a mouse drag). */
  touchLook(dx: number, dy: number): void {
    this.state.lookDx += dx;
    this.state.lookDy += dy;
  }

  /** Add a zoom delta from a pinch, in wheel units (positive = zoom out). */
  touchZoom(delta: number): void {
    this.wheelDelta += delta;
  }
  // ------------------------------------------------------------------------

  constructor(options: InputOptions | HTMLElement | null = null) {
    // Back-compatible: `new Input(canvas)` still works alongside the options form.
    const isElement =
      typeof options === 'object' && options !== null && 'nodeType' in (options as object);
    const opts: InputOptions = isElement
      ? { target: options as HTMLElement }
      : ((options as InputOptions | null) ?? {});
    this.target = opts.target ?? null;
    this.mouseLook = opts.mouseLook ?? false;
    this.storage = opts.storage !== undefined ? opts.storage : safeStorage();
    try {
      this.pointerLookPreference = this.storage?.getItem(POINTER_LOOK_STORAGE_KEY) === 'true';
    } catch {
      // Storage is optional; this session still works.
    }
    this.reindex();
    this.loadBindings();
  }

  // -------------------------------------------------------------- bindings

  private reindex(): void {
    this.byId.clear();
    for (const a of this.actions) this.byId.set(a.id, a);
  }

  /** Look up one action (for a settings screen or a HUD hint). */
  getAction(id: ActionId): ActionBinding | undefined {
    return this.byId.get(id);
  }

  /** Pretty-print the primary key of an action, e.g. `W`, `Space`, `Shift`. */
  primaryKeyLabel(id: ActionId): string {
    const key = this.byId.get(id === 'toggleGuide' ? 'toggleJournal' : id)?.keys[0];
    return key ? keyLabel(key) : '--';
  }

  /**
   * Replace an action's bindings and persist. Any other action holding one of
   * these codes loses it, so a key is never ambiguous.
   *
   * @returns false if `keys` is empty (use {@link resetBindings} instead).
   */
  rebind(id: ActionId, keys: string[]): boolean {
    const action = this.byId.get(id);
    if (!action || keys.length === 0) return false;
    for (const other of this.actions) {
      if (other.id === id) continue;
      other.keys = other.keys.filter((k) => !keys.includes(k));
    }
    action.keys = [...keys];
    this.saveBindings();
    return true;
  }

  /** Restore the shipped defaults and clear the saved override. */
  resetBindings(): void {
    const defaults = defaultActions();
    for (let i = 0; i < this.actions.length; i++) {
      const d = defaults.find((a) => a.id === this.actions[i]?.id);
      if (d) (this.actions[i] as ActionBinding).keys = [...d.keys];
    }
    try {
      if (this.protectedBindings) return;
      this.storage?.removeItem(BINDINGS_STORAGE_KEY);
      this.storage?.removeItem(PREVIOUS_BINDINGS_STORAGE_KEY);
      this.storage?.removeItem(LEGACY_BINDINGS_STORAGE_KEY);
      if (
        [BINDINGS_STORAGE_KEY, PREVIOUS_BINDINGS_STORAGE_KEY, LEGACY_BINDINGS_STORAGE_KEY].some(
          (key) => this.storage?.getItem(key) != null,
        )
      )
        this.saveBindings();
    } catch {
      // A surviving legacy key must not resurrect old remaps after a partial reset.
      this.saveBindings();
    }
  }

  private saveBindings(): void {
    if (!this.storage || this.protectedBindings) return;
    const payload = {
      version: 3,
      keys: Object.fromEntries(this.actions.map((a) => [a.id, a.keys])),
    };
    try {
      this.storage.setItem(BINDINGS_STORAGE_KEY, JSON.stringify(payload));
    } catch {
      // Private browsing / quota. Bindings simply do not persist; not fatal.
    }
  }

  /** Keep choices that differ from the defaults of their saved version. */
  private loadBindings(): void {
    if (!this.storage) return;
    let parsed: { version?: number; keys?: Record<string, unknown> } | undefined;
    let version = 3;
    for (const [key, schema] of [
      [BINDINGS_STORAGE_KEY, 3],
      [PREVIOUS_BINDINGS_STORAGE_KEY, 2],
      [LEGACY_BINDINGS_STORAGE_KEY, 1],
    ] as const) {
      let raw: string | null;
      try {
        raw = this.storage.getItem(key);
      } catch {
        // A failed read cannot prove the save absent or safe to replace.
        this.protectedBindings = true;
        return;
      }
      try {
        if (!raw) continue;
        const value: unknown = JSON.parse(raw);
        if (!value || typeof value !== 'object' || Array.isArray(value)) continue;
        const candidate = value as NonNullable<typeof parsed>;
        // Never replace a newer save with an older legacy copy or session edits.
        if (typeof candidate.version === 'number' && candidate.version > schema) {
          this.protectedBindings = true;
          return;
        }
        if (
          candidate.version !== schema ||
          !candidate.keys ||
          typeof candidate.keys !== 'object' ||
          Array.isArray(candidate.keys)
        )
          continue;
        parsed = candidate;
        version = schema;
        break;
      } catch {
        // A damaged current copy must not hide intact earlier bindings.
      }
    }
    if (!parsed?.keys) return;
    try {
      const custom = new Map<ActionId, string[]>();
      for (const action of this.actions) {
        const oldId = version === 1 && action.id === 'toggleJournal' ? 'toggleGuide' : action.id;
        const value = parsed.keys[oldId];
        if (!Array.isArray(value) || !value.every((k) => typeof k === 'string')) continue;
        const keys = value as string[];
        const oldDefault =
          version === 1 ? V1_DEFAULTS[oldId] : version === 2 ? V2_DEFAULTS[oldId] : undefined;
        if (version === 3 || JSON.stringify(keys) !== JSON.stringify(oldDefault))
          custom.set(action.id, keys);
      }
      const claimed = new Set<string>();
      const assign = (action: ActionBinding, keys: string[]): void => {
        action.keys = keys.filter((key) => {
          if (claimed.has(key)) return false;
          claimed.add(key);
          return true;
        });
      };
      // Changed defaults get their new keys when the action was untouched.
      for (const id of ['pitchDown', 'scan', 'resetCamera'] as const) {
        const action = this.byId.get(id)!;
        if (!custom.has(id)) assign(action, action.keys);
      }
      for (const action of this.actions) {
        const keys = custom.get(action.id);
        if (keys) assign(action, keys);
      }
      for (const action of this.actions) {
        if (!custom.has(action.id) && !['pitchDown', 'scan', 'resetCamera'].includes(action.id))
          assign(action, action.keys);
      }
      // Rewrite known saves when retired actions remain, preserving live remaps.
      if (version !== 3 || Object.keys(parsed.keys).some((id) => !this.byId.has(id as ActionId)))
        this.saveBindings();
    } catch {
      /* A corrupt save leaves the defaults usable. */
    }
  }

  // ------------------------------------------------------------- listeners

  /** Enable or disable free mouse movement while the canvas holds pointer lock. */
  setPointerLookPreference(enabled: boolean): void {
    this.pointerLookPreference = enabled;
    try {
      this.storage?.setItem(POINTER_LOOK_STORAGE_KEY, String(enabled));
    } catch {
      // Storage is optional; this session still works.
    }
  }

  setMouseLook(enabled: boolean): void {
    this.mouseLook = enabled;
    if (!enabled) {
      this.state.lookDx = 0;
      this.state.lookDy = 0;
    }
  }

  attach(): void {
    if (this.disposers.length) return;
    const onKeyDown = (e: KeyboardEvent) => {
      // Ignore keystrokes aimed at a text field (including a rebind capture box).
      const t = e.target as HTMLElement | null;
      if (isEditing(t)) return;
      // Native UI activation/navigation must not also trigger game actions or
      // lose its default behavior (Space activates a focused button on keyup).
      if (
        t?.closest('button, a[href], select, summary') &&
        [
          'Enter',
          'NumpadEnter',
          'Space',
          'ArrowUp',
          'ArrowDown',
          'ArrowLeft',
          'ArrowRight',
        ].includes(e.code)
      )
        return;
      if (e.repeat) return; // auto-repeat must not re-trigger edge actions
      this.keys.add(e.code);
      for (const action of this.actions) {
        if (action.keys.includes(e.code)) this.edgeArmed.add(action.id);
      }
      if (e.code === 'Space') this.edgeArmed.add('capturePhoto');
      // Swallow keys we consume so the page does not scroll -- but never Tab,
      // which the DOM overlays need for focus navigation.
      if (
        e.code !== 'Tab' &&
        // Enter (capture photo) must still activate focused menu buttons.
        e.code !== 'Enter' &&
        e.code !== 'NumpadEnter' &&
        !(e.ctrlKey && e.code === 'KeyW') &&
        (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code) ||
          this.isBound(e.code))
      ) {
        e.preventDefault();
      }
    };
    const onKeyUp = (e: KeyboardEvent) => this.keys.delete(e.code);
    const onBlur = () => {
      this.padSuspended = true;
      this.padNeedsBaseline = true;
      this.clear();
    };
    const onWindowFocus = () => {
      this.padSuspended = false;
      this.padNeedsBaseline = true;
    };
    const onVisibility = () => {
      this.padNeedsBaseline = true;
      if (document.hidden) {
        this.clear();
      }
    };
    const onFocus = (e: FocusEvent) => {
      if (isEditing(e.target)) this.clear();
    };
    const onMouseDown = (e: MouseEvent) => {
      if (e.button === 0) this.mouseDown = true;
    };
    const onMouseUp = () => {
      this.mouseDown = false;
    };
    const onMouseMove = (e: MouseEvent) => {
      // Drag anywhere, or move freely once mouse-look is on (pointer lock).
      if (!this.mouseDown && !this.mouseLook) return;
      this.state.lookDx += e.movementX;
      this.state.lookDy += e.movementY;
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    window.addEventListener('focus', onWindowFocus);
    const doc = typeof document === 'undefined' ? null : document;
    doc?.addEventListener('visibilitychange', onVisibility);
    doc?.addEventListener('focusin', onFocus);
    const el: HTMLElement | Window = this.target ?? window;
    el.addEventListener('mousedown', onMouseDown as EventListener);
    window.addEventListener('mouseup', onMouseUp);
    window.addEventListener('mousemove', onMouseMove);
    const onWheel = (e: WheelEvent) => {
      this.wheelDelta += e.deltaY;
      e.preventDefault();
    };
    this.target?.addEventListener('wheel', onWheel, { passive: false });

    this.disposers = [
      () => window.removeEventListener('keydown', onKeyDown),
      () => window.removeEventListener('keyup', onKeyUp),
      () => window.removeEventListener('blur', onBlur),
      () => window.removeEventListener('focus', onWindowFocus),
      () => doc?.removeEventListener('visibilitychange', onVisibility),
      () => doc?.removeEventListener('focusin', onFocus),
      () => el.removeEventListener('mousedown', onMouseDown as EventListener),
      () => window.removeEventListener('mouseup', onMouseUp),
      () => window.removeEventListener('mousemove', onMouseMove),
      () => this.target?.removeEventListener('wheel', onWheel),
    ];
  }

  dispose(): void {
    for (const d of this.disposers) d();
    this.disposers = [];
    this.clear();
    this.padIndex = null;
    this.padPressed.clear();
    this.padSuspended = false;
    this.padNeedsBaseline = false;
  }

  /** Interruptions discard piloting and queued actions; a new press starts again. */
  clear(): void {
    this.keys.clear();
    this.edgeArmed.clear();
    this.touchHeld.clear();
    for (const axis of ['throttle', 'yaw', 'pitch', 'ballast'] as const) {
      this.touchAxes[axis] = 0;
      this.state[axis] = 0;
    }
    this.state.scan = this.state.pingHeld = false;
    this.mouseDown = false;
    this.endFrame();
  }

  private isBound(code: string): boolean {
    return this.actions.some((a) => a.keys.includes(code));
  }

  /** True while any key bound to `id` is held. */
  isDown(id: ActionId): boolean {
    const keys = this.byId.get(id)?.keys;
    if (!keys) return false;
    for (const k of keys) if (this.keys.has(k)) return true;
    return false;
  }

  private axis(negative: ActionId, positive: ActionId): number {
    return (this.isDown(positive) ? 1 : 0) - (this.isDown(negative) ? 1 : 0);
  }

  /**
   * Inject a key press/release. Used by the Playwright playtest harness and by
   * unit tests; the real listeners funnel into the same two sets.
   */
  injectKey(code: string, down: boolean): void {
    if (down) {
      if (this.keys.has(code)) return;
      this.keys.add(code);
      for (const action of this.actions) {
        if (action.keys.includes(code)) this.edgeArmed.add(action.id);
      }
      if (code === 'Space') this.edgeArmed.add('capturePhoto');
    } else {
      this.keys.delete(code);
    }
  }

  // ---------------------------------------------------------------- sample

  /** Recompute the normalised state. Call once per frame, before physics. */
  sample(): InputState {
    const s = this.state;
    s.throttle = this.axis('thrustReverse', 'thrustForward');
    s.yaw = this.axis('yawPort', 'yawStarboard');
    s.pitch = this.axis('pitchDown', 'pitchUp');
    s.ballast = this.axis('ballastFlood', 'ballastBlow');
    s.scan = this.isDown('scan');
    s.pingHeld = this.isDown('ping') || this.touchHeld.has('ping');

    // On-screen controls override like a deflected stick.
    const ta = this.touchAxes;
    if (ta.throttle) s.throttle = ta.throttle;
    if (ta.yaw) s.yaw = ta.yaw;
    // Touch pitch is an attitude to hold, not a rate: 0 here means "level".
    s.pitchAim = this.touchActive ? ta.pitch : null;
    if (!this.touchActive && ta.pitch) s.pitch = ta.pitch;
    if (ta.ballast) s.ballast = ta.ballast;
    if (this.touchHeld.has('scan')) s.scan = true;

    if (this.edgeArmed.size) {
      if (this.edgeArmed.has('toggleCamera')) s.toggleCamera = true;
      if (this.edgeArmed.has('resetCamera')) s.resetCamera = true;
      if (this.edgeArmed.has('toggleSonar')) s.toggleSonar = true;
      if (this.edgeArmed.has('toggleLights')) s.toggleLights = true;
      if (this.edgeArmed.has('cycleSimSpeed')) s.cycleSimSpeed = true;
      if (this.edgeArmed.has('togglePhotoMode')) s.togglePhotoMode = true;
      if (this.edgeArmed.has('capturePhoto')) s.capturePhoto = true;
      if (this.edgeArmed.has('ping')) s.ping = true;
      if (this.edgeArmed.has('toggleJournal')) s.toggleGuide = true;
      this.edgeArmed.clear();
    }

    // Gamepad overrides whenever a stick or button is actually deflected.
    let pads: (Gamepad | null)[] | undefined;
    try {
      pads = typeof navigator !== 'undefined' ? navigator.getGamepads?.() : undefined;
    } catch {
      // Browser policy can deny this optional API; keep keyboard and touch usable.
    }
    const pad = pads ? [...pads].find((p) => p?.connected) : null;
    this.gamepadActive = false;
    if (pad) {
      if (this.padIndex !== pad.index) this.padPressed.clear();
      this.padIndex = pad.index;
      const pressed = new Set<number>();
      pad.buttons.forEach((button, index) => {
        if (button.pressed) pressed.add(index);
      });
      // RAF may have stopped while unfocused. Baseline the first returning
      // sample so a press made in another app cannot replay a shortcut here.
      const edge = (index: number): boolean =>
        !this.padNeedsBaseline && pressed.has(index) && !this.padPressed.has(index);
      // Visibility loss need not deliver blur; a background poll must stay neutral.
      if (!this.padSuspended && !(typeof document !== 'undefined' && document.hidden)) {
        // W3C standard mapping: 0/1 left stick, 2/3 right stick.
        const [lx = 0, ly = 0, , ry = 0] = pad.axes;
        const yaw = applyDeadZone(lx);
        const throttle = applyDeadZone(-ly);
        const pitch = applyDeadZone(-ry);
        if (yaw) s.yaw = yaw;
        if (throttle) s.throttle = throttle;
        if (pitch) {
          s.pitch = pitch;
          s.pitchAim = null;
        }
        const up = pad.buttons[0]?.value ?? 0; // A / cross
        const down = pad.buttons[1]?.value ?? 0; // B / circle
        const ballast = applyDeadZone(up - down);
        if (ballast) s.ballast = ballast;
        if (edge(3)) s.toggleCamera = true; // Y
        if (edge(2)) s.toggleLights = true; // X
        s.scan = s.scan || (pad.buttons[5]?.pressed ?? false); // RB
        s.pingHeld = s.pingHeld || (pad.buttons[4]?.pressed ?? false);
        if (edge(8)) s.toggleSonar = true; // Back / view
        if (edge(9)) s.togglePhotoMode = true; // Start
        if (edge(12)) s.cycleSimSpeed = true; // D-pad up
        if (edge(13)) s.resetCamera = true; // D-pad down
        if (edge(14)) s.toggleGuide = true; // D-pad left (Journal)
        if (edge(4)) s.capturePhoto = s.ping = true; // LB: the shutter in photo mode, else the ping
        this.gamepadActive = Boolean(yaw || throttle || pitch || ballast || pressed.size);
      }
      this.padPressed = pressed;
    } else {
      this.padIndex = null;
      this.padPressed.clear();
    }
    this.padNeedsBaseline = false;
    // Keep polling pad edges during editing so a held menu press cannot fire
    // on return to play, but let the focused editor own every input source.
    if (typeof document !== 'undefined' && isEditing(document.activeElement)) {
      this.clear();
      this.gamepadActive = false;
    }
    return s;
  }

  /** Clear per-frame edge/accumulated values. Call at the end of each frame. */
  endFrame(): void {
    const s = this.state;
    s.lookDx = 0;
    s.lookDy = 0;
    this.wheelDelta = 0;
    s.toggleCamera = false;
    s.resetCamera = false;
    s.toggleSonar = false;
    s.toggleLights = false;
    s.cycleSimSpeed = false;
    s.togglePhotoMode = false;
    s.capturePhoto = false;
    s.toggleGuide = false;
    s.ping = false;
  }
}

function isEditing(target: EventTarget | null | undefined): boolean {
  const t = target as HTMLElement | null | undefined;
  return !!t && (['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName) || t.isContentEditable);
}

function safeStorage(): BindingStore | null {
  try {
    const ls = (globalThis as { localStorage?: BindingStore }).localStorage;
    return ls ?? null;
  } catch {
    // Accessing localStorage throws outright in some privacy modes.
    return null;
  }
}

/** `KeyW` -> `W`, `ShiftLeft` -> `Shift`, `ArrowUp` -> `Up`. */
export function keyLabel(code: string): string {
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  if (code.startsWith('Arrow')) return code.slice(5);
  if (code === 'ShiftLeft' || code === 'ShiftRight') return 'Shift';
  if (code === 'ControlLeft' || code === 'ControlRight') return 'Ctrl';
  return code;
}
