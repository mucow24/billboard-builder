// @vitest-environment node
/**
 * The CSS check (scripts/check-css.mjs): what it reads as a class, and that it
 * fails on an unused class and on an exception that excuses nothing, on a
 * doubled declaration, on a component class styled in two files and on a
 * repeated colour literal. The last test runs it on this checkout, as
 * `npm run lint:css` does.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  checkCss,
  colorKey,
  colorLiterals,
  cssClassExceptions,
  cssStateClasses,
  findCssClasses,
  findDeadClasses,
  findDoubledDeclarations,
  findRepeatedColors,
  findSharedOwners,
  isFallback,
  parseCss,
  subjectClasses,
} from "./check-css.mjs";

describe("findCssClasses", () => {
  it("reads classes from selectors only, with the line each is first on", () => {
    const css = [
      "/* .commented-out { } */",
      ".panel, .panel-title > .icon:hover {",
      "  background: url('a.svg') 0.5rem;",
      "  width: calc(100% - .5rem);",
      "}",
      "@media (min-resolution: 1.5dppx) {",
      "  .panel[data-x='.not-a-class'] { opacity: 0.9; }",
      "}",
      "@keyframes spin { from { opacity: 0.5; } to { opacity: 1; } }",
    ].join("\n");
    expect([...findCssClasses(css)]).toEqual([
      ["panel", 2],
      ["panel-title", 2],
      ["icon", 2],
    ]);
  });
});

describe("findDeadClasses", () => {
  const classes = new Map([
    ["used", "a.css:1"],
    ["unused", "a.css:2"],
    ["row-type-text", "a.css:3"],
    ["kept", "a.css:4"],
  ]);
  const words = new Set(["used", "row-type-", "className"]);

  it("reports a class no file names, unless an exception covers it", () => {
    expect(findDeadClasses(classes, words, ["row-type-*", "kept"])).toEqual({ dead: [{ name: "unused", at: "a.css:2" }], stale: [] });
  });

  it("reports an exception that excuses no unused class", () => {
    expect(findDeadClasses(classes, words, ["row-type-*", "kept", "unused", "used", "gone-*"]).stale).toEqual([
      "used",
      "gone-*",
    ]);
  });
});

describe("checkCss", () => {
  let checkout;
  const write = (path, text) => {
    mkdirSync(dirname(join(checkout, path)), { recursive: true });
    writeFileSync(join(checkout, path), text);
  };

  beforeEach(() => {
    checkout = mkdtempSync(join(tmpdir(), "check-css-test-"));
    write("src/styles/a.css", ".app {}\n\n.spec-only {}\n.page-only {}\n.orphan:hover {}\n");
    write("src/App.tsx", 'export const App = () => <div className="app" />;\n');
    write("src/styles/b.css", ".orphan span {}\n");
    write("e2e/a.spec.ts", "page.locator('.spec-only');\n");
    write("index.html", '<body class="page-only"></body>\n');
  });

  afterEach(() => rmSync(checkout, { recursive: true, force: true }));

  it("fails on a class used nowhere, naming the first file and line that style it", () => {
    expect(checkCss(checkout, [])).toEqual([
      "src/styles/a.css:5: .orphan is used nowhere in src, e2e or index.html; delete its rules",
    ]);
  });

  it("passes once the class is used, and then fails on its exception", () => {
    expect(checkCss(checkout, ["orphan"])).toEqual([]);
    write("src/Orphan.tsx", 'export const Orphan = () => <p className="orphan" />;\n');
    expect(checkCss(checkout, ["orphan"])).toEqual([
      'scripts/check-css.mjs: the exception "orphan" excuses no unused class; delete it from cssClassExceptions',
    ]);
  });

  it("names the file and line of a doubled declaration, a class styled in two files and a repeated colour", () => {
    write("src/styles/tokens.css", ":root { --ink: #102030; }\n");
    write("src/styles/c.css", ".app { gap: 1px; color: #102030; }\n.app { gap: 2px; border-color: #abc; }\n");
    write("src/styles/d.css", "#root .app { outline-color: #aabbcc; }\n");
    expect(checkCss(checkout, ["orphan"])).toEqual([
      "src/styles/c.css:1: gap of .app is declared again at line 2, which wins; delete this one",
      "src/styles/a.css:1: .app is styled in 3 files (src/styles/a.css:1, src/styles/c.css:1, src/styles/d.css:1); keep its rules in one",
      "src/styles/c.css:1: #102030 is the token --ink; write var(--ink)",
      "src/styles/c.css:2: #abc is used 2 times (src/styles/c.css:2, src/styles/d.css:1); make it a token in src/styles/tokens.css",
    ]);
  });
});

describe("parseCss", () => {
  it("reads rules, their blocks and declarations, with strings and url()s kept whole", () => {
    const css = [
      ".a,",
      "  .b > .c { color: red; background: url(\"data:x;y{z}\") }",
      "@media (max-width: 10px) {",
      "  .a { width: 1px !important; }",
      "}",
      "@keyframes spin { from { opacity: 0; } }",
    ].join("\n");
    expect(parseCss(css).rules).toEqual([
      {
        selectors: [".a", ".b > .c"],
        selectorLines: [1, 2],
        context: "",
        line: 1,
        declarations: [
          { property: "color", value: "red", important: false, line: 2 },
          { property: "background", value: 'url("data:x;y{z}")', important: false, line: 2 },
        ],
      },
      {
        selectors: [".a"],
        selectorLines: [4],
        context: "@media (max-width: 10px)",
        line: 4,
        declarations: [{ property: "width", value: "1px", important: true, line: 4 }],
      },
      { selectors: [], selectorLines: [], context: "", line: 6, declarations: [] },
      {
        selectors: [],
        selectorLines: [],
        context: "",
        line: 6,
        declarations: [{ property: "opacity", value: "0", important: false, line: 6 }],
      },
    ]);
  });
});

describe("findDoubledDeclarations", () => {
  const doubled = (css) =>
    findDoubledDeclarations(parseCss(css).rules).map(
      ({ declaration, winner }) => `${declaration.property}:${declaration.line}>${winner.line}`,
    );

  it("finds a property declared twice in one rule, or again for the same selector later in the file", () => {
    expect(
      doubled([".a {", "  gap: 1px;", "  gap: 2px;", "}", ".b { color: red; }", ".a { gap: 3px; }", ".b { color: blue; }"].join("\n")),
    ).toEqual([
      "gap:2>3",
      "gap:3>6",
      "color:5>7",
    ]);
  });

  it("keeps a declaration that one selector of its rule still needs, an important one, and one in another block", () => {
    expect(
      doubled(
        [
          ".a, .b { color: red; }",
          ".a { color: blue; }",
          ".c { color: red !important; }",
          ".c { color: blue; }",
          ".d { color: red; }",
          "@media (max-width: 1px) { .d { color: blue; } }",
        ].join("\n"),
      ),
    ).toEqual([]);
  });

  it("keeps a fallback for the declaration after it in its rule, and nothing that only looks like one", () => {
    expect(
      doubled(
        [
          ".a {",
          "  height: 100vh;",
          "  height: 100dvh;",
          "  position: -webkit-sticky;",
          "  position: sticky;",
          "  color: #123456;",
          "  color: color-mix(in srgb, #123456 50%, white);",
          "  width: 10rem;",
          "  width: min(10rem, 50vw);",
          "  gap: 1px;",
          "  gap: 2px;",
          "  top: 1dvh;",
          "  top: 2dvh;",
          "}",
          ".a { height: 50vh; }",
        ].join("\n"),
      ),
    ).toEqual(["height:3>15", "gap:10>11", "top:12>13"]);
  });
});

describe("isFallback", () => {
  it("knows a newer unit or function, and a vendor-prefixed value", () => {
    expect(isFallback("100vh", "100dvh")).toBe(true);
    expect(isFallback("calc(100vh - 1rem)", "calc(100svh - 1rem)")).toBe(true);
    expect(isFallback("10px", "clamp(8px, 1vw, 12px)")).toBe(true);
    expect(isFallback("-webkit-box", "flex")).toBe(true);
    expect(isFallback("1px", "2px")).toBe(false);
    expect(isFallback("min(1px, 2px)", "min(3px, 4px)")).toBe(false);
    expect(isFallback("grid", "minmax(0, 1fr)")).toBe(false);
  });
});

describe("subjectClasses and findSharedOwners", () => {
  it("reads the classes of the last compound selector, without :not() and attribute arguments", () => {
    expect(subjectClasses(".panel .row.active:not(.locked)[data-x='.y']::before")).toEqual(["row", "active"]);
    expect(subjectClasses(".panel > label")).toEqual([]);
  });

  it("reports a component class that is the subject of rules in two files, but not a state class or an element", () => {
    const sheets = [
      ["a.css", parseCss([".row {}", ".row.active {}", ".panel label {}"].join("\n")).rules],
      ["b.css", parseCss([".panel .row {}", ".tab.active {}", ".panel span {}"].join("\n")).rules],
    ];
    expect(findSharedOwners(sheets, cssStateClasses)).toEqual([{ name: "row", at: ["a.css:1", "b.css:1"] }]);
  });
});

describe("colour literals", () => {
  it("reads one value for every spelling of a colour", () => {
    expect(colorKey("#fff")).toBe(colorKey("rgb(255, 255, 255)"));
    expect(colorKey("#FFFFFF")).toBe(colorKey("white"));
    expect(colorKey("rgba(1, 2, 3, 0.5)")).toBe(colorKey("rgb(1 2 3 / 0.5)"));
    expect(colorKey("#ffffff80")).not.toBe(colorKey("#ffffff"));
    expect(colorKey("rgba(var(--x), 0.5)")).toBeNull();
  });

  it("reads hsl() and hsla() by value, the same as the hex or rgb() of their colour", () => {
    expect(colorKey("hsl(0, 0%, 100%)")).toBe(colorKey("#fff"));
    expect(colorKey("hsl(120deg 100% 25%)")).toBe(colorKey("rgb(0, 128, 0)"));
    expect(colorKey("hsla(240, 100%, 50%, 0.5)")).toBe(colorKey("rgba(0, 0, 255, 0.5)"));
    expect(colorKey("hsl(0.5turn 100% 50% / 50%)")).toBe(colorKey("rgba(0, 255, 255, 0.5)"));
    expect(colorKey("hsl(210, 40%, 20%)")).toBe(colorKey("#1f3347"));
  });

  it("finds the literals of a value, not those in strings, url()s or words", () => {
    expect(
      colorLiterals("0 1px #102030, inset 0 0 0 1px rgba(1, 2, 3, 0.5), url(\"a.svg#fff\") 'white' var(--white-ish)"),
    ).toEqual(["#102030", "rgba(1, 2, 3, 0.5)"]);
  });

  it("reads no named colour in a font's name", () => {
    expect(colorLiterals("Archivo Black, sans-serif", "font-family")).toEqual([]);
    expect(colorLiterals("700 1rem Archivo Black, sans-serif", "font")).toEqual([]);
    expect(colorLiterals("1px solid Black", "border")).toEqual(["Black"]);
  });

  it("reports a colour used twice, a literal of a token's colour, and two tokens of one colour", () => {
    const sheets = [
      ["t.css", parseCss(":root { --ink: #000; --paper: #fff; --white: white; }").rules],
      ["a.css", parseCss([".a { color: #123; border-color: #112233; }", ".b { color: #000000; background: #456; }"].join("\n")).rules],
    ];
    expect(findRepeatedColors(sheets, "t.css")).toEqual([
      "t.css:1: --white is the colour of --paper; keep one token",
      "a.css:1: #123 is used 2 times (a.css:1, a.css:1); make it a token in t.css",
      "a.css:2: #000000 is the token --ink; write var(--ink)",
    ]);
  });
});

it("finds no unused class and no stale exception in this checkout", () => {
  expect(cssClassExceptions.length).toBeGreaterThan(0);
  expect(checkCss()).toEqual([]);
});
