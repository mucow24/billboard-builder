import { useCallback } from 'react';
import type { FederatedEvent } from 'pixi.js';

/**
 * Wrap a handler for a federated event property of a Pixi container.
 *
 * @pixi/react sets event handlers as `container.onwheel = fn` properties.
 * PixiJS calls these properties during ALL propagation phases (capture,
 * at-target, bubble). When the cursor is over a child display object the
 * handler fires twice: once in capture and once in bubble. The wrapper skips
 * the capture phase so the handler fires exactly once.
 */
export function useBubblePhaseHandler<E extends FederatedEvent>(
  handler: (event: E) => void,
): (event: E) => void {
  return useCallback(
    (e: E) => {
      if (e.eventPhase === e.CAPTURING_PHASE) return;
      handler(e);
    },
    [handler],
  );
}
