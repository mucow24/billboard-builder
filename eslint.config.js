import js from '@eslint/js';
import globals from 'globals';
import importPlugin from 'eslint-plugin-import';
import reactHooks from 'eslint-plugin-react-hooks';
import reactRefresh from 'eslint-plugin-react-refresh';
import tseslint from 'typescript-eslint';

// The layer table: each directory of src/editor, and the directories of
// src/editor its files may import. It is not an order: each directory has its
// own list (io may not import core or state, for one). rendering and ui never
// import each other; ui imports actions, which may import io (export, import,
// library previews) and which io never imports. actions never imports
// rendering: a rendering handle an action needs, such as the stage the PNG
// export draws from, is passed to it as an argument. input is a leaf that only
// rendering, ui and app use. src/app may import everything. Lint enforces it
// with the zones built below, test files included; ARCHITECTURE.md's map shows
// the same table (src/test/docs.test.ts checks it).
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
  actions: ['color', 'generators', 'document', 'geometry', 'core', 'state', 'fonts', 'persistence', 'text', 'io'],
  io: ['color', 'generators', 'document', 'geometry', 'fonts', 'persistence', 'text'],
  rendering: ['color', 'generators', 'document', 'geometry', 'core', 'state', 'fonts', 'text', 'input'],
  ui: ['color', 'generators', 'document', 'geometry', 'core', 'state', 'fonts', 'persistence', 'input', 'actions'],
};

// Imports that break the table today: for each directory, the exact files
// (relative to src/editor) it still imports against the table. Each names the
// step of docs/reviews/plan-to-a-2026-12-03.md that removes it. The lists may
// only shrink: src/test/lintGuards.test.ts fails when an entry no longer
// excuses an import, so the step that removes an import removes its entry.
export const layerDebt = {};

// The same for imports of src/app from src/editor, relative to src/app.
export const appDebt = [];

// Files outside src/editor/rendering/stage that still import Pixi, relative to
// the repository root. The list may only shrink, as above.
export const pixiDebt = [
  'src/editor/text/textMeasurement.test.ts', // Stays: compares the line breaker with Pixi's wordWrap, which wraps the canvas's plain text.
];

export const pixiPackages = ['pixi.js', '@pixi/react', 'pixi-filters'];

// A listener on the document belongs to the popover hooks in
// src/editor/ui/popover (step D4): one capture-phase pointerdown and focusin
// close popovers from outside, one capture-phase keydown is the Escape stack.
// The files below, relative to the repository root, still add their own. The
// list may only shrink, as above: lintGuards.test.ts fails when a listed file
// adds no document listener any more.
export const documentListenerDebt = [
  'src/app/useCanvasPersistence.ts', // Stays: visibilitychange is fired only at the document.
  'src/app/editorShortcuts.ts', // Stays: the canvas shortcuts' own listener, installed once (B6).
  'src/editor/rendering/interaction/useCanvasInteraction.ts', // Stays (decision D1 of PR 13b): crop mode's Escape, one capture-phase listener for the hook's life, must run before the canvas shortcuts' bubble-phase one (editorShortcuts.ts) so a consumed Escape stops the app's own.
  'src/editor/ui/inspector/useListReorder.ts', // Stays: Escape cancels a row drag, which is no popover.
  'src/editor/ui/useModalDialog.ts', // Stays: a modal dialog's Escape and focus, from outside the dialog too.
];

export const documentListenerSelectors = [
  "CallExpression[callee.property.name='addEventListener'][callee.object.name='document']",
  "CallExpression[callee.property.name='addEventListener'][callee.object.property.name='document']",
];
const documentListenerBan = documentListenerSelectors.map((selector) => ({
  selector,
  message: 'Listen on the document only through the popover hooks in src/editor/ui/popover.',
}));

// A capture-phase listener on the window (`window.addEventListener(type,
// handler, true)`, or with `{ capture: true }`) hears every event of its type before anything on the page
// can stop it: the popover folder (src/editor/ui/popover) may add them, since
// a popover must see presses, focus and scrolling anywhere to close or move
// (PopoverPortal.tsx re-places a portaled panel on any scroll). The files
// below, relative to the repository root, add their own. The list may only
// shrink: lintGuards.test.ts fails when a listed file adds none any more.
export const windowCaptureListenerDebt = [
  'src/editor/input/pointerFocus.ts', // Stays: whether a pointer press put focus on a control (Space-to-pan); a handler that stops the press must not hide it.
  'src/editor/state/useHistoryInteraction.ts', // Stays: a slider or wheel drag ends its undo step wherever the pointer is let go, even where a handler stops the release.
  'src/editor/rendering/stage/testHarness/canvasTestApi.ts', // Stays, test only: mirrors held modifiers and buttons for the in-page test API, which only the test harness mounts (under __BB_TEST_HARNESS__).
  'src/editor/rendering/stage/testHarness/TestHarness.tsx', // Stays, test only: notes the node a press lands on before the scene handles it; mounted only under __BB_TEST_HARNESS__.
  'src/editor/rendering/interaction/useCanvasInteraction.ts', // Stays (decision D2 of PR 13b): the press counter (press.serial) must see a press before Pixi does. Its pointer listeners are bubble-phase: nothing in src stops a pointermove, pointerup or pointercancel before the window.
];

// The third argument as `true`, as `{ capture: true }`, or as `{ capture }`
// (whatever the variable holds: say it as a literal or not at all).
export const windowCaptureListenerSelectors = [
  "CallExpression[callee.property.name='addEventListener'][callee.object.name='window'][arguments.2.value=true]",
  "CallExpression[callee.property.name='addEventListener'][callee.object.name='window'] > ObjectExpression > Property[key.name='capture'][value.value=true]",
  "CallExpression[callee.property.name='addEventListener'][callee.object.name='window'] > ObjectExpression > Property[key.name='capture'][shorthand=true]",
];
const windowCaptureListenerBan = windowCaptureListenerSelectors.map((selector) => ({
  selector,
  message: 'Listen on the window in the capture phase only in src/editor/ui/popover, or with an entry in windowCaptureListenerDebt.',
}));

// A committed .only would silently skip every other test: Vitest's it.only
// and describe.only, Playwright's test.only and test.describe.only alike.
// A module mocked by a string is not checked by anything, so a stale path
// silently mocks nothing and the factory can return anything; written as
// import('./path') or import('package'), the path is type-checked and each
// fake is checked against the type of the real export it replaces, though a
// factory that spreads importOriginal() still lets an extra, misspelt key
// through. Pixi and the persistence modules are not mocked, outside the files
// listed below; a test inside src/editor/persistence that mocks a sibling
// module ('./x') is not caught, and no test does that today.
const viMockCall = "CallExpression[callee.object.name='vi'][callee.property.name=/^(mock|doMock)$/]";
const mockedModule = (pattern) => `${viMockCall}:matches([arguments.0.value=${pattern}], [arguments.0.source.value=${pattern}])`;
const pixiMockBan = {
  selector: mockedModule('/^(pixi\\.js|pixi-filters|@pixi\\/react)$/'),
  message: 'Do not mock Pixi: a test of a mock proves nothing about the stage. See pixiMockFiles in eslint.config.js.',
};
const persistenceMockBan = {
  selector: mockedModule('/(^|\\/)persistence\\//'),
  message: 'Do not mock the persistence modules: test storage on fake-indexeddb (src/test/fakeIndexedDb.ts).',
};
const testHygieneSyntax = [
  {
    selector: "CallExpression[callee.property.name='only']",
    message: 'Remove .only before committing: it skips every other test.',
  },
  {
    selector:
      "CallExpression[callee.object.name='vi'][callee.property.name=/^(mock|doMock|unmock|doUnmock)$/][arguments.0.type='Literal']",
    message: "Mock a module as vi.mock(import('./path')) or vi.mock(import('package')), so the path and the mock's exports are type-checked.",
  },
  pixiMockBan,
  persistenceMockBan,
];

// The files that may mock Pixi, relative to the repository root, each faking
// one collaborator that needs WebGL. The list may only shrink:
// lintGuards.test.ts fails when a listed file mocks Pixi no more.
export const pixiMockFiles = [
  'src/editor/rendering/stage/filters/downsampledDropShadowFilter.test.ts', // Stays: fakes the texture pool and the stock drop shadow, to count the passes the filter borrows.
  'src/editor/rendering/stage/filters/useFocusVeil.test.tsx', // Stays: fakes Container and Rectangle, to follow the veil's hole and fade.
  'src/test/setup.ts', // Stays: every test file gets the real @pixi/react with a stub Application.
];
const testFilePattern = /\.test\.tsx?$/;

// A known limit, not a plan (the planning session, PR 13c): these 6 test
// files still mock persistence modules, 12 vi.mock calls in all, where the
// rest of the suite tests storage on fake-indexeddb. The ban holds every other
// file. The list may only shrink, as above.
export const persistenceMockDebt = [
  'src/app/useEditorServices.test.tsx', // 3 mocks: the canvas, favourites and uploaded-font services.
  'src/app/useEditorServices.missingFonts.test.tsx', // 3 mocks, as above.
  'src/app/useEditorServices.unreadable.test.tsx', // 3 mocks, as above.
  'src/app/useSetAside.test.ts', // 1 mock: setAsideStore.
  'src/editor/actions/fontActions.test.ts', // 1 mock: uploadedFontPersistenceService.
  'src/editor/actions/uploadedFontPersistence.test.ts', // 1 mock: uploadedFontPersistenceService.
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
  'src/editor/rendering/interaction/interactionGeometry.test.ts', // 1,213 of 1,200. TEMPORARY until 5.3: 5.1 splits the file it tests.
];

// The directories where no parameter, destructured field or member is
// optional or defaulted, each from the step of the plan to A that created or
// rewrote it: geometry and the stage's overlays from E4 (the files E4 wrote: the
// overlays 4.1 moved in beside them come under it when S4 rewrites them); crop mode's geometry
// from E5, which moved snapping into geometry and rewrote crop's snapping, until
// the rule covers the whole of interaction/.
export const requiredParameterDirectories = [
  'src/editor/geometry/**/*.{ts,tsx}',
  'src/editor/rendering/stage/overlays/{InteractiveHandle.tsx,TransformBoxOverlay.tsx,overlayStyle.ts,PixiSelectionOverlay.tsx,PixiImageCropOverlay.tsx}',
  'src/editor/rendering/interaction/imageCropGeometry.ts',
  // E6 onwards: each new file of the gesture machine, from the commit that creates it.
  'src/editor/rendering/interaction/modifiers.ts',
  'src/editor/rendering/interaction/cropDrag.ts',
  'src/editor/rendering/interaction/{gesture,gestureTypes,gestureDrags,gestureCrop,gestureContext,gesturePress,gestureViewport,gestureMachine,itemDoubleClick,slop,stageView,windowPointer,useCanvasInteraction}.ts',
  'src/editor/rendering/interaction/gesture.*.test.ts',
  'src/test/{gestureTable,scenePress}.ts',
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
      // Pixi's scene: the stage imports it, never the other way. Its tests may
      // check a session against what the stage derives from it.
      target: './src/editor/rendering/interaction/**/!(*.test).{ts,tsx}',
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
      // The A6 proof's plug-in, kept with its superseded record (the text rasteriser is gone).
      'docs/reviews/a6-proof/**',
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
      // useCanvasTexture and useCanvasImage take a callback and its deps as useMemo does.
      'react-hooks/exhaustive-deps': ['warn', { additionalHooks: '^(useCanvasTexture|useCanvasImage)$' }],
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
    // the app's error surface (`reportFailure` in src/editor/actions/appStatus.ts), not in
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
    files: ['src/**/*.{ts,tsx}', 'e2e/**/*.ts', 'scripts/**/*.test.mjs'],
    rules: {
      'no-restricted-syntax': ['error', ...testHygieneSyntax],
    },
  },
  {
    // A later block replaces a rule's options rather than adding to them, so
    // this one repeats the test hygiene above. Tests may listen on the
    // document, to see what reached it.
    files: ['src/**/*.{ts,tsx}'],
    ignores: ['src/**/*.test.{ts,tsx}', 'src/editor/ui/popover/**', ...documentListenerDebt, ...windowCaptureListenerDebt],
    rules: {
      'no-restricted-syntax': ['error', ...testHygieneSyntax, ...documentListenerBan, ...windowCaptureListenerBan],
    },
  },
  {
    // A file allowed one kind of listener is still held to the other ban.
    files: documentListenerDebt.filter((path) => !windowCaptureListenerDebt.includes(path)),
    rules: {
      'no-restricted-syntax': ['error', ...testHygieneSyntax, ...windowCaptureListenerBan],
    },
  },
  {
    files: windowCaptureListenerDebt.filter((path) => !documentListenerDebt.includes(path)),
    rules: {
      'no-restricted-syntax': ['error', ...testHygieneSyntax, ...documentListenerBan],
    },
  },
  {
    // Every caller says what it means: no parameter, destructured field or
    // member may be optional or have a default. On for each directory from
    // the step that creates or rewrites it. A later block replaces a rule's
    // options rather than adding to them, so this one repeats the guards
    // above: the test hygiene, and for files that are not tests the
    // document-listener and window-capture bans.
    files: requiredParameterDirectories,
    ignores: ['src/**/*.test.{ts,tsx}', ...documentListenerDebt, ...windowCaptureListenerDebt],
    rules: {
      'no-restricted-syntax': [
        'error',
        ...testHygieneSyntax,
        ...documentListenerBan,
        ...windowCaptureListenerBan,
        ...requiredParameterGuards,
      ],
    },
  },
  // A file of the two listener lists under the rule (4.5's hook) keeps the
  // ban its entries do not excuse: each block matches a listed path only
  // where it lies under one of the rule's globs (an inner list means all).
  ...[
    { paths: documentListenerDebt.filter((path) => !windowCaptureListenerDebt.includes(path)), bans: windowCaptureListenerBan },
    { paths: windowCaptureListenerDebt.filter((path) => !documentListenerDebt.includes(path)), bans: documentListenerBan },
    { paths: documentListenerDebt.filter((path) => windowCaptureListenerDebt.includes(path)), bans: [] },
  ].filter(({ paths }) => paths.length > 0).map(({ paths, bans }) => ({
    files: paths.flatMap((path) => requiredParameterDirectories.map((directory) => [directory, path])),
    rules: {
      'no-restricted-syntax': ['error', ...testHygieneSyntax, ...bans, ...requiredParameterGuards],
    },
  })),
  {
    // The tests in those directories: an inner list of globs means all of them.
    files: requiredParameterDirectories.map((directory) => [directory, 'src/**/*.test.{ts,tsx}']),
    rules: {
      'no-restricted-syntax': ['error', ...testHygieneSyntax, ...requiredParameterGuards],
    },
  },
  {
    // The files that may mock Pixi, or still mock persistence, keep the rest
    // of the test hygiene. None of them is in a directory of the
    // required-parameter rule; the one that is not a test keeps the listener bans.
    files: pixiMockFiles,
    rules: {
      'no-restricted-syntax': ['error', ...testHygieneSyntax.filter((rule) => rule !== pixiMockBan)],
    },
  },
  {
    files: pixiMockFiles.filter((path) => !testFilePattern.test(path)),
    rules: {
      'no-restricted-syntax': [
        'error',
        ...testHygieneSyntax.filter((rule) => rule !== pixiMockBan),
        ...documentListenerBan,
        ...windowCaptureListenerBan,
      ],
    },
  },
  {
    files: persistenceMockDebt,
    rules: {
      'no-restricted-syntax': ['error', ...testHygieneSyntax.filter((rule) => rule !== persistenceMockBan)],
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
    // The inspector's fields are data: FieldRenderer.tsx draws them.
    files: ['src/editor/ui/inspector/fields/**/*.ts'],
    rules: {
      '@typescript-eslint/no-restricted-imports': [
        'error',
        {
          paths: ['react', 'react-dom'].map((name) => ({
            name,
            message: 'Inspector fields import no React: draw a widget in FieldRenderer.tsx.',
          })),
        },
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
  ...sizeLimitConfigs()
);
