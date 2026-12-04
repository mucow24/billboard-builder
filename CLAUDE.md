# Billboard Builder

## Preflight Gate

Nothing reaches `main` unless the full quality suite passed on the pull
request's head commit, up to date with `main`. Pushing is ungated and instant; the gate runs after
the push, on the pushed commit:

```
git push
npm run preflight
```

This runs, in order: clean-tree check, lint, typecheck, unit/integration
tests with coverage, and e2e tests. `scripts/preflight.mjs` is the only list of these steps:
GitHub CI runs the same script with `--skip-e2e` (see "Why e2e does not run
in GitHub CI" below). The e2e step passes `--forbid-only` to Playwright, so a
committed `test.only` fails the gate; a focused run through `npm run e2e`
still works.

### The `preflight` status

A full run (no flags) reports on HEAD as the commit status `preflight`:
`pending` while it runs, then `success`, or `failure` with the failed
step's name in the description. Before any step it checks that GitHub has
the commit; if not, it stops at once with "push first". At the end it
checks that the tree is still clean and HEAD has not moved, and posts
`failure` ("tree changed during the run") if either changed. A run that
cannot post its status fails.

- `main` requires two checks on a pull request's head, `quality` (GitHub
  CI) and `preflight`, and requires the branch to be up to date with
  `main`. A merge of `main` into the branch is a new head, which needs the
  gate again.
- Only the script posts `preflight`. Never post it by hand, and never merge
  around it with `gh pr merge --admin`.
- A run with `--skip-e2e` or `--skip-clean-check` posts nothing, and says
  so before its first step.
- Ctrl+C or Ctrl+Break (and SIGTERM, where the system sends one) posts
  `failure` ("interrupted") before the run exits, best effort. A run
  killed harder (a forced kill, which is what stopping a process on Windows
  usually is, a crash, a closed terminal) leaves `pending`, which blocks the
  merge until the gate is run again on that head.
- The status vouches for whatever is installed in `node_modules`. The
  `post-merge` and `post-checkout` hooks reinstall when the lock file
  changes (see "Hooks" below), and CI's `npm ci` runs lint, typecheck and
  unit tests on a clean install, but nothing runs e2e on one. After
  changing `package-lock.json` yourself, run `npm install` before the gate.

The e2e step builds and serves the checkout it runs in, on a port of its
own (see "E2E Tests" below). Browser runs still go one at a time on this
machine (see "One run at a time"), so gates in several checkouts or
worktrees wait for each other at the e2e step.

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

## Why e2e does not run in GitHub CI

The canvas and PNG export are drawn with WebGL (Pixi.js), and GitHub's free
runners have no usable GPU. The suite is pinned to a real GPU through
Chromium's D3D11 backend (`--use-angle=d3d11` in `playwright.config.ts`), so
it runs only on a developer machine, in the local gate.

History: while the canvas was drawn with Canvas2D, before Pixi.js, CI ran e2e in four shards.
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

Every run writes Playwright's JSON report to `test-results/e2e-report.json`
(git-ignored, replaced by the next run), where opening the editor is a step of
its own (`open editor`). After its e2e step the gate prints a summary read from
it: wall time and outcome counts, the ten slowest tests, the tests that
passed only on retry, and the console errors tests logged.

Baseline, 2026-12-03, on the owner's machine with 8 workers: 388 tests in
162 s of Playwright wall time (about 3 minutes with the build), none passing
only on retry; the slowest single test took 8.4 s. Compare a new number with
this one only on the same machine and worker count.

Specs take `test` and `expect` from `e2e/support/test.ts` (lint enforces it).
Its `test` fails a test in which a page threw an uncaught error, unless the
test called `allowPageErrors(pattern)` for input meant to make the app throw.
Console errors do not fail a test yet: each is recorded on it as a
`console-error` annotation.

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

## Proof kit

A rendering change is proven by drawing two committed reference documents
before and after it, on this machine, and comparing the pixels. Nothing is
compared with stored pictures: glyph and filter pixels depend on the GPU, its
driver and the Chrome build.

- `e2e/proof/documents/text-matrix.json`: 143 text cells (fonts, sizes,
  wrapping, alignment, spacing, outlines, shadows, gradients, tags, emoji,
  the resolution clamp), each with a class in `text-matrix.cells.json`.
- `e2e/proof/documents/render-reference.json`: every shape kind, images,
  all nine generators, blur, shadow, rotation, scale, opacity and groups, in
  36 regions listed in `render-reference.cells.json`.
- `scripts/proof-documents.mjs` writes all four files. Cells, item boxes,
  padding and canvas sizes are on a grid of 8 px, so a cell starts on a whole
  texel at resolutions such as 1.25 and 1.875.

Commands (each browser run waits its turn in the e2e queue, like `npm run e2e`):

- `npm run proof:capture -- <label>` exports the render reference whole and
  each text cell on its own, at device pixel ratios 1 and 1.25 and ten text
  resolutions (1, 1.25, 1.5, 1.875, 2, 2.5, 3, 3.75, 4, 6), and both
  documents whole at pixel ratio 0.25 (below 1:1, where text is drawn from
  smaller mip levels). It also captures the screen: the whole stage as it
  stands, drawn into a texture of the screen's size (without the screen's
  multisampling), in the views of `SCREEN_VIEWS` (`e2e/proof/proofSupport.ts`),
  the text matrix at zoom fit, 25% and 50% and the render reference at 200%
  (below 1:1 its screen changes from frame to frame), with a selection in
  some. The screen holds what Export never draws: the filters' on-screen
  branches (clipped to the viewport, blur and shadow downsampled for the
  zoom) and the editing overlays. All of it goes into the git-ignored
  `tmp/proof/<label>/`, with a manifest (commit, Chrome, GPU, fonts loaded,
  time per capture). About two minutes. A run fails when a bundled font file
  does not load (the page warns "Skipping bundled font" and draws another face
  of the family), when a face the document's fonts name is not loaded, or when
  its tests loaded different fonts.
- `npm run proof:compare -- <before> <after>` reports, per document, cell (or
  screen view) and resolution, the pixels that differ and the largest
  difference in a premultiplied channel, writes a difference image for each
  capture that differs, and exits 1 on any difference. It refuses captures
  made with another Chrome build or GPU, or with other fonts loaded. Each side
  is a label or the path of a capture folder.
- `npm run proof:text-cells` draws each text cell with Pixi's text generator
  and with a second rasteriser and compares the two canvases texel for
  texel. The second is a plug-in: a module exporting `rasteriseTextCell`, a
  `TextCellRasteriser` (`src/editor/rendering/stage/textCellRaster.ts`),
  given as `npm run proof:text-cells -- --ours <module>`. Without one it is
  Pixi's generator again, which must show no difference.
- `npm run proof:perf` measures today's text path on the integrated GPU
  (Chromium's own choice of GPU: its config, `playwright.perf.config.ts`,
  drops `--force_high_performance_gpu`), three times: the frame in which a
  zoom to 200% settles, a keystroke, a drag and a resize of a text item, the
  textures and GPU process memory text takes (per item, at the peak of a
  re-raster, after a drag), the clamp-test headline at 600%, and the largest
  canvas the GPU shows alone and with two or three more of its size alive. A
  time is the best of its repeats. It fails when a measure spreads more than
  15% across the runs, or 25% for a time under 12 ms (the rule the baseline
  states). `--runs <n>` changes the count of runs, `--repeats <n>` (10 to 60)
  the repeats of each timed action. It writes a summary.json, with each
  time's best and median, into the git-ignored tmp/proof/perf folder; the baseline is
  `docs/spikes/0.12-text-perf-baseline.md`. The page side is
  `rendererStats.ts` in the stage, offered as `window.__BB_TEST__.rendererStats`
  with `?bb-test=1`. About fifteen minutes.
  It runs only on Windows with an Intel GPU: it reads the GPU process's
  memory through PowerShell's Get-Counter, and fails unless the GPU Chromium
  chose is Intel's.

`--cells <regex>` limits a capture or text-cells run to matching cell ids.
The runs use their own config, `playwright.proof.config.ts`, and their files
in `e2e/proof/` end in .proof.ts (the performance probe's in .perf.ts), not
.spec.ts: `npm run e2e` and the gate never run them. That config draws 2D
canvases (Pixi's text, the generators)
in software (Chrome's --disable-accelerated-2d-canvas): on the GPU, Chrome's glyphs
of about 180 to 220 px depend on what the page drew before, and two captures
of one commit differed at glyph edges. WebGL stays on the GPU. In the page the
capture is `exportCapture.ts` in the stage, offered on `window.__BB_TEST__`
only with `?bb-test=1`.

Before and after, in one session on one machine:

1. A worktree of the base (`main`, or the commit before the change) and one
   of the change, both installed.
2. In the base worktree: `npm run proof:capture -- before`.
3. In the change's worktree: `npm run proof:capture -- after`, then
   `npm run proof:compare -- <base worktree>/tmp/proof/before after`.

Run a capture twice on one commit first when the kit itself changed: the two
must differ in no pixel.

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
