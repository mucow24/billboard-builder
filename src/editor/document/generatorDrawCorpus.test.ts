// @vitest-environment node
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { createFakeContext2D } from '../../test/fakeCanvasContext';
import { getGenerator } from '../generators';
import { parseProjectDocument } from './documentSchema';
import type { GeneratorCanvasItem } from './documentTypes';
import { collectLeafItems } from './sceneGraph';

// Saved generator layers draw as they did. `legacy-generators-2026-12.json`
// in the golden document corpus was saved by main before the generators
// gained new settings (Back height, offsets, shapes, gradients). Each of its
// layers is opened through the real load path and drawn, and what it paints
// is compared with what main's code painted, recorded beside it.
//
// What is compared is where paint lands on the canvas: every path point,
// rectangle and gradient is taken through the context's transform at the
// time, and every paint records the style it paints with. So a draw that
// reaches the same pixels by other calls (a translate of 0, a rotation of 0)
// still matches, and one that moves anything by more than a billionth of a
// pixel does not.
//
// To record (only from main's code, or for a change that means to move
// paint, whose diff then shows what moved):
//
//   RECORD_GENERATOR_DRAWS=1 npx vitest run src/editor/document/generatorDrawCorpus.test.ts

const FIXTURE = fileURLToPath(new URL('../../test/fixtures/documents/legacy-generators-2026-12.json', import.meta.url));
const RECORDING = fileURLToPath(new URL('../../test/fixtures/generator-draws/legacy-generators-2026-12.draws.json', import.meta.url));
const record = process.env.RECORD_GENERATOR_DRAWS === '1';

/** Distance, in canvas pixels or style units, below which two numbers are the same. */
const TOLERANCE = 1e-9;

type Op = [name: string, ...args: unknown[]];

interface Matrix {
  a: number;
  b: number;
  c: number;
  d: number;
  e: number;
  f: number;
}

function apply(m: Matrix, x: number, y: number): [number, number] {
  return [m.a * x + m.c * y + m.e, m.b * x + m.d * y + m.f];
}

/** Where on the canvas a generator puts paint, as a list of operations in canvas pixels. */
function drawnPaint(item: GeneratorCanvasItem, width: number, height: number): Op[] {
  const spec = getGenerator(item.generatorParams.generatorType);
  if (!spec) throw new Error(`No generator ${item.generatorParams.generatorType}`);
  const base = createFakeContext2D() as unknown as CanvasRenderingContext2D & Record<string, unknown>;
  const ops: Op[] = [];
  const gradients = new Map<object, Op>();
  const matrix = (): Matrix => base.getTransform();
  const style = (value: unknown): unknown => (typeof value === 'object' && value ? gradients.get(value) : value);
  const paintState = () => [
    style(base.fillStyle),
    style(base.strokeStyle),
    base.lineWidth,
    base.globalAlpha,
    base.globalCompositeOperation,
    base.filter,
  ];
  const point = (x: number, y: number) => apply(matrix(), x, y);
  const corners = (x: number, y: number, w: number, h: number) => [point(x, y), point(x + w, y), point(x + w, y + h), point(x, y + h)];
  const gradient = (op: Op, made: CanvasGradient): CanvasGradient => {
    const stops: unknown[] = [];
    const tagged = { addColorStop: (offset: number, color: string) => stops.push([offset, color]) } as CanvasGradient;
    gradients.set(tagged, [...op, stops]);
    void made;
    return tagged;
  };

  const handlers: Record<string, (...args: never[]) => unknown> = {
    beginPath: () => ops.push(['beginPath']),
    closePath: () => ops.push(['closePath']),
    moveTo: (x: number, y: number) => ops.push(['moveTo', ...point(x, y)]),
    lineTo: (x: number, y: number) => ops.push(['lineTo', ...point(x, y)]),
    rect: (x: number, y: number, w: number, h: number) => ops.push(['rect', ...corners(x, y, w, h)]),
    arc: (x: number, y: number, r: number, start: number, end: number) => {
      const m = matrix();
      ops.push(['arc', ...point(x, y), r * Math.hypot(m.a, m.b), start + Math.atan2(m.b, m.a), end + Math.atan2(m.b, m.a)]);
    },
    fill: () => ops.push(['fill', ...paintState()]),
    stroke: () => ops.push(['stroke', ...paintState()]),
    fillRect: (x: number, y: number, w: number, h: number) => ops.push(['fillRect', ...corners(x, y, w, h), ...paintState()]),
    clearRect: (x: number, y: number, w: number, h: number) => ops.push(['clearRect', ...corners(x, y, w, h)]),
    createLinearGradient: (x0: number, y0: number, x1: number, y1: number) =>
      gradient(['linear', ...point(x0, y0), ...point(x1, y1)], base.createLinearGradient(x0, y0, x1, y1)),
    createRadialGradient: (x0: number, y0: number, r0: number, x1: number, y1: number, r1: number) => {
      const scale = Math.hypot(matrix().a, matrix().b);
      return gradient(['radial', ...point(x0, y0), r0 * scale, ...point(x1, y1), r1 * scale], base.createRadialGradient(x0, y0, r0, x1, y1, r1));
    },
  };
  const ctx = new Proxy(base, {
    get(object, key) {
      if (typeof key === 'string' && key in handlers) {
        const handler = handlers[key];
        return (...args: never[]) => {
          const result = handler(...args);
          if (key.startsWith('create')) return result;
          (Reflect.get(object, key) as (...a: unknown[]) => unknown).apply(object, args);
          return undefined;
        };
      }
      const value = Reflect.get(object, key) as unknown;
      return typeof value === 'function' ? (value as (...a: unknown[]) => unknown).bind(object) : value;
    },
    set(object, key, value) {
      return Reflect.set(object, key, value);
    },
  });
  spec.draw(ctx, width, height, item.generatorParams, item.seed);
  return ops;
}

/** Whether two recorded values are the same, numbers within `TOLERANCE`. */
function same(a: unknown, b: unknown): boolean {
  if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b) <= TOLERANCE;
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((value, i) => same(value, b[i]));
  return a === b;
}

function firstDifference(actual: Op[], recorded: Op[]): string | null {
  for (let i = 0; i < Math.max(actual.length, recorded.length); i++) {
    if (!same(actual[i], recorded[i])) {
      return `operation ${i}: drew ${JSON.stringify(actual[i])}, recorded ${JSON.stringify(recorded[i])}`;
    }
  }
  return null;
}

const document = parseProjectDocument(JSON.parse(readFileSync(FIXTURE, 'utf8')));
const layers = document.nodes.flatMap(collectLeafItems).filter((item): item is GeneratorCanvasItem => item.kind === 'generator');

describe('generator layers saved before the 2026-12 extensions', () => {
  it('has its layers', () => {
    expect(layers.length).toBeGreaterThanOrEqual(20);
  });

  if (record) {
    it('records what they draw', () => {
      const draws = Object.fromEntries(layers.map((item) => [item.id, drawnPaint(item, document.canvas.width, document.canvas.height)]));
      writeFileSync(RECORDING, `${JSON.stringify(draws)}\n`);
    });
    return;
  }

  const recorded = existsSync(RECORDING) ? (JSON.parse(readFileSync(RECORDING, 'utf8')) as Record<string, Op[]>) : {};

  it.each(layers.map((item) => ({ id: item.id, item })))('$id draws as main drew it', ({ id, item }) => {
    expect(recorded[id], `No recording for ${id}`).toBeDefined();
    const drawn = drawnPaint(item, document.canvas.width, document.canvas.height);
    expect(drawn.length).toBeGreaterThan(0);
    expect(firstDifference(drawn, recorded[id])).toBeNull();
  });
});
