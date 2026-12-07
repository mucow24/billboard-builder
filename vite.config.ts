import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import type { Plugin } from 'vite';

/** What `lazyOnly` reads of a chunk of Rollup's output bundle. */
interface BundleChunk {
  type: 'chunk';
  fileName: string;
  isEntry: boolean;
  imports: string[];
  moduleIds: string[];
}

/**
 * The modules of `bundle` (Rollup's output) whose id matches one of
 * `patterns` and that the page loads at startup: in an entry chunk, or in a
 * chunk an entry imports statically, however indirectly. Each is named with
 * its chunk.
 */
export function eagerlyLoaded(bundle: Record<string, { type: string }>, patterns: RegExp[]): string[] {
  const chunks = new Map(
    Object.values(bundle)
      .filter((output): output is BundleChunk => output.type === 'chunk')
      .map((chunk) => [chunk.fileName, chunk]),
  );
  const reached = new Set<string>();
  const visit = (fileName: string) => {
    const chunk = chunks.get(fileName);
    if (!chunk || reached.has(fileName)) return;
    reached.add(fileName);
    chunk.imports.forEach(visit);
  };
  for (const chunk of chunks.values()) if (chunk.isEntry) visit(chunk.fileName);
  return [...reached].flatMap((fileName) =>
    chunks
      .get(fileName)!
      .moduleIds.filter((id) => patterns.some((pattern) => pattern.test(id)))
      .map((id) => `${id} (in ${fileName})`),
  );
}

/**
 * A build check: modules matching `patterns` are loaded only with `import()`,
 * never at startup. HarfBuzz is one: about 190 KB gzipped that only SVG export
 * and the canvas's contour outlines need (src/editor/text/shaper.ts). A
 * static import of it anywhere would put it into the first download without
 * anything else failing.
 */
export function lazyOnly(patterns: RegExp[]): Plugin {
  return {
    name: 'bb-lazy-only',
    apply: 'build',
    generateBundle(_options, bundle) {
      const eager = eagerlyLoaded(bundle, patterns);
      if (eager.length > 0) {
        this.error(`These modules must be loaded only with import(), but load at startup:\n${eager.join('\n')}`);
      }
    },
  };
}

/**
 * The modules `lazyOnly` keeps out of the startup download: harfbuzzjs's
 * JavaScript. The `?url` import of its WASM file is only the file's address,
 * which the loader needs from the start.
 */
export const LAZY_ONLY_MODULES = [/[\\/]node_modules[\\/]harfbuzzjs[\\/][^?]*\.m?js$/];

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
  plugins: [react(), lazyOnly(LAZY_ONLY_MODULES)],
  // harfbuzzjs finds its WASM file next to itself (new URL(..., import.meta.url));
  // pre-bundled into node_modules/.vite it would look in the wrong folder.
  optimizeDeps: { exclude: ['harfbuzzjs'] },
  // The dev server watches every file under the checkout but the few folders
  // Vite leaves out itself (.git, node_modules, test-results, its cache, dist).
  // Old worktrees under .claude/worktrees are whole checkouts: with 16 of them
  // (about 47,700 files) the watcher took 35 to 47 s to set up on Windows after
  // every start, and the first page load waited for it; ignored, about 3 s
  // (measured 2026-12-07). coverage/ is the unit run's report. Neither holds
  // anything the page is built from.
  server: { watch: { ignored: ['**/.claude/**', '**/coverage/**'] } },
  test: {
    testTimeout: 15_000,
    environment: 'jsdom',
    globals: true,
    setupFiles: './src/test/setup.ts',
    exclude: ['**/e2e/**', '.claude/**', 'node_modules/**', 'tmp/**', 'test-results/**'],
    // @pixi/react imports `react-reconciler/constants` without an extension,
    // which Node's own loader cannot resolve; Vite's can.
    server: { deps: { inline: ['@pixi/react'] } },
    coverage: {
      provider: 'v8',
      reporter: ['text', 'html'],
      include: ['src/**/*.{ts,tsx}'],
      exclude: [
        'src/main.tsx',
        'src/test/**',
        'src/**/*.test.{ts,tsx}',
        // Rendering files whose bodies run only on a GPU, named one by one
        // (no globs): only e2e exercises them.
        // A shader filter: its body is the shader and Pixi's filter setup.
        'src/editor/rendering/stage/filters/focusVeilFilter.ts',
        // Reads pixels back from the WebGL renderer (its unpremultiply step is unit-tested).
        'src/editor/rendering/stage/straightAlphaExtract.ts',
        // The renderer's texture statistics, read only by e2e and the proof kit.
        'src/editor/rendering/stage/testHarness/rendererStats.ts',
        // The proof kit's capture through the renderer, used only by e2e.
        'src/editor/rendering/stage/testHarness/exportCapture.ts',
      ],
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
        // Measured on the full unit run (`npx vitest run --coverage`, the run
        // that enforces them) on 2026-12-04, PR 13c.
        'src/editor/color/**': { statements: 100, branches: 97, functions: 100, lines: 100 },
        'src/editor/input/**': { statements: 99, branches: 94, functions: 100, lines: 99 },
        'src/editor/geometry/**': { statements: 99, branches: 97, functions: 100, lines: 99 },
        'src/editor/fonts/**': { statements: 98, branches: 95, functions: 100, lines: 98 },
        'src/editor/text/**': { statements: 96, branches: 96, functions: 98, lines: 96 },
        'src/editor/io/**': { statements: 98, branches: 93, functions: 100, lines: 98 },
        'src/editor/ui/**': { statements: 97, branches: 91, functions: 97, lines: 97 },
        'src/editor/rendering/**': { statements: 85, branches: 90, functions: 88, lines: 85 },
      },
    },
  },
}));
