import { mulberry32 } from './random';
import { MAX_GENERATOR_COUNT } from './generatorLimits';
import type { GeneratorSpec } from './index';

export type ShapeTypeKey = 'rect' | 'diamond' | 'triangle' | 'circle' | 'bar';

export type ShapesGeneratorParams = {
  generatorType: 'shapes';
  accentColor: string;
  bandColorA: string;
  bandColorB: string;
  shapeTypes: Record<ShapeTypeKey, boolean>;
  count: number;
  shapeMinSize: number;
  shapeMaxSize: number;
  rotation: number;
  opacity: number;
  shapeOutline: number;
  shapeMix: number;
  seedOverride: number | null;
};

const SHAPE_KEYS: ShapeTypeKey[] = ['rect', 'diamond', 'triangle', 'circle', 'bar'];

function drawRectShape(ctx: CanvasRenderingContext2D, w: number, h: number, fill: boolean): void {
  ctx.beginPath();
  ctx.rect(-w / 2, -h / 2, w, h);
  if (fill) { ctx.fill(); } else { ctx.stroke(); }
}

function drawDiamondShape(ctx: CanvasRenderingContext2D, size: number, fill: boolean): void {
  ctx.beginPath();
  ctx.moveTo(0, -size / 2);
  ctx.lineTo(size / 2, 0);
  ctx.lineTo(0, size / 2);
  ctx.lineTo(-size / 2, 0);
  ctx.closePath();
  if (fill) { ctx.fill(); } else { ctx.stroke(); }
}

function drawTriangleShape(ctx: CanvasRenderingContext2D, size: number, fill: boolean): void {
  ctx.beginPath();
  ctx.moveTo(0, -size / 2);
  ctx.lineTo(size / 2, size / 2);
  ctx.lineTo(-size / 2, size / 2);
  ctx.closePath();
  if (fill) { ctx.fill(); } else { ctx.stroke(); }
}

function drawCircleShape(ctx: CanvasRenderingContext2D, radius: number, fill: boolean): void {
  ctx.beginPath();
  ctx.arc(0, 0, radius, 0, Math.PI * 2);
  if (fill) { ctx.fill(); } else { ctx.stroke(); }
}

export const shapesGeneratorSpec: GeneratorSpec<ShapesGeneratorParams> = {
  type: 'shapes',
  label: 'Shapes',
  fields: [
    { key: 'accentColor', label: 'Accent Color', tooltip: 'Color used for a little under half of the shapes.', type: 'color' },
    { key: 'bandColorA', label: 'Color A', tooltip: 'One of two colors shared by the remaining shapes.', type: 'color' },
    { key: 'bandColorB', label: 'Color B', tooltip: 'The other color shared by the remaining shapes.', type: 'color' },
    {
      key: 'shapeTypes', label: 'Shape Types', type: 'toggleGroup',
      tooltip: 'Which kinds of shape are scattered. Turn at least one on.',
      options: [
        { key: 'rect', icon: '▭', label: 'Rect' },
        { key: 'diamond', icon: '◇', label: 'Diamond' },
        { key: 'triangle', icon: '△', label: 'Tri' },
        { key: 'circle', icon: '○', label: 'Circle' },
        { key: 'bar', icon: '▬', label: 'Bar' },
      ],
    },
    { key: 'count', label: 'Count', tooltip: 'Number of shapes drawn.', type: 'range', min: 1, max: 1024, step: 1, integer: true, textMin: 1, textMax: MAX_GENERATOR_COUNT, fileMin: 0, fileMax: MAX_GENERATOR_COUNT },
    { key: 'shapeMinSize', label: 'Min Size', tooltip: 'Smallest size a shape can be, in pixels.', type: 'range', min: 1, max: 384, step: 1, textMin: 1, textMax: Infinity, fileMin: 0 },
    { key: 'shapeMaxSize', label: 'Max Size', tooltip: 'Largest size a shape can be, in pixels.', type: 'range', min: 1, max: 384, step: 1, textMin: 1, textMax: Infinity, fileMin: 0 },
    { key: 'rotation', label: 'Rotation', tooltip: 'How far shapes are turned at random. 0 keeps them upright, 1 allows any angle.', type: 'range', min: 0, max: 1, step: 0.01, textMin: 0, textMax: 1, fileMin: 0 },
    { key: 'opacity', label: 'Shape opacity', tooltip: 'Transparency of the shapes, from 0 (invisible) to 1 (solid).', type: 'range', min: 0, max: 1, step: 0.01, textMin: 0, textMax: 1, fileMin: 0, fileMax: 1 },
    { key: 'shapeOutline', label: 'Outline Width', tooltip: 'Line thickness of the shapes drawn as outlines, in pixels.', type: 'range', min: 0, max: 24, step: 1, textMin: 0, textMax: Infinity, fileMin: 0 },
    { key: 'shapeMix', label: 'Fill Mix', tooltip: 'Share of shapes drawn solid rather than as outlines. 0 is all outlines, 1 is all solid.', type: 'range', min: 0, max: 1, step: 0.01, textMin: 0, textMax: 1, fileMin: 0, fileMax: 1 },
    { key: 'seedOverride', label: 'Seed Override', tooltip: "Fix the random pattern to a number of your choice. Leave at 0 to use the item's own random pattern.", type: 'optionalNumber', min: 0 },
  ],
  createDefaultParams(): ShapesGeneratorParams {
    return {
      generatorType: 'shapes',
      accentColor: '#ff2d95',
      bandColorA: '#8d1fff',
      bandColorB: '#30f2ff',
      shapeTypes: { rect: true, diamond: true, triangle: true, circle: true, bar: true },
      count: 12,
      shapeMinSize: 40,
      shapeMaxSize: 180,
      rotation: 0.5,
      opacity: 0.85,
      shapeOutline: 6,
      shapeMix: 0.7,
      seedOverride: null,
    };
  },
  draw(ctx, w, h, params, seed) {
    if (params.count <= 0 || params.opacity <= 0) return;
    const rng = mulberry32(params.seedOverride ?? seed);
    const types = SHAPE_KEYS.filter((key) => params.shapeTypes[key]);
    if (!types.length) return;

    ctx.save();
    ctx.globalAlpha = params.opacity;
    for (let i = 0; i < params.count; i++) {
      const x = rng() * w;
      const y = rng() * h;
      const size = params.shapeMinSize + rng() * Math.max(0, params.shapeMaxSize - params.shapeMinSize);
      const rotationAngle = (rng() - 0.5) * Math.PI * params.rotation * 2;
      const fill = rng() < params.shapeMix;
      const type = types[Math.floor(rng() * types.length)];
      const color =
        rng() < 0.45
          ? params.accentColor
          : rng() < 0.5
            ? params.bandColorA
            : params.bandColorB;

      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(rotationAngle);
      ctx.lineWidth = params.shapeOutline;
      ctx.strokeStyle = color;
      ctx.fillStyle = color;
      switch (type) {
        case 'rect':
          drawRectShape(ctx, size, size * (0.35 + rng() * 0.9), fill);
          break;
        case 'diamond':
          drawDiamondShape(ctx, size, fill);
          break;
        case 'triangle':
          drawTriangleShape(ctx, size, fill);
          break;
        case 'circle':
          drawCircleShape(ctx, size * 0.5, fill);
          break;
        case 'bar':
          drawRectShape(ctx, size * (1.2 + rng()), Math.max(8, size * 0.15), fill);
          break;
      }
      ctx.restore();
    }
    ctx.restore();
  },
};
