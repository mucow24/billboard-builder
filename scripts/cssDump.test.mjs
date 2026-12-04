// @vitest-environment node
/**
 * The file side of the computed-style dump (scripts/css-dump.mjs): merging
 * the per-state files and comparing two dumps. The browser side is
 * e2e/css-dump.dump.ts, run by `npm run css-dump -- --out <file>`.
 */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { compareDumps, mergeStateFiles, repeatFile } from "./css-dump.mjs";

const element = (style, extra = {}) => ({ rect: [0, 0, 10, 10], style, ...extra });
const dumpOf = (states) => ({ commit: null, defaults: { "html span": { color: "black" } }, states });

describe("mergeStateFiles", () => {
  it("puts the state files of each repeat into one dump, states in name order", () => {
    const dir = mkdtempSync(join(tmpdir(), "css-dump-test-"));
    const part = (state, repeat, elements) =>
      writeFileSync(join(dir, `${state}.${repeat}.json`), JSON.stringify({ state, repeat, defaults: { t: { a: "1" } }, elements }));
    try {
      part("b", 0, { body: element({}) });
      part("a", 0, {});
      part("a", 1, { body: element({ color: "red" }) });
      const dumps = mergeStateFiles(dir, "abc");
      expect(dumps).toEqual([
        { commit: "abc", defaults: { t: { a: "1" } }, states: { a: {}, b: { body: element({}) } } },
        { commit: "abc", defaults: { t: { a: "1" } }, states: { a: { body: element({ color: "red" }) } } },
      ]);
      expect(Object.keys(dumps[0].states)).toEqual(["a", "b"]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("repeatFile", () => {
  it("names the first repeat's file as given and numbers the others", () => {
    expect(repeatFile("x/dump.json", 0)).toBe("x/dump.json");
    expect(repeatFile("x/dump.json", 1)).toBe("x/dump.1.json");
    expect(repeatFile("x/dump", 2)).toBe("x/dump.2");
  });
});

describe("compareDumps", () => {
  const before = dumpOf({
    menu: {
      body: element({ color: "red" }),
      "body > div.panel": element({ margin: "4px" }, { after: { content: '"x"' } }),
    },
    gone: {},
  });

  it("finds nothing between a dump and itself, whatever commit made it", () => {
    expect(compareDumps(before, { ...structuredClone(before), commit: "other" })).toEqual([]);
  });

  it("lists changed properties, boxes, pseudo-elements, elements and states", () => {
    const after = dumpOf({
      menu: {
        body: element({}),
        "body > div.panel": { rect: [0, 2, 10, 10], style: { margin: "4px" } },
        "body > div.new": element({}),
      },
    });
    expect(compareDumps(before, after)).toEqual([
      ["gone", ["    state only in the first dump"]],
      ["menu  body", ["    color: red -> (default)"]],
      [
        "menu  body > div.new",
        ["    element only in the second dump"],
      ],
      [
        "menu  body > div.panel",
        ["    box (x, y, width, height): 0, 0, 10, 10 -> 0, 2, 10, 10", "    ::after only in the first dump"],
      ],
    ]);
  });

  it("says so when the browser defaults differ", () => {
    const after = { ...structuredClone(before), defaults: {} };
    expect(compareDumps(before, after)[0][0]).toBe("(browser)");
  });
});
