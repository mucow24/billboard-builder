import { FillGradient, Graphics, Texture } from 'pixi.js';
import { afterEach, describe, expect, it } from 'vitest';

import { computeGradientEndpoints } from '../../../color/gradientLine';
import { computeGradientTextureMatrix } from '../../../geometry/gradientGeometry';
import type { ShapeDrawing } from '../../../geometry/shapeDrawing';
import { callsNamed, createRecorder } from '../../../../test/recorder';
import { drawShape } from './shapeDrawing';

const made: Graphics[] = [];
function record(drawing: ShapeDrawing | null, strip: Texture | null = null) {
  const graphics = new Graphics();
  made.push(graphics);
  const { target, calls } = createRecorder(graphics);
  drawShape(target, drawing, strip);
  return calls;
}
afterEach(() => {
  for (const graphics of made.splice(0)) graphics.destroy();
});

const solid = { type: 'solid', color: '#ff0000' } as const;
const stroke = { color: '#112233', width: 4, join: 'miter' } as const;

describe('drawShape', () => {
  it('clears, traces the outline, fills, then strokes', () => {
    const calls = record({ outline: { type: 'rect', width: 80, height: 40 }, fill: solid, stroke });
    expect(calls).toEqual([
      ['clear'],
      ['rect', 0, 0, 80, 40],
      ['fill', '#ff0000'],
      ['stroke', { color: '#112233', width: 4, join: 'miter' }],
    ]);
  });

  it('traces a rounded rectangle and an ellipse from the corner of the box', () => {
    expect(record({ outline: { type: 'roundRect', width: 80, height: 40, radius: 6 }, fill: solid, stroke: null })).toEqual([
      ['clear'],
      ['roundRect', 0, 0, 80, 40, 6],
      ['fill', '#ff0000'],
    ]);
    expect(record({ outline: { type: 'ellipse', rx: 40, ry: 20 }, fill: solid, stroke: null })).toEqual([
      ['clear'],
      ['ellipse', 40, 20, 40, 20],
      ['fill', '#ff0000'],
    ]);
  });

  it('traces a path segment by segment, and leaves an unfilled one unfilled', () => {
    const calls = record({
      outline: {
        type: 'path',
        segments: [
          { type: 'move', x: 0, y: 0 },
          { type: 'line', x: 10, y: 0 },
          { type: 'quad', cx: 20, cy: 0, x: 20, y: 10 },
          { type: 'close' },
        ],
      },
      fill: null,
      stroke: { ...stroke, join: 'round' },
    });
    expect(calls).toEqual([
      ['clear'],
      ['moveTo', 0, 0],
      ['lineTo', 10, 0],
      ['quadraticCurveTo', 20, 0, 20, 10],
      ['closePath'],
      ['stroke', { color: '#112233', width: 4, join: 'round' }],
    ]);
  });

  it('traces a wedge from the centre with Pixi\'s elliptical arcs, and an open arc without the centre', () => {
    expect(
      record({ outline: { type: 'ellipseArc', rx: 40, ry: 20, arcLength: 90, closed: true }, fill: solid, stroke: null }),
    ).toEqual([
      ['clear'],
      ['moveTo', 40, 20],
      ['lineTo', 40, 0],
      ['arcToSvg', 40, 20, 0, 0, 1, 80, 20],
      ['closePath'],
      ['fill', '#ff0000'],
    ]);
    const open = record({
      outline: { type: 'ellipseArc', rx: 40, ry: 20, arcLength: 180, closed: false },
      fill: null,
      stroke: { ...stroke, join: 'round' },
    });
    expect(open.map(([name]) => name)).toEqual(['clear', 'moveTo', 'arcToSvg', 'arcToSvg', 'stroke']);
    expect(open[1]).toEqual(['moveTo', 40, 0]);
  });

  it('only clears for a shape with nothing to draw, or a gradient whose strip is not made yet', () => {
    expect(record(null)).toEqual([['clear']]);
    const line = { x0: 0, y0: 0, x1: 1, y1: 0 };
    const gradient = { type: 'gradient', from: '#ff0000', to: '#0000ff', line } as const;
    expect(record({ outline: { type: 'rect', width: 8, height: 4 }, fill: gradient, stroke })).toEqual([['clear']]);
  });

  it('fills a gradient with the borrowed strip, laid along the line with its own matrix', () => {
    const line = computeGradientEndpoints({ gradientEnabled: true, gradientAngle: 120 }, 80, 40);
    if (!line) throw new Error('no line');
    const strip = new Texture();
    const calls = record({
      outline: { type: 'rect', width: 80, height: 40 },
      fill: { type: 'gradient', from: '#ff0000', to: '#0000ff', line },
      stroke: null,
    }, strip);
    const [[gradient]] = callsNamed(calls, 'fill') as [[FillGradient]];
    expect(gradient).toBeInstanceOf(FillGradient);
    expect(gradient.texture).toBe(strip);
    expect(gradient.colorStops).toEqual([
      { offset: 0, color: '#ff0000ff' },
      { offset: 1, color: '#0000ffff' },
    ]);
    expect(gradient.start).toEqual({ x: 0, y: 0 });
    expect(gradient.end).toEqual({ x: 1, y: 0 });
    expect(gradient.textureSpace).toBe('global');
    const m = computeGradientTextureMatrix(line, 256);
    const t = gradient.transform;
    expect([t.a, t.b, t.c, t.d, t.tx, t.ty]).toEqual([m.a, m.b, m.c, m.d, m.tx, m.ty]);
  });
});
