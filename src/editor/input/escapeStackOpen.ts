/*
 * Whether anything is on the popovers' Escape stack: a popover, a menu, a
 * dialog. While something is, crop mode leaves Escape to it (decided by Mike,
 * 2026-12-04: the menu closes first, and a second Escape leaves crop mode).
 *
 * One writer: ui/popover/useEscapeStack.ts, from the stack's layout effects as
 * entries come and go, so the flag changes only once the render that closes
 * a popover has run, never inside the listener that closes it. One reader:
 * the Escape listener of rendering/interaction/useCanvasInteractionSession.ts,
 * which may not import ui. src/test/setup.ts resets it after each test.
 */

let open = false;

/** Whether anything was on the Escape stack as of its last change. */
export function escapeStackOpen(): boolean {
  return open;
}

export function setEscapeStackOpen(next: boolean): void {
  open = next;
}
