# Billboard Builder

## Preflight Gate

Every push is gated by a local pre-push hook that runs the full quality
suite. Nothing reaches the remote unless all checks pass.

```
npm run preflight
```

This runs, in order: clean-tree check, lint, typecheck, unit/integration
tests with coverage, and e2e tests. The git pre-push hook calls this
automatically. `scripts/preflight.mjs` is the only list of these steps:
GitHub CI runs the same script with `--skip-e2e` (see "Why e2e does not run
in GitHub CI" below). The e2e step passes `--forbid-only` to Playwright, so a
committed `test.only` fails the gate; a focused run through `npm run e2e`
still works.

The e2e step builds and serves the checkout it runs in, on a port of its
own (see "E2E Tests" below), so gates in several checkouts or worktrees can
run at the same time without waiting for each other.

| Flag | Effect |
|---|---|
| `--skip-clean-check` | Skip the dirty-tree check |
| `--skip-e2e` | Run `npm run build` in place of the e2e tests (CI uses it; also a convenience during local dev) |

**Escape hatch:** `git push --no-verify` bypasses the pre-push hook.
Use sparingly — the gate exists to prevent broken code from reaching the remote.

### Hook setup

Hooks activate automatically on `npm install` (via the `prepare` script).
If hooks aren't firing, run: `git config core.hooksPath .githooks`

The `post-merge` and `post-checkout` hooks run `npm install` when a merge or
a branch checkout changes `package-lock.json`, and print one line when they
do, so a pull of main never leaves `node_modules` behind the lock file. A new
clone or worktree still needs its own `npm install`.

## Why e2e does not run in GitHub CI

The canvas and PNG export are drawn with WebGL (Pixi.js), and GitHub's free
runners have no usable GPU. The suite is pinned to a real GPU through
Chromium's D3D11 backend (`--use-angle=d3d11` in `playwright.config.ts`), so
it runs only on a developer machine, in the local gate.

History: while the canvas was Konva on Canvas2D, CI ran e2e in four shards.
The Pixi.js migration (commit 12c22dc, PR #82) deleted that job in the same
pull request that added the local gate. The gate is the deliberate
substitute, not a gap to fill: GitHub CI runs `node scripts/preflight.mjs
--skip-e2e` (clean tree, lint, typecheck, unit tests, production build) and
nothing more.

Do not propose e2e in GitHub CI, a software renderer such as SwiftShader, or
a self-hosted runner (the repository is public, so a self-hosted runner would
run code from anyone's pull request on the machine that hosts it).

## E2E Tests

Run e2e tests via:

```
npm run e2e
```

The script is a thin wrapper around `playwright test`. Pass `--headed` (or
use `npm run e2e:headed`) to watch the browser drive itself.

### One run at a time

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

### Server and port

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

## Google Fonts

"Import font from Google…" in the font menu calls the Google Fonts Developer
API, which needs an API key. The build reads it from
`VITE_GOOGLE_FONTS_API_KEY`; a build without it lists the menu item greyed
out, with a tooltip that says the key is missing.

- **Local dev:** put the key in `.env.local` in the checkout
  (`VITE_GOOGLE_FONTS_API_KEY=...`). The file is git-ignored, so a new
  worktree does not have it: copy it from a checkout that does.
- **Deploy:** the Pages workflow takes the key from the repository variable
  `GOOGLE_FONTS_API_KEY`.
- **E2E:** the build under test gets a placeholder key from
  `playwright.config.ts`, and the specs answer every Google request
  themselves (`e2e/support/googleFonts.ts`). No test reaches Google.

The key is in the page's scripts, so it is not a secret. What protects it is
its restriction in the Google Cloud console to this site's addresses and to
the Web Fonts Developer API. Never commit it.

## PR Review

Open every PR description with a `## Problem` section: one or two sentences
on the problem, with no mention of the solution.

`/start-review` starts a semi-automated review of the current branch's PR:
an Opus reviewer session posts its findings as a PR comment, the author
session fixes and responds once, and the reviewer then approves (the author
session squash-merges) or escalates to Mike. Only run it when Mike asks.
If Mike types `/start-review` or says "start review" and no such skill has
loaded, read `.claude/skills/start-review/SKILL.md` and follow it.

The files are in `.claude/skills/start-review/`. `SKILL.md` is only the
entry point: it has the author session fetch the protocol,
`author-protocol.md`, from `origin/main`, and the reviewer session reads
its instructions, `reviewer-prompt.md`, from `origin/main` too. Both sides
therefore run the version on main, whatever the PR's branch contains, and a
change to either file takes effect when it merges. Change how a review runs
in those two files, not in `SKILL.md`.
