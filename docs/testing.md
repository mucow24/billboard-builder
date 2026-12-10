# Testing on a developer's own PC

What a run on a developer machine needs. A pull request needs none of it:
GitHub's `quality` and `e2e` checks are the gate (see "Merge Gate" in
`CLAUDE.md`).

## The local gate, `npm run preflight`

The script that was the gate until December 2026 is still here, for a run
of the whole suite on a real GPU when Mike asks for one. Nothing requires
it. It runs, in order: clean-tree check, the interaction matrix check
(`npm run check-matrix`: every row of `docs/canvas-interaction-matrix.md` is
in a test title or marked as a gap, and every id in a test title is a row),
lint, dead-code check (knip, with and without tests: see "Dead code" in
`ARCHITECTURE.md`), typecheck, unit/integration tests with coverage, and e2e
tests. `scripts/preflight.mjs` is the only list of these steps: GitHub's
`quality` job runs the same script with `--skip-e2e`. The e2e step passes
`--forbid-only` to Playwright, as the `E2E` workflow does, so a committed
`test.only` fails; a focused run through `npm run e2e` still works. It
reports in the terminal only.

| Flag | Effect |
|---|---|
| `--skip-clean-check` | Skip the dirty-tree check |
| `--skip-e2e` | Run `npm run build` in place of the e2e tests (CI uses it) |

The e2e step builds and serves the checkout it runs in, on a port of its
own (see "Server and port"). Browser runs go one at a time on this machine
(see "One run at a time").

## Hooks

Hooks activate automatically on `npm install` (via the `prepare` script).
If hooks aren't firing, run: `git config core.hooksPath .githooks`

Pushing runs no checks: the `pre-push` hook only does Git LFS's part of the
push, like the other hooks' Git LFS lines.

The `post-merge` and `post-checkout` hooks run `npm install --no-save` when a
merge or a branch checkout changes `package-lock.json`, and print one line
when they do, so a pull of main never leaves `node_modules` behind the lock
file. `--no-save` keeps the lock file as it is, whichever npm runs it. A new
clone or worktree still needs its own `npm install`.

## The GPU

A developer machine draws with a real GPU, through Chromium's D3D11 backend
(`--use-angle=d3d11` in `playwright.config.ts`). To see a test as GitHub's
runners draw it, with the software renderer (the run goes through the queue
like any other):

```
$env:BB_E2E_RENDERER = 'software'; npm run e2e -- e2e/foo.spec.ts
```

The switch is for Windows: WARP is Direct3D. Anywhere else the run refuses to
start with it set (B103: Chromium gave the page no WebGL, Pixi fell back to its
2D canvas renderer, and every test that exports threw inside Pixi). A Linux
cloud session needs no switch, since its Chromium draws in software already
(SwiftShader).

## Reports

Every run writes Playwright's JSON report to `test-results/e2e-report.json`
(git-ignored, replaced by the next run), where opening the editor is a step of
its own (`open editor`). After its e2e step the gate prints a summary read from
it: wall time and outcome counts, the ten slowest tests, the tests that
passed only on retry, the console errors tests logged, and the failed
requests to the test server, by error, with the first few paths and tests of
each. The test server writes `test-results/e2e-server.log`, which the next
run also clears: the address it serves at (a "serving at" line) and changes
in the machine's network addresses, with UTC times.

Baseline, 2026-12-03, on the owner's machine with 8 workers: 388 tests in
162 s of Playwright wall time (about 3 minutes with the build), none passing
only on retry; the slowest single test took 8.4 s. Compare a new number with
this one only on the same machine and worker count.

## One run at a time

Only one browser run goes at a time on this machine, across every checkout
and worktree. `npm run e2e` and the gate wait their turn in a queue
(`scripts/e2eQueue.mjs`) before Playwright starts. The queue is a folder in
the shared `.git` directory (`.git/e2e-queue`); there is no daemon.

- A waiting run prints its position and who holds the turn (checkout,
  branch, pid, how long), and a reminder every 2 minutes. That is normal:
  let it wait.
- A run whose process has died is cleared by the next run that looks.
- If a process that started a waiting run is stopped, the run exits
  without testing ("parent process gone"). Start it again if you still
  need it.
- `npm run e2e:status` shows the holder, the runs waiting and whether the
  queue is paused. `npm run e2e:pause` stops new runs from starting (the
  one in progress finishes); `npm run e2e:resume` lets them go again.
- A bare `npx playwright test` refuses to start. Use
  `npm run e2e -- <playwright args>`, for example
  `npm run e2e -- e2e/foo.spec.ts -g "title"`.
- `BB_E2E_WORKERS` sets the number of Playwright workers (default 8).
  Runs already go at below-normal priority.

## Server and port

Every run builds this checkout (`npm run build`, which is `vite build` with
no type-check; the gate type-checks before its e2e step) and serves `dist/` with
its own server, `scripts/e2e-server.mjs`. There is no fixed port (it used
to be 4173): the server binds port 0, so the operating system assigns a
free port, and Playwright takes the address from the line the server
prints:

```
[WebServer] E2E preview server: serving <checkout>\dist at http://127.0.0.1:<port>
```

That line is in the output of every run and names the build under test.
The address reaches the specs as `baseURL` through `E2E_BASE_URL`, which
Playwright sets from that line; setting the variable yourself has no effect.

- Runs in different checkouts never share a server or a port, so no port
  check is needed before `npm run e2e` or `npm run preflight`. The queue
  above, not the port, is what keeps two runs from overlapping.
- A server that is already running is never reused, whatever port it is
  on. Each run rebuilds, including when only test files changed.
- Two runs in the *same* checkout share one `dist/` folder; the queue
  keeps those apart too.

