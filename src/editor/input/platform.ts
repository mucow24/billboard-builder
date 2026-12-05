/*
 * Whether the editor runs on macOS (or iOS), where Cmd is the key that Ctrl is
 * elsewhere. Read at the listeners and handed on: the gesture machine's step
 * never reads it (rendering/interaction/modifiers.ts, `modifiersOf`). Read on
 * every call, not once at load, so a test can stand in another platform by
 * replacing `navigator.platform`.
 */
export function isMacPlatform(): boolean {
  return typeof navigator !== 'undefined' && /Mac|iPhone|iPad|iPod/.test(navigator.platform);
}
