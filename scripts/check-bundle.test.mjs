// @vitest-environment node
/** The harness check (scripts/check-bundle.mjs) on small made-up builds. */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { checkBundle, MARKERS } from "./check-bundle.mjs";

let dist;

beforeEach(() => {
  dist = mkdtempSync(join(tmpdir(), "check-bundle-"));
  mkdirSync(join(dist, "assets"));
  writeFileSync(join(dist, "assets", "index.js"), 'console.log("the app");');
});

afterEach(() => {
  rmSync(dist, { recursive: true, force: true });
});

function addChunk(name, text) {
  writeFileSync(join(dist, "assets", name), `const e = "${text}";`);
}

describe("checkBundle", () => {
  it("passes a build without the harness, and fails it where the harness is wanted", () => {
    expect(checkBundle(dist, false)).toEqual([]);
    expect(checkBundle(dist, true)).toHaveLength(MARKERS.length);
  });

  it.each(MARKERS.map((marker) => [marker.source, marker]))(
    "fails a build that holds %s where no harness is wanted",
    (_source, { text, source }) => {
      addChunk("chunk.js", text);
      expect(checkBundle(dist, false)).toEqual([expect.stringContaining(source)]);
    },
  );

  it("has a marker for each harness module that a build could hold, the proof kit's two among them", () => {
    expect(MARKERS.map(({ source }) => source)).toEqual([
      "src/editor/rendering/stage/testHarness/TestHarness.tsx",
      "src/editor/rendering/stage/testHarness/canvasTestApi.ts",
      "src/editor/rendering/stage/testHarness/exportCapture.ts",
      "src/editor/rendering/stage/testHarness/rendererStats.ts",
    ]);
  });

  it("passes the e2e build only when every harness module is in it", () => {
    MARKERS.forEach(({ text }, index) => {
      expect(checkBundle(dist, true)).toEqual(
        MARKERS.slice(index).map(({ source }) => expect.stringContaining(source)),
      );
      addChunk(`chunk-${index}.js`, text);
    });
    expect(checkBundle(dist, true)).toEqual([]);
  });

  it("fails when there is no build", () => {
    expect(checkBundle(join(dist, "missing"), false)).toEqual([expect.stringContaining("No build")]);
  });
});

describe("MARKERS", () => {
  it("are texts of the files they name", () => {
    const root = resolve(import.meta.dirname, "..");
    for (const { text, source } of MARKERS) {
      expect(readFileSync(join(root, source), "utf8"), source).toContain(text);
    }
  });
});
