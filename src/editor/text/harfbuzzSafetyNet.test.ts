// @vitest-environment node
import { describe, expect, it } from 'vitest';

import { runSafetyNet, safetyNetTable } from '../../test/harfbuzzSafetyNet';
import { loadShaper } from './shaper';

/**
 * Condition J of decision 12: the whole corpus exported through the GSUB port
 * and through HarfBuzz, every difference in a declared class. It takes about
 * a minute, so `npm test` skips it: run it with `npm run harfbuzz:safety-net`
 * before the port is deleted (A11), and after any change to the shaping.
 */
describe.skipIf(!process.env.BB_HARFBUZZ_SAFETY_NET)('the safety net: the port and HarfBuzz export alike', () => {
  it('differ only in declared classes', async () => {
    const result = runSafetyNet(await loadShaper());
    await expect(safetyNetTable(result)).toMatchFileSnapshot('__snapshots__/harfbuzzSafetyNet.md');
    expect(result.differences.filter((difference) => difference.differenceClass === 'UNDECLARED')).toEqual([]);
  }, 600_000);
});
