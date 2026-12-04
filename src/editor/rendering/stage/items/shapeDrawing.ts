import { FillGradient, Matrix, type Graphics } from 'pixi.js';

import { computeGradientTextureMatrix } from '../../../geometry/gradientGeometry';
import type { ShapeDrawing, ShapeFill, ShapeOutline } from '../../../geometry/shapeDrawing';

/** Length in texels of the colour strip a gradient is sampled from (Pixi's default). */
const GRADIENT_TEXTURE_SIZE = 256;

/** A gradient fill as Pixi draws it, in the shape's own box. */
function buildPixiGradient(fill: ShapeFill & { type: 'gradient' }): FillGradient {
  // Pixi mirrors a gradient whose line runs right-and-up or left-and-down
  // when it builds the texture that shapes are filled with. So the texture is
  // built from a plain left-to-right line, which Pixi gets right, and then
  // laid along the real line with our own matrix.
  const grad = new FillGradient({
    type: 'linear',
    start: { x: 0, y: 0 },
    end: { x: 1, y: 0 },
    colorStops: [
      { offset: 0, color: fill.from },
      { offset: 1, color: fill.to },
    ],
    textureSpace: 'global',
    textureSize: GRADIENT_TEXTURE_SIZE,
  });
  grad.buildGradient();
  const m = computeGradientTextureMatrix(fill.line, GRADIENT_TEXTURE_SIZE);
  grad.transform = new Matrix(m.a, m.b, m.c, m.d, m.tx, m.ty);
  return grad;
}

function traceOutline(g: Graphics, outline: ShapeOutline): void {
  switch (outline.type) {
    case 'rect':
      g.rect(0, 0, outline.width, outline.height);
      return;
    case 'roundRect':
      g.roundRect(0, 0, outline.width, outline.height, outline.radius);
      return;
    case 'ellipse':
      g.ellipse(outline.rx, outline.ry, outline.rx, outline.ry);
      return;
    case 'path':
      for (const segment of outline.segments) {
        switch (segment.type) {
          case 'move':
            g.moveTo(segment.x, segment.y);
            break;
          case 'line':
            g.lineTo(segment.x, segment.y);
            break;
          case 'quad':
            g.quadraticCurveTo(segment.cx, segment.cy, segment.x, segment.y);
            break;
          case 'close':
            g.closePath();
            break;
        }
      }
  }
}

/** Draws a shape (`buildShapeDrawing`) into `g`, in place of what it held. */
export function drawShape(g: Graphics, drawing: ShapeDrawing | null): void {
  g.clear();
  if (!drawing) return;
  traceOutline(g, drawing.outline);
  if (drawing.fill) g.fill(drawing.fill.type === 'solid' ? drawing.fill.color : buildPixiGradient(drawing.fill));
  if (drawing.stroke) {
    g.stroke({ color: drawing.stroke.color, width: drawing.stroke.width, join: drawing.stroke.join });
  }
}
