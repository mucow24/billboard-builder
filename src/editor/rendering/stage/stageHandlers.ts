import type { StagePointerEvent } from '../interaction/stageTypes';

interface BuildStageSceneHandlersParams {
  handleScenePointerUp: () => boolean;
  handleStagePointerMove: (event: StagePointerEvent) => void;
  handleStageMouseUp: (event: StagePointerEvent) => void;
  zoomInFromWheel: (point: { x: number; y: number }, deltaY: number) => void;
}

export function buildStageSceneHandlers({
  handleScenePointerUp,
  handleStagePointerMove,
  handleStageMouseUp,
  zoomInFromWheel,
}: BuildStageSceneHandlersParams) {
  return {
    onStageMouseMove(event: StagePointerEvent) {
      handleStagePointerMove(event);
    },
    onStageMouseUp(event: StagePointerEvent) {
      if (handleScenePointerUp()) {
        return;
      }
      handleStageMouseUp(event);
    },
    onStageWheel(event: StagePointerEvent) {
      // The page never sees the wheel: the canvas's own listener cancels it
      // (keepWheelFromPage), as this one, which Pixi calls from a passive
      // listener, cannot.
      const nativeEvent = event.nativeEvent as WheelEvent;
      const pointer = event.viewportPointer;
      // A sideways scroll (Shift+wheel, a tilt wheel, a trackpad swipe) has
      // no zoom direction: only a mostly vertical one zooms.
      if (!pointer || Math.abs(nativeEvent.deltaY) <= Math.abs(nativeEvent.deltaX)) {
        return;
      }
      zoomInFromWheel(pointer, nativeEvent.deltaY);
    },
  };
}
