import { relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { normalizePath, type Plugin } from 'vite';
import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

const root = fileURLToPath(new URL('.', import.meta.url));
const proofPlugInStub = normalizePath(resolve(root, 'src/editor/rendering/stage/testHarness/proofPlugIn.ts'));

/**
 * The proof kit's text-cells plug-in (docs/proof-kit.md), built into the page:
 * with `modulePath`, a build loads `proofPlugIn.ts` as a re-export of that
 * module's `rasteriseTextCell`, so the plug-in shares every module it imports
 * with the page (one font registry, one Pixi). Without it, or outside a
 * build, the stub stays and exports nothing.
 */
export function proofPlugIn(modulePath: string | undefined): Plugin {
  return {
    name: 'bb-proof-plug-in',
    apply: 'build',
    load(id) {
      if (!modulePath || normalizePath(id) !== proofPlugInStub) return null;
      const absolute = normalizePath(resolve(root, modulePath));
      const name = normalizePath(relative(root, absolute));
      return `export { rasteriseTextCell } from ${JSON.stringify(absolute)};\nexport const plugInName = ${JSON.stringify(name)};\n`;
    },
  };
}

export default defineConfig(({ mode }) => ({
  // Use relative asset URLs ('./') for production builds so the same dist/ works
  // regardless of the path it's served under:
  //   - GitHub Pages publishes this repo at https://mucow24.github.io/billboard-builder/
  //     (served from the /billboard-builder/ subpath), and
  //   - a local static server serves dist/ from the root.
  // A relative base resolves correctly in both; an absolute '/billboard-builder/'
  // base 404s the assets when served from root. The app has no client-side router,
  // so no nested route can shift the document base and break the relative paths.
  // The dev server keeps an absolute '/' base (mode is 'development' there, and
  // 'production' for both `vite build` and `vite preview`), so the Playwright e2e
  // suite, which drives the preview server at '/', is unaffected.
  base: mode === 'production' ? './' : '/',
  // The e2e test harness (src/editor/rendering/stage/testHarness) is compiled in only
  // on the dev server, in Vitest, and in a build made with VITE_BB_TEST=1, as
  // `npm run e2e` makes it (playwright.config.ts). A literal, so any other
  // build drops the harness's chunk; scripts/check-bundle.mjs proves it.
  define: {
    __BB_TEST_HARNESS__: JSON.stringify(mode !== 'production' || process.env.VITE_BB_TEST === '1'),
  },
  // BB_PROOF_OURS_MODULE is set only by `npm run proof:text-cells -- --ours`.
  plugins: [react(), proofPlugIn(process.env.BB_PROOF_OURS_MODULE)],
  test: {
    testTimeout: 15_000,
    environment: 'jsdom',
    globals: true,
    setupFiles: './src/test/setup.ts',
    exclude: ['**/e2e/**', '.claude/**', 'node_modules/**'],
    // @pixi/react imports `react-reconciler/constants` without an extension,
    // which Node's own loader cannot resolve; Vite's can.
    server: { deps: { inline: ['@pixi/react'] } },
    coverage: {
      provider: 'v8',
      reporter: ['text', 'html'],
      include: ['src/**/*.{ts,tsx}'],
      exclude: ['src/main.tsx', 'src/test/**', 'src/**/*.test.{ts,tsx}'],
      // Per-directory floors, set at the measured values rounded down to a
      // whole percent; there is no global threshold. A floor only ever rises:
      // raise it when a directory's coverage goes up, never lower it to pass.
      thresholds: {
        'src/editor/document/**': { statements: 98, branches: 92, functions: 99, lines: 98 },
        'src/editor/core/**': { statements: 96, branches: 95, functions: 96, lines: 96 },
        'src/editor/state/**': { statements: 95, branches: 96, functions: 93, lines: 95 },
        'src/editor/persistence/**': { statements: 84, branches: 89, functions: 69, lines: 84 },
        'src/editor/generators/**': { statements: 100, branches: 95, functions: 100, lines: 100 },
        'src/app/**': { statements: 97, branches: 95, functions: 98, lines: 97 },
        'src/editor/actions/**': { statements: 95, branches: 93, functions: 98, lines: 95 },
      },
    },
  },
}));
