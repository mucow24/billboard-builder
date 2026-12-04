import js from '@eslint/js';
import globals from 'globals';
import importPlugin from 'eslint-plugin-import';
import reactHooks from 'eslint-plugin-react-hooks';
import reactRefresh from 'eslint-plugin-react-refresh';
import tseslint from 'typescript-eslint';

// The layer table: each directory of src/editor, and the directories of
// src/editor its files may import. Read as an order: color, generators,
// document, geometry, core, state, fonts, persistence, text and actions; then
// io, rendering and ui side by side, never importing each other; then src/app,
// which may import everything. input is a leaf that only rendering, ui and app
// use. Lint enforces it with the zones built below, test files included.
export const layerTable = {
  color: [],
  generators: ['color'],
  document: ['color', 'generators'],
  geometry: ['document'],
  core: ['document'],
  state: ['document', 'core'],
  fonts: ['document'],
  persistence: ['document', 'fonts'],
  text: ['color', 'document', 'geometry', 'fonts', 'persistence'],
  input: [],
  actions: ['color', 'generators', 'document', 'geometry', 'core', 'state', 'fonts', 'persistence', 'text'],
  io: ['color', 'generators', 'document', 'geometry', 'fonts', 'persistence', 'text'],
  rendering: ['color', 'generators', 'document', 'geometry', 'core', 'state', 'fonts', 'text', 'input'],
  ui: ['color', 'generators', 'document', 'geometry', 'core', 'state', 'fonts', 'persistence', 'input', 'actions'],
};

// Imports that break the table today: for each directory, the exact files
// (relative to src/editor) it still imports against the table. Each names the
// step of docs/reviews/plan-to-a-2026-12-03.md that removes it. The lists may
// only shrink: src/test/lintGuards.test.ts fails when an entry no longer
// excuses an import, so the step that removes an import removes its entry.
export const layerDebt = {
  fonts: [
    'ui/inspector/inspectorModel.ts', // TEMPORARY until B6: fontModel.test.ts reads the font list from ui.
  ],
};

// The same for imports of src/app from src/editor, relative to src/app.
export const appDebt = [];

// Files outside src/editor/rendering/stage that still import Pixi, relative to
// the repository root. The list may only shrink, as above.
export const pixiDebt = [];

export const pixiPackages = ['pixi.js', '@pixi/react', 'pixi-filters'];

// Files that still import Pixi's text (pixiTextNames), relative to the
// repository root. The list may only shrink, as above.
export const pixiTextDebt = [
  // TEMPORARY until A7's proof report is taken: the proof kit's text-cells
  // reference, Pixi's generator drawing the Pixi texts of a checkout from
  // before A7 (docs/proof-kit.md). Since A7 the stage has none to draw.
  'src/editor/rendering/stage/testHarness/exportCapture.ts',
  'src/editor/rendering/stage/testHarness/textCellRaster.ts',
];

// Pixi's text: its text objects, their styles, metrics and layout helpers. Text
// is drawn by the text rasteriser (src/editor/text/textRaster.ts) and shown as
// a sprite (stage/items/PixiTextSprite.tsx), so nothing imports these, even where
// Pixi may be imported. Their JSX elements are banned below as well.
export const pixiTextNames = [
  'AbstractBitmapFont',
  'AbstractSplitText',
  'AbstractText',
  'BitmapFont',
  'BitmapFontManager',
  'BitmapText',
  'CanvasTextGenerator',
  'CanvasTextMetrics',
  'DynamicBitmapFont',
  'HTMLText',
  'HTMLTextStyle',
  'SplitBitmapText',
  'SplitText',
  'Text',
  'TextStyle',
  'fontStringFromTextStyle',
  'measureHtmlText',
  'measureTaggedText',
  'parseTaggedText',
  'textStyleToCSS',
  'wordWrap',
];

// File size limits in lines of code, blank lines and comments not counted.
// Test files have their own limit wherever they are. e2e specs and their
// support files are not test files in this sense and have no limit.
const testFiles = ['src/**/*.test.{ts,tsx}', 'scripts/**/*.test.mjs'];
export const sizeLimits = [
  { files: ['src/editor/ui/**/*.{ts,tsx}'], ignores: testFiles, max: 300 },
  { files: ['src/editor/rendering/stage/**/*.{ts,tsx}'], ignores: testFiles, max: 500 },
  { files: testFiles, max: 1200 },
];

// Files over their limit today, relative to the repository root, each with its
// counted size and the step of docs/reviews/plan-to-a-2026-12-03.md that
// splits or deletes it. The list may only shrink: src/test/lintGuards.test.ts
// fails when a listed file no longer exceeds its limit, so the step that
// brings a file under removes its entry.
export const sizeDebt = [
  'src/editor/ui/FontFamilyPicker.tsx', // 910 of 300. TEMPORARY until D5.
  'src/editor/ui/GoogleFontImportDialog.tsx', // 520 of 300. TEMPORARY until 5.3: D6 moves three components out, about 380 lines stay.
  'src/editor/ui/inspector/LayersInspectorTab.tsx', // 426 of 300. TEMPORARY until D6.
  'src/editor/ui/Toolbar.tsx', // 416 of 300. TEMPORARY until D4.
  'src/editor/ui/DocumentLibraryDialog.tsx', // 406 of 300. TEMPORARY until D6.
  'src/editor/ui/ToolbarMenus.tsx', // 381 of 300. TEMPORARY until D4.
  'src/editor/ui/inspector/inspectorFieldHelpers.ts', // 364 of 300. TEMPORARY until D3.
  'src/editor/ui/ColorPickerControl.tsx', // 351 of 300. TEMPORARY until D4.
  'src/editor/rendering/stage/testHarness/canvasTestApi.ts', // 534 of 500. TEMPORARY until C5.
  'src/editor/rendering/interaction/useCanvasInteractionSession.test.tsx', // 3,278 of 1,200. TEMPORARY until E9.
  'src/editor/rendering/interaction/interactionGeometry.test.ts', // 1,213 of 1,200. TEMPORARY until 5.3: 5.1 splits the file it tests.
];

// Syntax no file may contain: see the block that uses it below.
const testSyntaxGuards = [
  {
    selector: "CallExpression[callee.property.name='only']",
    message: 'Remove .only before committing: it skips every other test.',
  },
  {
    selector:
      "CallExpression[callee.object.name='vi'][callee.property.name=/^(mock|doMock|unmock|doUnmock)$/][arguments.0.value=/^\\./]",
    message: "Mock a relative module as vi.mock(import('./path')), so a stale path fails the type-check.",
  },
  {
    selector: 'JSXOpeningElement[name.name=/^pixi(Text|BitmapText|HTMLText|SplitText|SplitBitmapText)$/]',
    message: 'Text is drawn by the text rasteriser and shown by PixiTextSprite, never by a Pixi text.',
  },
];

// The directories where no parameter, destructured field or member is
// optional or defaulted, each from the step of the plan to A that created or
// rewrote it: geometry and the stage's overlays from E4 (the files E4 wrote: the
// overlays 4.1 moved in beside them come under it when S4 rewrites them); crop mode's geometry
// from E5, which moved snapping into geometry and rewrote crop's snapping, until
// the rule covers the whole of interaction/.
export const requiredParameterDirectories = [
  'src/editor/geometry/**/*.{ts,tsx}',
  'src/editor/rendering/stage/overlays/{InteractiveHandle.tsx,TransformBoxOverlay.tsx,overlayStyle.ts}',
  'src/editor/rendering/interaction/imageCropGeometry.ts',
];

const requiredParameterMessage =
  'Make it required: a caller passes every value it means, so no parameter, field or member here is optional or defaulted.';
const requiredParameterGuards = [
  ':function > AssignmentPattern',
  ':function > ObjectPattern AssignmentPattern',
  'Identifier[optional=true]',
  'TSPropertySignature[optional=true]',
  'TSMethodSignature[optional=true]',
  'PropertyDefinition[optional=true]',
].map((selector) => ({ selector, message: requiredParameterMessage }));

export function sizeLimitConfigs({ exemptions = sizeDebt } = {}) {
  return sizeLimits.map(({ files, ignores = [], max }) => ({
    files,
    ignores: [...ignores, ...exemptions],
    rules: {
      'max-lines': ['error', { max, skipBlankLines: true, skipComments: true }],
    },
  }));
}

export function layerZones({ debt = layerDebt, appExceptions = appDebt } = {}) {
  return [
    ...Object.entries(layerTable).map(([layer, allowed]) => ({
      target: `./src/editor/${layer}`,
      from: './src/editor',
      except: [layer, ...allowed, ...(debt[layer] ?? [])].map((path) => `./${path}`),
      message: `src/editor/${layer} may import only ${allowed.join(', ') || 'nothing'} from src/editor: see the layer table in eslint.config.js.`,
    })),
    {
      target: './src/editor',
      from: './src/app',
      except: appExceptions.map((path) => `./${path}`),
      message: 'src/editor may not import src/app.',
    },
    {
      target: './src/editor',
      from: ['./src/App.tsx', './src/main.tsx'],
      message: 'src/editor may not import the app shell.',
    },
    {
      // Interaction (sessions, hit tests, the stage's types) knows nothing of
      // Pixi's scene: the stage imports it, never the other way.
      target: './src/editor/rendering/interaction',
      from: './src/editor/rendering/stage',
      message: 'src/editor/rendering/interaction may not import the stage.',
    },
    {
      // Only tests may import the test helpers; the helpers may import each other.
      target: ['./src/!(test)/**/!(*.test).{ts,tsx}', './src/!(*.test).{ts,tsx}'],
      from: './src/test',
      message: 'Only test files may import src/test.',
    },
  ];
}

// e2e may import types from src, and no values (see the e2e blocks below).
const e2eSrcImports = {
  group: ['**/src/**'],
  allowTypeImports: true,
  message: 'e2e may import only types from src: use `import type`.',
};

export default tseslint.config(
  {
    ignores: [
      '.claude/**',
      'dist',
      'coverage',
      'playwright-report',
      'test-results',
      'tmp',
      // Spike records, frozen as they were measured: in no tsconfig, not checked.
      'docs/spikes/**',
    ],
  },
  {
    files: ['**/*.{ts,tsx}'],
    extends: [js.configs.recommended, ...tseslint.configs.recommended],
    languageOptions: {
      ecmaVersion: 2022,
      globals: {
        ...globals.browser,
        ...globals.node,
      },
    },
    plugins: {
      import: importPlugin,
      'react-hooks': reactHooks,
      'react-refresh': reactRefresh,
    },
    settings: {
      // Sets import/parsers and import/extensions for .ts and .tsx: without
      // them the import rules parse no TypeScript file and no-cycle is inert.
      ...importPlugin.flatConfigs.typescript.settings,
      'import/resolver': {
        node: {
          extensions: ['.js', '.jsx', '.ts', '.tsx'],
        },
      },
    },
    rules: {
      ...reactHooks.configs.recommended.rules,
      'react-refresh/only-export-components': [
        'warn',
        { allowConstantExport: true },
      ],
    },
  },
  {
    files: ['src/**/*.{ts,tsx}'],
    rules: {
      'import/no-cycle': 'error',
    },
  },
  {
    // Typed rules: every TypeScript file is in a tsconfig (tsconfig.json for
    // src and the configs, e2e/tsconfig.json for e2e). A promise is awaited,
    // returned, or caught; `void` does not drop one (ignoreVoid: false), since
    // a rejection dropped that way reaches no one. A caught failure belongs on
    // the app's error surface (`reportFailure` in src/app/appStatus.ts), not in
    // an empty catch: lint cannot check that, review does.
    files: ['**/*.{ts,tsx}'],
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      '@typescript-eslint/no-floating-promises': ['error', { ignoreVoid: false }],
      '@typescript-eslint/no-misused-promises': 'error',
    },
  },
  {
    // A committed .only would silently skip every other test: Vitest's it.only
    // and describe.only, Playwright's test.only and test.describe.only alike.
    // A relative module mocked by a path string is not checked by anything, so
    // a stale path silently mocks nothing; written as import('./path'), the
    // path is type-checked. Packages may stay strings.
    files: ['src/**/*.{ts,tsx}', 'e2e/**/*.ts', 'scripts/**/*.test.mjs'],
    rules: {
      'no-restricted-syntax': ['error', ...testSyntaxGuards],
    },
  },
  {
    // Every caller says what it means: no parameter, destructured field or
    // member may be optional or have a default. On for each directory from
    // the step that creates or rewrites it. A later block replaces a rule's
    // options rather than adding to them, so this one repeats the guards
    // above.
    files: requiredParameterDirectories,
    rules: {
      'no-restricted-syntax': ['error', ...testSyntaxGuards, ...requiredParameterGuards],
    },
  },
  {
    // Node scripts and this config.
    files: ['**/*.{js,mjs}'],
    extends: [js.configs.recommended],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      globals: globals.node,
    },
  },
  {
    // Playwright loads specs in Node: a value imported from src would pull the
    // app's React and Pixi modules into the runner. Types are free.
    files: ['e2e/**/*.ts'],
    rules: {
      '@typescript-eslint/no-restricted-imports': ['error', { patterns: [e2eSrcImports] }],
    },
  },
  {
    // Specs take test and expect from e2e/support/test.ts, whose test fails on
    // uncaught page errors. Types such as Page still come from Playwright. A
    // later block replaces a rule's options rather than adding to them, so
    // this one repeats the src restriction above.
    files: ['e2e/**/*.spec.ts'],
    rules: {
      '@typescript-eslint/no-restricted-imports': [
        'error',
        {
          paths: [
            {
              name: '@playwright/test',
              importNames: ['test', 'expect'],
              allowTypeImports: true,
              message: "Import test and expect from './support/test': its test fails on uncaught page errors.",
            },
          ],
          patterns: [e2eSrcImports],
        },
      ],
    },
  },
  {
    files: ['src/**/*.{ts,tsx}'],
    rules: {
      'import/no-restricted-paths': [
        'error',
        // Without basePath the zones resolve against the directory ESLint
        // started in, and match nothing when that is not this one.
        { basePath: import.meta.dirname, zones: layerZones() },
      ],
    },
  },
  {
    // Pixi is drawn only by the stage.
    files: ['**/*.{ts,tsx,js,mjs}'],
    ignores: ['src/editor/rendering/stage/**', ...pixiDebt],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: pixiPackages.map((name) => ({
            name,
            message: 'Only src/editor/rendering/stage may import Pixi.',
          })),
        },
      ],
    },
  },
  {
    // Where Pixi may be imported, its text may not (see pixiTextNames).
    files: ['src/editor/rendering/stage/**', ...pixiDebt],
    ignores: pixiTextDebt,
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [
            {
              name: 'pixi.js',
              importNames: pixiTextNames,
              message: 'Text is drawn by the text rasteriser (text/textRaster.ts) and shown by PixiTextSprite, never by Pixi.',
            },
          ],
        },
      ],
    },
  },
  ...sizeLimitConfigs()
);
