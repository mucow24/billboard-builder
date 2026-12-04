import type { Point } from './transform2d';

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
