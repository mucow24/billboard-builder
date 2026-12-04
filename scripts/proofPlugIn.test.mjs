// @vitest-environment node
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { build, normalizePath } from "vite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { proofPlugIn } from "../vite.config.ts";

const root = resolve(import.meta.dirname, "..");
const stub = normalizePath(join(root, "src/editor/rendering/stage/testHarness/proofPlugIn.ts"));
const registry = normalizePath(join(root, "src/editor/fonts/fontRegistry.ts"));

let dir;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "bb-proof-plug-in-"));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

/**
 * Builds a page that registers a font and then calls whatever the stub gives
 * it, as the proof kit's build of the editor does, and loads the result.
 */
async function buildPage(modulePath) {
  const page = join(dir, "page.ts");
  writeFileSync(
    page,
    [
      `import { addRegisteredFont } from ${JSON.stringify(registry)};`,
      `import { plugInName, rasteriseTextCell } from ${JSON.stringify(stub)};`,
      `addRegisteredFont({ family: "Page Font", weight: "400", style: "normal", sourceName: "PageFont.ttf" }, { url: "page-font.ttf" });`,
      "export const name = plugInName;",
      "export const run = () => rasteriseTextCell?.(undefined);",
      "",
    ].join("\n"),
  );
  const result = await build({
    configFile: false,
    root,
    logLevel: "silent",
    plugins: [proofPlugIn(modulePath)],
    build: { write: false, minify: false, lib: { entry: page, formats: ["es"], fileName: "page" } },
  });
  const chunks = [result].flat().flatMap((output) => output.output.filter((file) => file.type === "chunk"));
  expect(chunks).toHaveLength(1);
  const built = join(dir, "page.built.mjs");
  writeFileSync(built, chunks[0].code);
  return import(pathToFileURL(built).href);
}

describe("proofPlugIn: the text-cells plug-in built into the page", () => {
  it("shares the page's modules: the plug-in sees the font the page registered", async () => {
    const plugIn = join(dir, "plugIn.ts");
    writeFileSync(
      plugIn,
      `import { registeredFonts } from ${JSON.stringify(registry)};\nexport function rasteriseTextCell() {\n  return registeredFonts().map((font) => font.family);\n}\n`,
    );
    const page = await buildPage(plugIn);
    expect(page.run()).toEqual(["Page Font"]);
    expect(page.name).toBe(normalizePath(relative(root, plugIn)));
  });

  it("leaves the stub empty in a build without a plug-in", async () => {
    const page = await buildPage(undefined);
    expect(page.run()).toBeUndefined();
    expect(page.name).toBeUndefined();
  });
});
