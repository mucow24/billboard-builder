# Final report card, 2026-12-06

A dated record: its paths to other files under `docs/reviews/` and `docs/spikes/` are as of commit 388f439, the last that holds them (see `README.md` in this folder).

Main at `9d70ca52`, after PRs 294, 295 and 296.

## How to read this

- **"5 Dec" is a reviewed grade**: the re-grade of 2026-12-05 at `612f4856` (`docs/reviews/regrade-2026-12-05.md` at 388f439), 14 reviewers with a second check.
- **"Now" is an estimate by the planning session, not a review.** It moves a grade only where the blockers that review named for the area were closed by PRs 294 to 296. A quick check on main confirmed those closures (list at the end). No area was re-read in full and nothing was run.
- Overall: **B+ reviewed on 5 Dec; estimated B+ now, at the top of the band.** Six areas at A-, seven at B+, one at B. No area at A.

## Report card

| Area | 3 Dec | 5 Dec | Now (estimate) | What changed since 5 Dec |
| --- | --- | --- | --- | --- |
| Layering and disk layout | C+ | A- | A- | Its headline blocker is closed: no test-harness code in a production build. |
| App shell and persistence | B | A- | A- | The deleted controller's 1,215-line test file is rewritten on real storage. |
| Unit tests: domain | B+ | A- | A- | One misleading test fixed. |
| Tooling and CI | C+ | B+ | **A-** | Harness out of production builds, the bundle check proves it, the documents are true. |
| Docs | C+ | B+ | **A-** | The "harness only reads" sentences are corrected; the bug list's states are current. |
| Unit tests: app and UI | B | B+ | **A-** | No test mocks a storage module; the omnibus test is split; three misleading tests gone. |
| Data model, reducer, store | B- | B+ | B+ | Its one medium bug (bold font reference) and the thickness fallback are fixed. |
| Canvas interaction | C+ | B+ | B+ | The pending-click drag bug is fixed. |
| SVG export and fonts | B- | B+ | B+ | Linefont is refused, not written wrongly; right-to-left detection widened; ExtraLight fixed. |
| UI | B- | B+ | B+ | The two display bugs are fixed. |
| Unit tests: rendering | B | B+ | B+ | Two of the weak tests named on 3 Dec are fixed. |
| E2E, first half | B- | B+ | B+ | The double-click test and five loose assertions are fixed. |
| E2E, second half | B | B+ | B+ | PI-05 checks opacity; 15 loose assertions are exact. |
| Pixi stage and text | C+ | B- | **B** | Harness guard is real; exports run one at a time; the drawn-wait bugs are fixed. Text is unchanged. |

## What holds each area under A-

Areas at A- or above are left out. Blockers marked "decided" stand because of a decision of yours, not for lack of work.

**Pixi stage and text (B)**
- Pixi draws the text, so two drawing paths and about 2,200 lines of corrections around it stay. Decided, 6 Dec: text stays as it is; the narrow design would have removed about 50 lines.
- The correction code itself is loosely typed (layer kinds as string prefixes, JSON strings as identity, a 145-line render function) and three of its modules have no unit tests.

**SVG export and fonts (B+)**
- The canvas assembles its text lines apart from `layoutText`, which the export uses. Same root as text drawing; decided, 6 Dec.
- The rules for what gets drawn are copied between canvas and export (`IO/IO-9`), and a generator that fails to rasterise exports as an empty image with no warning.

**E2E, first half (B+)**
- Browser tests drive the canvas with synthetic events by default. Decided, 4 Dec: the real-mouse pilot stays stopped.
- The real-mouse helpers that exist are copied from spec to spec, and `editor.groups.spec.ts` and the 11- and 12-id tests are unsplit, so one failure does not name one behaviour.

**E2E, second half (B+)**
- Same synthetic-input default, with drag helpers rewritten in at least six specs.
- Some titles still claim more than the test checks, and more loose assertions remain beside the ones fixed (B63).

**Data model, reducer, store (B+)**
- A transaction normalizes the document once per step instead of once, and a test pins that count.
- `documentTypes.ts` still holds tool and UI types, and drag and nudge apply different lock rules with no stated reason.

**Canvas interaction (B+)**
- Several gesture table tests assert the machine's state, not the rectangle or rotation their titles name.
- Small duplication and dead plumbing remain: two corner-point and point-in-polygon functions, `ctx.altHeld`, five unused viewport returns.

**UI (B+)**
- The font list is converted to and from another shape on every render, behind a lint suppression.
- The inspector's commit path is untyped (`value: unknown`, `as never`), and the colour palette is catalogued, not reduced: about 100 single-use colour literals.

**Unit tests: rendering (B+)**
- Nothing tests the seam from the drawn scene to press targets: which overlay mounts for a selection, and what each handle, vertex and crop control reports.
- Some of the weak tests named on 3 Dec are still on disk, and the export body is not tested with real Pixi containers.

## Where to tug, cheapest first

1. **Contained and cheap:** canvas interaction (test titles, dead plumbing), UI (font list round trip, typed commit path), data model (normalize once per transaction), rendering tests (the press-target seam). Each is one small PR with no visible change. These four are the shortest route from B+ to A- in four areas.
2. **Medium, no decision to reverse:** share the real-mouse helpers in `e2e/support`, split the three large specs, make the remaining titles true. That lifts both e2e areas without making real mouse the default.
3. **Expensive, and bound to a decision:** text drawing. It holds the stage and export areas down, and it moves only if Pixi's text drawing is replaced or its correction code is restructured. The last attempt at the first was reverted.

## What the quick check confirmed on main

- `scripts/check-bundle.mjs` has a marker for each of the two harness modules; no production file imports from `stage/testHarness`.
- `ARCHITECTURE.md:90` names the reads, the synthetic dispatcher, the capture and the renderer stats.
- `persistenceMockDebt` is gone from `eslint.config.js`; no test file mocks a storage module; the controller-shaped test hook is deleted.
- PI-05 edits opacity; the CanvasStage test has its rotate case; exports run through one promise chain (`exportTextRedraw.ts:81`).
- The bug list: 56 rows fixed, 4 listed (B63 to B66), 1 parked (B16), B30 not pursued, the rest closed as not bugs.

Not checked: any area as a whole, the line counts above (they are the 5 Dec review's), and whether new problems came in with PRs 293 to 296 beyond what their own reviews found.
