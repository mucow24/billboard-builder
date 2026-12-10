import { MAX_GENERATOR_COUNT } from './generatorLimits';
import type { GeneratorSpec } from './index';
import { offsetXBounds, offsetYBounds } from './offsetBounds';

export type PerspectiveGridGeneratorParams = {
  generatorType: 'perspectiveGrid';
  bandColorB: string;
  /** Height of the horizon, where the grid's lines meet: -1 the bottom of the canvas, 1 the top. */
  perspectiveBackHeight: number;
  perspectiveDepth: number;
  perspectiveNear: number;
  perspectiveExtent: number;
  thickness: number;
  perspectiveThicknessFalloff: number;
  perspectiveRows: number;
  /** Width of the grid's front edge, as a share of the canvas width. */
  perspectiveWidth: number;
  offsetX: number;
  offsetY: number;
  /** Degrees, around the centre of the canvas. */
  rotation: number;
};

/** Where the horizon sits, as a share of the canvas height from the top. */
export function horizonShare(backHeight: number): number {
  return (1 - backHeight) / 2;
}

function computePerspectiveNearY(horizonY: number, h: number, nearControl: number): number {
  if (nearControl <= 0) {
    const t = nearControl + 1;
    return horizonY + (1 - t) * (h - horizonY);
  }
  return horizonY - nearControl * horizonY;
}

export const perspectiveGridGeneratorSpec: GeneratorSpec<PerspectiveGridGeneratorParams> = {
  type: 'perspectiveGrid',
  label: 'Perspective Grid',
  fields: [
    { key: 'bandColorB', label: 'Grid Color', tooltip: 'Color of the grid lines.', type: 'color' },
    { key: 'perspectiveNear', label: 'Front height', tooltip: "Where the grid's front edge sits: -1 is the bottom of the canvas, 0 is the Back height, 1 is the top.", type: 'range', min: -1, max: 1, step: 0.01, textMin: -Infinity, textMax: Infinity },
    { key: 'perspectiveBackHeight', label: 'Back height', tooltip: 'Height of the horizon, where the grid lines meet: -1 is the bottom of the canvas, 0 the middle, 1 the top. Values outside that range put it off the canvas.', type: 'range', min: -1, max: 1, step: 0.01, textMin: -Infinity, textMax: Infinity, detent: { value: 0, threshold: 0.03 } },
    { key: 'perspectiveDepth', label: 'Depth Lines', tooltip: 'Number of lines running toward the horizon on each side of the center.', type: 'range', min: 2, max: 32, step: 1, integer: true, textMin: 1, textMax: MAX_GENERATOR_COUNT, fileMin: 1, fileMax: MAX_GENERATOR_COUNT },
    { key: 'perspectiveExtent', label: 'Depth', tooltip: 'How far the grid reaches from its front edge toward the horizon. 1 reaches the vanishing point.', type: 'range', min: 0, max: 1, step: 0.01, textMin: 0, textMax: 1 },
    { key: 'thickness', label: 'Thickness', tooltip: 'Width of the closest grid lines, in pixels.', type: 'range', min: 0.5, max: 12, step: 0.5, textMin: 0, textMax: Infinity, fileMin: 0 },
    { key: 'perspectiveThicknessFalloff', label: 'Falloff', tooltip: 'How much the lines thin out with distance. 0 keeps them all the same width.', type: 'range', min: 0, max: 2, step: 0.01, textMin: 0, textMax: Infinity, fileMin: 0 },
    { key: 'perspectiveRows', label: 'Rows', tooltip: 'Number of horizontal lines across the grid.', type: 'range', min: 0, max: 32, step: 1, integer: true, textMin: 0, textMax: MAX_GENERATOR_COUNT, fileMin: 0, fileMax: MAX_GENERATOR_COUNT },
    { key: 'perspectiveWidth', label: 'Width', tooltip: "Width of the grid's front edge, as a share of the canvas width: 1 spans the canvas.", type: 'range', min: 0, max: 2, step: 0.01, textMin: 0, textMax: Infinity, fileMin: 0 },
    { key: 'offsetX', label: 'Offset X', tooltip: 'Move the grid left or right, in pixels.', type: 'range', min: -512, max: 512, step: 1, textMin: -Infinity, textMax: Infinity, getBounds: offsetXBounds, detent: { value: 0, threshold: 4 } },
    { key: 'offsetY', label: 'Offset Y', tooltip: 'Move the grid up or down, in pixels.', type: 'range', min: -512, max: 512, step: 1, textMin: -Infinity, textMax: Infinity, getBounds: offsetYBounds, detent: { value: 0, threshold: 4 } },
    { key: 'rotation', label: 'Rotation', tooltip: 'Turn the grid around the center of the canvas, in degrees.', type: 'range', min: -180, max: 180, step: 1, textMin: -Infinity, textMax: Infinity, detent: { value: 0, threshold: 5 } },
  ],
  createDefaultParams(): PerspectiveGridGeneratorParams {
    return {
      generatorType: 'perspectiveGrid',
      bandColorB: '#30f2ff',
      perspectiveBackHeight: 0,
      perspectiveDepth: 14,
      // The bottom of the canvas: at 0, the horizon, the grid is one line (B85).
      perspectiveNear: -1,
      perspectiveExtent: 0.5,
      thickness: 2,
      perspectiveThicknessFalloff: 0.5,
      perspectiveRows: 16,
      // The width the grid always had.
      perspectiveWidth: 0.84,
      offsetX: 0,
      offsetY: 0,
      rotation: 0,
    };
  },
  draw(ctx, w, h, params) {
    const horizonY = h * horizonShare(params.perspectiveBackHeight);
    const vanishingX = w / 2;
    const closestY = computePerspectiveNearY(horizonY, h, params.perspectiveNear);
    const span = w * (params.perspectiveWidth / 2);
    const rows = Math.max(0, Math.floor(Number(params.perspectiveRows) || 0));
    const extent = Math.max(0, Math.min(1, Number(params.perspectiveExtent) || 0));
    const totalY = closestY - horizonY;
    const farY = closestY - totalY * extent;
    // A Thickness of 0 draws no lines (B55); one above 0 is drawn at 0.1 px at least.
    const thickness = Number(params.thickness);
    if (!(thickness > 0)) return;
    const baseThickness = Math.max(0.1, thickness);
    const thicknessFalloff = Math.max(0, Number(params.perspectiveThicknessFalloff) || 0);

    function thicknessAtDepth(depth: number): number {
      const d = Math.max(0, Math.min(1, depth));
      return Math.max(0.1, baseThickness * (1 - thicknessFalloff * d * 0.85));
    }

    ctx.save();
    // Moved and turned about the centre of the canvas. An unmoved, unturned
    // grid is drawn with no transform, as it was before it could move.
    if (params.offsetX !== 0 || params.offsetY !== 0 || params.rotation !== 0) {
      ctx.translate(w / 2 + params.offsetX, h / 2 + params.offsetY);
      ctx.rotate((params.rotation * Math.PI) / 180);
      ctx.translate(-w / 2, -h / 2);
    }
    ctx.strokeStyle = params.bandColorB;
    const verticalThickness = thicknessAtDepth(extent * 0.5);
    for (let i = -params.perspectiveDepth; i <= params.perspectiveDepth; i++) {
      const xNear = vanishingX + (i / params.perspectiveDepth) * span;
      const xFar = vanishingX + (xNear - vanishingX) * (1 - extent);
      ctx.beginPath();
      ctx.lineWidth = verticalThickness;
      ctx.moveTo(xNear, closestY);
      ctx.lineTo(xFar, farY);
      ctx.stroke();
    }
    if (extent <= 0.0001 || rows <= 0) {
      ctx.beginPath();
      ctx.lineWidth = baseThickness;
      ctx.moveTo(vanishingX - span, closestY);
      ctx.lineTo(vanishingX + span, closestY);
      ctx.stroke();
      ctx.restore();
      return;
    }
    for (let i = 0; i <= rows; i++) {
      const t = i / rows;
      const eased = 1 - Math.pow(1 - t, 2.3);
      const y = closestY - (closestY - farY) * eased;
      const widthFactor = 1 - eased * extent;
      const halfWidth = span * widthFactor;
      const depth = eased * extent;
      ctx.beginPath();
      ctx.lineWidth = thicknessAtDepth(depth);
      ctx.moveTo(vanishingX - halfWidth, y);
      ctx.lineTo(vanishingX + halfWidth, y);
      ctx.stroke();
    }
    ctx.restore();
  },
};
