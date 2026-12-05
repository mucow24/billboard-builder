// @vitest-environment node
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { describe, expect, it } from 'vitest';

import { TOOL_HOTKEYS } from '../editor/core/toolHotkeys';
import type { CanvasTool } from '../editor/document/documentTypes';
import { EDITING_SHORTCUTS, FONT_MENU_SHORTCUTS, README_TOOL_NAMES, type ShortcutRow } from './keyboardShortcuts';

// Keeps the living documents true about the names they mention: repository
// paths, identifiers, npm scripts, script flags and packages. Prose (what a
// feature does, what CI runs) is not checked here; the reviewer reads that.
// docs/reviews/ holds dated records and is never scanned.

const repoRoot = fileURLToPath(new URL('../..', import.meta.url));

const E1_RECORD = 'code of 2026-12-03, gone since; named in docs/spikes/e1-pointer-source.md';

/** Backticked strings that look like repository paths but are not meant to be one. */
const NOT_PATHS = new Map<string, string>([
  ['@uiw/react-drag-event-interactive/esm/index.js', "the colour wheel's library in node_modules, which the D4 popover table cites"],
  ['NotoEmoji[wght].ttf', "Google's upstream font file, the input of scripts/patch-noto-emoji-keycaps.py"],
  ['test-results/e2e-report.json', 'written by every e2e run, git-ignored'],
  // The F1 spike record names the App test files of its day, which step F3
  // replaced with src/App.startup, App.editing and App.files tests.
  ['src/App.test.tsx', 'deleted by step F3; named in docs/spikes/f1-pixi-stub.md'],
  ['src/App.integration.test.tsx', 'deleted by step F3; named in docs/spikes/f1-pixi-stub.md'],
  ['App.integration.test.tsx', 'deleted by step F3; named in docs/spikes/f1-pixi-stub.md'],
  // The E1 spike record (run on f1b7149) names the files of its day, which
  // the gesture machine (PR 279) and later steps moved or removed.
  ['src/editor/rendering/useCanvasInteractionSession.ts', E1_RECORD],
  ['src/editor/rendering/stage/useCanvasViewport.ts', E1_RECORD],
  ['src/editor/rendering/stage/canvasTestApi.ts', E1_RECORD],
  ['src/editor/rendering/renderer/pixiRendererHandle.ts', E1_RECORD],
  ['src/editor/ui/inspector/selectionInspectorRenderers.tsx', E1_RECORD],
]);

/**
 * Identifier-shaped names the documents may use that are not in this
 * repository's code: tool and API parameters the start-review skill passes,
 * and the handlers of its day that the E1 spike record names.
 */
const EXTERNAL_NAMES = new Map<string, string>([
  ['cancelLostGesture', E1_RECORD],
  ['getPointerPosition', E1_RECORD],
  ['handleMouseMove', E1_RECORD],
  ['handleMouseUp', E1_RECORD],
  ['handleStageMouseUp', E1_RECORD],
  ['handleStagePointerMove', E1_RECORD],
  ['handleWindowMouseMove', E1_RECORD],
  ['handleWindowMouseUp', E1_RECORD],
  ['isClientPointInsideStage', E1_RECORD],
  ['onMouseUp', E1_RECORD],
  ['SendMessage', 'Claude Code tool (start-review skill)'],
  ['headRefOid', 'GitHub CLI JSON field (start-review skill)'],
  ['own_initiative', 'Claude Code session tool parameter (start-review skill)'],
  ['source_branch', 'Claude Code session tool parameter (start-review skill)'],
  ['start_session', 'Claude Code session tool (start-review skill)'],
  ['use_worktree', 'Claude Code session tool parameter (start-review skill)'],
  ['user_asked', 'Claude Code session tool parameter (start-review skill)'],
  ['wake_when_done', 'Claude Code session tool parameter (start-review skill)'],
]);

/**
 * Flags the documents may name on their own that belong to other programs
 * (Playwright, git, gh). None today; add one with the program it belongs to.
 */
const EXTERNAL_FLAGS = new Map<string, string>([]);

/** npm lifecycle scripts, which README's Scripts table need not list. */
const LIFECYCLE_SCRIPTS = new Set(['prepare']);

const TOP_LEVEL_DOCS = ['README.md', 'ARCHITECTURE.md', 'CLAUDE.md'];
// A file name with a known extension (a bare `.ttf` is an extension, not a file).
const PATH_EXTENSION = /(?:^|\/)[^/]+\.(?:ts|tsx|mts|js|mjs|cjs|json|md|css|html|ya?ml|py|sh|ttf|otf|woff2?|snap|svg|png)$/;
// A path-shaped string: no spaces, no leading slash, no markup.
const PATH_SHAPE = /^[\w.@[\]*-]+(?:\/[\w.@[\]*-]+)*\/?$/;
const IDENTIFIER = /^([A-Za-z_$][\w$]*)(?:\.([A-Za-z_$][\w$]*))?(?:\(.*\))?$/;

interface Doc {
  path: string;
  lines: string[];
}

interface Span {
  doc: string;
  line: number;
  text: string;
  /** True for an inline code span, false for a line of a fenced block. */
  inline: boolean;
}

function readText(path: string): string {
  return readFileSync(join(repoRoot, path), 'utf8').replace(/\r\n?/g, '\n');
}

/** Every file Git would commit (tracked or new, not ignored) that is on disk. */
const repoFiles: string[] = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], {
  cwd: repoRoot,
  encoding: 'utf8',
  maxBuffer: 64 * 1024 * 1024,
})
  .split('\n')
  .filter((file) => file !== '' && existsSync(join(repoRoot, file)));

const repoEntries = new Set<string>();
for (const file of repoFiles) {
  repoEntries.add(file);
  for (let dir = posix.dirname(file); dir !== '.'; dir = posix.dirname(dir)) {
    repoEntries.add(dir);
  }
}
const topLevelEntries = new Set([...repoEntries].map((entry) => entry.split('/')[0]));

function livingDocs(): Doc[] {
  const paths = [
    ...TOP_LEVEL_DOCS,
    ...repoFiles.filter((file) => file.startsWith('docs/') && !file.startsWith('docs/reviews/') && file.endsWith('.md')),
    ...repoFiles.filter((file) => file.startsWith('.claude/skills/start-review/') && file.endsWith('.md')),
  ];
  return paths.map((path) => ({ path, lines: readText(path).split('\n') }));
}

/** Inline code spans outside fenced blocks, and the lines of fenced blocks. */
function codeSpans(doc: Doc): Span[] {
  const spans: Span[] = [];
  let fenced = false;
  doc.lines.forEach((text, index) => {
    if (/^\s*(```|~~~)/.test(text)) {
      fenced = !fenced;
      return;
    }
    if (fenced) {
      spans.push({ doc: doc.path, line: index + 1, text, inline: false });
      return;
    }
    for (const match of text.matchAll(/`([^`]+)`/g)) {
      spans.push({ doc: doc.path, line: index + 1, text: match[1].trim(), inline: true });
    }
  });
  return spans;
}

const packageJson = JSON.parse(readText('package.json')) as {
  scripts: Record<string, string>;
  dependencies: Record<string, string>;
  devDependencies: Record<string, string>;
};
const packageNames = new Set([...Object.keys(packageJson.dependencies), ...Object.keys(packageJson.devDependencies)]);

function globToRegExp(glob: string): RegExp {
  const body = glob.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]*');
  return new RegExp(`(?:^|/)${body}$`);
}

/** Whether a path-shaped string names something in the repository. */
function pathExists(path: string): boolean {
  const target = path.replace(/\/$/, '');
  if (target.includes('*')) {
    const pattern = globToRegExp(target);
    return [...repoEntries].some((entry) => pattern.test(entry));
  }
  if (repoEntries.has(target)) {
    return true;
  }
  // A short form (a file name, or text/textDecoration.ts) names the one
  // file it ends; one that starts at a top-level directory must be exact.
  if (target.includes('/') && topLevelEntries.has(target.split('/')[0])) {
    return false;
  }
  return [...repoEntries].some((entry) => entry.endsWith(`/${target}`));
}

/** Whether an inline code span is to be read as a repository path. */
function isPathCandidate(text: string): boolean {
  if (!PATH_SHAPE.test(text) || packageNames.has(text)) {
    return false;
  }
  return (text.includes('/') && topLevelEntries.has(text.split('/')[0])) || PATH_EXTENSION.test(text.replace(/\/$/, ''));
}

/** A name that cannot be an English word: an inner capital in a mixed-case word, or an underscore. */
function isCodeName(name: string): boolean {
  return (/[a-z]/.test(name) && /[A-Z]/.test(name.slice(1))) || /[A-Za-z0-9]_|_[A-Za-z0-9]/.test(name);
}

const CODE_EXTENSION = /\.(?:ts|tsx|js|mjs|cjs|json|html|css|ya?ml|py|sh)$/;
const ROOT_CODE_FILES = ['package.json', '.gitattributes', '.gitignore'];

/** Every word in the code, scripts, workflows, hooks and root configs, this file left out. */
function codeWords(): Set<string> {
  const words = new Set<string>();
  const self = 'src/test/docs.test.ts';
  const sources = repoFiles.filter(
    (file) =>
      file !== self &&
      (((/^(src|e2e|scripts|\.github)\//.test(file) || !file.includes('/')) && CODE_EXTENSION.test(file)) ||
        file.startsWith('.githooks/') ||
        ROOT_CODE_FILES.includes(file)),
  );
  for (const file of sources) {
    for (const match of readText(file).matchAll(/[A-Za-z_$][\w$]*/g)) {
      words.add(match[0]);
    }
  }
  return words;
}

function scriptText(scriptPath: string): string | null {
  return existsSync(join(repoRoot, scriptPath)) ? readText(scriptPath) : null;
}

/** The scripts/ file an npm script runs with node or python, if it runs one. */
function scriptFileOf(npmScript: string): string | null {
  const command = packageJson.scripts[npmScript];
  return command?.match(/\b(scripts\/[\w.-]+\.(?:mjs|js|py))\b/)?.[1] ?? null;
}

/** Flags in `text` after `from`, up to the end or a shell separator. */
function flagsAfter(text: string, from: number): string[] {
  const rest = text.slice(from).split(/&&|\|\||;|\|/)[0];
  return [...rest.matchAll(/(?:^|\s)(--[a-z][\w-]*)/g)].map((match) => match[1]);
}

/** Whether `text` names `flag` whole (`--skip` is not in `--skip-e2e`). */
function hasFlag(text: string, flag: string): boolean {
  return new RegExp(`(?<![\\w-])${flag}(?![\\w-])`).test(text);
}

const docs = livingDocs();
const spans = docs.flatMap(codeSpans);
const at = (doc: string, line: number) => `${doc}:${line}`;
/** The failure message: one problem per line. */
const report = (problems: string[]) => ['', ...problems, ''].join('\n');

describe('living documents', () => {
  it('never mention Konva (the canvas is Pixi.js)', () => {
    const problems = docs.flatMap((doc) =>
      doc.lines.flatMap((text, index) => (/konva/i.test(text) ? [`${at(doc.path, index + 1)}: ${text.trim()}`] : [])),
    );
    expect(problems, report(problems)).toEqual([]);
  });

  // Nor does the source: a comment written for Konva describes code that is gone.
  it('never mention Konva in src either', () => {
    const thisFile = 'src/test/docs.test.ts';
    const problems = repoFiles
      .filter((file) => file.startsWith('src/') && file !== thisFile && /\.(?:ts|tsx|css|html)$/.test(file))
      .flatMap((file) =>
        readText(file)
          .split('\n')
          .flatMap((text, index) => (/konva/i.test(text) ? [`${at(file, index + 1)}: ${text.trim()}`] : [])),
      );
    expect(problems, report(problems)).toEqual([]);
  });

  it('name only repository paths that exist', () => {
    const problems: string[] = [];
    const usedExceptions = new Set<string>();
    for (const span of spans.filter((candidate) => candidate.inline)) {
      const text = span.text.replace(/:\d+(?:-\d+)?$/, '');
      if (!isPathCandidate(text)) {
        continue;
      }
      if (NOT_PATHS.has(text)) {
        usedExceptions.add(text);
        continue;
      }
      if (!pathExists(text)) {
        problems.push(`${at(span.doc, span.line)}: no such path \`${text}\``);
      }
    }
    for (const doc of docs) {
      doc.lines.forEach((text, index) => {
        for (const match of text.matchAll(/\]\(([^)\s]+)\)/g)) {
          const target = match[1].replace(/#.*$/, '');
          if (target === '' || /^[a-z]+:/i.test(target)) {
            continue;
          }
          const resolved = target.startsWith('/')
            ? target.slice(1)
            : posix.normalize(posix.join(posix.dirname(doc.path), target));
          if (!repoEntries.has(resolved.replace(/\/$/, ''))) {
            problems.push(`${at(doc.path, index + 1)}: link to a missing path \`${target}\``);
          }
        }
      });
    }
    expect(problems, report(problems)).toEqual([]);
    expect([...NOT_PATHS.keys()].filter((text) => !usedExceptions.has(text)), 'unused NOT_PATHS entries').toEqual([]);
  });

  it('name only identifiers that occur in the code', () => {
    const words = codeWords();
    const problems: string[] = [];
    const usedExceptions = new Set<string>();
    for (const span of spans.filter((candidate) => candidate.inline)) {
      const match = span.text.match(IDENTIFIER);
      if (!match) {
        continue;
      }
      for (const name of [match[1], match[2]].filter((part): part is string => part !== undefined && isCodeName(part))) {
        if (EXTERNAL_NAMES.has(name)) {
          usedExceptions.add(name);
        } else if (!words.has(name)) {
          problems.push(`${at(span.doc, span.line)}: \`${name}\` occurs nowhere in the code`);
        }
      }
    }
    expect(problems, report(problems)).toEqual([]);
    expect([...EXTERNAL_NAMES.keys()].filter((name) => !usedExceptions.has(name)), 'unused EXTERNAL_NAMES entries').toEqual([]);
  });

  it('run only npm scripts that package.json defines', () => {
    const problems = docs.flatMap((doc) =>
      doc.lines.flatMap((text, index) =>
        [...text.matchAll(/\bnpm (?:run(?:-script)? ([\w:.-]+)|(start|test)\b)/g)]
          .map((match) => match[1] ?? match[2])
          .filter((script) => !(script in packageJson.scripts))
          .map((script) => `${at(doc.path, index + 1)}: no npm script "${script}"`),
      ),
    );
    expect(problems, report(problems)).toEqual([]);
  });

  it("give a script's flags only where that script reads them", () => {
    const problems: string[] = [];
    const usedExceptions = new Set<string>();
    const anyScriptText = [
      ...repoFiles.filter((file) => file.startsWith('scripts/')).map(readText),
      readText('package.json'),
      readText('playwright.config.ts'),
    ].join('\n');
    for (const span of spans) {
      // node scripts/x.mjs --flag
      for (const match of span.text.matchAll(/\bscripts\/[\w.-]+\.(?:mjs|js|py)\b/g)) {
        const source = scriptText(match[0]);
        for (const flag of flagsAfter(span.text, match.index + match[0].length)) {
          if (source !== null && !hasFlag(source, flag)) {
            problems.push(`${at(span.doc, span.line)}: ${match[0]} has no flag ${flag}`);
          }
        }
      }
      // npm run x -- --flag
      for (const match of span.text.matchAll(/\bnpm run ([\w:.-]+) --(?=\s)/g)) {
        const scriptFile = scriptFileOf(match[1]);
        const source = scriptFile && scriptText(scriptFile);
        for (const flag of flagsAfter(span.text, match.index + match[0].length)) {
          if (EXTERNAL_FLAGS.has(flag)) {
            usedExceptions.add(flag);
          } else if (source && !hasFlag(source, flag) && !hasFlag(packageJson.scripts[match[1]], flag)) {
            problems.push(`${at(span.doc, span.line)}: npm run ${match[1]} (${scriptFile}) has no flag ${flag}`);
          }
        }
      }
      // A flag on its own, as in a table of flags
      const bare = span.inline ? span.text.match(/^(--[a-z][\w-]*)(?:=\S*)?$/) : null;
      if (bare) {
        if (EXTERNAL_FLAGS.has(bare[1])) {
          usedExceptions.add(bare[1]);
        } else if (!hasFlag(anyScriptText, bare[1])) {
          problems.push(`${at(span.doc, span.line)}: no script, package.json or playwright.config.ts reads ${bare[1]}`);
        }
      }
    }
    expect(problems, report(problems)).toEqual([]);
    expect([...EXTERNAL_FLAGS.keys()].filter((flag) => !usedExceptions.has(flag)), 'unused EXTERNAL_FLAGS entries').toEqual([]);
  });

  it("list every npm script in README's Scripts table", () => {
    const readme = docs.find((doc) => doc.path === 'README.md')!.lines;
    const start = readme.indexOf('## Scripts');
    expect(start).toBeGreaterThanOrEqual(0);
    const end = readme.findIndex((text, index) => index > start && text.startsWith('## '));
    const listed = new Set(
      readme
        .slice(start, end)
        .filter((text) => text.startsWith('|'))
        .flatMap((text) => [...text.matchAll(/`npm (?:run ([\w:.-]+)|(start|test))\b/g)].map((match) => match[1] ?? match[2])),
    );
    const missing = Object.keys(packageJson.scripts).filter((script) => !LIFECYCLE_SCRIPTS.has(script) && !listed.has(script));
    expect(missing).toEqual([]);
  });

  // ARCHITECTURE.md is a map: decisions go to docs/.
  it('keep ARCHITECTURE.md to 1,500 words', () => {
    const lines = docs.find((doc) => doc.path === 'ARCHITECTURE.md')!.lines;
    const words = lines.join(' ').split(/\s+/).filter((word) => word !== '').length;
    expect(words).toBeLessThanOrEqual(1500);
  });

  it("map in ARCHITECTURE.md every directory of src/editor, with the imports eslint.config.js's layerTable allows", async () => {
    const { layerTable } = (await import(/* @vite-ignore */ pathToFileURL(join(repoRoot, 'eslint.config.js')).href)) as {
      layerTable: Record<string, string[]>;
    };
    const lines = docs.find((doc) => doc.path === 'ARCHITECTURE.md')!.lines;
    const map = new Map<string, string>();
    for (const text of lines) {
      const match = text.match(/^\| `([\w/]+)` \| .+ \| (.+) \|$/);
      if (match) {
        map.set(match[1], match[2]);
      }
    }
    const onDisk = readdirSync(join(repoRoot, 'src/editor'), { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name);
    expect([...map.keys()].sort()).toEqual([...onDisk, 'src/app'].sort());
    expect(map.get('src/app')).toBe('everything');
    const imports = (cell: string) => (cell === 'nothing' ? [] : cell.split(', ').map((name) => name.replace(/`/g, '')));
    const mapped = Object.fromEntries(onDisk.map((directory) => [directory, imports(map.get(directory) ?? '')]));
    const table = Object.fromEntries(onDisk.map((directory) => [directory, layerTable[directory]]));
    expect(mapped).toEqual(table);
  });

  it("show README's keyboard tables exactly as the shortcut lists have them", () => {
    const readme = docs.find((doc) => doc.path === 'README.md')!.lines;
    const tableRows = (heading: string) => {
      const start = readme.indexOf(heading);
      expect(start, `README has no "${heading}"`).toBeGreaterThanOrEqual(0);
      const end = readme.findIndex((text, index) => index > start && text.startsWith('#'));
      // The rows below the header and its separator.
      return readme
        .slice(start, end === -1 ? undefined : end)
        .filter((text) => text.startsWith('|'))
        .slice(2);
    };
    const row = (keys: string, does: string) => `| ${keys} | ${does} |`;
    const tools = (Object.keys(TOOL_HOTKEYS) as CanvasTool[]).map((tool) =>
      row(TOOL_HOTKEYS[tool].toUpperCase(), README_TOOL_NAMES[tool]),
    );
    const expected = (rows: readonly ShortcutRow[]) => rows.map(({ keys, does }) => row(keys, does));
    // On a difference the message is the block README should hold.
    expect(tableRows('### Tools'), report(tools)).toEqual(tools);
    expect(tableRows('### Editing'), report(expected(EDITING_SHORTCUTS))).toEqual(expected(EDITING_SHORTCUTS));
    expect(tableRows('### Font menu'), report(expected(FONT_MENU_SHORTCUTS))).toEqual(expected(FONT_MENU_SHORTCUTS));
  });

  it("name only installed packages in README's Tech Stack table", () => {
    const readme = docs.find((doc) => doc.path === 'README.md')!.lines;
    const start = readme.indexOf('## Tech Stack');
    expect(start).toBeGreaterThanOrEqual(0);
    const end = readme.findIndex((text, index) => index > start && text.startsWith('## '));
    const named = readme
      .slice(start, end)
      .filter((text) => text.startsWith('|'))
      .flatMap((text) => [...text.matchAll(/`([^`]+)`/g)].map((match) => match[1]));
    expect(named.length).toBeGreaterThan(0);
    expect(named.filter((name) => !packageNames.has(name))).toEqual([]);
  });
});
