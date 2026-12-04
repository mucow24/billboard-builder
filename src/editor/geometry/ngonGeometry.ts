/**
 * Regular-polygon vertex geometry, shared by the PixiJS renderer and the SVG
 * exporter so both tessellate an n-gon identically.
 *
 * Vertices are placed on the unit circle (even-sided polygons get a half-step
 * orientation offset so they sit flat-topped rather than point-topped), then the
 * point cloud is normalized to exactly fill the item's `[0,w] x [0,h]` box.
 */
export interface NgonPoint {
  x: number;
  y: number;
}

export function computeNgonPoints(
  width: number,
  height: number,
  sides: number,
): NgonPoint[] {
  const offset = sides % 2 === 0 ? -Math.PI / 2 - Math.PI / sides : -Math.PI / 2;
  const xs: number[] = [];
  const ys: number[] = [];
  for (let i = 0; i < sides; i++) {
    const angle = (2 * Math.PI * i) / sides + offset;
    xs.push(Math.cos(angle));
    ys.push(Math.sin(angle));
  }
  // Not Math.min(...xs): spreading a very large side count into the call
  // overflows the stack.
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < sides; i++) {
    minX = Math.min(minX, xs[i]);
    maxX = Math.max(maxX, xs[i]);
    minY = Math.min(minY, ys[i]);
    maxY = Math.max(maxY, ys[i]);
  }
  const rawW = maxX - minX;
  const rawH = maxY - minY;
  return xs.map((x, i) => ({
    x: ((x - minX) / rawW) * width,
    y: ((ys[i] - minY) / rawH) * height,
  }));
}
