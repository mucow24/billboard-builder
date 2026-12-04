// @vitest-environment node
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, describe, expect, it } from "vitest";

const committed = resolve(import.meta.dirname, "..", "e2e", "proof", "documents");
const written = mkdtempSync(join(tmpdir(), "proof-documents-"));
afterAll(() => rmSync(written, { recursive: true, force: true }));

// A checkout may turn LF into CRLF; the files are committed with LF.
const read = (dir, name) => readFileSync(join(dir, name), "utf8").replace(/\r\n/g, "\n");

describe("proof-documents.mjs", () => {
  it("writes exactly the committed reference documents", () => {
    execFileSync(process.execPath, [resolve(import.meta.dirname, "proof-documents.mjs")], {
      env: { ...process.env, PROOF_DOCUMENTS_DIR: written },
      stdio: "pipe",
    });
    for (const name of ["text-matrix.json", "text-matrix.cells.json", "render-reference.json", "render-reference.cells.json"]) {
      expect(read(written, name) === read(committed, name), `${name} differs from the script's output`).toBe(true);
    }
  }, 30_000);
});