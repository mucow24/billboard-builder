# Bug follow-ups

Started 2026-12-04 at Mike's request. Plan decisions are those of docs/reviews/plan-to-a-2026-12-03.md; other decisions are in the planning session's log, kept outside the repo. Every bug found during the plan-to-A programme that was not fixed where it was found, with where its fix happens. The rule: a bug is fixed or its fix is arranged; none waits for a yes.

State words: **queued** (has a pull request to go into, not started), **building**, **in review**, **fixed** (merged, with the commit).

## Goes into PR 13b (gesture machine), as declared behaviour commits with tests

| # | Bug | What you see today | Fix | State |
| --- | --- | --- | --- | --- |
| B1 | Snapping off does not work on macOS | Holding Ctrl turns snapping off on Windows and Linux. On a Mac, Cmd does nothing, and Ctrl held before the press becomes a right-click. | Cmd on macOS does what Ctrl does elsewhere. Mike: not intentional, macOS should feel like Windows and Linux. | built on PR 13b's branch (local), with tests; merges with PR 13b |
| B2 | Rotation snaps differently for groups | With Shift, a single item snaps to 22.5 degree steps measured from zero; a group snaps to 15 degree steps measured from where the drag started. | One rule: 22.5 degrees, absolute, for both. Mike's decision (plan decision 24). | built on PR 13b's branch (local), with tests; merges with PR 13b |
| B9 | A second mouse button during a drag ends the drag, and the browser's menu can open | Established from the code: while dragging with one button, pressing and releasing another ends the drag where the second button came up (an item is dropped, a new shape is created, a marquee selects). The browser's context menu is never suppressed: on Windows it opens when the right button comes up, on macOS and Linux when it goes down, in the middle of the drag. Pan and the zoom box differ: they end when the last button is up. | One rule for every gesture: it ends only when the button that started it is released; other buttons are ignored during it; the context menu is suppressed on the canvas during a gesture. A right-click with no drag running opens the menu as today. One side effect: a middle-button pan with left also held ends when the middle button comes up. | Mike 12-04: yes, the new rule. Queued: built in PR 13b's step 4.5 |

Also into PR 13b (documentation only): **B27**, ARCHITECTURE.md describes the code's layers as a strict order, which the lint rules do not enforce (for example the import/export layer may not use the state layer); it misled a reviewer. Fixed when the document is rewritten as a map in PR 13b's close-out, checked against the lint table. State: queued.

Already in PR 13b from earlier today: Escape in crop mode closes an open menu first (Mike's decision; built at ae81c0ce and passed its e2e check with the Export menu); a press or double-click right after a delete, nudge or undo no longer acts on a stale copy of the item.

## Went into PR 12 (HarfBuzz), merged 12-04

| # | Bug | What you see today | Fix | State |
| --- | --- | --- | --- | --- |
| B10 | SVG export draws a box for a vertical tab or form feed | A pasted text holding one of these characters shows a space on the canvas and a missing-glyph box in the SVG. | Both are drawn as a space, as all three browsers do. | fixed: merged with PR 268 (f50d233e), 12-04 |
| B11 | Right-to-left text: outline laid out the wrong way | On the canvas, Hebrew or Arabic text with faked bold, an outline and a see-through fill gets its outline laid out left to right against the fill; a character no font has gets an outlined box. | Such text keeps the browser's own outline. | fixed: merged with PR 268 (f50d233e), 12-04 |

## New pull request: export fidelity

| # | Bug | What you see today | Fix | State |
| --- | --- | --- | --- | --- |
| B3 | PNG export takes text from the on-screen texture | Established from the code: the PNG is always the canvas's own size, but each text is copied from the picture drawn for the screen. Zooming the editor out never blurs it. The browser's own page zoom below 100% does, and so does B18 below. Older than the programme. Mike (12-04): fix it, a follow-up is fine. | The export draws text at the export's own resolution, whatever is on screen. | queued (after PR 12 merges: same files) |
| B18 | A large text is drawn at reduced sharpness, on screen and in the PNG | New with the text switch (PR 6; the number was plan decision 11). One text's picture may hold at most 4096 x 4096 pixels in area. Before, the only limit was the graphics card's side limit, about 16,000 on most cards. A text block filling a 2048 canvas goes soft past 200% zoom on a 100% display, past 160% on a 125% display, and past 100% on a 200% display. A text block larger than 4096 x 4096 canvas pixels is blurred in the PNG too: on an 8192 canvas a full-canvas text exports at half sharpness. Mike (12-04): 4096 x 4096 is reachable in ordinary use. | The area limit goes. If the text switch is reverted it goes with it, and the revert carries a test for it. If the switch is kept, the limit returns to the side limit alone, with the memory at the largest sizes measured first. Either way B3's export must not be bound by it. | queued; route depends on the text-switch decision |
| B7 | SVG export: a text's shadow weakens with a see-through fill | In SVG the shadow is cast from the text as drawn, so a half-transparent fill gives a half-strength shadow; the canvas and PNG cast it from solid ink. Found from the code, not yet reproduced. | Confirm with one export of each, then cast the SVG shadow from solid ink. | queued (after PR 12 merges) |
| B17 | SVG export draws some glyphs in the wrong place, in 11 fonts | Confirmed 12-04, measured in Chromium, Firefox and WebKit, which all agree. In 442 glyphs of 11 bundled fonts the SVG export puts the glyph where its outline's coordinates say, while every browser puts it where the font's spacing table says. At 200 px: Rahkshi Font I is 276 px off, B 125, a 91; Sarina Y 7, 7 about 4. Most glyphs in these fonts are not affected. | The export shifts those glyphs by the same amount the browsers do, a few lines, with tests that fail first. The canvas has the same error in one case, read from the code: in these fonts a text with faked bold, an outline and a see-through fill has its outline off its own fill by the same amounts. The one fix covers both, with a canvas test. Age: SVG export since 2026-06-24, the canvas outline since 2026-11-18. | built and pushed (branch claude/bugs-b17), tests failed first; in its gate, then review |
| B28 | The B17 fix does not reach some glyphs in WOFF font files | Found while fixing B17: the font library we use misreads the spacing table for a font's last glyphs, so the fix reads that table itself. For a font file in WOFF format (possible for an uploaded or imported font) those last glyphs keep today's placement, which is no worse than now. | Read the table from the unpacked WOFF as well. | queued, in the paused export-fidelity PR with B7 |
| B12 | Underlines and strikethroughs are soft when zoomed out and in exports from a scaled display | Since the text switch (PR 6) these lines are part of the text's picture and shrink with it; before they were crisp. | Draw them as crisp lines again. Waiting on Mike's word after the facts; listed here so it is not lost. | waiting on Mike |

## New pull request: fonts and start-up

| # | Bug | What you see today | Fix | State |
| --- | --- | --- | --- | --- |
| B4 | A bold text's saved font reference depends on load order | Nothing is drawn wrongly, but the saved file can name Barlow Black for bold Barlow text, depending on which font files loaded first. | The reference no longer depends on load order. Some documents get the corrected reference once their fonts load. The correction does not count as an unsaved change, so no save prompt appears for it (the planning session's call, 12-04); it is written at the next save. What they draw does not change. | building: fixed on the branch with tests that failed first (6 of 10 fail on main); not yet gated or reviewed |
| B20 | A document asks "save or discard?" although nothing was changed | Older than the programme. When a document's font references are corrected on load (one missing, or with B4 one stale), the corrected copy is compared with the stored one and counts as changed. It shows after a reload, or in the same session when a background font arrives. | The stored copy is corrected the same way before the comparison, and font lists are compared without regard to order. About 30 to 60 lines with tests, in this PR with B4. | queued behind the quota hold; B4 does not ship without it |
| B5 | Start-up waits behind the background fonts | The renderer's code is requested together with about 208 background font downloads and waits 2 to 3 s behind them on a six-connection server. | Measure the deployed site first, then load the renderer first and the background fonts after it, a few at a time. | measurement of the deployed site is ready and runs after two gates; nothing built until it shows the wait is real there |

## New pull request: stage and import (branch claude/bugs-stage-import)

| # | Bug | What you see today | Fix | State |
| --- | --- | --- | --- | --- |
| B6 | A faint flicker along diagonals at fit and 25% zoom | Measured 12-04 (one run): with nothing changing, pixels flicker between frames along the diagonal of any picture drawn as a rectangle on the canvas. That includes items with a shadow or blur (up to 55 brightness levels of 255, a few dozen pixels each) and the canvas background itself (mostly 1 level, two short dashes near 40). With the canvas's edge smoothing off, nothing flickers. The earlier statement, "only items with a filter", was wrong. | Cause confirmed 12-04 (second run, no window): the app sends the graphics card exactly the same commands every frame; the card's edge smoothing gives slightly different pixels along the line where a rectangle's two triangles meet. Measured only on the NVIDIA card so far. Nothing in our code can hold it still. Candidates: (A) edge smoothing off, one line, flicker gone, but every edge turns hard (about 7,000 pixels at fit change by more than 16 levels); (B) redraw only when something changes instead of 120 times a second, edges unchanged, an idle screen stops flickering, about 80 to 150 lines and a new rule that every change must ask for a redraw; (D, E) other smoothing methods, unmeasured, softer or costlier. Measured since: on the Intel graphics that Chrome uses by default on this machine there is no flicker at all (0 pixels in every comparison). It happens only on the NVIDIA card (RTX 5090 through Direct3D 11); no other card has been tested. B as a throwaway trial: still at rest, but the flickering pixels change on every redraw and it shimmers during drags as today, and it needs 100 to 200 lines with a stale-frame risk. Recommendation from the coordinator and the planning session: leave it, record it as the card's behaviour, correct the two notes that understate it. | closed 12-04, Mike: leave it. Screen only, NVIDIA card only; exports are clean (B19). The measurement is on record in docs/reviews/b6-shimmer-measurement.md |
| B8 | Adding an image can wait for ever | An image that never finishes loading leaves the import waiting with no message. | A deadline and a message: after 10 s the import fails with "'name' did not finish loading within 10 s." | fixed: merged as PR 269 (53a9f457), 12-04 |
| B13 | Zooming in freezes longer on documents with very many texts | Since the text switch, zooming from 200% to 600% on a 168-text document freezes about 0.5 s where it was 0.2 s. | Redraw the texts in view first and spread the rest over later frames. | being sized after B6 and B8 |
| B14 | Faked bold with an outline: uneven rim | The fill sits up to about one texture pixel off its outline at some zooms. Older than the programme. | Needs its own look; the cause is known only in outline. | being sized after B6 and B8 |

## Being established before it gets a place

| # | Item | Open question | State |
| --- | --- | --- | --- |
| B15 | An old-format line under 1 px opens at 1 px | Not a bug, closed with Mike 12-04. Lines under 1 px work today: the number box accepts down to 0.1 and the canvas, PNG and SVG all draw it. "Old-format" means the line type the app stopped writing on 2026-11-14; lines under 1 px became possible on 2026-11-21, so no document the app saved can hold one. A second reader is still checking this; it reopens only if that reader disagrees. | closed: not a bug |
| B19 | An exported PNG may carry the shimmer's noise on the NVIDIA card | Not a bug, closed 12-04. Measured without a window on both graphics cards: 16 exports of one document are byte-identical on each. The flicker (B6) is on screen only. Noted in passing: the same document exported on the NVIDIA and on the Intel card differs slightly (up to 23 levels of 255), which is ordinary for drawing on different graphics cards. | closed: not a bug |
| B16 | Playwright's WebKit draws no stage in about 3 runs of 5 on this machine | Whether real Safari does it too. Needs one look on a Mac or iPhone. | parked: Mike has no real Safari for a while |

## The revert of the text switch (two pull requests)

R1 restores Pixi's text exactly as before the switch and keeps the see-through text gradients. It fixes B12, B13 and B18 (B18 fully once B24 lands). State: building.

R2 follows R1 and fixes the defects that come back with the old text path, one commit each:

| # | Bug | Fix size (estimate) | State |
| --- | --- | --- | --- |
| B21 | Glyph ink cut flat at a text's edge (27 of 740 test cases, only at 150% scale or zoom and above) | about 2 lines after a diagnostic | queued for R2 |
| B14 | Faked bold with an outline: fill off its outline at some zooms (already listed above) | about 5 lines | queued for R2 |
| B22 | A see-through outline is drawn darker where it crosses an underline | about 10 lines | queued for R2 |
| B23 | A text's shadow overlaps itself slightly (5 of 255) | about 15 lines | queued for R2 |
| B24 | The faked-bold outline picture is capped at 8 million pixels, so very large faked-bold outlined text goes soft | 1 line | queued for R2 |
| B25 | A dragged text is redrawn on every step of the drag | about 5 lines | queued for R2 |
| B26 | Outline with shadow looks heavier when zoomed out than in the export (15.9% against 5.4% with the switch) | 40 to 80 lines, one extra picture per text | Mike 12-04: fix it. Queued for R2, with its memory cost measured first |

## Not bugs, but misses of the programme, for Mike's direction

- **The text switch (PR 6) is being reverted, Mike's direction 12-04.** Counted: it added 444 production lines where the plan promised about 1,100 fewer, made the zoom freeze longer, softened underlines and added the size cap. No compelling reason to keep it was found. The revert is hand work; its step list is being written and is checked before anything is built. It fixes B12, B13 and B18. It brings back older defects (ink cut off at a text's edge in some cases, heavier outlines when zoomed out, and others); each gets an entry here with its fix when the step list names them.
- **The largest move in old documents is not the text switch, and it stays.** Before PR 5, adding a tag (bold, colour, underline) to centred or right-aligned text made it jump sideways, by up to 37.5 px in a script font at 48 px. PR 5 fixed that: tagged text now sits where the same text without tags does. Old documents that had such text moved by that amount. Mike 12-04: a clear bug fix; it stays, and the revert of the text switch keeps it.
- **One font parser (plan step A11) is not done.** Two remain after PR 12; the comparison that decides whether one can go is being run.
