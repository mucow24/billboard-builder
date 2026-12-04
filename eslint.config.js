import js from '@eslint/js';
import globals from 'globals';
import importPlugin from 'eslint-plugin-import';
import reactHooks from 'eslint-plugin-react-hooks';
import reactRefresh from 'eslint-plugin-react-refresh';
import tseslint from 'typescript-eslint';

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
    files: ['src/editor/document/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: ['../ui/*', '../rendering/*', '../state/*', '../../app/*'],
        },
      ],
    },
  },
  {
    files: ['src/editor/core/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: ['../ui/*', '../rendering/*', '../state/*', '../../app/*'],
        },
      ],
    },
  },
  {
    files: ['src/editor/state/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: ['../ui/*', '../rendering/*', '../../app/*'],
        },
      ],
    },
  },
  {
    files: ['src/editor/rendering/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: ['../ui/*', '../../app/*'],
        },
      ],
    },
  }
);
