import type { FederatedEvent } from 'pixi.js';

// The scene's root and the canvas's own drawings: a press on one of them is
// on the canvas surface or its backdrop, not on an item.
const CANVAS_SURFACE_LABELS = new Set([
  'canvas-surface',
  'canvas-background',
  'canvas-backdrop',
  'event-root',
]);

/** Whether a press the stage's root heard landed on the canvas surface or its backdrop. */
export function isCanvasSurface(event: Pick<FederatedEvent, 'target'>): boolean {
  return !event.target || CANVAS_SURFACE_LABELS.has(event.target.label);
}
