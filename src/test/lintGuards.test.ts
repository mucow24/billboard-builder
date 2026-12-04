// @vitest-environment node
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { ESLint } from 'eslint';
import { describe, expect, it } from 'vitest';

// Lint rules that never fire look the same as rules that pass. These run the
// repository's own ESLint config on code that breaks each guard, under the
// path of a real file inside a tsconfig, and expect the guard to report.
const repoRoot = fileURLToPath(new URL('../..', import.meta.url));
const eslint = new ESLint({ cwd: repoRoot });

async function ruleIdsFor(code: string, filePath: string): Promise<(string | null)[]> {
  const [result] = await eslint.lintText(code, { filePath: join(repoRoot, filePath) });
  expect(result.messages.filter((message) => message.fatal)).toEqual([]);
  return result.messages.map((message) => message.ruleId);
}

describe('lint guards', () => {
  it('reports an import cycle in TypeScript', async () => {
    // cycleEnd.ts imports cycleStart.ts, so this import closes the cycle.
    const code = "import { cycleEnd } from './cycleEnd';\n\nexport const cycleStart = cycleEnd;\n";
    expect(await ruleIdsFor(code, 'src/test/lintGuardFixtures/cycleStart.ts')).toContain('import/no-cycle');
  });

  it('reports a Vitest .only in src', async () => {
    const code = [
      "import { describe, it } from 'vitest';",
      '',
      "describe.only('a suite', () => {",
      "  it.only('a test', () => {});",
      '});',
      '',
    ].join('\n');
    const ruleIds = await ruleIdsFor(code, 'src/test/settleRender.test.tsx');
    expect(ruleIds.filter((ruleId) => ruleId === 'no-restricted-syntax')).toHaveLength(2);
  });

  it('reports a Playwright .only in e2e', async () => {
    const code = [
      "import { test } from '@playwright/test';",
      '',
      "test.describe.only('a suite', () => {",
      "  test.only('a test', async () => {});",
      '});',
      '',
    ].join('\n');
    const ruleIds = await ruleIdsFor(code, 'e2e/editor.smoke.spec.ts');
    expect(ruleIds.filter((ruleId) => ruleId === 'no-restricted-syntax')).toHaveLength(2);
  });
});
