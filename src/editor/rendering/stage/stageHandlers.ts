import type { StagePointerEvent } from '../interaction/stageTypes';
import type { CanvasTool } from '../../document/documentTypes';

interface BuildStageSceneHandlersParams {
  activeTool: CanvasTool;
  handleScenePointerUp: () => boolean;
  handleStageMouseDown: (event: StagePointerEvent) => void;
  handleStagePointerMove: (event: StagePointerEvent) => void;
  handleStageMouseUp: (event: StagePointerEvent) => void;
  hasActiveSession: boolean;
  isPanGesture: (event: MouseEvent, hasActiveSession: boolean) => boolean;
  startPanDrag: (pointer: { x: number; y: number }) => void;
  startZoomToolGesture: (pointer: { x: number; y: number }, zoomOut: boolean) => void;
  zoomInFromWheel: (point: { x: number; y: number }, deltaY: number) => void;
}

export function buildStageSceneHandlers({
  activeTool,
  handleScenePointerUp,
  handleStageMouseDown,
  handleStagePointerMove,
  handleStageMouseUp,
  hasActiveSession,
  isPanGesture,
  startPanDrag,
  startZoomToolGesture,
  zoomInFromWheel,
}: BuildStageSceneHandlersParams) {
  return {
    onStageMouseDown(event: StagePointerEvent) {
      const pointer = event.viewportPointer;
      const nativeEvent = event.nativeEvent as MouseEvent;
      if (pointer && isPanGesture(nativeEvent, hasActiveSession)) {
        nativeEvent.preventDefault();
        startPanDrag(pointer);
        return;
      }
      if (activeTool === 'zoom' && pointer) {
        if (nativeEvent.button === 0) {
          startZoomToolGesture(pointer, Boolean(nativeEvent.altKey));
        }
        return;
      }
      handleStageMouseDown(event);
    },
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
