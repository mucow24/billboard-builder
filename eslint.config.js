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
  generators: [
    'document/documentTypes.ts', // TEMPORARY until B2: every generator, index.ts, useGeneratorCanvas.ts and two tests.
    'document/documentDefaults.ts', // TEMPORARY until B2: useGeneratorCanvas.test.tsx.
  ],
  document: [
    'fonts/boldWeight.ts', // TEMPORARY until B2: documentNormalizer.ts and favoriteLibrary.ts.
  ],
  core: [
    'fonts/boldWeight.ts', // TEMPORARY until B2: editorReducer.ts.
    'fonts/fontModel.ts', // TEMPORARY until B2: editorReducer.ts.
  ],
  fonts: [
    'io/svg/glyphOutline.ts', // TEMPORARY until A3: emojiKeycapFont.test.ts moves to text with glyphOutline.
    'ui/inspector/inspectorModel.ts', // TEMPORARY until B6: fontModel.test.ts reads the font list from ui.
  ],
  io: [
    'rendering/renderer/canvasRendererTypes.ts', // TEMPORARY until 4.4: exportPng.ts, documentPreview.ts and exportPng.test.ts.
    'rendering/geometry/colorAdjustmentMatrix.ts', // TEMPORARY until 3.0: svg/svgPrimitives.ts.
    'rendering/geometry/gradientGeometry.ts', // TEMPORARY until 3.0: svg/svgPrimitives.ts and svg/svgText.ts.
    'rendering/geometry/ngonGeometry.ts', // TEMPORARY until 3.0: svg/svgPrimitives.ts.
    'rendering/geometry/polygonGeometry.ts', // TEMPORARY until 3.0: svg/svgPrimitives.ts.
    'rendering/imageAdjustments.ts', // TEMPORARY until 3.0: svg/svgPrimitives.ts.
    'rendering/imagePresentation.ts', // TEMPORARY until 3.0: svg/svgPrimitives.ts.
    'rendering/transformGeometry.ts', // TEMPORARY until 3.0: svg/svgText.ts.
    'rendering/graphemes.ts', // TEMPORARY until A3: svg/svgText.ts, svg/svgTextGlyphs.ts and svg/syntheticFontStyle.ts.
    'rendering/richTextLayout.ts', // TEMPORARY until A3: svg/svgText.ts.
    'rendering/textBaseline.ts', // TEMPORARY until A3: svg/canvasTextMeasurer.ts.
    'rendering/textDecoration.ts', // TEMPORARY until A3: svg/svgText.ts and svg/svgRichText.test.ts.
    'rendering/textLineBreaking.ts', // TEMPORARY until A3: svg/svgText.ts.
    'rendering/textMeasurement.ts', // TEMPORARY until A3: svg/canvasTextMeasurer.ts, svg/exportToSvg.ts and svg/svgText.ts.
    'rendering/textStroke.ts', // TEMPORARY until A3: svg/svgText.ts.
  ],
  rendering: [
    'io/svg/canvasTextMeasurer.ts', // TEMPORARY until A3: stage/vectorTextOutline.ts.
    'io/svg/documentFontBytes.ts', // TEMPORARY until A3: stage/vectorTextOutline.ts.
    'io/svg/fontOutlineProvider.ts', // TEMPORARY until A3: stage/vectorTextOutline.ts.
    'io/svg/svgTextGlyphs.ts', // TEMPORARY until A3: stage/vectorTextOutline.ts.
    'io/svg/browserSvgExport.ts', // TEMPORARY until A4: stage/vectorTextOutline.ts.
    'io/svg/exportToSvg.ts', // TEMPORARY until A4: stage/vectorTextOutline.ts and its test.
    'io/svg/svgColor.ts', // TEMPORARY until A4: stage/vectorTextOutline.ts.
    'io/svg/svgExportTypes.ts', // TEMPORARY until A4: stage/vectorTextOutline.ts, its test and stage/PixiItemLayer.tsx.
    'io/svg/svgText.ts', // TEMPORARY until A4: stage/vectorTextOutline.ts.
  ],
  ui: [
    'rendering/geometry/gradientGeometry.ts', // TEMPORARY until 3.0: inspector/shapeInspectorDescriptors.ts.
    'rendering/imagePresentation.ts', // TEMPORARY until 3.0: inspector/dimensionsField.ts and inspector/imageInspectorDescriptors.ts.
    'rendering/interactionGeometry.ts', // TEMPORARY until 3.0: inspector/inspectorFieldHelpers.ts and inspector/selectionInspectorModel.test.ts.
    'rendering/transformGeometry.ts', // TEMPORARY until 3.0: inspector/inspectorFieldHelpers.ts.
  ],
};

// The same for imports of src/app from src/editor, relative to src/app.
export const appDebt = [
  'useKeyHeld.ts', // TEMPORARY until 0.7b: rendering/stage/useCanvasViewport.ts.
  'pointerFocus.ts', // TEMPORARY until 0.7b: ui/inspector/LayersInspectorTab.tsx.
];

// Files outside src/editor/rendering/stage that still import Pixi, relative to
// the repository root. The list may only shrink, as above.
export const pixiDebt = [
  'src/editor/rendering/renderer/pixiRendererHandle.ts', // TEMPORARY until 4.4.
  'src/editor/rendering/renderer/straightAlphaExtract.ts', // TEMPORARY until 4.4.
  'src/editor/rendering/renderer/normalizePixiEvent.ts', // TEMPORARY until 4.5.
  'src/editor/rendering/textMeasurement.test.ts', // TEMPORARY until A7: compares with Pixi's wordWrap.
];

export const pixiPackages = ['pixi.js', '@pixi/react', 'pixi-filters'];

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
      // Only tests may import the test helpers; the helpers may import each other.
      target: ['./src/!(test)/**/!(*.test).{ts,tsx}', './src/!(*.test).{ts,tsx}'],
      from: './src/test',
      message: 'Only test files may import src/test.',
    },
  ];
}

export default tseslint.config(
  {
    ignores: [
      '.claude/**',
      'dist',
      'coverage',
      'playwright-report',
      'test-results',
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
    // A committed .only would silently skip every other test: Vitest's it.only
    // and describe.only, Playwright's test.only and test.describe.only alike.
    files: ['src/**/*.{ts,tsx}', 'e2e/**/*.ts'],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector: "CallExpression[callee.property.name='only']",
          message: 'Remove .only before committing: it skips every other test.',
        },
      ],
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
      '@typescript-eslint/no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['**/src/**'],
              allowTypeImports: true,
              message: 'e2e may import only types from src: use `import type`.',
            },
          ],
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
  }
);
