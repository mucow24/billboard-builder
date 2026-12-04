// @vitest-environment node
/**
 * The e2e queue (scripts/e2eQueue.mjs), driven through real node processes
 * (e2eQueue.testChild.mjs) that do pretend work in place of Playwright. Each
 * test uses its own temporary queue folder and short timings.
 */
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { isAlive, queueDir } from "./e2eQueue.mjs";

const childScript = resolve(import.meta.dirname, "e2eQueue.testChild.mjs");
const cliScript = resolve(import.meta.dirname, "e2e-queue.mjs");

let dir;
let work;
let env;
let children;

beforeEach(() => {
  work = mkdtempSync(join(tmpdir(), "e2e-queue-test-"));
  dir = join(work, "queue");
  // A ticket counts as dead after STALE_MS without a heartbeat. Far above
  // the heartbeat, so that a run stalled by a busy machine (seconds at a time
  // under a gate beside eight test runs) is never taken for a dead one.
  env = {
    ...process.env,
    BB_E2E_QUEUE_DIR: dir,
    BB_E2E_QUEUE_POLL_MS: "100",
    BB_E2E_QUEUE_HEARTBEAT_MS: "200",
    BB_E2E_QUEUE_STALE_MS: "30000",
  };
  children = [];
});

afterEach(() => {
  for (const c of children) if (c.exitCode === null && c.signalCode === null) c.kill();
  rmSync(work, { recursive: true, force: true });
});

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Starts a child; resolves `done` with its exit code and all of its output.
 * On `close`, not `exit`: a child's last lines can still be in its pipes when
 * it has exited.
 */
function start(mode, label, workArg, log = join(work, "log.jsonl")) {
  const child = spawn(process.execPath, [childScript, mode, label, log, workArg], {
    env,
    stdio: ["ignore", "pipe", "pipe"],
  });
  children.push(child);
  let output = "";
  child.stdout.on("data", (d) => (output += d));
  child.stderr.on("data", (d) => (output += d));
  const done = new Promise((r) => child.on("close", (code) => r({ code, output })));
  return { child, done, output: () => output };
}

function events(log = join(work, "log.jsonl")) {
  try {
    return readFileSync(log, "utf-8")
      .split("\n")
      .filter(Boolean)
      .map((l) => JSON.parse(l));
  } catch {
    return [];
  }
}

function tickets() {
  try {
    return readdirSync(dir).filter((n) => /^\d{10}\.json$/.test(n));
  } catch {
    return [];
  }
}

/** Each ticket in the queue folder that can be read, with its file name; one being written (or gone) is left out. */
function readableTickets() {
  return tickets().flatMap((name) => {
    try {
      return [{ name, ...JSON.parse(readFileSync(join(dir, name), "utf-8")) }];
    } catch {
      return [];
    }
  });
}

/** The state of each ticket in the queue folder ("waiting", "running"), sorted; a ticket being written reads as "unreadable". */
function ticketStates() {
  return tickets()
    .map((name) => {
      try {
        return JSON.parse(readFileSync(join(dir, name), "utf-8")).state;
      } catch {
        return "unreadable";
      }
    })
    .sort();
}

// Ceilings, not delays: each wait returns as soon as its condition holds. They
// are generous because every test run starts PowerShell process queries, which
// take many seconds when the machine is busy (a gate beside eight test runs).
async function until(check, what, timeoutMs = 45_000) {
  const deadline = Date.now() + timeoutMs;
  while (!check()) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await sleep(25);
  }
}

/** bash: Git Bash's on Windows (never WSL's), /bin/bash elsewhere; null if none. */
let bash;
function bashPath() {
  if (bash !== undefined) return bash;
  bash = null;
  try {
    const candidate =
      process.platform === "win32"
        ? resolve(
            execFileSync("git", ["--exec-path"], { encoding: "utf-8" }).trim(),
            "../../../usr/bin/bash.exe",
          )
        : "/bin/bash";
    if (existsSync(candidate)) bash = candidate;
  } catch {
    // no git
  }
  return bash;
}

function cli(command) {
  return execFileSync(process.execPath, [cliScript, command], { env, encoding: "utf-8" });
}

describe("e2e queue", () => {
  it("puts its folder in the git directory every worktree shares", () => {
    const saved = process.env.BB_E2E_QUEUE_DIR;
    delete process.env.BB_E2E_QUEUE_DIR;
    try {
      const root = resolve(import.meta.dirname, "..");
      const common = execFileSync("git", ["rev-parse", "--git-common-dir"], {
        cwd: root,
        encoding: "utf-8",
      }).trim();
      expect(queueDir(root)).toBe(resolve(root, common, "e2e-queue"));
    } finally {
      if (saved !== undefined) process.env.BB_E2E_QUEUE_DIR = saved;
    }
  });

  it("runs two runs started together one after the other", async () => {
    // Each run holds the turn until its release file exists, so the other is
    // sure to queue behind it however slowly either one starts (the ancestor
    // query alone takes most of a second on Windows).
    const releaseA = join(work, "release-a");
    const releaseB = join(work, "release-b");
    const a = start("run", "a", `until:${releaseA}`);
    const b = start("run", "b", `until:${releaseB}`);
    // Wait on the queue itself: one ticket running and the other waiting. The
    // waiting run's first line may say the holder has "not started yet" (its
    // ticket was there but not yet marked running), so its output is read
    // only once the holder runs: it then says who holds the turn.
    await until(
      () => ticketStates().join() === "running,waiting",
      "one run to hold the turn while the other waits",
    );
    await until(
      () => /waiting at position 2 of 2; turn held by/.test(a.output() + b.output()),
      "the waiting run to name the run holding the turn",
    );
    writeFileSync(releaseA, "");
    writeFileSync(releaseB, "");
    const [ra, rb] = await Promise.all([a.done, b.done]);
    expect(ra.code, ra.output).toBe(0);
    expect(rb.code, rb.output).toBe(0);

    const log = events();
    const span = (label) => ({
      start: log.find((e) => e.label === label && e.event === "start").t,
      end: log.find((e) => e.label === label && e.event === "end").t,
    });
    const [first, second] = [span("a"), span("b")].sort((x, y) => x.start - y.start);
    expect(second.start).toBeGreaterThanOrEqual(first.end);
    // The one that waited said who held the turn.
    expect(ra.output + rb.output).toMatch(/waiting at position 2 of 2; turn held by .*pid \d+/);
    expect(tickets()).toEqual([]);
  }, 90_000);

  it("removes tickets of dead runs instead of waiting for them", async () => {
    // The id of no running process. Not one of a process that has just
    // exited: Windows hands such ids out again within moments, and a run that
    // finds one alive keeps its ticket until STALE_MS. This one is past
    // Linux's largest process id (2^22) and macOS's, and a multiple of four, as
    // Windows ids are, far above any a desktop reaches.
    const gonePid = 4_194_308;
    expect(isAlive(gonePid)).toBe(false);
    const ticket = (seq, pid, state) =>
      JSON.stringify({ seq, pid, ancestors: [], checkout: "x", branch: "b", label: "l", startedAt: Date.now(), state, runningSince: Date.now() });
    mkdirSync(dir, { recursive: true });
    // A process that has exited, marked as holding the turn.
    const dead = join(dir, "0000000001.json");
    writeFileSync(dead, ticket(1, gonePid, "running"));
    // A process that is alive (this one) but whose heartbeat stopped long ago,
    // as when Windows has given a dead run's process id to another process:
    // ten minutes, far past STALE_MS however slowly the run starts.
    const stale = join(dir, "0000000002.json");
    writeFileSync(stale, ticket(2, process.pid, "running"));
    const old = new Date(Date.now() - 600_000);
    utimesSync(stale, old, old);

    const run = start("run", "c", "50");
    // The queue's state first: both dead tickets gone, and the run's own,
    // which it gives back when it is done. Then the run's exit and all of its
    // output, and only then what it said.
    await until(() => !existsSync(dead) && !existsSync(stale), "both dead tickets to be removed");
    await until(() => events().some((e) => e.event === "end"), "the run to finish its work");
    const { code, output } = await run.done;
    expect(tickets()).toEqual([]);
    expect(code, output).toBe(0);
    expect(output).toMatch(/removed dead ticket #1 .*process not running/);
    expect(output).toMatch(/removed dead ticket #2 .*no heartbeat/);
    expect(events().map((e) => e.event)).toEqual(["start", "end"]);
  }, 90_000);

  it("drops a waiting run whose parent process has gone, without running it", async () => {
    const release = join(work, "release");
    const holder = start("run", "holder", `until:${release}`);
    await until(() => events().some((e) => e.label === "holder" && e.event === "start"), "the holder to start");

    const middle = start("spawn", "waiter", "50");
    // Read once written: a ticket being written has no content yet.
    await until(() => readableTickets().some((t) => t.label === "waiter"), "the waiter's ticket");
    const { name: waiterTicket, pid: waiterPid } = readableTickets().find((t) => t.label === "waiter");

    middle.child.kill("SIGKILL");
    await until(() => !tickets().includes(waiterTicket), "the waiter's ticket to go");
    await until(() => !isAlive(waiterPid), "the waiter to exit");
    expect(events().filter((e) => e.pid === waiterPid).map((e) => e.event)).toEqual(["aborted"]);
    expect(events().find((e) => e.event === "aborted").message).toMatch(/parent process gone; not starting a stale run/);

    writeFileSync(release, "");
    expect((await holder.done).code).toBe(0);
    expect(events().some((e) => e.label === "waiter" && e.event === "start")).toBe(false);
  }, 90_000);

  // The case the rule exists for: an agent's background task is a shell
  // running a script (npm is one) that starts node; stopping the task kills
  // that outer shell only. On Windows, Git Bash runs the script in a forked
  // process that is gone by then, so Windows' own parent ids do not lead
  // back to the outer shell; the queue has to ask Git Bash for the link.
  it.skipIf(!bashPath())("drops a waiting run whose outer shell is killed", async () => {
    const release = join(work, "release");
    const holder = start("run", "holder", `until:${release}`);
    await until(() => events().some((e) => e.label === "holder" && e.event === "start"), "the holder to start");

    const slash = (p) => p.replaceAll("\\", "/");
    const script = join(work, "waiter.sh");
    writeFileSync(
      script,
      `"${slash(process.execPath)}" "${slash(childScript)}" run waiter "${slash(join(work, "log.jsonl"))}" 50\n`,
    );
    // "; true" makes bash fork for the script instead of replacing itself.
    // /usr/bin/sh by absolute path: a PATH inherited from PowerShell or cmd
    // has Git's cmd folder but not its usr/bin, where sh lives.
    const shell = spawn(bashPath(), ["-c", `/usr/bin/sh '${slash(script)}'; true`], {
      env,
      stdio: ["ignore", "pipe", "pipe"],
    });
    children.push(shell);
    await until(() => readableTickets().some((t) => t.label === "waiter"), "the waiter's ticket");
    const waiter = readableTickets().find((t) => t.label === "waiter");
    const waiterTicket = waiter.name;
    expect(waiter.ancestors).toContain(shell.pid);

    shell.kill("SIGKILL");
    await until(() => !tickets().includes(waiterTicket), "the waiter's ticket to go");
    await until(() => !isAlive(waiter.pid), "the waiter to exit");
    expect(events().filter((e) => e.pid === waiter.pid).map((e) => e.event)).toEqual(["aborted"]);

    writeFileSync(release, "");
    expect((await holder.done).code).toBe(0);
  }, 90_000);

  it("holds new runs while paused and lets them go on resume; status names the holder", async () => {
    const release = join(work, "release");
    const holder = start("run", "holder", `until:${release}`);
    await until(() => events().some((e) => e.label === "holder" && e.event === "start"), "the holder to start");

    const status = cli("status");
    expect(status).toContain("Paused: no");
    expect(status).toMatch(new RegExp(`Holder: #\\d+ pid ${holder.child.pid}, .*"holder", running for`));

    cli("pause");
    const next = start("run", "next", "50");
    // The next run has looked at the queue while the holder held the turn.
    await until(() => /waiting at position 2 of 2; turn held by/.test(next.output()), "the next run to wait behind the holder");
    writeFileSync(release, "");
    expect((await holder.done).code).toBe(0);

    // The holder finished, but the queue is paused: the next run must not
    // start. Wait until it has looked again with the holder gone, which it
    // says, rather than for a time.
    await until(
      () => /waiting at position 1 of 1; no run holds the turn\. The queue is paused; `npm run e2e:resume` resumes it\./.test(next.output()),
      "the next run to see the turn free and the queue paused",
    );
    expect(events().some((e) => e.label === "next" && e.event === "start")).toBe(false);
    const paused = cli("status");
    expect(paused).toContain("Paused: yes");
    expect(paused).toContain("Holder: none");
    expect(paused).toMatch(new RegExp(`#\\d+ pid ${next.child.pid}, .*"next", waiting for`));

    cli("resume");
    const { code, output } = await next.done;
    expect(code, output).toBe(0);
    expect(events().some((e) => e.label === "next" && e.event === "end")).toBe(true);
    expect(cli("status")).toContain("Holder: none");
  }, 90_000);
});
