#!/usr/bin/env node
/**
 * CSS check: the stylesheets in src/styles keep four rules.
 *
 * Run by `npm run lint` (through `npm run lint:css`), so the gate runs it too.
 *
 * 1. No dead class. A class is live when its name appears as a whole word in
 *    any non-CSS file under src/ or e2e/, or in index.html. The match is a
 *    plain word match: comments count, and so does a word that only happens
 *    to share the name. A class whose name is built at run time, such as
 *    `layer-row-type-${kind}`, appears in no file as a whole word, so it needs
 *    an entry in `cssClassExceptions` below. The exception list may only
 *    shrink: an entry that no longer excuses a class (the class went, or it is
 *    now used as a whole word) fails the check too.
 *
 * 2. No doubled declaration. A property declared twice in one rule, or again
 *    by a later rule of the same file for the same selector (in the same
 *    @media or @supports block), is dead where it is overridden: the earlier
 *    one goes. A declaration survives while any selector of its rule is not
 *    declared again. A deliberate fallback survives too: in one rule, a
 *    declaration followed by the same property in a unit or function an
 *    older browser drops (`height: 100vh; height: 100dvh`, a colour then a
 *    color-mix()), or a vendor-prefixed value followed by the standard one
 *    (`position: -webkit-sticky; position: sticky`).
 *
 * 3. One owner per component class. The component classes of a selector are
 *    the classes of its subject (its last compound selector, with the
 *    arguments of :not() and the like left out) that are not state classes
 *    (`cssStateClasses`: `.active`, `.open` and so on, which many components
 *    take). Every rule whose subject is a component class is in that class's
 *    one file, the contextual ones too (`.properties-panel
 *    .color-picker-trigger` is the colour picker's). Rules whose subject is
 *    only an element or a state class (`.properties-panel label`) are not
 *    constrained.
 *
 * 4. A colour literal occurs once (decision 21 of
 *    docs/reviews/plan-to-a-2026-12-03.md). A colour used a second time is a
 *    token: a custom property of src/styles/tokens.css whose value is that
 *    literal, used through var(). A literal equal to a token's colour is
 *    reported too, and so are two tokens of one colour. Colours are compared
 *    by value (`#fff` is `rgb(255, 255, 255)` and `hsl(0, 0%, 100%)`).
 *    Literals are hex colours, rgb(), rgba(), hsl() and hsla() of numbers,
 *    and the named colours in `NAMED_COLORS`, except in the value of a font
 *    property, where they are words of a font's name ("Archivo Black");
 *    `transparent` and `currentColor` are keywords, not literals. Colours written in TypeScript (the canvas's document colours,
 *    the generators' palettes, a few inline styles) are out of scope: they
 *    share the syntax with the chrome's but are not the chrome's palette.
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
  // LayerRowView.tsx: `layer-row-type-${getItemDisplayKind(node)}`.
  "layer-row-type-*",
];

/**
 * Classes that mark a state of whatever element has them, so many
 * components' files style them: they own no rule (rule 3).
 */
export const cssStateClasses = [
  "active",
  "bundled",
  "compact",
  "connected",
  "contains-selection",
  "disabled",
  "dragging",
  "fading",
  "in-selected-group",
  "locked",
  "mixed",
  "open",
  "richer",
  "selected",
];

const SOURCE_DIRS = ["src", "e2e"];
const SOURCE_FILES = ["index.html"];
const STYLES_DIR = "src/styles";
const TOKENS_FILE = "src/styles/tokens.css";
const TEXT_EXTENSION = /\.(?:ts|tsx|js|jsx|mjs|html|json|md|svg)$/;

/** Named colours counted as literals (rule 4). The others are not used and would be read as words. */
const NAMED_COLORS = ["black", "white"];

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
  return classesOf(parseCss(css).rules);
}

function classesOf(rules) {
  const classes = new Map();
  for (const rule of rules) {
    rule.selectors.forEach((selector, index) => {
      for (const match of selector.replace(/\[[^\]]*\]/g, "").matchAll(/\.(-?[_a-zA-Z][\w-]*)/g)) {
        if (!classes.has(match[1])) classes.set(match[1], rule.selectorLines[index]);
      }
    });
  }
  return classes;
}

/** Splits `text` at each `separator` outside parentheses and brackets; each part with its offset. */
function splitTopLevel(text, separator) {
  const parts = [];
  let depth = 0;
  let start = 0;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (char === "(" || char === "[") depth += 1;
    else if (char === ")" || char === "]") depth -= 1;
    else if (char === separator && depth === 0) {
      parts.push({ text: text.slice(start, index), offset: start });
      start = index + 1;
    }
  }
  parts.push({ text: text.slice(start), offset: start });
  return parts;
}

const GROUPING_AT_RULES = /^@(?:media|supports|container|layer|document)\b/;

/**
 * The rules of a stylesheet, in order: each with its selectors (whitespace
 * collapsed) and the line each starts on, the @media or @supports blocks it is in (`context`), its line,
 * and its declarations, each with its property, value (strings as written),
 * `!important` and line. Keyframes and @font-face blocks are listed with no
 * selectors.
 */
export function parseCss(css) {
  // Comments blanked; strings blanked in `structure` only, so braces and
  // semicolons in them do not split anything, while values keep them.
  const text = css.replace(/\/\*[\s\S]*?\*\//g, (comment) => comment.replace(/[^\n]/g, " "));
  const structure = stripCommentsAndStrings(css);
  const lineStarts = [0];
  for (let index = 0; index < text.length; index += 1) if (text[index] === "\n") lineStarts.push(index + 1);
  const lineOf = (offset) => {
    let low = 0;
    let high = lineStarts.length - 1;
    while (low < high) {
      const middle = (low + high + 1) >> 1;
      if (lineStarts[middle] <= offset) low = middle;
      else high = middle - 1;
    }
    return low + 1;
  };
  const firstNonSpace = (from, to) => {
    let index = from;
    while (index < to && /\s/.test(text[index])) index += 1;
    return index;
  };

  const rules = [];
  const stack = [];
  let start = 0;
  let depth = 0;
  const addDeclaration = (end) => {
    const frame = stack.at(-1);
    const raw = text.slice(start, end);
    if (!frame || frame.kind === "group" || raw.trim() === "") return;
    const colon = structure.slice(start, end).indexOf(":");
    if (colon < 0) return;
    let value = raw.slice(colon + 1).trim();
    const important = /!\s*important$/i.test(value);
    if (important) value = value.replace(/\s*!\s*important$/i, "");
    frame.rule.declarations.push({
      property: raw.slice(0, colon).trim(),
      value,
      important,
      line: lineOf(firstNonSpace(start, end)),
    });
  };

  for (let index = 0; index < structure.length; index += 1) {
    const char = structure[index];
    if (char === "(") depth += 1;
    else if (char === ")") depth -= 1;
    if (depth > 0) continue;
    if (char === "{") {
      const preludeStart = firstNonSpace(start, index);
      const rawPrelude = text.slice(preludeStart, index);
      const prelude = rawPrelude.trim().replace(/\s+/g, " ");
      const parent = stack.at(-1);
      if (GROUPING_AT_RULES.test(prelude)) {
        stack.push({ kind: "group", context: [...(parent?.context ?? []), prelude] });
      } else {
        const inKeyframes = parent?.kind === "keyframes";
        const isAtRule = prelude.startsWith("@");
        const parts = isAtRule || inKeyframes ? [] : splitTopLevel(rawPrelude, ",").filter((part) => part.text.trim());
        const rule = {
          selectors: parts.map((part) => part.text.trim().replace(/\s+/g, " ")),
          selectorLines: parts.map((part) => lineOf(firstNonSpace(preludeStart + part.offset, index))),
          context: (parent?.context ?? []).join(" "),
          line: lineOf(preludeStart),
          declarations: [],
        };
        rules.push(rule);
        stack.push({ kind: /^@(?:-\w+-)?keyframes\b/.test(prelude) ? "keyframes" : "rule", context: parent?.context, rule });
      }
      start = index + 1;
    } else if (char === ";") {
      addDeclaration(index);
      start = index + 1;
    } else if (char === "}") {
      addDeclaration(index);
      stack.pop();
      start = index + 1;
    }
  }
  return { rules };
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

/**
 * Units and functions that an older browser does not know, so that it drops
 * a declaration using them and keeps the one before (rule 2's fallbacks).
 */
const NEWER_FEATURES = [
  /\d(?:d|s|l)v(?:h|w|i|b|min|max)\b/,
  /\dcq(?:w|h|i|b|min|max)\b/,
  /\b(?:color-mix|light-dark|oklch|oklab|lch|lab|clamp|min|max|env)\(/,
];

/**
 * Whether `earlier` is a deliberate fallback for `later`, in one rule: the
 * later value uses a unit or function the earlier one does not (`100vh` then
 * `100dvh`, a colour then a color-mix()), or the earlier value is the
 * vendor-prefixed form (`-webkit-sticky` then `sticky`).
 */
export function isFallback(earlier, later) {
  if (/^-(?:webkit|moz|ms|o)-/.test(earlier.trim())) return true;
  return NEWER_FEATURES.some((feature) => feature.test(later) && !feature.test(earlier));
}

/**
 * The declarations of one stylesheet that a later one overrides for every
 * selector of their rule (rule 2), each with the line of one that wins. A
 * fallback followed in its rule by what it stands in for is not dead
 * (`isFallback`).
 */
export function findDoubledDeclarations(rules) {
  const doubled = [];
  rules.forEach((rule, ruleIndex) => {
    if (rule.selectors.length === 0) return;
    rule.declarations.forEach((declaration, declarationIndex) => {
      const overrides = (later) =>
        later.property === declaration.property && (later.important || !declaration.important);
      const winners = rule.selectors.map((selector) => {
        const sameRule = rule.declarations.slice(declarationIndex + 1).find(overrides);
        // A fallback for browsers that drop the next one: not dead where they do.
        if (sameRule && isFallback(declaration.value, sameRule.value)) return undefined;
        if (sameRule) return sameRule;
        for (const later of rules.slice(ruleIndex + 1)) {
          if (later.context !== rule.context || !later.selectors.includes(selector)) continue;
          const winner = later.declarations.find(overrides);
          if (winner) return winner;
        }
        return undefined;
      });
      if (winners.every((winner) => winner !== undefined)) {
        doubled.push({ declaration, selector: rule.selectors[0], winner: winners[0] });
      }
    });
  });
  return doubled;
}

/** The classes of a selector's subject, its last compound selector. */
export function subjectClasses(selector) {
  let text = selector.replace(/\[[^\]]*\]/g, "");
  for (let previous = ""; previous !== text; ) {
    previous = text;
    text = text.replace(/:[\w-]+\([^()]*\)/g, "");
  }
  const compounds = text.trim().split(/\s*[>+~]\s*|\s+/);
  return [...(compounds.at(-1) ?? "").matchAll(/\.(-?[_a-zA-Z][\w-]*)/g)].map((match) => match[1]);
}

/**
 * The component classes styled in more than one file (rule 3).
 *
 * @param {[string, {selectors: string[], line: number}[]][]} sheets each file and its rules
 * @param {string[]} stateClasses entries of `cssStateClasses`
 */
export function findSharedOwners(sheets, stateClasses) {
  const owners = new Map();
  for (const [file, rules] of sheets) {
    for (const rule of rules) {
      for (const selector of rule.selectors) {
        for (const name of subjectClasses(selector).filter((name) => !stateClasses.includes(name))) {
          if (!owners.has(name)) owners.set(name, new Map());
          if (!owners.get(name).has(file)) owners.get(name).set(file, rule.line);
        }
      }
    }
  }
  return [...owners]
    .filter(([, files]) => files.size > 1)
    .map(([name, files]) => ({ name, at: [...files].map(([file, line]) => `${file}:${line}`) }));
}

const COLOR_PATTERN = new RegExp(
  `#[0-9a-fA-F]{3,8}(?![\\w-])|\\b(?:rgba?|hsla?)\\([^()]*\\)|(?<![\\w-])(?:${NAMED_COLORS.join("|")})(?![\\w-])`,
  "gi",
);
const NAMED_RGB = { black: [0, 0, 0], white: [255, 255, 255] };

/** A colour literal's value, the same for every spelling of one colour; null if it is not a literal. */
export function colorKey(literal) {
  const text = literal.toLowerCase().trim().replace(/\s+/g, " ");
  if (NAMED_RGB[text]) return `rgba(${NAMED_RGB[text].join(",")},1)`;
  if (text.startsWith("#")) {
    let hex = text.slice(1);
    if (![3, 4, 6, 8].includes(hex.length)) return null;
    if (hex.length <= 4) hex = [...hex].map((digit) => digit + digit).join("");
    const bytes = hex.match(/../g).map((pair) => parseInt(pair, 16));
    const alpha = bytes.length === 4 ? Number((bytes[3] / 255).toFixed(4)) : 1;
    return `rgba(${bytes.slice(0, 3).join(",")},${alpha})`;
  }
  if (text.includes("var(")) return null;
  const match = /^(rgba?|hsla?)\((.*)\)$/.exec(text);
  if (!match) return null;
  const parts = match[2].trim().split(/\s*[,/]\s*|\s+/);
  const channel = (part) => (part.endsWith("%") ? Math.round((parseFloat(part) * 255) / 100) : Number(part));
  const alpha = parts[3] === undefined ? 1 : parts[3].endsWith("%") ? parseFloat(parts[3]) / 100 : Number(parts[3]);
  const rgb = match[1].startsWith("hsl") ? hslToRgb(parts) : parts.slice(0, 3).map(channel);
  return `rgba(${rgb.join(",")},${alpha})`;
}

const HUE_UNITS = { deg: 1, grad: 360 / 400, rad: 180 / Math.PI, turn: 360 };

/** The red, green and blue (0 to 255) of an hsl()'s hue, saturation and lightness. */
function hslToRgb([hue, saturation, lightness]) {
  const unit = /[a-z]+$/.exec(hue)?.[0] ?? "deg";
  const h = (((parseFloat(hue) * (HUE_UNITS[unit] ?? 1)) % 360) + 360) % 360;
  const s = parseFloat(saturation) / 100;
  const l = parseFloat(lightness) / 100;
  const k = (n) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  return [0, 8, 4].map((n) => Math.round(255 * (l - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1)))));
}

/** A property whose value may name a font: a named colour there is a word of the font's name ("Archivo Black"). */
const FONT_PROPERTY = /(?:^|-)font(?:-|$)/;

/** The colour literals of a declaration's value, strings and url()s left out, and named colours in a font's name. */
export function colorLiterals(value, property = "") {
  const bare = value
    .replace(/\burl\([^)]*\)/gi, "")
    .replace(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'/g, "");
  return [...bare.matchAll(COLOR_PATTERN)]
    .map((match) => match[0])
    .filter((literal) => !(FONT_PROPERTY.test(property) && NAMED_RGB[literal.toLowerCase()]))
    .filter((literal) => colorKey(literal) !== null);
}

/**
 * The colour literals that break rule 4, one problem line each.
 *
 * @param {[string, {declarations: {property: string, value: string, line: number}[]}[]][]} sheets each file and its rules
 * @param {string} tokensFile the file whose custom properties are the tokens
 */
export function findRepeatedColors(sheets, tokensFile) {
  const tokens = new Map();
  const problems = [];
  const uses = new Map();
  for (const [file, rules] of sheets) {
    for (const rule of rules) {
      for (const { property, value, line } of rule.declarations) {
        for (const literal of colorLiterals(value, property)) {
          const key = colorKey(literal);
          if (file === tokensFile && property.startsWith("--") && value.trim() === literal) {
            if (tokens.has(key)) {
              problems.push(`${file}:${line}: ${property} is the colour of ${tokens.get(key)}; keep one token`);
            } else {
              tokens.set(key, property);
            }
            continue;
          }
          if (!uses.has(key)) uses.set(key, []);
          uses.get(key).push({ literal, at: `${file}:${line}` });
        }
      }
    }
  }
  for (const [key, places] of uses) {
    if (tokens.has(key)) {
      for (const { literal, at } of places) {
        problems.push(`${at}: ${literal} is the token ${tokens.get(key)}; write var(${tokens.get(key)})`);
      }
    } else if (places.length > 1) {
      problems.push(
        `${places[0].at}: ${places[0].literal} is used ${places.length} times (${places.map(({ at }) => at).join(", ")}); make it a token in ${tokensFile}`,
      );
    }
  }
  return problems;
}

/** Runs the check on this checkout; returns the problems, one line each. */
export function checkCss(checkout = root, exceptions = cssClassExceptions, stateClasses = cssStateClasses) {
  const sheets = listFiles(join(checkout, STYLES_DIR))
    .filter((path) => path.endsWith(".css"))
    .sort()
    .map((file) => [toPosix(relative(checkout, file)), parseCss(readFileSync(file, "utf8")).rules]);

  const classes = new Map();
  for (const [file, rules] of sheets) {
    for (const [name, line] of classesOf(rules)) {
      if (!classes.has(name)) classes.set(name, `${file}:${line}`);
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
    ...sheets.flatMap(([file, rules]) =>
      findDoubledDeclarations(rules).map(
        ({ declaration, selector, winner }) =>
          `${file}:${declaration.line}: ${declaration.property} of ${selector} is declared again at line ${winner.line}, which wins; delete this one`,
      ),
    ),
    ...findSharedOwners(sheets, stateClasses).map(
      ({ name, at }) => `${at[0]}: .${name} is styled in ${at.length} files (${at.join(", ")}); keep its rules in one`,
    ),
    ...findRepeatedColors(sheets, TOKENS_FILE),
  ];
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const problems = checkCss();
  for (const problem of problems) console.error(problem);
  if (problems.length > 0) {
    console.error(`check-css: ${problems.length} problem(s).`);
    process.exit(1);
  }
  console.log(
    "check-css: every class in src/styles is used, no declaration is doubled, each component class has one file, and no colour literal repeats.",
  );
}
