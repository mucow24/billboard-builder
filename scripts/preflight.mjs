#!/usr/bin/env node
/**
 * Preflight gate — runs all quality checks on the checkout.
 * This file is the one definition of the gate's steps; CI runs it too, with
 * --skip-e2e (see "Why e2e does not run in GitHub CI" in CLAUDE.md).
 *
 * A full run (no flags) reports on the pushed HEAD commit: it posts the
 * commit status `preflight` (pending, then success or failure), which main
 * requires before a pull request can merge. Push first; pushing is ungated.
 * A run with either flag posts nothing.
 *
 * Usage:  node scripts/preflight.mjs [flags]
 *
 * Flags:
 *   --skip-clean-check   Skip the clean-working-tree check
 *   --skip-e2e           Build instead of running e2e tests (the e2e run
 *                        builds the checkout itself)
 */
import { spawn } from "node:child_process";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(import.meta.dirname, "..");

/** The commit a full run is reporting on, until its final status is posted. */
let reporting = null;
let currentChild = null;

/**
 * Runs a command in the checkout. Gate steps are one shell string each
 * (`shell: true`, no args); git and gh run without a shell. Resolves to the
 * trimmed stdout when `capture` is set, and rejects on a non-zero exit.
 */
export function run(cmd, args = [], { shell = false, capture = false } = {}) {
  return new Promise((done, fail) => {
    const child = spawn(cmd, args, { cwd: root, shell, stdio: capture ? ["ignore", "pipe", "pipe"] : "inherit" });
    currentChild = child;
    let out = "";
    let err = "";
    child.stdout?.on("data", (d) => (out += d));
    child.stderr?.on("data", (d) => (err += d));
    child.on("error", fail);
    child.on("close", (code) => {
      currentChild = null;
      if (code === 0) done(out.trim());
      else fail(Object.assign(new Error(`${cmd} exited with ${code}: ${err.trim()}`), { stderr: err }));
    });
  });
}

/** Posts the `preflight` commit status. Throws if GitHub does not take it. */
export async function postStatus(sha, state, description, exec = run) {
  await exec("gh", ["api", "--method", "POST", `repos/{owner}/{repo}/statuses/${sha}`,
    "-f", `state=${state}`, "-f", "context=preflight", "-f", `description=${description}`], { capture: true });
}

/** Whether GitHub has the commit (it refuses a status for one it does not have). */
export async function commitOnGitHub(sha, exec = run) {
  try {
    await exec("gh", ["api", `repos/{owner}/{repo}/commits/${sha}`, "--silent"], { capture: true });
    return true;
  } catch (e) {
    if (/HTTP 4(04|22)/.test(e.stderr ?? "")) return false;
    throw e;
  }
}

/** True when the tree is clean and HEAD is still `sha`. */
export async function treeUnchanged(sha, exec = run) {
  const status = await exec("git", ["status", "--porcelain"], { capture: true });
  const head = await exec("git", ["rev-parse", "HEAD"], { capture: true });
  return status === "" && head === sha;
}

/** Runs the gate; resolves to the exit code. */
export async function runGate(argv, exec = run) {
  const skipClean = argv.includes("--skip-clean-check");
  const skipE2e = argv.includes("--skip-e2e");
  const sh = (command) => () => exec(command, [], { shell: true });
  const steps = [
    ...(!skipClean ? [{ label: "Checking working tree is clean", fn: () => checkClean(exec) }] : []),
    { label: "Lint", fn: sh("npm run lint") },
    { label: "Typecheck", fn: sh("npm run typecheck") },
    { label: "Unit/integration tests", fn: sh("npm test") },
    skipE2e
      ? { label: "Build", fn: sh("npm run build") }
      : // --forbid-only: a committed test.only fails the gate instead of
        // quietly running one test.
        { label: "E2e tests", fn: sh("npm run e2e -- --forbid-only") },
  ];

  console.log("\n=== Preflight Gate ===\n");
  let sha = null;
  if (skipClean || skipE2e) {
    console.log("Posting no `preflight` status: only a run without --skip-e2e and --skip-clean-check reports.\n");
  } else {
    sha = await exec("git", ["rev-parse", "HEAD"], { capture: true });
    if (!(await commitOnGitHub(sha, exec))) {
      console.log(`push first: pushing is ungated, and the gate reports on a pushed commit (GitHub does not have ${sha.slice(0, 7)}).\n`);
      return 1;
    }
    await postStatus(sha, "pending", "running", exec);
    reporting = sha;
    console.log(`Reporting on ${sha.slice(0, 7)} as the \`preflight\` status (pending).\n`);
  }

  const totalStart = Date.now();
  for (let i = 0; i < steps.length; i++) {
    const { label, fn } = steps[i];
    process.stdout.write(`[${i + 1}/${steps.length}] ${label}...`);
    const start = Date.now();
    try {
      await fn();
      console.log(`  OK  (${seconds(start)}s)`);
    } catch {
      console.log(`  FAILED  (${seconds(start)}s)`);
      console.log(`\n=== Preflight FAILED at step ${i + 1}: ${label} ===\n`);
      await report("failure", `failed: ${label}`, exec);
      return 1;
    }
  }

  if (sha && !(await treeUnchanged(sha, exec))) {
    console.log("\n=== Preflight FAILED: the tree or HEAD changed during the run ===\n");
    await report("failure", "tree changed during the run", exec);
    return 1;
  }
  await report("success", `passed in ${seconds(totalStart)}s`, exec);
  console.log(`\n=== All checks passed (${seconds(totalStart)}s) ===\n`);
  return 0;
}

/** Posts the final status of a full run; a run that posts nothing skips it. */
async function report(state, description, exec) {
  const sha = reporting;
  reporting = null;
  if (sha) await postStatus(sha, state, description, exec);
}

async function checkClean(exec) {
  const out = await exec("git", ["status", "--porcelain"], { capture: true });
  if (out) {
    console.log(`\n\n${out}`);
    throw new Error("Working tree is not clean");
  }
}

function seconds(start) {
  return ((Date.now() - start) / 1000).toFixed(1);
}

/** Ctrl+C, Ctrl+Break or a polite kill: post failure, best effort, then exit. */
async function interrupted() {
  currentChild?.kill();
  console.log("\n=== Preflight interrupted ===\n");
  try {
    await report("failure", "interrupted", run);
  } catch (e) {
    console.error(`Could not post the failure status: ${e.message}`);
  }
  process.exit(130);
}

// Run when executed, not when imported by the tests. (import.meta.main only
// exists from Node 24.2; engines allows any 24.x, and a gate that silently
// ran nothing would pass.)
if (resolve(process.argv[1] ?? "") === fileURLToPath(import.meta.url)) {
  for (const signal of ["SIGINT", "SIGTERM", "SIGBREAK"]) process.on(signal, interrupted);
  runGate(process.argv.slice(2)).then(
    (code) => process.exit(code),
    async (e) => {
      // A gate that cannot report is not a pass.
      console.error(`\n=== Preflight FAILED: ${e.message} ===\n`);
      await report("failure", "gate error", run).catch(() => {});
      process.exit(1);
    },
  );
}
