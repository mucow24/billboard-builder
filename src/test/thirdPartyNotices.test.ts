// @vitest-environment node
import { createHash } from 'node:crypto';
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

  // HarfBuzz's COPYING is not in the npm package. It was taken from the tag
  // the WASM file names (its version string is 15.0.0), and is pinned here by
  // its hash, so that an edit to the notices cannot change it unseen.
  it("carries HarfBuzz 15.0.0's COPYING as released, byte for byte", () => {
    const source = 'https://raw.githubusercontent.com/harfbuzz/harfbuzz/15.0.0/COPYING:\n\n';
    // Line endings as committed (LF), whatever the checkout turned them into.
    const bytes = Buffer.from(notices, 'utf8');
    const at = bytes.indexOf(Buffer.from(source));
    expect(at).toBeGreaterThan(0);
    const copying = bytes.subarray(at + source.length);
    expect(copying.length).toBe(1971);
    expect(createHash('sha256').update(copying).digest('hex')).toBe(
      'ba8f810f2455c2f08e2d56bb49b72f37fcf68f1f4fade38977cfd7372050ad64',
    );
    expect(notices).not.toMatch(/PLACEHOLDER|must not be released/);
  });
});
