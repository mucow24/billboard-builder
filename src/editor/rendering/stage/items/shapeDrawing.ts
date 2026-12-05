import { FillGradient, Matrix, type Graphics, type Texture } from 'pixi.js';

import { ellipseArcPieces } from '../../../geometry/ellipseArcGeometry';
import { computeGradientTextureMatrix } from '../../../geometry/gradientGeometry';
import type { ShapeDrawing, ShapeFill, ShapeOutline } from '../../../geometry/shapeDrawing';
import { GRADIENT_TEXTURE_SIZE, gradientOptions } from './useGradientStrip';

/**
 * A gradient fill as Pixi draws it, in the shape's own box: the colour strip
 * of its two colours (`useGradientStrip`), borrowed, laid along the line with
 * our own matrix.
 */
function pixiGradientOf(fill: ShapeFill & { type: 'gradient' }, strip: Texture): FillGradient {
  const grad = new FillGradient(gradientOptions(fill.from, fill.to));
  grad.texture = strip;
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
    case 'ellipseArc': {
      // Pixi's own elliptical arcs, which it cuts into a polygon once per
      // redraw, as it does a whole ellipse.
      const { rx, ry } = outline;
      const { start, ends } = ellipseArcPieces(rx, ry, outline.arcLength);
      if (outline.closed) {
        g.moveTo(rx, ry);
        g.lineTo(start.x, start.y);
      } else {
        g.moveTo(start.x, start.y);
      }
      for (const end of ends) g.arcToSvg(rx, ry, 0, 0, 1, end.x, end.y);
      if (outline.closed) g.closePath();
      return;
    }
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

/**
 * Draws a shape (`buildShapeDrawing`) into `g`, in place of what it held. A
 * gradient fill needs the strip of its colours; until there is one (the
 * render before `useGradientStrip`'s layout effect, never painted) the shape
 * is left empty.
 */
export function drawShape(g: Graphics, drawing: ShapeDrawing | null, strip: Texture | null): void {
  g.clear();
  if (!drawing) return;
  if (drawing.fill?.type === 'gradient' && !strip) return;
  traceOutline(g, drawing.outline);
  if (drawing.fill) {
    g.fill(drawing.fill.type === 'solid' ? drawing.fill.color : pixiGradientOf(drawing.fill, strip as Texture));
  }
  if (drawing.stroke) {
    g.stroke({ color: drawing.stroke.color, width: drawing.stroke.width, join: drawing.stroke.join });
  }
}
