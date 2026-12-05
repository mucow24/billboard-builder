import { renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { FederatedEvent } from 'pixi.js';

import { useBubblePhaseHandler } from './useBubblePhaseHandler';

// The phase constants as Pixi's FederatedEvent has them (the DOM's values).
const eventIn = (eventPhase: number) =>
  ({ eventPhase, CAPTURING_PHASE: 1, AT_TARGET: 2, BUBBLING_PHASE: 3 }) as unknown as FederatedEvent;

describe('useBubblePhaseHandler', () => {
  it('hands the handler the event at the target and in the bubble phase, once each', () => {
    const handler = vi.fn();
    const { result } = renderHook(() => useBubblePhaseHandler(handler));
    const atTarget = eventIn(2);
    const bubbling = eventIn(3);
    result.current(atTarget);
    result.current(bubbling);
    expect(handler.mock.calls).toEqual([[atTarget], [bubbling]]);
  });

  it('skips the capture phase, so a press on a child reaches the root once', () => {
    const handler = vi.fn();
    const { result } = renderHook(() => useBubblePhaseHandler(handler));
    result.current(eventIn(1));
    expect(handler).not.toHaveBeenCalled();
  });
});
