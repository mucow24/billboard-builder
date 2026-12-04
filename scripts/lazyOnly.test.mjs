// @vitest-environment node
import { describe, expect, it } from "vitest";

import { eagerlyLoaded, LAZY_ONLY_MODULES, lazyOnly } from "../vite.config.ts";

const HARFBUZZ = "C:/repo/node_modules/harfbuzzjs/dist/index.mjs";

function chunk(fileName, { isEntry = false, imports = [], moduleIds = [] } = {}) {
  return { type: "chunk", fileName, isEntry, imports, dynamicImports: [], moduleIds };
}

function bundleOf(...chunks) {
  return Object.fromEntries(chunks.map((output) => [output.fileName, output]));
}

describe("the lazy-only build check", () => {
  it("passes a bundle in which HarfBuzz is reached only through import()", () => {
    const bundle = bundleOf(
      chunk("index.js", {
        isEntry: true,
        imports: ["vendor.js"],
        // The WASM file's address, which the loader needs from the start, is not HarfBuzz.
        moduleIds: ["C:/repo/src/main.tsx", "C:/repo/node_modules/harfbuzzjs/dist/harfbuzz.wasm?url"],
      }),
      chunk("vendor.js", { moduleIds: ["C:/repo/node_modules/react/index.js"] }),
      chunk("index-hb.js", { moduleIds: [HARFBUZZ] }),
      { type: "asset", fileName: "harfbuzz.wasm" },
    );
    expect(eagerlyLoaded(bundle, LAZY_ONLY_MODULES)).toEqual([]);
  });

  it("names HarfBuzz in the entry chunk, or in a chunk the entry imports however indirectly", () => {
    expect(
      eagerlyLoaded(bundleOf(chunk("index.js", { isEntry: true, moduleIds: [HARFBUZZ] })), LAZY_ONLY_MODULES),
    ).toEqual([`${HARFBUZZ} (in index.js)`]);
    const indirect = bundleOf(
      chunk("index.js", { isEntry: true, imports: ["a.js"] }),
      chunk("a.js", { imports: ["b.js"] }),
      chunk("b.js", { moduleIds: [HARFBUZZ] }),
    );
    expect(eagerlyLoaded(indirect, LAZY_ONLY_MODULES)).toEqual([`${HARFBUZZ} (in b.js)`]);
  });

  it("fails the build when it finds one", () => {
    const plugin = lazyOnly(LAZY_ONLY_MODULES);
    const errors = [];
    const context = { error: (message) => errors.push(message) };
    plugin.generateBundle.call(context, {}, bundleOf(chunk("index.js", { isEntry: true, moduleIds: [HARFBUZZ] })));
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain("harfbuzzjs");
  });
});
