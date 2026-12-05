import type { Point } from '../../geometry/transform2d';

interface BuildStageSceneHandlersParams {
  zoomInFromWheel: (point: Point, deltaY: number) => void;
}

export function buildStageSceneHandlers({
  zoomInFromWheel,
}: BuildStageSceneHandlersParams) {
  return {
    /** A wheel over the stage, with the viewport point Pixi gave it. */
    onStageWheel(nativeEvent: WheelEvent, viewportPoint: Point) {
      // The page never sees the wheel: the canvas's own listener cancels it
      // (keepWheelFromPage), as this one, which Pixi calls from a passive
      // listener, cannot.
      // A sideways scroll (Shift+wheel, a tilt wheel, a trackpad swipe) has
      // no zoom direction: only a mostly vertical one zooms.
      if (Math.abs(nativeEvent.deltaY) <= Math.abs(nativeEvent.deltaX)) {
        return;
      }
      zoomInFromWheel(viewportPoint, nativeEvent.deltaY);
    },
  };
}
