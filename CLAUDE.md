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

What a run on a developer's own PC needs (the local gate `npm run preflight`,
the e2e queue, the test server's port, the Git hooks) is in `docs/testing.md`.

## Cloud sessions

The project's cloud environment ("billboard-builder") sets a session up:
Node 24 (the repository's `engines` field and CI; the image has 22), the Git
LFS fonts, the Chromium build Playwright expects, and `npm ci`. If `node -v`
is not 24, the session started on another environment: run
`bash scripts/cloud-setup.sh` in the checkout, which does the same. After
any merge of `main`, check that
`package-lock.json` did not change by accident.

## E2E on GitHub

The canvas and PNG export are drawn with WebGL (Pixi.js), and GitHub's free
runners have no GPU. The `E2E` workflow (`.github/workflows/e2e.yml`) runs
the suite on GitHub's Windows runners, where Windows' software renderer
(WARP) draws, in 16 jobs; its last job, `e2e`, passes when all 16 did.
**`e2e` is a required check** (Mike, 2026-12-06): GitHub merges no pull
request without it. It is the only run of the browser tests a pull request
gets. The `quality` job runs `node scripts/preflight.mjs --skip-e2e`.

No pull request is drawn by a real graphics card before it merges: a bug
that shows only on a GPU (PNG export, the shader filters) is found by a
local run, which Mike asks for when he wants one.

A test that fails there with "The canvas did not show what the stage holds"
(`e2e/support/drawnCanvas.ts`) has left a change undrawn: a frame request is
missing (`docs/rendering.md`, "Frames").

Do not propose a self-hosted runner (the repository is public, so a
self-hosted runner would run code from anyone's pull request on the machine
that hosts it). Do not take `e2e` or `quality` out of the required checks,
and do not make the local gate required again: both are Mike's to decide.

What each suite covers: the unit suite (`npm test`) draws no pixels; it runs
with a fake 2D canvas and a stub of `@pixi/react`'s Application, and checks
what is data. Pixels (the stage, PNG export, the shader filters) and real
mouse and keyboard gestures are checked only by e2e.

## Writing a browser test

Run one spec, or one test, while writing it:

```
npm run e2e -- e2e/foo.spec.ts -g "title"
```

Every run builds the checkout with the test harness in and serves it on a
free port (`--headed` to watch); a bare `npx playwright test` refuses to
start. To draw as GitHub's runners do, set `BB_E2E_RENDERER` to `software`:
on Windows only, where that renderer exists. A cloud session sets nothing:
its Chromium already draws in software, and the switch refuses to run there.

Specs take `test` and `expect` from `e2e/support/test.ts` (lint enforces it).
Its `test` fails a test in which a page threw an uncaught error, unless the
test called `allowPageErrors(pattern)` for input meant to make the app throw.
Console errors do not fail a test: each is recorded as a `console-error`
annotation.

Specs read the editor through its test harness,
`window.__BB_TEST__.state()` and `.point()`, by `readState` and `pointOf` in
`e2e/support/harness.ts`. The harness also dispatches synthetic pointer events
on the canvas (`clickItem`, `dragItemTo` and the rest, wrapped in
`e2e/support/canvas.ts`). Only the dev server and the build under test
(`VITE_BB_TEST=1`) hold the harness: `scripts/check-bundle.mjs` fails any
other build that does.

## Stylesheets

`npm run lint` ends with `npm run lint:css` (`scripts/check-css.mjs`), which
fails on:

- a class selector in `src/styles` whose name no file in `src/`, `e2e/` or
  `index.html` contains as a whole word (a class built at run time goes in
  `cssClassExceptions`, which may only shrink);
- a property declared twice in one block for one selector (a fallback
  followed by a newer unit or function, or a vendor prefix followed by the
  standard property, is fine);
- a component class styled in more than one file: its rules, contextual ones
  too, live in its one file (state classes, `cssStateClasses`, are exempt);
- a colour literal used twice, or equal to a token's colour: a second use is
  a token in `src/styles/tokens.css`, written `var(--token)`. Colours in
  TypeScript are out of its scope.

## Proof kit

A rendering change is proven by drawing two committed reference documents
before and after it, on one machine with a GPU, and comparing the pixels:
`npm run proof:capture` and `npm run proof:compare` (`docs/proof-kit.md`).
Neither is part of `npm run e2e` or the gate.

## Google Fonts

"Import font from Google…" calls the Google Fonts Developer API, which needs
an API key. The build reads it from `VITE_GOOGLE_FONTS_API_KEY`; a build
without it greys the menu item out.

- **Local dev:** put the key in `.env.local` in the checkout (git-ignored, so
  a new worktree must copy it).
- **Deploy:** the Pages workflow takes it from the repository variable
  `GOOGLE_FONTS_API_KEY`.
- **E2E:** a placeholder key; a spec whose page asks Google answers itself
  (`mockGoogleFonts` in `e2e/support/googleFonts.ts`). No test reaches any
  host (`--host-resolver-rules` in `playwright.config.ts`).

The key is in the page's scripts, so it is not a secret (Google restricts
it to this site); never commit it.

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
