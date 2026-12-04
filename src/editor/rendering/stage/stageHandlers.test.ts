import { describe, expect, it, vi } from 'vitest';

import type { CanvasPointerEvent } from '../renderer/canvasRendererTypes';

import { buildStageSceneHandlers } from './stageHandlers';

function wheel(deltaX: number, deltaY: number) {
  const zoomInFromWheel = vi.fn();
  const handlers = buildStageSceneHandlers({
    activeTool: 'select',
    handleScenePointerUp: () => false,
    handleStageMouseDown: vi.fn(),
    handleStagePointerMove: vi.fn(),
    handleStageMouseUp: vi.fn(),
    hasActiveSession: false,
    isPanGesture: () => false,
    startPanDrag: vi.fn(),
    startZoomToolGesture: vi.fn(),
    zoomInFromWheel,
  });
  const nativeEvent = new WheelEvent('wheel', { deltaX, deltaY, cancelable: true });
  handlers.onStageWheel({
    nativeEvent,
    viewportPointer: { x: 10, y: 20 },
  } as unknown as CanvasPointerEvent);
  return { zoomInFromWheel, defaultPrevented: nativeEvent.defaultPrevented };
}

describe('onStageWheel', () => {
  it('zooms with a vertical wheel', () => {
    expect(wheel(0, -100).zoomInFromWheel).toHaveBeenCalledWith({ x: 10, y: 20 }, -100);
    expect(wheel(10, 100).zoomInFromWheel).toHaveBeenCalledWith({ x: 10, y: 20 }, 100);
  });

  it.each([
    [100, 0],
    [-100, 0],
    [120, 10],
    [0, 0],
  ])('does not zoom with a sideways wheel (deltaX %d, deltaY %d)', (deltaX, deltaY) => {
    expect(wheel(deltaX, deltaY).zoomInFromWheel).not.toHaveBeenCalled();
  });

  it('leaves keeping the wheel from the page to the canvas', () => {
    // Pixi calls this handler from a passive listener, where cancelling does
    // nothing but log an error: the canvas's own listener does it
    // (keepWheelFromPage.test.ts), for a sideways wheel as well.
    expect(wheel(0, 100).defaultPrevented).toBe(false);
    expect(wheel(100, 0).defaultPrevented).toBe(false);
  });
});
