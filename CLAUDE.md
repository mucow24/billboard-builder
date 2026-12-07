# Billboard Builder

## Merge Gate

Nothing reaches `main` unless two checks passed on the pull request's head
commit, up to date with `main`. Both run on GitHub, on every push:

- `quality` (GitHub CI): clean tree, the interaction matrix check, lint,
  dead code, typecheck, unit tests, production build.
- `e2e`: the browser tests, on GitHub's Windows runners (see "E2E on
  GitHub" below).

So a change's checks take a `git push`, and GitHub does the rest, in about
8 minutes; its review and merge are under "PR Review" below. **Nothing is
run on a developer machine to land a pull request** (Mike, 2026-12-06): do
not run `npm run preflight` or the whole browser suite locally for one, and
do not brief another session to. A focused run while working on a test
(`npm run e2e -- e2e/foo.spec.ts`) is still how a browser test is written
and debugged.

A merge of `main` into the branch is a new head, and GitHub runs both
checks on it again. Never merge around the checks with
`gh pr merge --admin`.

### The local gate, `npm run preflight`

The script that was the gate until December 2026 is still here, for a run
of the whole suite on a real GPU when Mike asks for one. Nothing requires
it. It runs, in order: clean-tree check, the interaction matrix check
(`npm run check-matrix`: every row of `docs/canvas-interaction-matrix.md` is
in a test title or marked as a gap, and every id in a test title is a row), lint,
dead-code check (knip, with and without tests: see "Dead code" in
`ARCHITECTURE.md`), typecheck, unit/integration tests with coverage, and e2e
tests. `scripts/preflight.mjs` is the only list of these steps:
GitHub's `quality` job runs the same script with `--skip-e2e`. The e2e step
passes `--forbid-only` to Playwright, as the `E2E` workflow does, so a
committed `test.only` fails; a focused run through `npm run e2e`
still works.

A full run (no flags) reports on HEAD as the commit status `preflight`:
`pending` while it runs, then `success`, or `failure` with the failed
step's name in the description. Before any step it checks that GitHub has
the commit; if not, it stops at once with "push first". At the end it
checks that the tree is still clean and HEAD has not moved, and posts
`failure` ("tree changed during the run") if either changed. A run that
cannot post its status fails.

- `main` does not require the `preflight` status: it is information on the
  commit, and a `pending` or `failure` there blocks nothing.
- Only the script posts `preflight`. Never post it by hand.
- A run with `--skip-e2e` or `--skip-clean-check` posts nothing, and says
  so before its first step.
- Ctrl+C or Ctrl+Break (and SIGTERM, where the system sends one) posts
  `failure` ("interrupted") before the run exits, best effort. A run
  killed harder (a forced kill, which is what stopping a process on Windows
  usually is, a crash, a closed terminal) leaves `pending`.
- The status vouches for whatever is installed in `node_modules`. The
  `post-merge` and `post-checkout` hooks reinstall when the lock file
  changes (see "Hooks" below). GitHub's checks both run on a clean
  `npm ci`.

The e2e step builds and serves the checkout it runs in, on a port of its
own (see "E2E Tests" below). Browser runs go one at a time on this
machine (see "One run at a time").

| Flag | Effect |
|---|---|
| `--skip-clean-check` | Skip the dirty-tree check; posts no status |
| `--skip-e2e` | Run `npm run build` in place of the e2e tests (CI uses it; also a convenience during local dev); posts no status |

### Hooks

Hooks activate automatically on `npm install` (via the `prepare` script).
If hooks aren't firing, run: `git config core.hooksPath .githooks`

Pushing runs no checks: the `pre-push` hook only does Git LFS's part of the
push, like the other hooks' Git LFS lines.

The `post-merge` and `post-checkout` hooks run `npm install` when a merge or
a branch checkout changes `package-lock.json`, and print one line when they
do, so a pull of main never leaves `node_modules` behind the lock file. A new
clone or worktree still needs its own `npm install`.

## E2E on GitHub

The canvas and PNG export are drawn with WebGL (Pixi.js), and GitHub's free
runners have no GPU. The suite can run in two places, and a pull request
needs only the second.

- **A developer machine** draws with a real GPU, through Chromium's D3D11
  backend (`--use-angle=d3d11` in `playwright.config.ts`): `npm run e2e`,
  and the e2e step of `npm run preflight`. Until 2026-12-06 that step was
  the run a pull request needed; now nothing requires it (see "Merge Gate").
- **The `E2E` workflow** (`.github/workflows/e2e.yml`) runs the suite on
  GitHub's Windows runners, where Windows' software renderer (WARP) draws:
  one worker a runner, in 16 jobs, about 8 minutes from a push to its result
  (its first run, 2026-12-06: 485 tests, the slowest job 7 minutes 10 seconds).
  Its last job, `e2e`, passes when all 16 did, and its summary page shows the 16
  reports as one run (`scripts/e2e-summary.mjs`). **`e2e` is a required
  check** (Mike, 2026-12-06): GitHub merges no pull request without it, so
  a branch from before the workflow was on main needs main merged in.
  It is the only run of the browser tests a pull request gets.

What that gives up: no pull request is drawn by a real graphics card before
it merges. A bug that shows on a GPU and not under the software renderer
(PNG export and the shader filters are where one would be) is found only by
a local run, which Mike asks for when he wants one.

The runners can draw the suite because the stage draws a frame only when
something changed (`docs/rendering.md`, "Frames"). Drawn on every animation
frame, as it was until December 2026, the software renderer took every core
of a runner and no test passed.

What the workflow's run checks that a run on a GPU does not: after every test
that passed, that the canvas shows what the stage holds
(`e2e/support/drawnCanvas.ts`). The check needs a renderer that draws one
scene to the same pixels every time, which the software renderer does and
the NVIDIA card does not (B6 in `docs/reviews/bug-followups.md`). A test that
fails there with "The canvas did not show what the stage holds" has left a
change undrawn: a frame request is missing.

To see a test as the runners draw it, set `BB_E2E_RENDERER` to `software` on
a developer machine (the run goes through the queue like any other):

```
$env:BB_E2E_RENDERER = 'software'; npm run e2e -- e2e/foo.spec.ts
```

History: while the canvas was drawn with Canvas2D, before Pixi.js, CI ran e2e in four shards.
The Pixi.js migration (commit 12c22dc, PR #82) deleted that job in the same
pull request that added the local gate. From then until December 2026 the
gate was the only place the suite ran, and a required check; on 2026-12-06
the `E2E` workflow took its place. The `quality` job is unchanged: it
runs `node scripts/preflight.mjs --skip-e2e` (clean tree, the interaction
matrix check, lint, dead code, typecheck, unit tests, production build) and
nothing more.

Do not propose a self-hosted runner (the repository is public, so a
self-hosted runner would run code from anyone's pull request on the machine
that hosts it). Do not take `e2e` or `quality` out of the required checks,
and do not make the local gate required again: both are Mike's to decide.

What each suite covers: the unit suite (`npm test`, which CI runs) draws no pixels. It runs with a fake 2D canvas context and a stub of `@pixi/react`'s Application, so it checks what is data: the document model, the reducer and stores, storage on fake-indexeddb, text layout, SVG export's output, and what the stage draws as data. Pixels (the Pixi stage, PNG export, the shader filters) and real mouse and keyboard gestures are checked only by e2e: on GitHub's runners, as the software renderer draws them, for every pull request.

## E2E Tests

Run e2e tests via:

```
npm run e2e
```

The script is a thin wrapper around `playwright test`. Pass `--headed` (or
use `npm run e2e:headed`) to watch the browser drive itself.

Every run writes Playwright's JSON report to `test-results/e2e-report.json`
(git-ignored, replaced by the next run), where opening the editor is a step of
its own (`open editor`). After its e2e step the gate prints a summary read from
it: wall time and outcome counts, the ten slowest tests, the tests that
passed only on retry, the console errors tests logged, and the failed
requests to the test server, by error, with the first few paths and tests of
each. The test server writes `test-results/e2e-server.log`, which the next
run also clears: the address it serves at (a "serving at" line), socket errors,
connection counts every 10 s when they change, requests slower than 1 s to
answer (with the client port), and changes in the machine's network
addresses, with UTC times.

Baseline, 2026-12-03, on the owner's machine with 8 workers: 388 tests in
162 s of Playwright wall time (about 3 minutes with the build), none passing
only on retry; the slowest single test took 8.4 s. Compare a new number with
this one only on the same machine and worker count.

Specs take `test` and `expect` from `e2e/support/test.ts` (lint enforces it).
Its `test` fails a test in which a page threw an uncaught error, unless the
test called `allowPageErrors(pattern)` for input meant to make the app throw.
Console errors do not fail a test yet: each is recorded on it as a
`console-error` annotation.

Specs read the editor through its test harness,
`window.__BB_TEST__.state()` and `.point()`, by `readState` and `pointOf` in
`e2e/support/harness.ts`. The harness also dispatches synthetic pointer events
on the canvas (`clickItem`, `dragItemTo` and the rest, wrapped in
`e2e/support/canvas.ts`) and carries the proof kit's capture.
The build under test is made with `VITE_BB_TEST=1`
(set in `playwright.config.ts`), which compiles the harness in; the dev server
has it too, and no other build does: `npm run build` ends with
`scripts/check-bundle.mjs`, which fails a build that holds it unasked for.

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

## Stylesheets

`npm run lint` ends with `npm run lint:css` (`scripts/check-css.mjs`), which
fails on a class selector in `src/styles` whose name no file in `src/`, `e2e/`
or `index.html` contains as a whole word. A class whose name is built at run
time needs an entry in its `cssClassExceptions` list; that list may only
shrink, and an entry that no longer excuses a class fails the check too.
It also fails on a doubled declaration (a property declared again, in the
same file and block, for the same selector: the first is dead; a fallback
followed in its rule by the same property in a newer unit or function, such
as `height: 100vh; height: 100dvh`, or a vendor-prefixed value followed by
the standard one, is not), and on a
component class styled in more than one file. A component class is a class
of a selector's subject that is not a state class (`cssStateClasses`:
`.active`, `.open` and the like); its rules, the contextual ones such as
`.properties-panel .color-picker-trigger` too, live in its one file.
And it fails on a colour literal used twice: a colour used a second time is
a token in `src/styles/tokens.css`, written `var(--token)`, and a literal
equal to a token's colour is reported too (colours compare by value, so
`#fff` is `white`). Colours written in TypeScript are out of its scope.

`npm run css-dump` proves that a change to CSS or markup moved nothing. With
`--out <file>` it builds the checkout, opens a fixed list of UI states
(`e2e/css-dump.dump.ts`: each inspector kind, the popovers and toolbar menus,
both dialogs, the Layers and Favorites tabs) and writes the box and computed
style of every element in each. It is a browser run and goes through the e2e
queue. Dump the base in its checkout and the change in its own, then
`npm run css-dump -- --compare <before> <after>` lists every difference and
exits 1 if there is one. Extra arguments go to Playwright, so `-g menu-`
dumps only the menus, and `--repeat-each=2` writes two dumps of one build in
one run (`<file>` and `<file>.1`, before `.json`), which compare equal.

## Proof kit

A rendering change is proven by drawing two committed reference documents
before and after it, on this machine, and comparing the pixels:
`npm run proof:capture`, `npm run proof:compare` and `npm run proof:perf`.
None of them is part of `npm run e2e` or the gate. What they draw, how to run a
before and after, and what each needs: `docs/proof-kit.md`.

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
  `playwright.config.ts`. A spec whose page asks Google answers for it
  itself (`mockGoogleFonts` in `e2e/support/googleFonts.ts`): that is the
  "Import font from Google…" dialog, and any canvas that is missing a font,
  which the editor looks up on Google Fonts unasked. No test reaches Google,
  or any other host: the browser under test resolves no host name but this
  machine's own (`--host-resolver-rules` in `playwright.config.ts`), so a
  request no spec answers for fails at once (`e2e/editor.no-network.spec.ts`).

The key is in the page's scripts, so it is not a secret. What protects it is
its restriction in the Google Cloud console to this site's addresses and to
the Web Fonts Developer API. Never commit it.

## PR Review

Open every PR description with a `## Problem` section: one or two sentences
on the problem, with no mention of the solution.

The tech lead reviews and merges every pull request (Mike, 2026-12-07). The
tech lead is the project thread titled "Tech lead for Billboard Builder".
An author session starts no reviewer and merges nothing, and turns on no
auto-merge: when its pull request is ready it tells the tech lead thread.
The tech lead has an independent Opus reviewer thread post its findings as
a PR comment, passes them to the author for one round of fixes, and merges
on the reviewer's approval of the head commit once `quality` and `e2e` have
passed. What the reviewer escalates, the tech lead brings to Mike.

A bug anyone finds on the way, in the pull request or outside it, goes to
the tech lead at once, who sees it fixed in a pull request of its own or
flags it to Mike. None is left in a PR note.

The files are in `.claude/skills/start-review/`. `SKILL.md` (`/start-review`)
is only the entry point: it sends each session to its own file, taken from
`origin/main`. The tech lead follows `tech-lead-protocol.md`, the author
`author-side.md` and the reviewer `reviewer-prompt.md`. All three sides
therefore run the version on main, whatever the PR's branch contains, and a
change to any of the files takes effect when it merges. Change how a review
runs in those three files, not in `SKILL.md`.

## Working rules

- Prefer test-first: start with or extend a test before changing behaviour, where the workflow allows.
- A change to what the user sees or does in the browser gets a browser test that starts where the user starts: the canvas, Layers, real keyboard input. `docs/canvas-interaction-matrix.md` is the contract ("Contract Rules"): hook tests, mocked wiring and prepared state support a browser test but never replace it, and an interaction change updates the matrix and ends with what it proved and what it left unproven, by matrix ID.
- Stage new files in the change that creates them.
- Keep to the layer table (`layerTable` in `eslint.config.js`, mapped in `ARCHITECTURE.md`). `src/editor/document` owns the document's invariants and imports only `color` and `generators`.
- Keep a canvas gesture's state, resolution and commit math in pure functions under `src/editor/rendering/interaction`, not in React hooks or stage components.
