/**
 * How far a zoom the stage reports may be from the one asked for and still be
 * it. A zoom typed into the HUD after Fit comes back a float's error away
 * (0.25 as 0.24999999254941963 on the render reference), so an exact compare
 * waited for a value that never came.
 */
export const ZOOM_TOLERANCE = 1e-6;

/** Whether the stage's `actual` zoom is the `wanted` one. */
export function zoomsMatch(actual: number, wanted: number): boolean {
  return Math.abs(actual - wanted) <= ZOOM_TOLERANCE;
}
