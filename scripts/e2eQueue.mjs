/**
 * The e2e queue: at most one browser run at a time on this machine, across
 * every worktree of this clone.
 *
 * There is no daemon. The queue is a folder inside the git directory that all
 * worktrees share (`git rev-parse --git-common-dir`), so it is never
 * committed. Each run that wants a turn writes a ticket into it:
 *
 *   <git common dir>/e2e-queue/0000000007.json
 *
 * Ticket numbers come from an exclusive create (max number + 1, flag "wx",
 * the next number on EEXIST), so two runs that start together can never get
 * the same number. The run with the lowest live number takes the turn,
 * unless a ticket is already marked "running" (see takeTurnIfFree for the
 * check that keeps two runs from starting together).
 *
 * A ticket is live while its process is alive and its heartbeat (the file's
 * modification time, refreshed every few seconds) is recent; the heartbeat
 * matters because Windows reuses process ids. Any run that finds a dead
 * ticket deletes it and says so. A waiting run also watches the processes
 * that started it, and gives up its place when one of them has gone.
 *
 * A file named `paused` in the folder stops new runs from taking the turn.
 *
 * Used by scripts/run-e2e.mjs (and so by `npm run e2e` and the gate) and by
 * scripts/e2e-queue.mjs (status, pause, resume).
 */
import { execFileSync } from "node:child_process";
import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  utimesSync,
  writeFileSync,
  writeSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";

const defaultCheckout = resolve(import.meta.dirname, "..");
const TICKET_RE = /^(\d{10})\.json$/;
const REMINDER_MS = 120_000;
const MAX_ANCESTORS = 8;

/** The env var that tells playwright.config.ts the queue started it. */
export const TICKET_ENV = "BB_E2E_QUEUE_TICKET";

/** Thrown when a waiting run gives up because a process that started it is gone. */
export class E2eQueueParentGone extends Error {
  constructor() {
    super("e2e queue: parent process gone; not starting a stale run.");
    this.name = "E2eQueueParentGone";
  }
}

/**
 * Timings. BB_E2E_QUEUE_POLL_MS, _HEARTBEAT_MS and _STALE_MS are read only
 * when BB_E2E_QUEUE_DIR is set, which only the queue's own tests do.
 */
function settings() {
  const testing = Boolean(process.env.BB_E2E_QUEUE_DIR);
  const num = (name, fallback) => {
    const v = Number(process.env[name]);
    return testing && Number.isFinite(v) && v > 0 ? v : fallback;
  };
  return {
    pollMs: num("BB_E2E_QUEUE_POLL_MS", 1_500),
    heartbeatMs: num("BB_E2E_QUEUE_HEARTBEAT_MS", 5_000),
    staleMs: num("BB_E2E_QUEUE_STALE_MS", 60_000),
  };
}

/** The queue folder: BB_E2E_QUEUE_DIR (tests only) or <git common dir>/e2e-queue. */
export function queueDir(checkout = defaultCheckout) {
  if (process.env.BB_E2E_QUEUE_DIR) return resolve(process.env.BB_E2E_QUEUE_DIR);
  const common = execFileSync("git", ["rev-parse", "--git-common-dir"], {
    cwd: checkout,
    encoding: "utf-8",
  }).trim();
  return resolve(checkout, common, "e2e-queue");
}

function ensureDir(dir) {
  mkdirSync(dir, { recursive: true });
  return dir;
}

function currentBranch(checkout) {
  try {
    return execFileSync("git", ["rev-parse", "--abbrev-ref", "HEAD"], {
      cwd: checkout,
      encoding: "utf-8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return "?";
  }
}

// ── processes ────────────────────────────────────────────────────────

/** True if a process with this id exists (EPERM means it exists but is not ours). */
export function isAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === "EPERM";
  }
}

/**
 * The ids of the processes above this one, nearest first, starting with
 * process.ppid. Stops at pid 0 or 1, or after MAX_ANCESTORS levels.
 */
function ancestorPids() {
  try {
    return process.platform === "win32" ? windowsAncestors() : posixAncestors();
  } catch {
    return [process.ppid];
  }
}

function windowsAncestors() {
  // One query for the whole process table. The creation time lets the walk
  // stop at a parent id that Windows has since given to a newer process.
  const script =
    "Get-CimInstance Win32_Process | ForEach-Object { " +
    "$c = if ($_.CreationDate) { $_.CreationDate.ToFileTimeUtc() } else { 0 }; " +
    '"$($_.ProcessId) $($_.ParentProcessId) $c $($_.ExecutablePath)" }';
  const out = execFileSync(
    "powershell.exe",
    ["-NoProfile", "-NonInteractive", "-Command", script],
    { encoding: "utf-8", stdio: ["ignore", "pipe", "ignore"], windowsHide: true },
  );
  const table = new Map();
  for (const line of out.split(/\r?\n/)) {
    const m = /^\s*(\d+)\s+(\d+)\s+(\d+)\s?(.*)$/.exec(line);
    if (m) table.set(Number(m[1]), { ppid: Number(m[2]), created: Number(m[3]), exe: m[4].trim() });
  }
  const validParent = (entry, parent) => {
    const parentEntry = table.get(parent);
    return Boolean(parentEntry) && !(entry?.created && parentEntry.created > entry.created);
  };
  let msys;
  const chain = [];
  let child = process.pid;
  while (chain.length < MAX_ANCESTORS) {
    const entry = table.get(child);
    let parent = chain.length === 0 ? process.ppid : entry?.ppid;
    if (!validParent(entry, parent)) {
      // Git Bash (MSYS) runs a command in a forked process that exits once
      // the command has started, so the Windows parent id of a process a
      // script started can name a process that is gone, while the shell that
      // ran the script is still alive. MSYS keeps the real link; ask it.
      msys ??= msysParents(entry?.exe);
      const msysParent = msys.get(child);
      if (msysParent && validParent(entry, msysParent)) parent = msysParent;
    }
    if (!parent || parent <= 1) break;
    if (!validParent(entry, parent)) {
      if (chain.length === 0) chain.push(parent);
      break;
    }
    chain.push(parent);
    child = parent;
  }
  return chain;
}

/**
 * Windows pid → Windows pid of its parent, as Git Bash's MSYS runtime sees
 * it, read with the `ps` next to an MSYS program (`exe`). Empty if `exe` is
 * not an MSYS program.
 */
function msysParents(exe) {
  const parents = new Map();
  if (!exe) return parents;
  const bin = dirname(exe);
  const ps = join(bin, "ps.exe");
  if (!existsSync(join(bin, "msys-2.0.dll")) || !existsSync(ps)) return parents;
  let out;
  try {
    out = execFileSync(ps, ["-e"], {
      encoding: "utf-8",
      stdio: ["ignore", "pipe", "ignore"],
      windowsHide: true,
    });
  } catch {
    return parents;
  }
  // Columns: PID PPID PGID WINPID TTY UID STIME COMMAND, PID sometimes
  // preceded by a one-letter state.
  const rows = [];
  for (const line of out.split(/\r?\n/)) {
    const m = /^\s*[A-Z]?\s*(\d+)\s+(\d+)\s+\d+\s+(\d+)\s/.exec(line);
    if (m) rows.push({ pid: Number(m[1]), ppid: Number(m[2]), winpid: Number(m[3]) });
  }
  const winpidOf = new Map(rows.map((r) => [r.pid, r.winpid]));
  for (const r of rows) {
    const parent = winpidOf.get(r.ppid);
    if (parent) parents.set(r.winpid, parent);
  }
  return parents;
}

function posixAncestors() {
  const parentOf = (pid) => {
    try {
      const stat = readFileSync(`/proc/${pid}/stat`, "utf-8");
      return Number(stat.slice(stat.lastIndexOf(")") + 2).split(" ")[1]);
    } catch {
      return Number(
        execFileSync("ps", ["-o", "ppid=", "-p", String(pid)], { encoding: "utf-8" }).trim(),
      );
    }
  };
  const chain = [];
  let pid = process.ppid;
  while (pid > 1 && chain.length < MAX_ANCESTORS) {
    chain.push(pid);
    try {
      pid = parentOf(pid);
    } catch {
      break;
    }
  }
  return chain;
}

function ancestorGone(ancestors) {
  // On Linux and macOS a process whose parent dies is given a new parent.
  if (process.platform !== "win32" && ancestors.length && process.ppid !== ancestors[0]) {
    return true;
  }
  return ancestors.some((pid) => !isAlive(pid));
}

// ── tickets ──────────────────────────────────────────────────────────

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function ticketName(seq) {
  return `${String(seq).padStart(10, "0")}.json`;
}

/** Writes a ticket whole: a temporary file renamed over the old one. */
async function rewriteTicket(path, data) {
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(data));
  for (let i = 0; ; i++) {
    try {
      renameSync(tmp, path);
      return;
    } catch (e) {
      // Windows refuses the rename while another run has the file open.
      if (i >= 40 || !["EPERM", "EACCES", "EBUSY"].includes(e.code)) {
        try {
          unlinkSync(tmp);
        } catch {
          // already gone
        }
        throw e;
      }
      await sleep(25);
    }
  }
}

function createTicket(dir, data) {
  for (;;) {
    const seqs = readdirSync(dir)
      .map((n) => TICKET_RE.exec(n)?.[1])
      .filter(Boolean)
      .map(Number);
    let seq = (seqs.length ? Math.max(...seqs) : 0) + 1;
    for (let tries = 0; tries < 50; tries++, seq++) {
      const path = join(dir, ticketName(seq));
      let fd;
      try {
        fd = openSync(path, "wx");
      } catch (e) {
        if (e.code === "EEXIST") continue;
        throw e;
      }
      writeSync(fd, JSON.stringify({ ...data, seq }));
      closeSync(fd);
      return { seq, path };
    }
  }
}

/**
 * Reads every ticket and deletes the dead ones. Returns the live tickets
 * sorted by number, and one line for each ticket it deleted.
 * `skipHeartbeat` keeps tickets whose process is alive however old their
 * heartbeat (used when this process has itself been asleep).
 */
function scan(dir, { ownPath, staleMs, skipHeartbeat = false }) {
  const live = [];
  const removed = [];
  const now = Date.now();
  let names;
  try {
    names = readdirSync(dir);
  } catch {
    return { live, removed };
  }
  for (const name of names) {
    const path = join(dir, name);
    // A temporary file left by a run that died during a rewrite.
    if (name.endsWith(".tmp")) {
      try {
        if (now - statSync(path).mtimeMs > staleMs) unlinkSync(path);
      } catch {
        // gone or busy
      }
      continue;
    }
    const m = TICKET_RE.exec(name);
    if (!m) continue;
    const seq = Number(m[1]);
    let mtimeMs;
    let data = null;
    try {
      mtimeMs = statSync(path).mtimeMs;
      data = JSON.parse(readFileSync(path, "utf-8"));
    } catch (e) {
      if (e.code === "ENOENT") continue;
      // Being written or renamed right now: keep it, and treat it as
      // possibly running until it can be read.
    }
    if (path === ownPath) {
      live.push({ seq, path, data, own: true });
      continue;
    }
    if (mtimeMs === undefined) continue;
    const age = now - mtimeMs;
    let reason = null;
    if (data && !isAlive(data.pid)) reason = "process not running";
    else if (age > staleMs && !skipHeartbeat) {
      reason = data
        ? `no heartbeat for ${formatDuration(age)}`
        : `unreadable for ${formatDuration(age)}`;
    }
    if (reason) {
      try {
        unlinkSync(path);
        removed.push(`e2e queue: removed dead ticket ${describe({ seq, data })}: ${reason}.`);
      } catch {
        // someone else removed it first
      }
      continue;
    }
    live.push({ seq, path, data, own: false });
  }
  live.sort((a, b) => a.seq - b.seq);
  return { live, removed };
}

function describe({ seq, data }) {
  if (!data) return `#${seq} (unreadable)`;
  return `#${seq} (pid ${data.pid}, ${data.checkout}, branch ${data.branch}, "${data.label}")`;
}

function isRunning(t) {
  return !t.data || t.data.state === "running";
}

/** Live tickets in turn order: a running one first, then by number. */
function inQueueOrder(live) {
  const running = (t) => (t.data?.state === "running" ? 0 : 1);
  return [...live].sort((a, b) => running(a) - running(b) || a.seq - b.seq);
}

export function formatDuration(ms) {
  const s = Math.max(0, Math.round(ms / 1000));
  const m = Math.floor(s / 60);
  const h = Math.floor(m / 60);
  if (h) return `${h}h ${m % 60}m`;
  if (m) return `${m}m ${s % 60}s`;
  return `${s}s`;
}

function holderLine(holder) {
  if (!holder) return "no run holds the turn";
  if (!holder.data) return `ticket #${holder.seq} (being written)`;
  const d = holder.data;
  const where = `${d.checkout} (branch ${d.branch}), pid ${d.pid}`;
  if (d.state === "running") {
    return `turn held by ${where}, for ${formatDuration(Date.now() - d.runningSince)}`;
  }
  return `next is ${where}, not started yet`;
}

function isPaused(dir) {
  return existsSync(join(dir, "paused"));
}

// ── taking a turn ────────────────────────────────────────────────────

/**
 * Waits for the turn, runs `fn`, and always gives the turn back.
 *
 * `fn` gets `{ env, ticketPath, track }`: `env` is process.env plus
 * BB_E2E_QUEUE_TICKET, for the child process that does the work; `track(child)`
 * registers that child so a signal received meanwhile is passed on to it
 * and waited for. Returns what `fn` returns.
 *
 * Throws E2eQueueParentGone, without running `fn`, if a process that started
 * this one dies while it waits.
 */
export async function withE2eTurn(label, fn, { checkout = defaultCheckout } = {}) {
  const { pollMs, heartbeatMs, staleMs } = settings();
  const dir = ensureDir(queueDir(checkout));
  const ancestors = ancestorPids();
  const info = {
    pid: process.pid,
    ancestors,
    checkout,
    branch: currentBranch(checkout),
    label,
    startedAt: Date.now(),
    state: "waiting",
  };
  const { seq, path } = createTicket(dir, info);
  const ticket = { ...info, seq };

  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    clearInterval(heartbeat);
    try {
      unlinkSync(path);
    } catch {
      // already gone
    }
  };
  const onExit = () => release();
  process.on("exit", onExit);

  let child = null;
  let stopping = false;
  const onSignal = (signal) => {
    if (stopping) {
      release();
      process.exit(130);
    }
    stopping = true;
    if (!child || child.exitCode !== null || child.signalCode !== null) {
      release();
      process.exit(130);
    }
    stopChild(child, signal);
    child.once("exit", () => {
      release();
      process.exit(130);
    });
  };
  const signals = ["SIGINT", "SIGTERM", "SIGHUP", ...(process.platform === "win32" ? ["SIGBREAK"] : [])];
  for (const s of signals) process.on(s, onSignal);

  // The heartbeat. If another run deleted this ticket (after this machine
  // slept, say), put it back.
  let restored = false;
  const heartbeat = setInterval(() => {
    if (released) return;
    const now = new Date();
    try {
      utimesSync(path, now, now);
    } catch (e) {
      if (e.code !== "ENOENT") return;
      if (!restored) console.log(`e2e queue: ticket #${seq} was removed by another run; putting it back.`);
      restored = true;
      rewriteTicket(path, ticket).catch(() => {});
    }
  }, heartbeatMs);
  heartbeat.unref();

  try {
    await waitForTurn({ dir, path, ticket, ancestors, pollMs, staleMs });
    return await fn({
      env: { ...process.env, [TICKET_ENV]: path },
      ticketPath: path,
      track: (c) => {
        child = c;
      },
    });
  } finally {
    release();
    process.off("exit", onExit);
    for (const s of signals) process.off(s, onSignal);
  }
}

/**
 * Passes a stop signal on to the child. On Windows a console Ctrl+C or
 * Ctrl+Break already reached every process in the console, and a signal sent
 * from here would kill the child outright and orphan its browsers and
 * server, so give it time to stop by itself and then end the whole tree.
 */
function stopChild(child, signal) {
  if (process.platform !== "win32") {
    child.kill(signal);
    return;
  }
  const timer = setTimeout(() => {
    try {
      execFileSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" });
    } catch {
      // already gone
    }
  }, 10_000);
  child.once("exit", () => clearTimeout(timer));
}

async function waitForTurn({ dir, path, ticket, ancestors, pollMs, staleMs }) {
  const waitStart = Date.now();
  let lastKey = "";
  let lastPrint = 0;
  let lastPoll = 0;
  let waited = false;
  for (;;) {
    if (ancestorGone(ancestors)) {
      try {
        unlinkSync(path);
      } catch {
        // already gone
      }
      throw new E2eQueueParentGone();
    }
    // A long gap since the last look means this process was asleep (the
    // machine slept); other runs' heartbeats are old for the same reason.
    const now = Date.now();
    const skipHeartbeat = lastPoll > 0 && now - lastPoll > staleMs / 2;
    lastPoll = now;

    const result = await takeTurnIfFree({ dir, path, ticket, staleMs, skipHeartbeat });
    for (const line of result.removed) console.log(line);
    if (result.taken) {
      if (waited) console.log(`e2e queue: turn taken after ${formatDuration(Date.now() - waitStart)}.`);
      return;
    }
    waited = true;

    const { paused } = result;
    const live = inQueueOrder(result.live);
    const position = live.findIndex((t) => t.own) + 1;
    const holder = live[0] && !live[0].own ? live[0] : null;
    const key = `${position}/${live.length}/${holder?.seq}/${holder?.data?.state}/${paused}`;
    const pausedNote = paused
      ? " The queue is paused; `npm run e2e:resume` resumes it."
      : "";
    if (key !== lastKey) {
      console.log(
        `e2e queue: waiting at position ${position} of ${live.length}; ${holderLine(holder)}.${pausedNote}`,
      );
      lastKey = key;
      lastPrint = Date.now();
    } else if (Date.now() - lastPrint >= REMINDER_MS) {
      console.log(
        `e2e queue: still waiting (${formatDuration(Date.now() - waitStart)}) at position ${position} of ${live.length}; ${holderLine(holder)}.${pausedNote}`,
      );
      lastPrint = Date.now();
    }
    await sleep(pollMs);
  }
}

/**
 * Takes the turn if it is free. Two runs must never both start, even when
 * they look at the same moment, so a run first checks that it is next (no
 * other ticket running, none lower, not paused), then marks its ticket
 * "running", then looks again: if any other live ticket is now running or
 * is lower, it puts its ticket back to "waiting". Of two runs that mark at
 * the same time, the one that looks second sees the other's mark, so at
 * most one gets through.
 */
async function takeTurnIfFree({ dir, path, ticket, staleMs, skipHeartbeat }) {
  const first = scan(dir, { ownPath: path, staleMs, skipHeartbeat });
  const paused = isPaused(dir);
  const blocked = (live) =>
    live.some((t) => !t.own && (isRunning(t) || t.seq < ticket.seq));
  if (paused || blocked(first.live)) {
    return { taken: false, live: first.live, removed: first.removed, paused };
  }
  ticket.state = "running";
  ticket.runningSince = Date.now();
  await rewriteTicket(path, ticket);
  const second = scan(dir, { ownPath: path, staleMs, skipHeartbeat });
  const removed = [...first.removed, ...second.removed];
  if (blocked(second.live) || isPaused(dir)) {
    ticket.state = "waiting";
    delete ticket.runningSince;
    await rewriteTicket(path, ticket);
    return { taken: false, live: second.live, removed, paused: isPaused(dir) };
  }
  return { taken: true, live: second.live, removed, paused: false };
}

// ── status, pause, resume ────────────────────────────────────────────

/** A report of the queue: pause state, holder, waiters, dead tickets removed. */
export function queueStatus({ checkout = defaultCheckout } = {}) {
  const { staleMs } = settings();
  const dir = ensureDir(queueDir(checkout));
  const { live, removed } = scan(dir, { ownPath: null, staleMs });
  const lines = [`e2e queue: ${dir}`];
  const pausedFile = join(dir, "paused");
  if (existsSync(pausedFile)) {
    let since = "";
    try {
      since = `, since ${new Date(JSON.parse(readFileSync(pausedFile, "utf-8")).at).toLocaleString()}`;
    } catch {
      // no details
    }
    lines.push(`Paused: yes${since}. No new run starts; \`npm run e2e:resume\` resumes.`);
  } else {
    lines.push("Paused: no");
  }
  const holder = live.find((t) => t.data?.state === "running") ?? null;
  const row = (t, verb, since) =>
    t.data
      ? `#${t.seq} pid ${t.data.pid}, ${t.data.checkout} (branch ${t.data.branch}), "${t.data.label}", ${verb} ${formatDuration(Date.now() - since)}`
      : `#${t.seq} (being written)`;
  lines.push(holder ? `Holder: ${row(holder, "running for", holder.data.runningSince)}` : "Holder: none");
  const waiting = live.filter((t) => t !== holder);
  if (waiting.length) {
    lines.push("Waiting:");
    for (const t of waiting) lines.push(`  ${row(t, "waiting for", t.data?.startedAt)}`);
  } else {
    lines.push("Waiting: none");
  }
  for (const line of removed) lines.push(line.replace(/^e2e queue: removed/, "Removed"));
  return lines.join("\n");
}

/** Stops new runs from taking the turn. The run in progress finishes. */
export function pauseQueue({ checkout = defaultCheckout } = {}) {
  const dir = ensureDir(queueDir(checkout));
  writeFileSync(join(dir, "paused"), JSON.stringify({ at: Date.now(), pid: process.pid, checkout }));
}

/** Lets the queue move again. */
export function resumeQueue({ checkout = defaultCheckout } = {}) {
  const dir = ensureDir(queueDir(checkout));
  try {
    unlinkSync(join(dir, "paused"));
  } catch (e) {
    if (e.code !== "ENOENT") throw e;
  }
}
