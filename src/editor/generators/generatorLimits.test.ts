import { describe, expect, it } from 'vitest';

import { MAX_GENERATOR_COUNT } from './generatorLimits';
import { getAllGenerators } from './index';

describe('generator count fields', () => {
  const countFields = getAllGenerators().flatMap((spec) =>
    spec.fields
      .filter((field) => field.integer)
      .map((field) => ({ generator: spec.type, key: field.key, textMax: field.textMax })),
  );

  it('covers every count field', () => {
    expect(countFields.map(({ generator, key }) => `${generator}.${key}`).sort()).toEqual([
      'bands.stripeCount',
      'burst.burstRays',
      'perspectiveGrid.perspectiveDepth',
      'perspectiveGrid.perspectiveRows',
      'shapes.count',
      'zigzags.count',
    ]);
  });

  it.each(countFields)('$key in $generator accepts no typed count above the limit', ({ textMax }) => {
    expect(textMax).toBe(MAX_GENERATOR_COUNT);
  });
});
