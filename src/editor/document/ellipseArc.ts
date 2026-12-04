import type { EllipseCanvasItem } from './documentTypes';

/** The arc length, in degrees, of a whole ellipse: the most an ellipse has. */
export const FULL_ARC_LENGTH = 360;

/**
 * The least arc length, in degrees: an arc must have some length. The
 * inspector's number box takes values down to this, one decimal place.
 */
export const MIN_ARC_LENGTH = 0.1;

/** Whether an ellipse draws less than all of itself: a wedge or an arc. */
export function isPartialArc(item: Pick<EllipseCanvasItem, 'arcLength'>): boolean {
  return item.arcLength < FULL_ARC_LENGTH;
}

/** Whether an ellipse is open: its curve alone, with no fill. */
export function isOpenArc(item: { kind: string; arcClosed?: boolean }): boolean {
  return item.kind === 'ellipse' && item.arcClosed === false;
}
