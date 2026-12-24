/**
 * Pointer and keyboard locks: fullscreen
 * keyboard lock (so Ctrl+W steers instead of closing the tab), pointer-look
 * capture with its "Click to resume mouse look" hint, pause when the lock is
 * lost, and the one-time Ctrl+W tip.
 */

import { shouldPauseAfterPointerLookLoss, shouldRequestPointerLook } from '../../core/Input.js';
import type { GameSystem } from '../System.js';
import { Disposables } from '../Disposables.js';

export function createPointerSystem(): GameSystem {
  const cleanup = new Disposables();
  let disposed = false;
  let pointerLookWasBlocked = true;
  let wasFrozen = false;
  let pointerLookBlocked: () => boolean = () => true;
  let updatePointerLookHint: () => void = () => {};
  let pointerLookHint: HTMLDivElement | null = null;
  return {
    name: 'pointer',
    dispose: () => {
      disposed = true;
      cleanup.dispose();
    },
    init(ctx) {
      const { canvas, input, app } = ctx;
      let keyboardLocked = false;
      const lockKeyboard = async (): Promise<void> => {
        const keyboard = (
          navigator as Navigator & {
            keyboard?: { lock?: (keys: string[]) => Promise<void>; unlock?: () => void };
          }
        ).keyboard;
        if (disposed || !document.fullscreenElement || !keyboard?.lock) return;
        try {
          keyboardLocked = true;
          await keyboard.lock(['ControlLeft', 'ControlRight', 'KeyW']);
          // A gesture may finish after the page's runtime has been torn down.
          if (disposed) keyboard.unlock?.();
        } catch {
          keyboard.unlock?.();
        }
      };
      // Asked for on every frozen frame, and the browser call is not free.
      const unlockKeyboard = (): void => {
        if (!keyboardLocked) return;
        keyboardLocked = false;
        (navigator as Navigator & { keyboard?: { unlock?: () => void } }).keyboard?.unlock?.();
      };
      ctx.keyboard = { lock: lockKeyboard, unlock: unlockKeyboard };
      cleanup.add(() => {
        unlockKeyboard();
        if (document.pointerLockElement === canvas) document.exitPointerLock?.();
        input.setMouseLook(false);
      });
      cleanup.listen(document, 'fullscreenchange', () => {
        if (document.fullscreenElement) void lockKeyboard();
        else unlockKeyboard();
      });

      // Pointer look.
      const hint = document.createElement('div');
      pointerLookHint = hint;
      hint.className = 'd3-pointer-look-hint';
      hint.textContent = 'Click to resume mouse look';
      hint.hidden = true;
      hint.style.cssText =
        'position:fixed;left:50%;bottom:5.5rem;transform:translateX(-50%);z-index:25;' +
        'padding:.35rem .7rem;border-radius:4px;background:#061318cc;color:#d8eef0;' +
        'font:12px sans-serif;pointer-events:none';
      document.body.append(hint);
      cleanup.add(() => hint.remove());
      pointerLookBlocked = (): boolean =>
        app.state !== 'dive' ||
        // A click can land while the dive is still being built; photo mode is made last of these.
        !ctx.photoMode ||
        ctx.pause.isOpen ||
        ctx.settingsScreen.isOpen ||
        ctx.descent.active ||
        ctx.discovery.guide.isOpen ||
        !!ctx.closeUp?.isOpen ||
        ctx.discovery.debrief.isOpen ||
        (ctx.discovery.reveal?.active ?? false) ||
        (ctx.missionRouter?.frozen ?? false) ||
        (ctx.missionRouter?.debriefOpen ?? false) ||
        ctx.photoMode.active;
      let pointerLockPending = false;
      const pointerLockEvents = new Disposables();
      cleanup.add(() => {
        // The legacy void API settles only by event; disposal cannot cancel its request.
        if (!pointerLockPending) pointerLockEvents.dispose();
      });
      let swallowPointerLookClick = false;
      updatePointerLookHint = (): void => {
        hint.hidden =
          !shouldRequestPointerLook(
            input.pointerLookEnabled,
            app.state === 'dive',
            pointerLookBlocked(),
            document.pointerLockElement === canvas,
          ) || pointerLockPending;
      };
      ctx.pointerLook = { updateHint: () => updatePointerLookHint() };
      const requestPointerLook = (): void => {
        if (
          pointerLockPending ||
          !shouldRequestPointerLook(
            input.pointerLookEnabled,
            app.state === 'dive',
            pointerLookBlocked(),
            document.pointerLockElement === canvas,
          )
        )
          return;
        pointerLockPending = true;
        updatePointerLookHint();
        try {
          void canvas
            .requestPointerLock()
            ?.then(() => {
              if (disposed) {
                pointerLockEvents.dispose();
                if (document.pointerLockElement === canvas) document.exitPointerLock?.();
              }
            })
            .catch(() => {
              pointerLockPending = false;
              if (disposed) pointerLockEvents.dispose();
              else updatePointerLookHint();
            });
        } catch {
          pointerLockPending = false;
          updatePointerLookHint();
        }
      };
      pointerLockEvents.listen(document, 'pointerlockchange', () => {
        const locked = document.pointerLockElement === canvas;
        pointerLockPending = false;
        if (disposed) {
          pointerLockEvents.dispose();
          if (locked) document.exitPointerLock?.();
          return;
        }
        const wasLocked = input.pointerLookActive;
        input.setMouseLook(locked);
        if (
          !locked &&
          shouldPauseAfterPointerLookLoss(
            input.pointerLookEnabled,
            wasLocked,
            app.state === 'dive',
            pointerLookBlocked(),
          )
        ) {
          ctx.setAppState('pause');
        }
        updatePointerLookHint();
      });
      pointerLockEvents.listen(document, 'pointerlockerror', () => {
        pointerLockPending = false;
        if (disposed) pointerLockEvents.dispose();
        else updatePointerLookHint();
      });
      cleanup.listen(document, 'click', () => {
        if (pointerLookWasBlocked && !pointerLookBlocked()) requestPointerLook();
        pointerLookWasBlocked = pointerLookBlocked();
        updatePointerLookHint();
      });
      cleanup.listen(
        canvas,
        'mousedown',
        (event) => {
          if (event.button !== 0 || hint.hidden) return;
          event.preventDefault();
          event.stopImmediatePropagation();
          swallowPointerLookClick = true;
          requestPointerLook();
        },
        true,
      );
      cleanup.listen(
        canvas,
        'click',
        (event) => {
          if (swallowPointerLookClick) {
            event.preventDefault();
            event.stopImmediatePropagation();
            swallowPointerLookClick = false;
          }
        },
        true,
      );

      // Ctrl+W tip: dismissible during active driving; hidden under modals and after dismiss.
      let ctrlTipDismissedForever = false;
      try {
        ctrlTipDismissedForever =
          JSON.parse(localStorage.getItem('subexplorer.tips.v1') ?? '{}').ctrlW === true;
      } catch {
        /* A session-only tip is still useful. */
      }
      let ctrlTipDismissedThisDive = false;
      let ctrlTipArmed = false;
      const ctrlTip = document.createElement('div');
      ctrlTip.className = 'hud-ctrl-tip';
      ctrlTip.hidden = true;
      ctrlTip.innerHTML = '<span>Ctrl+W may close this tab. Use C or fullscreen.</span>';
      const dismissCtrlTip = (persist: boolean): void => {
        ctrlTipArmed = false;
        ctrlTipDismissedThisDive = true;
        ctrlTip.hidden = true;
        if (!persist) return;
        ctrlTipDismissedForever = true;
        try {
          localStorage.setItem('subexplorer.tips.v1', JSON.stringify({ ctrlW: true }));
        } catch {
          /* Private storage is optional. */
        }
      };
      const dismissTip = document.createElement('button');
      dismissTip.type = 'button';
      dismissTip.textContent = 'Dismiss';
      dismissTip.addEventListener('click', () => dismissCtrlTip(true));
      const fullscreenTip = document.createElement('button');
      fullscreenTip.type = 'button';
      fullscreenTip.textContent = 'Fullscreen';
      fullscreenTip.addEventListener('click', () => {
        void canvas.requestFullscreen?.().catch(() => {});
        dismissCtrlTip(false);
      });
      ctrlTip.append(fullscreenTip, dismissTip);
      document.body.append(ctrlTip);
      cleanup.add(() => ctrlTip.remove());
      const ctrlTipBlocked = (c: typeof ctx, frozen: boolean): boolean =>
        c.app.state !== 'dive' ||
        frozen ||
        c.pause.isOpen ||
        c.settingsScreen.isOpen ||
        c.descent.active ||
        c.discovery.guide.isOpen ||
        !!c.closeUp?.isOpen ||
        c.discovery.debrief.isOpen ||
        (c.discovery.reveal?.active ?? false) ||
        (c.missionRouter?.frozen ?? false) ||
        (c.missionRouter?.debriefOpen ?? false) ||
        c.photoMode.active;
      const syncCtrlTip = (c: typeof ctx, frozen: boolean): void => {
        const blocked = ctrlTipBlocked(c, frozen);
        ctrlTip.hidden =
          blocked ||
          ctrlTipDismissedForever ||
          ctrlTipDismissedThisDive ||
          !ctrlTipArmed ||
          c.app.state !== 'dive' ||
          frozen;
      };
      cleanup.add(
        ctx.bus.on('mission:started', () => {
          ctrlTipDismissedThisDive = false;
          ctrlTipArmed = false;
          ctrlTip.hidden = true;
        }),
      );
      cleanup.listen(window, 'keydown', (e) => {
        const target = e.target as HTMLElement | null;
        if (
          ctrlTipDismissedForever ||
          ctrlTipDismissedThisDive ||
          !(e.ctrlKey && e.key.toLowerCase() === 'w') ||
          e.repeat ||
          ctrlTipBlocked(ctx, ctx.missionRouter?.frozen ?? false) ||
          (target &&
            (target.tagName === 'INPUT' ||
              target.tagName === 'TEXTAREA' ||
              target.isContentEditable))
        )
          return;
        ctrlTipArmed = true;
        syncCtrlTip(ctx, ctx.missionRouter?.frozen ?? false);
      });
      ctx.pointerLook.syncCtrlTip = (frozen: boolean) => syncCtrlTip(ctx, frozen);
    },
    frame: {
      'gate.pointer': (f, ctx) => {
        // A modal or pause releases the mouse.
        if (f.frozen && document.pointerLockElement === ctx.canvas) document.exitPointerLock?.();
        // Show the resume hint once nothing blocks pointer look.
        if (pointerLookWasBlocked && !pointerLookBlocked()) updatePointerLookHint();
        pointerLookWasBlocked = pointerLookBlocked();
        if (pointerLookWasBlocked && pointerLookHint) pointerLookHint.hidden = true;
        // D-INPUT-HUD: re-take the keyboard lock when play resumes.
        if (wasFrozen && !f.frozen) void ctx.keyboard.lock();
        wasFrozen = f.frozen;
        ctx.pointerLook.syncCtrlTip?.(f.frozen);
      },
    },
  };
}
