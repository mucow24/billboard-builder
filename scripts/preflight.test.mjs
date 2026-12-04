// @vitest-environment node
/**
 * The gate's reporting (scripts/preflight.mjs), driven through a fake command
 * runner: no step, git or gh command is really run.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { commitOnGitHub, postStatus, runGate, treeUnchanged } from "./preflight.mjs";

const SHA = "6c1d49c0000000000000000000000000000000aa";

/** A runner that answers git and gh, and fails the command `failing`. */
function fakeRunner({ onGitHub = true, failing = null, statusAfter = "", headAfter = SHA } = {}) {
  const calls = [];
  let porcelainCalls = 0;
  const exec = vi.fn(async (cmd, args = []) => {
    calls.push([cmd, ...args].join(" "));
    if (cmd === failing) throw new Error(`${cmd} failed`);
    if (cmd === "git" && args[0] === "rev-parse") return calls.length > 2 ? headAfter : SHA;
    if (cmd === "git" && args[0] === "status") return porcelainCalls++ === 0 ? "" : statusAfter;
    if (cmd === "gh" && args[0] === "api" && args[1].includes("/commits/") && !onGitHub) {
      throw Object.assign(new Error("gh failed"), { stderr: "gh: No commit found for SHA (HTTP 422)" });
    }
    return "";
  });
  const posted = () =>
    exec.mock.calls
      .filter(([cmd, args]) => cmd === "gh" && args.includes("POST"))
      .map(([, args]) => Object.fromEntries(args.filter((a) => a.includes("=")).map((a) => a.split("="))));
  return { exec, calls, posted };
}

beforeEach(() => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(process.stdout, "write").mockImplementation(() => true);
});
afterEach(() => vi.restoreAllMocks());

describe("postStatus", () => {
  it("builds one gh api POST to the commit's statuses with context preflight", async () => {
    const { exec } = fakeRunner();
    await postStatus(SHA, "failure", "failed: Lint", exec);
    expect(exec).toHaveBeenCalledWith(
      "gh",
      ["api", "--method", "POST", `repos/{owner}/{repo}/statuses/${SHA}`,
        "-f", "state=failure", "-f", "context=preflight", "-f", "description=failed: Lint"],
      { capture: true },
    );
  });

  it("fails when gh cannot post", async () => {
    const { exec } = fakeRunner({ failing: "gh" });
    await expect(postStatus(SHA, "success", "passed", exec)).rejects.toThrow();
  });
});

describe("commitOnGitHub", () => {
  it("is false for a commit GitHub does not have, and rethrows anything else", async () => {
    expect(await commitOnGitHub(SHA, fakeRunner().exec)).toBe(true);
    expect(await commitOnGitHub(SHA, fakeRunner({ onGitHub: false }).exec)).toBe(false);
    await expect(commitOnGitHub(SHA, fakeRunner({ failing: "gh" }).exec)).rejects.toThrow();
  });
});

describe("treeUnchanged", () => {
  it("needs a clean tree and the same HEAD", async () => {
    expect(await treeUnchanged(SHA, fakeRunner().exec)).toBe(true);
    const moved = { exec: vi.fn(async (cmd, args) => (args[0] === "rev-parse" ? "other" : "")) };
    expect(await treeUnchanged(SHA, moved.exec)).toBe(false);
    const dirty = { exec: vi.fn(async (cmd, args) => (args[0] === "status" ? " M src/a.ts" : SHA)) };
    expect(await treeUnchanged(SHA, dirty.exec)).toBe(false);
  });
});

describe("runGate", () => {
  it("posts pending, then success, on a full run", async () => {
    const { exec, posted, calls } = fakeRunner();
    expect(await runGate([], exec)).toBe(0);
    expect(posted()).toEqual([
      { state: "pending", context: "preflight", description: "running" },
      expect.objectContaining({ state: "success", context: "preflight" }),
    ]);
    expect(calls).toContain("npm run e2e -- --forbid-only");
  });

  it.each([["--skip-e2e"], ["--skip-clean-check"]])("posts nothing with %s", async (flag) => {
    const { exec, posted, calls } = fakeRunner({ failing: "npm run lint" });
    expect(await runGate([flag], exec)).toBe(1);
    expect(posted()).toEqual([]);
    expect(calls.some((c) => c.startsWith("gh"))).toBe(false);
  });

  it("stops before any step when GitHub does not have the commit", async () => {
    const { exec, posted, calls } = fakeRunner({ onGitHub: false });
    expect(await runGate([], exec)).toBe(1);
    expect(posted()).toEqual([]);
    expect(calls.some((c) => c.startsWith("npm"))).toBe(false);
    expect(console.log).toHaveBeenCalledWith(expect.stringContaining("push first"));
  });

  it("names the failed step in the failure description", async () => {
    const { exec, posted, calls } = fakeRunner({ failing: "npm run typecheck" });
    expect(await runGate([], exec)).toBe(1);
    expect(posted().map((s) => [s.state, s.description])).toEqual([
      ["pending", "running"],
      ["failure", "failed: Typecheck"],
    ]);
    expect(calls).not.toContain("npm test");
  });

  it("fails when the tree changed during the run", async () => {
    const { exec, posted } = fakeRunner({ statusAfter: "?? stray.txt" });
    expect(await runGate([], exec)).toBe(1);
    expect(posted().at(-1)).toMatchObject({ state: "failure", description: "tree changed during the run" });
  });

  it("fails when HEAD moved during the run", async () => {
    const { exec, posted } = fakeRunner({ headAfter: "f".repeat(40) });
    expect(await runGate([], exec)).toBe(1);
    expect(posted().at(-1)).toMatchObject({ state: "failure", description: "tree changed during the run" });
  });

  it("fails loudly when the status cannot be posted", async () => {
    const exec = vi.fn(async (cmd, args = []) => {
      if (cmd === "git") return args[0] === "rev-parse" ? SHA : "";
      if (args.includes("POST")) throw new Error("HTTP 403");
      return "";
    });
    await expect(runGate([], exec)).rejects.toThrow("HTTP 403");
    expect(exec.mock.calls.some(([cmd]) => cmd.startsWith("npm"))).toBe(false);
  });
});
