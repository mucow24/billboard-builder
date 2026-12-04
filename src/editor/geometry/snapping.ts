import type { GuideLine, SnapRect } from '../document/documentTypes';
import { handleSides, type ResizeHandle } from './handles';

/**
 * How near, in screen pixels, an edge or a centre must come to a line to snap
 * to it. Divide by the zoom to compare it with canvas units.
 */
export const SNAP_THRESHOLD = 8;

const ROTATION_EPSILON = 0.001;

export function isMultipleOf90(degrees: number): boolean {
  const normalized = ((degrees % 360) + 360) % 360;
  return (
    normalized < ROTATION_EPSILON ||
    Math.abs(normalized - 90) < ROTATION_EPSILON ||
    Math.abs(normalized - 180) < ROTATION_EPSILON ||
    Math.abs(normalized - 270) < ROTATION_EPSILON ||
    Math.abs(normalized - 360) < ROTATION_EPSILON
  );
}

/**
 * The lines a gesture can snap to: the x of each vertical line and the y of
 * each horizontal one. A gesture builds them once, at the press, and keeps
 * them to its end. Order matters: of two lines equally near, the earlier
 * wins, and the order is the stage, then each sibling, then any lines the
 * gesture adds of its own (crop mode's).
 */
export interface SnapCandidates {
  vertical: number[];
  horizontal: number[];
}

/** Snapping as one move applies it: the lines, and the threshold in canvas units at the zoom of the move. */
export interface Snap {
  candidates: SnapCandidates;
  threshold: number;
}

export interface SnapResult {
  rect: SnapRect;
  guides: GuideLine[];
}

/**
 * The stage's edges and centre lines, then each sibling box's, in the order
 * given. The boxes are the siblings' axis-aligned bounds on the stage.
 */
export function buildSnapCandidates(siblingBoxes: SnapRect[], stageRect: SnapRect): SnapCandidates {
  const vertical = [0, stageRect.width / 2, stageRect.width];
  const horizontal = [0, stageRect.height / 2, stageRect.height];
  for (const rect of siblingBoxes) {
    vertical.push(rect.x, rect.x + rect.width / 2, rect.x + rect.width);
    horizontal.push(rect.y, rect.y + rect.height / 2, rect.y + rect.height);
  }
  return { vertical, horizontal };
}

interface NearestLine {
  delta: number;
  position: number;
}

/**
 * The line nearest to any of the values, within the threshold. A tie goes to
 * the first found, taking each value in turn against every line.
 */
function nearestLine(values: number[], lines: number[], threshold: number): NearestLine | null {
  let best: NearestLine | null = null;
  for (const value of values) {
    for (const position of lines) {
      const delta = position - value;
      if (Math.abs(delta) <= threshold && (best === null || Math.abs(delta) < Math.abs(best.delta))) {
        best = { delta, position };
      }
    }
  }
  return best;
}

/** Moves a box so that its nearest edge or centre, on each axis, lands on a line. */
export function getSnappedRect(rect: SnapRect, candidates: SnapCandidates, threshold: number): SnapResult {
  const vertical = nearestLine(
    [rect.x, rect.x + rect.width / 2, rect.x + rect.width],
    candidates.vertical,
    threshold,
  );
  const horizontal = nearestLine(
    [rect.y, rect.y + rect.height / 2, rect.y + rect.height],
    candidates.horizontal,
    threshold,
  );
  const guides: GuideLine[] = [];
  if (vertical) {
    guides.push({ orientation: 'vertical', position: vertical.position });
  }
  if (horizontal) {
    guides.push({ orientation: 'horizontal', position: horizontal.position });
  }
  return {
    rect: {
      ...rect,
      x: vertical ? rect.x + vertical.delta : rect.x,
      y: horizontal ? rect.y + horizontal.delta : rect.y,
    },
    guides,
  };
}

/** Snaps the edges a resize handle moves, each to its nearest line; the other edges stay. */
export function getResizeSnappedRect(
  rect: SnapRect,
  candidates: SnapCandidates,
  handle: ResizeHandle,
  threshold: number,
): SnapResult {
  const sides = handleSides(handle);
  const edges = {
    left: rect.x,
    right: rect.x + rect.width,
    top: rect.y,
    bottom: rect.y + rect.height,
  };
  const guides: GuideLine[] = [];
  const verticalEdge = sides.left ? 'left' : sides.right ? 'right' : null;
  if (verticalEdge) {
    const best = nearestLine([edges[verticalEdge]], candidates.vertical, threshold);
    if (best) {
      edges[verticalEdge] += best.delta;
      guides.push({ orientation: 'vertical', position: best.position });
    }
  }
  const horizontalEdge = sides.top ? 'top' : sides.bottom ? 'bottom' : null;
  if (horizontalEdge) {
    const best = nearestLine([edges[horizontalEdge]], candidates.horizontal, threshold);
    if (best) {
      edges[horizontalEdge] += best.delta;
      guides.push({ orientation: 'horizontal', position: best.position });
    }
  }
  return {
    rect: {
      x: edges.left,
      y: edges.top,
      width: edges.right - edges.left,
      height: edges.bottom - edges.top,
    },
    guides,
  };
}

/** One coordinate snapped to its nearest line of one orientation, or null when none is in range. */
export function snapValue(
  value: number,
  orientation: 'vertical' | 'horizontal',
  candidates: SnapCandidates,
  threshold: number,
): { value: number; guide: GuideLine } | null {
  const best = nearestLine([value], candidates[orientation], threshold);
  if (!best) {
    return null;
  }
  return {
    value: value + best.delta,
    guide: { orientation, position: best.position },
  };
}
