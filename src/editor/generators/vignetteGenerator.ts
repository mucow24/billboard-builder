import type { GeneratorSpec } from './index';

/**
 * Circle: a radial darkening, round whatever the canvas's shape (the one
 * vignette there was). Edges: darkening in from each edge, the two edges'
 * meeting in a hard right-angled corner. Rounded: the same, with the corners
 * rounded.
 */
export type VignetteShape = 'circle' | 'edges' | 'rounded';

export type VignetteGeneratorParams = {
  generatorType: 'vignette';
  intensity: number;
  vignetteShape: VignetteShape;
  /** How far in from the edges the darkening reaches, as a share of the shorter side. Edges and Rounded only. */
  vignetteSize: number;
};

/**
 * The most samples an edge vignette is worked out at along the canvas's
 * longer side. Its darkening rises in straight ramps, which a smoothed
 * drawing up from fewer samples keeps; past this a corner's crease would
 * blur by a pixel or so, on a canvas over 2048 px.
 */
const MAX_SAMPLES = 2048;

/**
 * How dark an Edges or Rounded vignette is at (x, y), from 0 (none) to 1 (as
 * dark as Intensity makes it), on a canvas of `width` by `height` whose
 * darkening reaches `reach` pixels in from each edge.
 *
 * Edges: the larger of how far into the reach of the nearest side and of
 * the nearest top or bottom the point is, so lines of equal darkness are
 * rectangles with square corners. Rounded: how far the point is from the
 * clear rectangle inside the reach, so they are rectangles whose corners
 * are rounded, with a radius up to `reach` at the edges.
 */
export function edgeVignetteDarkness(
  shape: 'edges' | 'rounded',
  x: number,
  y: number,
  width: number,
  height: number,
  reach: number,
): number {
  if (!(reach > 0)) return 0;
  const intoX = Math.max(0, reach - Math.min(x, width - x));
  const intoY = Math.max(0, reach - Math.min(y, height - y));
  const into = shape === 'edges' ? Math.max(intoX, intoY) : Math.hypot(intoX, intoY);
  return Math.min(1, into / reach);
}

let sampleCanvas: HTMLCanvasElement | null = null;

function drawEdgeVignette(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  params: VignetteGeneratorParams & { vignetteShape: 'edges' | 'rounded' },
): void {
  const reach = params.vignetteSize * Math.min(w, h);
  if (!(reach > 0)) return;
  const scale = Math.min(1, MAX_SAMPLES / Math.max(w, h));
  const columns = Math.max(1, Math.ceil(w * scale));
  const rows = Math.max(1, Math.ceil(h * scale));
  sampleCanvas ??= document.createElement('canvas');
  if (sampleCanvas.width !== columns) sampleCanvas.width = columns;
  if (sampleCanvas.height !== rows) sampleCanvas.height = rows;
  const sampleCtx = sampleCanvas.getContext('2d');
  if (!sampleCtx) return;

  const image = sampleCtx.createImageData(columns, rows);
  const data = image.data;
  // Each sample is the darkness at the centre of the area it covers.
  const stepX = w / columns;
  const stepY = h / rows;
  for (let row = 0; row < rows; row++) {
    const y = (row + 0.5) * stepY;
    for (let column = 0; column < columns; column++) {
      const x = (column + 0.5) * stepX;
      const darkness = edgeVignetteDarkness(params.vignetteShape, x, y, w, h, reach);
      // Black, as the Circle vignette is; only the alpha varies.
      data[(row * columns + column) * 4 + 3] = Math.round(255 * params.intensity * darkness);
    }
  }
  sampleCtx.putImageData(image, 0, 0);
  ctx.save();
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(sampleCanvas, 0, 0, w, h);
  ctx.restore();
}

export const vignetteGeneratorSpec: GeneratorSpec<VignetteGeneratorParams> = {
  type: 'vignette',
  label: 'Vignette',
  fields: [
    { key: 'intensity', label: 'Intensity', tooltip: 'How dark the edges get, from 0 (no darkening) to 1 (black).', type: 'range', min: 0, max: 1, step: 0.01, textMin: 0, textMax: 1, fileMin: 0, fileMax: 1 },
    {
      key: 'vignetteShape', label: 'Shape', type: 'choice',
      tooltip: 'Circle darkens toward a round edge whatever the canvas shape. Edges darkens in from each edge, meeting in square corners; Rounded rounds those corners.',
      options: [
        { key: 'circle', icon: '○', label: 'Circle' },
        { key: 'edges', icon: '□', label: 'Edges' },
        { key: 'rounded', icon: '▢', label: 'Rounded' },
      ],
    },
    { key: 'vignetteSize', label: 'Size', tooltip: "How far in from the edges the darkening reaches, as a share of the canvas's shorter side. Edges and Rounded only.", type: 'range', min: 0.05, max: 1, step: 0.01, textMin: 0, textMax: Infinity, fileMin: 0 },
  ],
  createDefaultParams(): VignetteGeneratorParams {
    return {
      generatorType: 'vignette',
      intensity: 0.12,
      vignetteShape: 'circle',
      vignetteSize: 0.35,
    };
  },
  draw(ctx, w, h, params) {
    if (params.intensity <= 0) return;
    if (params.vignetteShape !== 'circle') {
      drawEdgeVignette(ctx, w, h, { ...params, vignetteShape: params.vignetteShape });
      return;
    }
    const grad = ctx.createRadialGradient(
      w * 0.5,
      h * 0.5,
      Math.min(w, h) * 0.15,
      w * 0.5,
      h * 0.5,
      Math.max(w, h) * 0.75,
    );
    grad.addColorStop(0, 'rgba(0,0,0,0)');
    grad.addColorStop(1, `rgba(0,0,0,${params.intensity})`);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);
  },
};
