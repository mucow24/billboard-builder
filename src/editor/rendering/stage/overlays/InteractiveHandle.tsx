import { useCallback, useMemo } from 'react';
import { Graphics, Rectangle } from 'pixi.js';
import type { FederatedPointerEvent } from 'pixi.js';

import {
  getResizeHandleCursor,
  handleTakesPress,
  isResizeHandle,
  type HandleFreeCore,
} from '../overlayGeometry';
import { HANDLE_REACH_IN_RADII } from './overlayStyle';

const HANDLE_FILL_ALPHA = 0.95;
const HANDLE_STROKE = 0x0f172a;

// Resize handles take their cursor from the way they drag (getResizeHandleCursor).
const HANDLE_CURSORS: Record<string, string> = {
  rotater: 'crosshair',
  'polygon-vertex': 'move',
  'polygon-edge-add': 'crosshair',
};

export interface InteractiveHandleProps {
  // The Pixi label: metadata only, read by the e2e test harness.
  label: string;
  name: string;
  x: number;
  y: number;
  radius: number;
  strokeWidth: number;
  fillColor: number;
  // Draws a small "+" over the disc: the polygon edge-split affordance.
  plusGlyph: boolean;
  // The middle of the selection box, where presses stay with the item. On a
  // box small on screen the handles would otherwise cover all of it, and the
  // item could be neither dragged nor double-clicked. Null for handles that
  // belong to no box.
  freeCore: HandleFreeCore | null;
  // False shows the stage's cursor over the handle, as the Hand and Zoom
  // tools need. It comes from the scene's last render, so it only sets the
  // cursor: whether a press is the handle's is `passPress`'s to decide.
  interactive: boolean;
  // Asked first on every press (see PixiSelectionOverlayProps.passHandlePress).
  passPress: ((e: FederatedPointerEvent) => boolean) | null;
  // Of the box the handle belongs to, in degrees: a resize cursor turns with it.
  rotation: number;
  onMouseDown: (e: FederatedPointerEvent) => void;
}

/** A disc a press on the canvas can grab: a resize, rotate, vertex or edge handle. */
export function InteractiveHandle({
  label,
  name,
  x,
  y,
  radius,
  strokeWidth,
  fillColor,
  plusGlyph,
  freeCore,
  interactive,
  passPress,
  rotation,
  onMouseDown,
}: InteractiveHandleProps) {
  const draw = useCallback(
    (g: Graphics) => {
      g.clear();
      g.circle(0, 0, radius);
      g.fill({ color: fillColor, alpha: HANDLE_FILL_ALPHA });
      g.stroke({ color: HANDLE_STROKE, width: strokeWidth });
      if (plusGlyph) {
        g.moveTo(-radius / 2, 0);
        g.lineTo(radius / 2, 0);
        g.moveTo(0, -radius / 2);
        g.lineTo(0, radius / 2);
        g.stroke({ color: HANDLE_STROKE, width: strokeWidth });
      }
    },
    [radius, strokeWidth, fillColor, plusGlyph],
  );

  const hitArea = useMemo(() => {
    const reach = radius * HANDLE_REACH_IN_RADII;
    if (!freeCore) return new Rectangle(-reach, -reach, reach * 2, reach * 2);
    const handleCenter = { x, y };
    return {
      contains: (localX: number, localY: number) =>
        handleTakesPress({ x: localX, y: localY }, handleCenter, reach, freeCore),
    };
  }, [radius, freeCore, x, y]);

  const handleMouseDown = useCallback(
    (e: FederatedPointerEvent) => {
      if (passPress !== null && passPress(e)) return;
      onMouseDown(e);
    },
    [passPress, onMouseDown],
  );

  // The handle takes presses under every tool: an eventMode that followed the
  // tool or the pan key would lag behind them by the scene's late commit.
  let cursor = 'inherit';
  if (interactive) {
    cursor = isResizeHandle(name) ? getResizeHandleCursor(name, rotation) : (HANDLE_CURSORS[name] ?? 'pointer');
  }
  return (
    <pixiGraphics
      label={label}
      x={x}
      y={y}
      draw={draw}
      eventMode="static"
      hitArea={hitArea}
      cursor={cursor}
      onMouseDown={handleMouseDown}
    />
  );
}
