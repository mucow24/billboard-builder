#!/usr/bin/env node
/**
 * CSS check — fails when a class selector in src/styles is used nowhere.
 *
 * Run by `npm run lint` (through `npm run lint:css`), so the gate runs it too.
 *
 * A class is live when its name appears as a whole word in any non-CSS file
 * under src/ or e2e/, or in index.html. The match is a plain word match:
 * comments count, and so does a word that only happens to share the name.
 * A class whose name is built at run time, such as `layer-row-type-${kind}`,
 * appears in no file as a whole word, so it needs an entry in
 * `cssClassExceptions` below.
 *
 * The exception list may only shrink. An entry that no longer excuses a class
 * (the class went, or it is now used as a whole word) fails the check too, so
 * the change that makes an entry unneeded deletes it.
 *
 * Usage:  node scripts/check-css.mjs
 */
import { readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(import.meta.dirname, "..");

/**
 * Classes that no file names as a whole word but that are used. An entry is a
 * class name, or a prefix ending in `*` for a family of names built at run
 * time. Each entry says where the name is built.
 */
export const cssClassExceptions = [
  // LayersInspectorTab.tsx: `layer-row-type-${getItemDisplayKind(row.node)}`.
  "layer-row-type-*",
  // Unused today: the styles of a native select in the inspector rail's
  // toolbar. Decision 20 of docs/reviews/plan-to-a-2026-12-03.md makes the
  // favourites sort such a select; step D8 builds it with these rules, or
  // deletes them and these two entries. TEMPORARY until D8.
  "inspector-rail-select",
  "inspector-rail-select-wrap",
];

const SOURCE_DIRS = ["src", "e2e"];
const SOURCE_FILES = ["index.html"];
const STYLES_DIR = "src/styles";
const TEXT_EXTENSION = /\.(?:ts|tsx|js|jsx|mjs|html|json|md|svg)$/;

const toPosix = (path) => path.split(sep).join("/");

function listFiles(dir) {
  return readdirSync(dir, { withFileTypes: true, recursive: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name));
}

/** Comments, and strings (which may hold dots: `url("a.svg")`), blanked out. */
function stripCommentsAndStrings(css) {
  return css
    .replace(/\/\*[\s\S]*?\*\//g, (comment) => comment.replace(/[^\n]/g, " "))
    .replace(/"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'/g, (string) => string.replace(/[^\n]/g, " "));
}

/**
 * Every class a stylesheet's selectors name, each with the first line it is
 * on. Only the text before a `{` that is not an at-rule's is a selector, so
 * numbers and file names in declarations never count.
 */
export function findCssClasses(css) {
  const text = stripCommentsAndStrings(css);
  const classes = new Map();
  let start = 0;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (char === "{") {
      const prelude = text.slice(start, index);
      if (!prelude.trim().startsWith("@")) {
        for (const match of prelude.matchAll(/\.(-?[_a-zA-Z][\w-]*)/g)) {
          if (!classes.has(match[1])) {
            const offset = start + match.index;
            classes.set(match[1], text.slice(0, offset).split("\n").length);
          }
        }
      }
      start = index + 1;
    } else if (char === "}" || char === ";") {
      start = index + 1;
    }
  }
  return classes;
}

/** Every whole word (letters, digits, `_` and `-`) in a text. */
export function wordsOf(text) {
  return new Set(text.match(/[\w-]+/g) ?? []);
}

const matchesException = (name, entry) =>
  entry.endsWith("*") ? name.startsWith(entry.slice(0, -1)) : name === entry;

/**
 * The unused classes and the stale exceptions.
 *
 * @param {Map<string, string>} classes each class and where it is defined
 * @param {Set<string>} words every word of the non-CSS files
 * @param {string[]} exceptions entries of `cssClassExceptions`
 */
export function findDeadClasses(classes, words, exceptions) {
  const unused = [...classes.keys()].filter((name) => !words.has(name));
  const dead = unused.filter((name) => !exceptions.some((entry) => matchesException(name, entry)));
  const stale = exceptions.filter((entry) => !unused.some((name) => matchesException(name, entry)));
  return {
    dead: dead.map((name) => ({ name, at: classes.get(name) })),
    stale,
  };
}

/** Runs the check on this checkout; returns the problems, one line each. */
export function checkCss(checkout = root, exceptions = cssClassExceptions) {
  const classes = new Map();
  for (const file of listFiles(join(checkout, STYLES_DIR)).filter((path) => path.endsWith(".css")).sort()) {
    for (const [name, line] of findCssClasses(readFileSync(file, "utf8"))) {
      if (!classes.has(name)) classes.set(name, `${toPosix(relative(checkout, file))}:${line}`);
    }
  }
  const sources = [
    ...SOURCE_DIRS.flatMap((dir) => listFiles(join(checkout, dir))),
    ...SOURCE_FILES.map((file) => join(checkout, file)),
  ].filter((file) => TEXT_EXTENSION.test(file));
  const words = new Set();
  for (const file of sources) {
    for (const word of wordsOf(readFileSync(file, "utf8"))) words.add(word);
  }
  const { dead, stale } = findDeadClasses(classes, words, exceptions);
  return [
    ...dead.map(({ name, at }) => `${at}: .${name} is used nowhere in src, e2e or index.html; delete its rules`),
    ...stale.map(
      (entry) => `scripts/check-css.mjs: the exception "${entry}" excuses no unused class; delete it from cssClassExceptions`,
    ),
  ];
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const problems = checkCss();
  for (const problem of problems) console.error(problem);
  if (problems.length > 0) {
    console.error(`check-css: ${problems.length} problem(s).`);
    process.exit(1);
  }
  console.log("check-css: every class in src/styles is used.");
}
