import { useCallback } from 'react';
import type { FederatedPointerEvent, FederatedWheelEvent } from 'pixi.js';

import type { CanvasPointerEvent } from '../renderer/canvasRendererTypes';
import { normalizePixiEvent } from '../renderer/normalizePixiEvent';

/**
 * Wrap a stage handler for a federated event property of a Pixi container.
 *
 * @pixi/react sets event handlers as `container.onwheel = fn` properties.
 * PixiJS calls these properties during ALL propagation phases (capture,
 * at-target, bubble). When the cursor is over a child display object the
 * handler fires twice: once in capture and once in bubble. The wrapper skips
 * the capture phase so the handler fires exactly once.
 */
export function useBubblePhaseHandler(
  handler: (event: CanvasPointerEvent) => void,
): (event: FederatedPointerEvent | FederatedWheelEvent) => void {
  return useCallback(
    (e: FederatedPointerEvent | FederatedWheelEvent) => {
      if (e.eventPhase === e.CAPTURING_PHASE) return;
      handler(normalizePixiEvent(e));
    },
    [handler],
  );
}
