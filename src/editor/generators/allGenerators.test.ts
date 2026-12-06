import { describe, expect, it } from 'vitest';

import { createFakeContext2D } from '../../test/fakeCanvasContext';
import { createRecorder, type RecordedCall } from '../../test/recorder';
import { flatGridGeneratorSpec } from './flatGridGenerator';
import { getAllGenerators, getGenerator, type GeneratorParams, type GeneratorSpec } from './index';

/**
 * What every generator promises, checked over the registry. Noise is the one
 * left out: it draws through a canvas it keeps in module state, so its checks
 * are in noiseGenerator.test.ts, where no other test has drawn it first.
 */
const specs = getAllGenerators().filter((spec) => spec.type !== 'noise');

type TableType = Exclude<GeneratorParams['generatorType'], 'noise'>;

/**
 * The field that turns each generator off at 0, so that it paints nothing.
 * Null where none does, with the reason.
 */
const OFF_AT_ZERO: Record<TableType, string | null> = {
  // No opacity, and the lowest Band Count accepted is 1.
  bands: null,
  burst: 'opacity',
  zigzags: 'opacity',
  // No opacity; the layer's own opacity hides it.
  flatGrid: null,
  // A Thickness of 0, typed or from a file, draws no lines (B55).
  perspectiveGrid: 'thickness',
  // Draws its lines at opacity 0 rather than skipping them: scanlinesGenerator.test.ts.
  scanlines: null,
  vignette: 'intensity',
  shapes: 'opacity',
};

// Small, so that a field at its slider maximum still draws quickly.
const WIDTH = 64;
const HEIGHT = 48;

/** The calls that put paint on the canvas. */
const PAINT = new Set(['fill', 'stroke', 'fillRect', 'strokeRect', 'fillText', 'strokeText', 'drawImage', 'putImageData']);

function withParams(spec: GeneratorSpec, overrides: Record<string, unknown> = {}): GeneratorParams {
  return { ...spec.createDefaultParams(), ...overrides } as GeneratorParams;
}

function draw(spec: GeneratorSpec, params: GeneratorParams = spec.createDefaultParams(), seed = 1): RecordedCall[] {
  const { target: ctx, calls } = createRecorder(createFakeContext2D());
  spec.draw(ctx, WIDTH, HEIGHT, params, seed);
  return calls;
}

function paints(calls: RecordedCall[]): RecordedCall[] {
  return calls.filter(([name]) => PAINT.has(name));
}

/** Every save is restored, and nothing is restored that was not saved. */
function expectSavesRestored(calls: RecordedCall[]): void {
  let depth = 0;
  for (const [name] of calls) {
    if (name === 'save') depth++;
    if (name === 'restore') depth--;
    expect(depth).toBeGreaterThanOrEqual(0);
  }
  expect(depth).toBe(0);
}

/** The calls given a number that is not finite, or a string with one in it (a blur of NaN px). */
function nonFiniteCalls(calls: RecordedCall[]): RecordedCall[] {
  return calls.filter(([, ...args]) =>
    args.some((arg) =>
      typeof arg === 'number' ? !Number.isFinite(arg) : typeof arg === 'string' && /NaN|Infinity/.test(arg),
    ),
  );
}

/** Each numeric field at each end of its slider, as the inspector sizes it for this canvas. */
const fieldEnds = specs.flatMap((spec) => {
  const params = spec.createDefaultParams();
  return spec.fields
    .filter((field) => field.type === 'range' || field.type === 'optionalNumber')
    .flatMap((field) => {
      const bounds = field.getBounds?.({ canvasWidth: WIDTH, canvasHeight: HEIGHT, params }) ?? {};
      const ends: [string, number | undefined][] = [
        ['minimum', bounds.min ?? field.min],
        ['maximum', bounds.max ?? field.max],
      ];
      return ends
        .filter((end): end is [string, number] => end[1] !== undefined)
        .map(([end, value]) => ({ name: `${spec.type}.${field.key} at its slider ${end}, ${value}`, spec, key: field.key, value }));
    });
});

const seeded = specs.filter((spec) => spec.fields.some((field) => field.key === 'seedOverride'));
const unseeded = specs.filter((spec) => !seeded.includes(spec));

describe('every generator', () => {
  it('is in the table, apart from noise', () => {
    expect(specs.map((spec) => spec.type).sort()).toEqual(Object.keys(OFF_AT_ZERO).sort());
  });

  it('is found by its type, and no generator by an unknown one', () => {
    for (const spec of getAllGenerators()) expect(getGenerator(spec.type)).toBe(spec);
    expect(getGenerator('unknown')).toBeUndefined();
  });

  it.each(specs)('$type paints with its default settings, restoring every save', (spec) => {
    const calls = draw(spec);

    expect(paints(calls).length).toBeGreaterThan(0);
    expectSavesRestored(calls);
    expect(nonFiniteCalls(calls)).toEqual([]);
  });

  it.each(fieldEnds)('$name draws with finite numbers, restoring every save', ({ spec, key, value }) => {
    const calls = draw(spec, withParams(spec, { [key]: value }));

    expect(nonFiniteCalls(calls)).toEqual([]);
    expectSavesRestored(calls);
  });

  it.each(specs.filter((spec) => OFF_AT_ZERO[spec.type as TableType]))('$type paints nothing when turned off at 0', (spec) => {
    const field = OFF_AT_ZERO[spec.type as TableType]!;

    expect(paints(draw(spec, withParams(spec, { [field]: 0 })))).toEqual([]);
  });

  it.each(seeded)('$type draws the same for the same seed, and differently for another', (spec) => {
    expect(draw(spec, undefined, 1)).toEqual(draw(spec, undefined, 1));
    expect(draw(spec, undefined, 1)).not.toEqual(draw(spec, undefined, 2));
  });

  it.each(seeded)("$type draws with its Seed Override in place of the item's seed", (spec) => {
    const overridden = withParams(spec, { seedOverride: 7 });

    expect(draw(spec, overridden, 1)).toEqual(draw(spec, overridden, 2));
    expect(draw(spec, overridden, 1)).toEqual(draw(spec, undefined, 7));
  });

  it.each(unseeded)('$type has no seed field, and draws the same whatever the seed', (spec) => {
    expect(draw(spec, undefined, 1)).toEqual(draw(spec, undefined, 2));
  });
});

describe('flatGridGeneratorSpec', () => {
  it('draws an offset of a whole spacing or more, or below 0, as the offset it comes round to', () => {
    const at = (offsetX: number, offsetY: number) =>
      draw(flatGridGeneratorSpec, withParams(flatGridGeneratorSpec, { gridSpacingX: 40, gridSpacingY: 30, offsetX, offsetY }));

    expect(at(45, 65)).toEqual(at(5, 5));
    expect(at(-35, -25)).toEqual(at(5, 5));
    expect(at(5, 5)).not.toEqual(at(0, 0));
  });
});
