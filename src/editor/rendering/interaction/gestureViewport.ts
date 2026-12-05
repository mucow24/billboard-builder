import type { Point } from '../../geometry/transform2d';
import type {
  GestureContext,
  GestureEffect,
  GestureState,
  PointerSample,
  PressTarget,
  StepResult,
  ViewportBox,
  ZoomBoxGesture,
} from './gestureTypes';
import { isSession } from './gestureTypes';
import { zoomBoxPastMin } from './slop';

/*
 * Pan and the zoom box (docs/reviews/e6-gesture-machine-types.md, section 3,
 * 4.5): the presses that start them, and their moves and releases, in
 * viewport space. Today's rules from stage/viewport/useCanvasViewport.ts and
 * stage/stageHandlers.ts, moved as they are.
 */

const MIDDLE_BUTTON = 1;

const result = (state: GestureState, effects: GestureEffect[]): StepResult => ({ state, effects, consumed: false });

/** The crop overlay's targets: the Zoom tool leaves them to crop mode. */
const isCropTarget = (target: PressTarget) =>
  target.kind === 'crop-frame-handle' || target.kind === 'crop-image-handle' || target.kind === 'crop-image';

/**
 * The first press rule: a middle press pans whatever it lands on, and so do
 * the Hand tool and Space held with no session under way (crop mode's
 * targets too, the declared commit "Hand or Space over crop targets"); the
 * Zoom tool's left press starts a zoom box from anything but a crop target,
 * and its other buttons do nothing. Null: the press is not the viewport's.
 * A pan starts from `startPan`, the press's pan as set (B40).
 */
export function pressViewport(
  state: GestureState,
  target: PressTarget,
  at: PointerSample,
  button: number,
  altKey: boolean,
  startPan: Point,
  ctx: GestureContext,
): StepResult | null {
  const pan = (): StepResult => result({ ...state, gesture: { kind: 'pan', start: at.viewport, startPan } }, []);
  if (button === MIDDLE_BUTTON || ctx.tool === 'pan' || (ctx.spaceHeld && !isSession(state.gesture))) {
    return pan();
  }
  if (isCropTarget(target)) {
    return null;
  }
  if (ctx.tool === 'zoom') {
    if (button !== 0) {
      return result(state, []);
    }
    const start = at.viewport;
    return result({ ...state, gesture: { kind: 'zoom-box', start, current: start, zoomOut: altKey, boxing: false } }, []);
  }
  return null;
}

/** The pointer kept inside the viewport, so the box never reaches past what is on screen. */
function clampToViewport(point: Point, ctx: GestureContext): Point {
  const { width, height } = ctx.viewport.size;
  return { x: Math.min(Math.max(point.x, 0), width), y: Math.min(Math.max(point.y, 0), height) };
}

/** The box between two corners. */
export function boxFromCorners(a: Point, b: Point): ViewportBox {
  return { left: Math.min(a.x, b.x), top: Math.min(a.y, b.y), width: Math.abs(b.x - a.x), height: Math.abs(b.y - a.y) };
}

/** The zoom box at a new point: once past the minimum drag it stays a box for the rest of the press. */
function zoomBoxAt(gesture: ZoomBoxGesture, point: Point): ZoomBoxGesture {
  const boxing = gesture.boxing || zoomBoxPastMin(gesture.start, point);
  return { ...gesture, current: point, boxing };
}

/** A move of a pan or a zoom box; null for any other gesture. */
export function moveViewport(state: GestureState, at: PointerSample, ctx: GestureContext): StepResult | null {
  const { gesture } = state;
  if (gesture.kind === 'pan') {
    const pan = {
      x: gesture.startPan.x + (at.viewport.x - gesture.start.x),
      y: gesture.startPan.y + (at.viewport.y - gesture.start.y),
    };
    return result(state, [{ kind: 'set-pan', pan }]);
  }
  if (gesture.kind === 'zoom-box') {
    return result({ ...state, gesture: zoomBoxAt(gesture, clampToViewport(at.viewport, ctx)) }, []);
  }
  return null;
}

/**
 * The release of a pan (it stays where it is) or a zoom box. Released as a
 * click, the box zooms one step around where it started (out with Alt);
 * dragged, it zooms to the box, unless the box was dragged back to almost
 * nothing, which is dropped. A zoom hands the tool back to Select.
 */
export function releaseViewport(state: GestureState, at: PointerSample, ctx: GestureContext): StepResult | null {
  const { gesture } = state;
  if (gesture.kind === 'pan') {
    return result({ ...state, gesture: { kind: 'idle' } }, []);
  }
  if (gesture.kind !== 'zoom-box') {
    return null;
  }
  const done: GestureState = { ...state, gesture: { kind: 'idle' } };
  const last = zoomBoxAt(gesture, clampToViewport(at.viewport, ctx));
  if (!last.boxing) {
    return result(done, [{ kind: 'zoom-step', around: last.start, zoomOut: last.zoomOut }, { kind: 'set-tool', tool: 'select' }]);
  }
  if (!zoomBoxPastMin(last.start, last.current)) {
    return result(done, []);
  }
  return result(done, [{ kind: 'zoom-to-box', box: boxFromCorners(last.start, last.current) }, { kind: 'set-tool', tool: 'select' }]);
}

/** A zoom box ends when the tool is no longer Zoom (context-changed). */
export function zoomBoxFollowsTool(state: GestureState, ctx: GestureContext): GestureState {
  return state.gesture.kind === 'zoom-box' && ctx.tool !== 'zoom' ? { ...state, gesture: { kind: 'idle' } } : state;
}
