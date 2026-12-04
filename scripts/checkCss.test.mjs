// @vitest-environment node
/**
 * The CSS check (scripts/check-css.mjs): what it reads as a class, and that it
 * fails on an unused class and on an exception that excuses nothing, on a
 * doubled declaration and on a component class styled in two files. The last
 * test runs it on this checkout, as `npm run lint:css` does.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  checkCss,
  cssClassExceptions,
  cssStateClasses,
  findCssClasses,
  findDeadClasses,
  findDoubledDeclarations,
  findSharedOwners,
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

it("finds no unused class and no stale exception in this checkout", () => {
  expect(cssClassExceptions.length).toBeGreaterThan(0);
  expect(checkCss()).toEqual([]);
});
