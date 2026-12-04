import type { RenderBox } from './renderBox';
import { localToStage, type Point } from './transform2d';

/** The eight resize handles of a transform box, named for where they sit on it. */
export type ResizeHandle =
  | 'top-left'
  | 'top-center'
  | 'top-right'
  | 'middle-left'
  | 'middle-right'
  | 'bottom-left'
  | 'bottom-center'
  | 'bottom-right';

export const RESIZE_HANDLE_NAMES: ResizeHandle[] = [
  'top-left',
  'top-center',
  'top-right',
  'middle-left',
  'middle-right',
  'bottom-left',
  'bottom-center',
  'bottom-right',
];

/** The edges of a box a handle moves: a corner moves two, a side handle one. */
export interface HandleSides {
  left: boolean;
  right: boolean;
  top: boolean;
  bottom: boolean;
}

const HANDLE_SIDES: Record<ResizeHandle, HandleSides> = {
  'top-left': { left: true, right: false, top: true, bottom: false },
  'top-center': { left: false, right: false, top: true, bottom: false },
  'top-right': { left: false, right: true, top: true, bottom: false },
  'middle-left': { left: true, right: false, top: false, bottom: false },
  'middle-right': { left: false, right: true, top: false, bottom: false },
  'bottom-left': { left: true, right: false, top: false, bottom: true },
  'bottom-center': { left: false, right: false, top: false, bottom: true },
  'bottom-right': { left: false, right: true, top: false, bottom: true },
};

export function handleSides(handle: ResizeHandle): HandleSides {
  return HANDLE_SIDES[handle];
}

export function isCornerResizeHandle(handle: ResizeHandle): boolean {
  const sides = handleSides(handle);
  return (sides.left || sides.right) && (sides.top || sides.bottom);
}

/** A box by its four edges, in whatever axes the caller works in. */
export interface BoxEdges {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/**
 * The edges with only the handle's own edges moved to `point`: a corner sets
 * one vertical and one horizontal edge, a side handle one edge. A caller that
 * keeps a minimum size clamps the result.
 */
export function moveEdgesForHandle(edges: BoxEdges, handle: ResizeHandle, point: Point): BoxEdges {
  const sides = handleSides(handle);
  return {
    left: sides.left ? point.x : edges.left,
    top: sides.top ? point.y : edges.top,
    right: sides.right ? point.x : edges.right,
    bottom: sides.bottom ? point.y : edges.bottom,
  };
}

/**
 * A transform box: `local` is the box in its own axes, which are turned by
 * `rotation` degrees about `pivot` and have their origin there. An item's box
 * turns about its top-left corner (local x and y 0); a group's selection frame
 * about its centre (local x and y minus half its size).
 */
export interface TransformBox {
  local: RenderBox;
  pivot: Point;
  rotation: number;
}

/** The handles a transform box draws: the eight resize handles and the rotater. */
export type TransformBoxHandle = ResizeHandle | 'rotater';

/**
 * Where each handle of the box sits on the stage. The rotater stands
 * `rotateOffset` above the middle of the top edge, in the box's own axes.
 */
export function handlePointsForBox(
  box: TransformBox,
  rotateOffset: number
): Record<TransformBoxHandle, Point> {
  const { local } = box;
  const left = local.x;
  const centerX = local.x + local.width / 2;
  const right = local.x + local.width;
  const top = local.y;
  const middleY = local.y + local.height / 2;
  const bottom = local.y + local.height;
  const localPoints: Record<TransformBoxHandle, Point> = {
    'top-left': { x: left, y: top },
    'top-center': { x: centerX, y: top },
    'top-right': { x: right, y: top },
    'middle-left': { x: left, y: middleY },
    'middle-right': { x: right, y: middleY },
    'bottom-left': { x: left, y: bottom },
    'bottom-center': { x: centerX, y: bottom },
    'bottom-right': { x: right, y: bottom },
    rotater: { x: centerX, y: top - rotateOffset },
  };

  return Object.fromEntries(
    Object.entries(localPoints).map(([name, point]) => [
      name,
      localToStage(point, box.pivot, box.rotation),
    ])
  ) as Record<TransformBoxHandle, Point>;
}

/** The centre of the box on the stage. */
export function transformBoxCenter(box: TransformBox): Point {
  return localToStage(
    { x: box.local.x + box.local.width / 2, y: box.local.y + box.local.height / 2 },
    box.pivot,
    box.rotation
  );
}
