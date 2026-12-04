/** One frame at 60 Hz, in ms. */
export const VSYNC_MS = 1000 / 60;

/**
 * How much longer than one frame a gap between frames may be and still be an
 * ordinary frame: on the probe's machine ordinary frames come 17 to 20 ms
 * apart.
 */
export const STALL_MARGIN_MS = 4;

/**
 * The whole wait in `gaps` (the times between frames' ends, in ms): what every
 * gap longer than a frame and the margin adds beyond one frame, added up. It
 * counts work done outside Pixi's frames, as React's and the 2D canvas's is,
 * and work spread over several frames; ordinary frames count nothing.
 */
export function stallMs(gaps: readonly number[]): number {
  return gaps.reduce((sum, ms) => (ms > VSYNC_MS + STALL_MARGIN_MS ? sum + ms - VSYNC_MS : sum), 0);
}
