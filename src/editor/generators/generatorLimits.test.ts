import { describe, expect, it } from 'vitest';

import { MAX_GENERATOR_COUNT } from './generatorLimits';
import { getAllGenerators } from './index';

/** The fields whose value is how many times a generator's draw loop runs. */
const COUNT_FIELDS = [
  'bands.stripeCount',
  'burst.burstRays',
  'perspectiveGrid.perspectiveDepth',
  'perspectiveGrid.perspectiveRows',
  'shapes.count',
  'zigzags.count',
];

/** Whole-number fields that are sizes in pixels, not counts: a huge one draws less, not more. */
const OTHER_WHOLE_NUMBER_FIELDS = ['noise.noisePixelSize', 'scanlines.scanlineHeight', 'scanlines.scanlineSpacing'];

describe('generator count fields', () => {
  const wholeNumberFields = getAllGenerators().flatMap((spec) =>
    spec.fields
      .filter((field) => field.integer)
      .map((field) => ({ id: `${spec.type}.${field.key}`, textMax: field.textMax })),
  );

  it('sorts every whole-number field into counts and other fields', () => {
    expect(wholeNumberFields.map(({ id }) => id).sort()).toEqual(
      [...COUNT_FIELDS, ...OTHER_WHOLE_NUMBER_FIELDS].sort(),
    );
  });

  // Counts above a thousand are in everyday use: the limit only stops a slip
  // like 1e8 from freezing the tab.
  it('sets the limit at a million', () => {
    expect(MAX_GENERATOR_COUNT).toBe(1_000_000);
  });

  it.each(COUNT_FIELDS)('%s accepts no typed count above the limit', (id) => {
    expect(wholeNumberFields.find((field) => field.id === id)?.textMax).toBe(MAX_GENERATOR_COUNT);
  });
});
