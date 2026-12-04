// @vitest-environment node
import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

// public/ is copied into dist as it is, so the notices ship with the build.
const notices = readFileSync('public/THIRD-PARTY-NOTICES.txt', 'utf8').replace(/\r\n/g, '\n');
const manifest = JSON.parse(readFileSync('package.json', 'utf8')) as { dependencies: Record<string, string> };
const harfbuzzjs = JSON.parse(readFileSync('node_modules/harfbuzzjs/package.json', 'utf8')) as { version: string };

describe('third-party notices', () => {
  it('pins harfbuzzjs to an exact version, the one installed', () => {
    expect(manifest.dependencies.harfbuzzjs).toMatch(/^\d+\.\d+\.\d+$/);
    expect(manifest.dependencies.harfbuzzjs).toBe(harfbuzzjs.version);
  });

  it("carries harfbuzzjs's licence as its package ships it, under the installed version", () => {
    const licence = readFileSync('node_modules/harfbuzzjs/LICENSE', 'utf8').replace(/\r\n/g, '\n').trimEnd();
    expect(notices).toContain(`harfbuzzjs ${harfbuzzjs.version}\n`);
    expect(notices).toContain(licence);
  });
});
