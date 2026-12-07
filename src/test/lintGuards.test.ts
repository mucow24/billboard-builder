// @vitest-environment node
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { ESLint, type Linter } from 'eslint';
import { describe, expect, it } from 'vitest';

// Lint rules that never fire look the same as rules that pass. These run the
// repository's own ESLint config on code that breaks each guard, under the
// path of a real file inside a tsconfig, and expect the guard to report.
const repoRoot = fileURLToPath(new URL('../..', import.meta.url));
const eslint = new ESLint({ cwd: repoRoot });

interface LintConfig {
  layerTable: Record<string, string[]>;
  layerDebt: Record<string, string[]>;
  appDebt: string[];
  pixiDebt: string[];
  pixiPackages: string[];
  pixiMockFiles: string[];
  documentListenerDebt: string[];
  documentListenerSelectors: string[];
  windowCaptureListenerDebt: string[];
  windowCaptureListenerSelectors: string[];
  layerZones(options: { debt: Record<string, string[]>; appExceptions: string[] }): unknown[];
  sizeDebt: string[];
  sizeLimitConfigs(options: { exemptions: string[] }): Linter.Config[];
}

const loadLintConfig = async (): Promise<LintConfig> =>
  (await import(/* @vite-ignore */ pathToFileURL(join(repoRoot, 'eslint.config.js')).href)) as LintConfig;

const toPosix = (path: string) => path.split(sep).join('/');

// The file an import specifier in a lint message names, relative to the repository.
function resolveImport(importer: string, specifier: string): string {
  const base = resolve(dirname(importer), specifier);
  const candidates = ['', '.ts', '.tsx', '/index.ts', '/index.tsx'].map((suffix) => base + suffix);
  const found = candidates.find((candidate) => existsSync(candidate) && statSync(candidate).isFile());
  expect(found, `${specifier} from ${importer}`).toBeDefined();
  return toPosix(relative(repoRoot, found!));
}

async function ruleIdsFor(code: string, filePath: string): Promise<(string | null)[]> {
  const [result] = await eslint.lintText(code, { filePath: join(repoRoot, filePath) });
  expect(result.messages.filter((message) => message.fatal)).toEqual([]);
  return result.messages.map((message) => message.ruleId);
}

// ESLint loads its config, the import plugin and the TypeScript parser on the
// first lint, which alone can take over 15 s when the machine is busy (the
// gate runs beside other work). Every test here gets a minute.
describe('lint guards', { timeout: 60_000 }, () => {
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

  it('reports a vi.mock written as a string, of a module or a package, and not one written as an import', async () => {
    const code = [
      "import { vi } from 'vitest';",
      '',
      "vi.mock('./editorStore', () => ({}));",
      "vi.mock(import('./documentLibrary'), () => ({}));",
      "vi.mock('opentype.js', () => ({}));",
      "vi.mock(import('opentype.js'), () => ({}));",
      '',
    ].join('\n');
    const ruleIds = await ruleIdsFor(code, 'src/test/settleRender.test.tsx');
    expect(ruleIds.filter((ruleId) => ruleId === 'no-restricted-syntax')).toHaveLength(2);
  });

  it('reports Pixi mocked outside the files listed for it, and the persistence modules mocked anywhere', async () => {
    const code = [
      "import { vi } from 'vitest';",
      '',
      "vi.mock(import('pixi.js'), () => ({}));",
      "vi.doMock(import('@pixi/react'), () => ({}));",
      "vi.mock(import('../editor/persistence/setAsideStore'), () => ({}));",
      '',
    ].join('\n');
    const count = async (filePath: string) =>
      (await ruleIdsFor(code, filePath)).filter((ruleId) => ruleId === 'no-restricted-syntax').length;
    expect(await count('src/app/editorShortcuts.test.ts')).toBe(3);
    expect(await count('src/editor/rendering/stage/filters/useFocusVeil.test.tsx')).toBe(1);
    expect(await count('src/test/setup.ts')).toBe(1);
    // Once listed for mocking persistence: no file is now.
    expect(await count('src/app/useSetAside.test.ts')).toBe(3);
    // Written as a string, a Pixi mock is reported by both bans.
    const asString = await ruleIdsFor("vi.mock('pixi.js', () => ({}));\n", 'src/app/editorShortcuts.test.ts');
    expect(asString.filter((ruleId) => ruleId === 'no-restricted-syntax')).toHaveLength(2);
    // The listed files keep the rest of the hygiene, and setup.ts the listener bans.
    expect(
      await ruleIdsFor("describe.only('a suite', () => {});\n", 'src/editor/rendering/stage/filters/useFocusVeil.test.tsx'),
    ).toContain('no-restricted-syntax');
    expect(await ruleIdsFor("document.addEventListener('keydown', () => {});\n", 'src/test/setup.ts')).toContain(
      'no-restricted-syntax',
    );
  });

  it('reports a persistence service stubbed with a spy, and not one watched (B66)', async () => {
    const code = [
      "import { vi } from 'vitest';",
      '',
      "vi.spyOn(defaultDocumentLibraryService, 'save').mockRejectedValueOnce(new Error('full'));",
      "vi.spyOn(defaultCanvasPersistenceService, 'save').mockResolvedValue();",
      "vi.spyOn(store, 'readPreviews').mockResolvedValue([]);",
      "vi.spyOn(defaultDocumentLibraryService, 'save');",
      "vi.spyOn(console, 'warn').mockReturnValue(undefined);",
      '',
    ].join('\n');
    const ruleIds = await ruleIdsFor(code, 'src/editor/actions/documentLibrary.test.ts');
    expect(ruleIds.filter((ruleId) => ruleId === 'no-restricted-syntax')).toHaveLength(3);
  });

  // The rule matches the chained form by the spied object's name. These shapes
  // get past it; the row shows the limit rather than hiding it.
  it('does not report a stub kept in a variable, written as an implementation, or on an object of another name', async () => {
    const code = [
      "import { vi } from 'vitest';",
      '',
      "const save = vi.spyOn(defaultCanvasPersistenceService, 'save');",
      "save.mockRejectedValueOnce(new Error('full'));",
      "vi.spyOn(defaultCanvasPersistenceService, 'save').mockImplementation(() => Promise.reject(new Error('full')));",
      "vi.spyOn(library, 'save').mockResolvedValue(undefined);",
      '',
    ].join('\n');
    const ruleIds = await ruleIdsFor(code, 'src/editor/actions/documentLibrary.test.ts');
    expect(ruleIds.filter((ruleId) => ruleId === 'no-restricted-syntax')).toHaveLength(0);
  });

  // The list may only shrink: a file that mocks Pixi no more leaves it.
  it('lists only files that still mock Pixi', async () => {
    const { pixiMockFiles } = await loadLintConfig();
    const mocks = (path: string, module: string) =>
      new RegExp(`vi\\.(?:mock|doMock)\\((?:import\\()?'${module}'`).test(readFileSync(join(repoRoot, path), 'utf8'));
    expect(pixiMockFiles.filter((path) => !mocks(path, '(?:pixi\\.js|pixi-filters|@pixi/react)'))).toEqual([]);
  });

  it('reports an import that breaks the layer table', async () => {
    const code = "import '../rendering/interaction/selectionGeometry';\n";
    expect(await ruleIdsFor(code, 'src/editor/document/documentNormalizer.ts')).toContain('import/no-restricted-paths');
  });

  it('reports the stage imported from interaction, and not the other way', async () => {
    const zone = 'import/no-restricted-paths';
    expect(await ruleIdsFor("import '../stage/stageHandle';\n", 'src/editor/rendering/interaction/selectionGeometry.ts')).toContain(zone);
    expect(await ruleIdsFor("import '../interaction/selectionGeometry';\n", 'src/editor/rendering/stage/stageDerived.ts')).not.toContain(zone);
    expect(await ruleIdsFor("import '../stage/stageDerived';\n", 'src/editor/rendering/interaction/interactionSession.test.ts')).not.toContain(zone);
  });

  it('reports src/app imported from src/editor', async () => {
    const code = "import '../../../../app/editorStartup';\n";
    expect(await ruleIdsFor(code, 'src/editor/rendering/stage/items/PixiItemLayer.tsx')).toContain('import/no-restricted-paths');
  });

  it('reports the test helpers imported outside tests, and only there', async () => {
    const code = "import '../../test/settleRender';\n";
    expect(await ruleIdsFor(code, 'src/editor/document/documentNormalizer.ts')).toContain('import/no-restricted-paths');
    expect(await ruleIdsFor(code, 'src/editor/document/documentNormalizer.test.ts')).not.toContain('import/no-restricted-paths');
    expect(await ruleIdsFor("import './settleRender';\n", 'src/test/editorStore.ts')).not.toContain('import/no-restricted-paths');
  });

  it('reports a document listener outside the popover hooks, and only there', async () => {
    const code = [
      "document.addEventListener('keydown', () => {}, true);",
      "window.document.addEventListener('pointerdown', () => {});",
      '',
    ].join('\n');
    const count = async (filePath: string) =>
      (await ruleIdsFor(code, filePath)).filter((ruleId) => ruleId === 'no-restricted-syntax').length;
    expect(await count('src/editor/ui/ToolPalette.tsx')).toBe(2);
    expect(await count('src/app/editorStartup.ts')).toBe(2);
    expect(await count('src/editor/ui/popover/useEscapeStack.ts')).toBe(0);
    expect(await count('src/editor/ui/Toolbar.test.tsx')).toBe(0);
    // The block that bans them keeps the test hygiene of the one before it.
    expect(await ruleIdsFor("describe.only('a suite', () => {});\n", 'src/editor/ui/ToolPalette.tsx')).toContain(
      'no-restricted-syntax',
    );
  });

  it('reports a capture-phase window listener outside the popover folder and the listed files, and only there', async () => {
    const code = [
      "window.addEventListener('pointerup', () => {}, true);",
      "window.addEventListener('resize', () => {});",
      "window.addEventListener('scroll', () => {}, { passive: true });",
      "window.addEventListener('keydown', () => {}, { capture: true, passive: true });",
      "window.addEventListener('keyup', () => {}, { capture });",
      "window.addEventListener('focus', () => {}, { capture: false });",
      '',
    ].join('\n');
    const count = async (filePath: string) =>
      (await ruleIdsFor(code, filePath)).filter((ruleId) => ruleId === 'no-restricted-syntax').length;
    expect(await count('src/editor/ui/ToolPalette.tsx')).toBe(3);
    expect(await count('src/app/editorStartup.ts')).toBe(3);
    expect(await count('src/editor/geometry/handles.ts')).toBe(3);
    expect(await count('src/editor/ui/popover/PopoverPortal.tsx')).toBe(0);
    expect(await count('src/editor/input/pointerFocus.ts')).toBe(0);
    expect(await count('src/editor/ui/Toolbar.test.tsx')).toBe(0);
    // A file allowed document listeners is still held to this ban, and the other way round.
    expect(await count('src/app/editorShortcuts.ts')).toBe(3);
    expect(
      (await ruleIdsFor("document.addEventListener('keydown', () => {});\n", 'src/editor/input/pointerFocus.ts')).filter(
        (ruleId) => ruleId === 'no-restricted-syntax',
      ),
    ).toHaveLength(1);
  });

  it('reports Pixi imported outside the stage', async () => {
    expect(await ruleIdsFor("import 'pixi.js';\n", 'src/editor/document/documentNormalizer.ts')).toContain('no-restricted-imports');
  });

  it('reports optional and defaulted parameters, fields and members where they are ruled out, and only there', async () => {
    const code = [
      'export function defaulted(x = 1) { return x; }',
      'export function optional(x?: number) { return x; }',
      'export function destructured({ x = 1 }: { x: number }) { return x; }',
      'export interface Members { x?: number; f?(): void }',
      'export class Fields { x?: number; }',
      '',
    ].join('\n');
    const count = async (filePath: string) =>
      (await ruleIdsFor(code, filePath)).filter((ruleId) => ruleId === 'no-restricted-syntax').length;
    expect(await count('src/editor/geometry/transform2d.ts')).toBe(6);
    expect(await count('src/editor/rendering/stage/overlays/TransformBoxOverlay.tsx')).toBe(6);
    expect(await count('src/editor/rendering/interaction/imageCropGeometry.ts')).toBe(6);
    // The whole of interaction/ since PR 13b's 5.1, its tests too.
    expect(await count('src/editor/rendering/interaction/solvers.ts')).toBe(6);
    expect(await count('src/editor/rendering/interaction/interactionHitTesting.test.ts')).toBe(6);
    expect(await count('src/editor/rendering/stage/stageHandle.ts')).toBe(0);
    expect(await count('src/editor/document/documentNormalizer.ts')).toBe(0);
  });

  // 4.5's hook is under the rule and in both listener lists (D1, D2): the
  // rule's block honours the lists, and a file under it in neither keeps both bans.
  it('holds a file under the required-parameter rule to the listener bans its list entries do not excuse', async () => {
    const code = [
      'export function optional(x?: number) { return x; }',
      "window.addEventListener('pointerup', () => {}, true);",
      "document.addEventListener('keydown', () => {});",
      '',
    ].join('\n');
    const count = async (filePath: string) =>
      (await ruleIdsFor(code, filePath)).filter((ruleId) => ruleId === 'no-restricted-syntax').length;
    expect(await count('src/editor/rendering/interaction/useCanvasInteraction.ts')).toBe(1);
    expect(await count('src/editor/rendering/interaction/gestureMachine.ts')).toBe(3);
    // Listed, but not under the rule: the listener its entry excuses, and nothing else.
    expect(await count('src/editor/input/pointerFocus.ts')).toBe(1);
  });

  // Blank lines and comments do not count, so a file of exactly the limit
  // passes with one of each added, and one more line of code fails.
  it.each([
    ['src/editor/ui/ToolPalette.tsx', 300],
    ['src/editor/rendering/stage/PixiCanvasScene.tsx', 500],
    ['src/editor/ui/Toolbar.test.tsx', 1200],
    ['scripts/preflight.test.mjs', 1200],
  ])('reports %s over %i lines of code', async (filePath, max) => {
    const code = (lines: number) =>
      ['// A comment.', '', ...Array.from({ length: lines }, (_, index) => `export const line${index} = ${index};`), ''].join('\n');
    expect(await ruleIdsFor(code(max), filePath)).not.toContain('max-lines');
    expect(await ruleIdsFor(code(max + 1), filePath)).toContain('max-lines');
  });

  it('names every directory of src/editor in the layer table', async () => {
    const { layerTable } = await loadLintConfig();
    const directories = readdirSync(join(repoRoot, 'src/editor'), { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name);
    expect(directories.filter((directory) => !(directory in layerTable))).toEqual([]);
  });

  it('lets actions import io, never io import actions nor actions import rendering, and ui import actions', async () => {
    const { layerTable } = await loadLintConfig();
    expect(layerTable.actions).toContain('io');
    expect(layerTable.io).not.toContain('actions');
    expect(layerTable.actions).not.toContain('rendering');
    expect(layerTable.ui).toContain('actions');
  });

  // The allowances may only shrink: one that no longer excuses an import must
  // be deleted, or a later import could hide behind it.
  it('lists only layer allowances that still excuse an import', { timeout: 60_000 }, async () => {
    const { layerDebt, appDebt, layerZones } = await loadLintConfig();
    const withoutAllowances = new ESLint({
      cwd: repoRoot,
      overrideConfig: {
        files: ['src/**/*.{ts,tsx}'],
        rules: {
          'import/no-restricted-paths': [
            'error',
            { basePath: repoRoot, zones: layerZones({ debt: {}, appExceptions: [] }) },
          ],
        },
      },
      ruleFilter: ({ ruleId }) => ruleId === 'import/no-restricted-paths',
    });
    const excused = new Set<string>();
    for (const result of await withoutAllowances.lintFiles(['src/editor'])) {
      const layer = toPosix(relative(join(repoRoot, 'src/editor'), result.filePath)).split('/')[0];
      for (const message of result.messages) {
        const specifier = /^Unexpected path "(.+?)"/.exec(message.message)?.[1];
        expect(specifier, message.message).toBeDefined();
        const imported = resolveImport(result.filePath, specifier!);
        excused.add(
          imported.startsWith('src/app/')
            ? `app:${imported.slice('src/app/'.length)}`
            : `${layer}:${imported.slice('src/editor/'.length)}`,
        );
      }
    }
    const allowances = [
      ...Object.entries(layerDebt).flatMap(([layer, files]) => files.map((file) => `${layer}:${file}`)),
      ...appDebt.map((file) => `app:${file}`),
    ];
    expect(allowances.filter((allowance) => !excused.has(allowance))).toEqual([]);
  });

  it('lists only Pixi allowances that still import Pixi', async () => {
    const { pixiDebt, pixiPackages } = await loadLintConfig();
    const pixiBan = new ESLint({
      cwd: repoRoot,
      overrideConfig: {
        files: ['**/*.{ts,tsx}'],
        rules: { 'no-restricted-imports': ['error', { paths: pixiPackages }] },
      },
      ruleFilter: ({ ruleId }) => ruleId === 'no-restricted-imports',
    });
    const results = pixiDebt.length === 0 ? [] : await pixiBan.lintFiles(pixiDebt);
    expect(results).toHaveLength(pixiDebt.length);
    const stale = results.filter((result) => result.messages.length === 0);
    expect(stale.map((result) => toPosix(relative(repoRoot, result.filePath)))).toEqual([]);
  });

  it('lists only document listener allowances that still listen on the document', async () => {
    const { documentListenerDebt, documentListenerSelectors } = await loadLintConfig();
    expect(documentListenerDebt.filter((path) => !existsSync(join(repoRoot, path)))).toEqual([]);
    const listenerBan = new ESLint({
      cwd: repoRoot,
      overrideConfig: {
        files: ['src/**/*.{ts,tsx}'],
        rules: { 'no-restricted-syntax': ['error', ...documentListenerSelectors] },
      },
      ruleFilter: ({ ruleId }) => ruleId === 'no-restricted-syntax',
    });
    const results = await listenerBan.lintFiles(documentListenerDebt);
    expect(results).toHaveLength(documentListenerDebt.length);
    const stale = results.filter((result) => result.messages.length === 0);
    expect(stale.map((result) => toPosix(relative(repoRoot, result.filePath)))).toEqual([]);
  });

  it('lists only window capture-listener allowances that still listen on the window in the capture phase', async () => {
    const { windowCaptureListenerDebt, windowCaptureListenerSelectors } = await loadLintConfig();
    expect(windowCaptureListenerDebt.filter((path) => !existsSync(join(repoRoot, path)))).toEqual([]);
    const listenerBan = new ESLint({
      cwd: repoRoot,
      overrideConfig: {
        files: ['src/**/*.{ts,tsx}'],
        rules: { 'no-restricted-syntax': ['error', ...windowCaptureListenerSelectors] },
      },
      ruleFilter: ({ ruleId }) => ruleId === 'no-restricted-syntax',
    });
    const results = await listenerBan.lintFiles(windowCaptureListenerDebt);
    expect(results).toHaveLength(windowCaptureListenerDebt.length);
    const stale = results.filter((result) => result.messages.length === 0);
    expect(stale.map((result) => toPosix(relative(repoRoot, result.filePath)))).toEqual([]);
  });

  it('lists only size exemptions that still exceed their limit', async () => {
    const { sizeDebt, sizeLimitConfigs } = await loadLintConfig();
    expect(sizeDebt.filter((path) => !existsSync(join(repoRoot, path)))).toEqual([]);
    const withoutExemptions = new ESLint({
      cwd: repoRoot,
      overrideConfig: sizeLimitConfigs({ exemptions: [] }),
      ruleFilter: ({ ruleId }) => ruleId === 'max-lines',
    });
    // Empty since PR 13b's 5.1; ESLint has no files to lint in an empty list.
    const results = sizeDebt.length > 0 ? await withoutExemptions.lintFiles(sizeDebt) : [];
    expect(results).toHaveLength(sizeDebt.length);
    const stale = results.filter((result) => !result.messages.some((message) => message.ruleId === 'max-lines'));
    expect(stale.map((result) => toPosix(relative(repoRoot, result.filePath)))).toEqual([]);
  });
});
