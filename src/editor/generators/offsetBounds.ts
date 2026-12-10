import type { GeneratorFieldBoundsContext } from './index';

/**
 * How far a pattern that is moved in pixels (Burst's centre, the bands, the
 * perspective grid) can travel on its slider, either way, as a share of the
 * canvas size: the whole canvas plus a margin. The box takes any offset.
 */
const OFFSET_RANGE = 0.75;

export function offsetXBounds({ canvasWidth }: GeneratorFieldBoundsContext) {
  const reach = Math.round(canvasWidth * OFFSET_RANGE);
  return { min: -reach, max: reach };
}

export function offsetYBounds({ canvasHeight }: GeneratorFieldBoundsContext) {
  const reach = Math.round(canvasHeight * OFFSET_RANGE);
  return { min: -reach, max: reach };
}
