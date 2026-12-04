import type { Point } from '../../geometry/transform2d';

/*
 * The click slops: how far the pointer may travel before a press stops being
 * a click. One named function per place a slop is read, each with today's
 * comparator, so that no site changes at exactly the threshold. Thresholds
 * are screen pixels, compared with canvas-unit travel by dividing by the zoom.
 */

/** Travel, in screen pixels, up to which a press and release on an item or handle is a click. */
export const PICKUP_DRAG_THRESHOLD = 3;

/** Travel, in screen pixels, up to which a press with a create tool drops the default item. */
export const CREATE_CLICK_THRESHOLD = 4;

/** Travel, in screen pixels, after which a Shift-drag locks to its axis. */
const SHIFT_AXIS_LOCK_DISTANCE = 6;

const travel = (from: Point, to: Point) => Math.hypot(to.x - from.x, to.y - from.y);

/** A pending press has left its slop: its drag starts. */
export const leftSlop = (from: Point, to: Point, zoom: number) => travel(from, to) >= PICKUP_DRAG_THRESHOLD / zoom;

/** A pending press released here stayed a click; a drag that has never left its slop is still one. */
export const stayedClick = (from: Point, to: Point, zoom: number) => travel(from, to) < PICKUP_DRAG_THRESHOLD / zoom;

/** A press on a vertex handle moved it, so the release does not select the vertex. */
export const vertexMoved = (from: Point, to: Point, zoom: number) => travel(from, to) > PICKUP_DRAG_THRESHOLD / zoom;

/** A tap on a line's "+" stayed a tap, which inserts nothing. */
export const lineTapStayed = (from: Point, to: Point, zoom: number) => travel(from, to) <= PICKUP_DRAG_THRESHOLD / zoom;

/** A create press stayed a click, which drops the default item centred on it. */
export const createStayedClick = (from: Point, to: Point, zoom: number) =>
  travel(from, to) <= CREATE_CLICK_THRESHOLD / zoom;

/** Travel, in viewport pixels along either axis, at which a Zoom tool press becomes a box. */
const ZOOM_BOX_MIN_DRAG = 4;

/** A Zoom tool press has gone far enough, along either axis, to be a box; a box released short of it is dropped. */
export const zoomBoxPastMin = (from: Point, to: Point) =>
  Math.abs(to.x - from.x) >= ZOOM_BOX_MIN_DRAG || Math.abs(to.y - from.y) >= ZOOM_BOX_MIN_DRAG;

/**
 * The pointer, held since a press an item double-click may pair with, has gone
 * far enough, in screen pixels, for that press to be a drag: it pairs with
 * nothing (itemDoubleClick.ts).
 */
export const pairDragged = (from: Point, to: Point) => travel(from, to) >= PICKUP_DRAG_THRESHOLD;

/** A Shift-drag has gone far enough to lock to an axis. */
export const reachesAxisLock = (delta: Point, zoom: number) =>
  Math.hypot(delta.x, delta.y) >= SHIFT_AXIS_LOCK_DISTANCE / zoom;
