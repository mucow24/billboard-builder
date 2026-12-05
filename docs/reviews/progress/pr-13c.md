# PR 13c: Close-out, documents and ratchets

Branch `plan-to-a-pr-13c`, cut from main at `a6459c80` (PR 272 merged). The parts of steps 5.2 and 5.3 of `plan-to-a-2026-12-03.md` (as PR 13b's ledger lists them) that touch nothing step 4.5 rewrites, built while PR 13b's 4.5 is under way. Behaviour-neutral throughout: no visible change.

## Item list (step 1; checked by the coordinator against 4.5's file list before anything is built)

### 5.2: documents

**D1. One agent rules file (decision 5).** AGENTS.md's five living rules move into CLAUDE.md under "Working rules" (the interaction-matrix bullets as one sentence and a link to the matrix's Contract Rules); AGENTS.md is deleted. The CLAUDE.md text goes to Mike word for word before it is committed.
- `AGENTS.md` (deleted), `CLAUDE.md`, `src/test/docs.test.ts` (`TOP_LEVEL_DOCS`).
- `.claude/skills/start-review/reviewer-prompt.md` line 123 names AGENTS.md: a protected path, so a stop for the coordinator.

**D2. The shortcut tables checked.** The tool hotkey list is already one table (`TOOL_HOTKEYS` in `src/editor/core/toolHotkeys.ts`, read by `ToolPalette.tsx` and `editorShortcuts.ts`); nothing to change there. Added: a plain list of README's Editing and Font menu rows, and a docs test that README's three shortcut tables equal `TOOL_HOTKEYS` and that list. The handler keeps its if-chain.
- `src/test/keyboardShortcuts.ts` (new; under `src/test`, so knip's production run does not count a test-only export), `src/test/docs.test.ts`, `README.md` (the Keyboard Shortcuts section only, where the comparison finds drift).

**D3. ARCHITECTURE.md as a map with a word limit, and B27.** The map: what each directory of `src/editor` and `src/app` owns, what each may import (from `layerTable`, not "read as an order", which is B27's false statement), data flow, store shape, the document invariants, dead code, shell rules and the refactor stop conditions. Text and export decisions move verbatim to `docs/`. The interaction bullets of today's file (shell rules on interaction state, `CanvasStage`, viewport math, the harness) are gathered verbatim under one "Interaction" heading, left for PR 13b to rewrite after 4.5, and are not counted in the word limit.
- `ARCHITECTURE.md`; `docs/text-rendering.md` (new: bold, emoji, font state, line breaking, layout, canvas text, rich text, outline); `docs/svg-export.md` (new: refusal reasons, shaper, stroke and masks, filter regions, fitted blurs, miter limit); `docs/document-library.md` (new: today's "Document library" section verbatim; the map keeps a short summary).
- `src/test/docs.test.ts`: a word limit on ARCHITECTURE.md outside the Interaction section (proposed 1,500; today 7,714 words); the directories the map names are those on disk; each directory's imports in the map equal `layerTable` (B27).
- `eslint.config.js`: only the layer table's header comment (lines 8 to 17), which makes the same "read as an order" claim.
- `README.md`: the Architecture paragraph ("the layers in order") and Project Structure (no `text/` or `actions/`; persistence called LocalStorage).
- `docs/reviews/bug-followups.md`: B27's state.

### 5.3: the ratchets close

**R1. The layer allowance list empty.** `layerDebt.fonts` excuses `fontModel.test.ts` importing `buildFontOptions` from ui. That case moves into `inspectorModel.test.ts` (ui may import fonts); `layerDebt` becomes empty.
- `src/editor/fonts/fontModel.test.ts`, `src/editor/ui/inspector/inspectorModel.test.ts`, `eslint.config.js` (`layerDebt`).

**R2. `GoogleFontImportDialog.tsx` under 300 lines.** A behaviour-neutral split (state and fetching into a hook beside it); its `sizeDebt` entry goes. The dialog's test is unchanged.
- `src/editor/ui/GoogleFontImportDialog.tsx`, one new file in `src/editor/ui` (name at build), `eslint.config.js` (`sizeDebt`, the GoogleFontImportDialog line). This line sits next to the hook-test line 13b's E9 deletes: a trivial text conflict when the second PR merges main.

**R3. TEMPORARY entries in `eslint.config.js`.** Mine are the two above (R1, R2). The other four are 13b's: the `useCropSession` and hook entries of the listener lists (4.5), the hook test's `sizeDebt` (E9), `interactionGeometry.test.ts`'s `sizeDebt` (5.1). `pixiDebt`'s one entry already says "Stays".

**R4. Dead code at zero.** Both knip runs passed on main's gate for PR 272. Rerun on this branch at the end, with the hand list of store members and actions checked for anything this PR removes. No file expected.

**R5. UT/T11.**
- (a) Lint ban on the removed Pixi mocks: `vi.mock`/`vi.doMock` of `pixi.js`, `pixi-filters` or `@pixi/react` fails outside `downsampledDropShadowFilter.test.ts`, `useFocusVeil.test.tsx` and `src/test/setup.ts` (the greps already match only those). Files: `eslint.config.js` (the test hygiene list only), `src/test/lintGuards.test.ts`.
- (b) Mocks typed: relative mocks are typed already (`vi.mock(import(...))`, step 2.6). The package mocks still written as strings (pixi.js twice, pixi-filters, opentype.js, `@uiw/react-color` three times, `@pixi/react`) are written as `vi.mock(import('pkg'))`, and the string form is banned for packages too. Files: `downsampledDropShadowFilter.test.ts`, `useFocusVeil.test.tsx`, `text/glyphOutline.test.ts`, `ui/ColorPickerControl.test.tsx`, `ui/popover/popoverContract.test.tsx`, `ui/Toolbar.test.tsx`, `src/test/setup.ts` (the `@pixi/react` mock only; 13b edits its first 25 lines), `eslint.config.js`, `src/test/lintGuards.test.ts`. A `vi.fn` object handed in as a service has no lint selector that tells typed from untyped: recorded as a stated limit (the hook mock in `CanvasStage.test.tsx` is 4.5's).
- (c) The Pixi and GL files on a named list: `coverage.exclude` in `vite.config.ts` naming each Pixi component, shader filter and GL-only file. `vite.config.ts` is an always-escalate path: stop for the coordinator, with the list.
- (d) Coverage floors for rendering, geometry, ui, fonts, text, io, color and input: measured per directory with `vitest run --coverage <dir>` (never the full `npm test`; a directory's own tests give a lower bound), proposed to the planning session, set in `vite.config.ts` only after. Stop.
- (e) One paragraph in README (Testing, Unit tests) and CLAUDE.md on what the unit suite covers and what only the local gate does. The CLAUDE.md text goes to Mike word for word.
- Doubtful, to the planning session: the ban on persistence mocks. 13 `vi.mock` calls of persistence modules remain in 6 test files (`src/app/useEditorServices.test.tsx`, `.missingFonts`, `.unreadable`, `src/app/useSetAside.test.ts`, `src/editor/actions/fontActions.test.ts`, `src/editor/actions/uploadedFontPersistence.test.ts`). Banning them means rewriting those tests on `fake-indexeddb` first, or recording them as a limit.

**R6. The exit-criteria greps that can run now,** as the attacks corrected them, output in this ledger and the PR: Konva (`git grep -il`, reviews excluded); the jsdom user-agent sniff in production files; the Pixi and persistence mock greps; `as never` in `src/editor/rendering` with a word boundary; no test declaring `rotatePoint`; `createElement('a')` only in `io/download.ts`; no `${item.id}` in `io/svg`; no `^subscribeTo\w+\(`; the deleted-files list (`poc/`, `fonts/index.ts`, AGENTS.md and the rest); no "CI already has" under `.claude`; `grep -c TEMPORARY eslint.config.js`; ARCHITECTURE.md's map against `layerTable` (the docs test of D3).

**R7. Checks only.** PR 11b merged (PR 267, `1e459193`), so the proof documents' drift is closed. Decision 17 (one double-click window) stays open, for Mike.

### Not taken (PR 13b's, after 4.5)

5.1 whole; ARCHITECTURE.md's Interaction section; the listener blocks and `requiredParameterDirectories` of `eslint.config.js` (D6's limits); anything under `src/editor/rendering/interaction`; every file of 4.5's step list, with its dead code; the size exemptions of `PixiCanvasScene.tsx` and `PixiSelectionOverlay.tsx` (neither is on `sizeDebt` today).

### Hand-over: plan items not done

- Persistence tests still mock storage in 6 files (12 `vi.mock` calls; `persistenceMockDebt` in `eslint.config.js`). The planning session's call: a recorded limit, no rewrite.
- `subscribeToFonts` runs at import in `stage/items/PixiTextContent.tsx:293` (Pixi's text metrics). The IOD exit criterion expected it to go with Pixi Text; R1 brought Pixi Text back, so it stays with it.

### Protected-path changes (for Mike)

| Path | Change | Reason |
| --- | --- | --- |
| `eslint.config.js` | The layer table's header comment (D3); `layerDebt` emptied (R1); `GoogleFontImportDialog.tsx`'s `sizeDebt` line removed (R2); the test hygiene list gains the Pixi and persistence mock bans and bans every string-form `vi.mock` (R5a, R5b), with `pixiMockFiles`, `persistenceMockDebt` and three exemption blocks after the required-parameter blocks | B27; the ratchets of step 5.3 and `UT/T11` |
| `README.md` | Architecture paragraph and Project Structure (D3); a paragraph on what the unit suite covers (R5e) | The map and B27; `UT/T11` |
| `CLAUDE.md` | A new last section, Working rules, carrying AGENTS.md's five rules (D1); a paragraph on what each suite covers, at the end of "Why e2e does not run in GitHub CI" (R5e). Both texts approved by Mike, word for word | Decision 5; `UT/T11` |
| `.claude/skills/start-review/reviewer-prompt.md` | Line 123 no longer names AGENTS.md, which is deleted (D1); approved by Mike | Decision 5 |
| `vite.config.ts` | Four rendering files named one by one in `coverage.exclude`, each with its reason (R5c); coverage floors for color, input, geometry, fonts, text, io, ui and rendering (R5d). Both as the planning session agreed | `UT/T11` |

### R5(c) and R5(d): measured, agreed by the planning session, set in `vite.config.ts`

Measured on the full unit run, the run that enforces the floors: `npx vitest run --coverage --coverage.reporter=json-summary --coverage.reporter=text-summary` at `3ddacff0` (with the four files below excluded), 260 test files passed, each directory totalled from `coverage/coverage-summary.json` and rounded down to a whole percent.

| Directory | Statements | Branches | Functions | Lines |
| --- | --- | --- | --- | --- |
| `color` | 100 | 97 | 100 | 100 |
| `input` | 99 | 94 | 100 | 99 |
| `geometry` | 99 | 97 | 100 | 99 |
| `fonts` | 98 | 95 | 100 | 98 |
| `text` | 96 | 96 | 98 | 96 |
| `io` | 98 | 93 | 100 | 98 |
| `ui` | 97 | 91 | 97 | 97 |
| `rendering`, with the four files below excluded | 85 | 90 | 88 | 85 |

These replace the first floors (`152454d1`), which were measured per directory with its own tests only (`vitest run src/editor/<dir> --coverage --coverage.include='src/editor/<dir>/**'`) on the assumption that the full run could only measure higher. It was wrong: the full run also counts branches of a directory's files that other tests load and nothing tests, so `input`'s branches measured 94.66% there against 96.66% alone, and the gate failed on that floor. The first floors were: color 99/94/100/99, input 90/96/90/90, geometry 92/94/91/92, fonts 98/95/98/98, text 94/94/95/94, io 97/92/100/97, ui 97/91/96/97, rendering 84/89/87/84 (statements, branches, functions, lines).

The named list for `coverage.exclude` (paths, no globs), each needing the GPU for its body:
- `src/editor/rendering/stage/filters/focusVeilFilter.ts`: a shader filter (25% from its own tests).
- `src/editor/rendering/stage/straightAlphaExtract.ts`: reads pixels back from the WebGL renderer; its unpremultiply step is tested (37%).
- `src/editor/rendering/stage/testHarness/rendererStats.ts`: the renderer's texture statistics, for e2e and the proof kit only (12%).
- `src/editor/rendering/stage/testHarness/exportCapture.ts`: the proof kit's capture through the renderer, e2e only (21%).

Left off, being 4.5's: `PixiImageCropOverlay.tsx` (5%), `PixiSelectionOverlay.tsx` (26%), `canvasTestApi.ts` (27%), `normalizePixiEvent.ts`, `stageHandlers.ts`. The other shader filters and Pixi components are covered by their own tests (`clampingBlurFilter.ts` 98%, `downsampledDropShadowFilter.ts` and the item components 97 to 100%), so they need no exclusion.

## PR description draft

## Problem

The plan to A's close-out (steps 5.2 and 5.3) still had its documents and ratchets open: two files of agent rules, an ARCHITECTURE.md of 7,714 words that described the layers as an order the lint table does not enforce (B27), README shortcut tables nothing checked, a layer allowance, a size exemption, Pixi and persistence mocks no rule banned, mocks the type check could not see, and no coverage floor for eight directories.

## What changed

The items, commits and checks are in `docs/reviews/progress/pr-13c.md`. Behaviour-neutral: nothing the user sees changes.

## Protected paths

| Path | Change | Reason |
| --- | --- | --- |
| `eslint.config.js` | The layer table's header comment no longer calls it an order; `layerDebt` empty; `GoogleFontImportDialog.tsx`'s size exemption gone; the test hygiene list bans Pixi mocks outside `pixiMockFiles`, persistence mocks outside `persistenceMockDebt` (a recorded limit: 6 files, 12 mocks), and every `vi.mock` written as a string; three blocks give the listed files the rest of the hygiene | B27; step 5.3; `UT/T11` |
| `README.md` | The Architecture paragraph and Project Structure follow the new map; Testing says what the unit suite covers | D3; `UT/T11` |
| `vite.config.ts` | Four GPU-only rendering files excluded from coverage by name, each with its reason; floors for eight more directories, measured on the full unit run on 2026-12-04 and rounded down (a first set, measured per directory, failed the gate and was replaced) | `UT/T11` |
| `CLAUDE.md` | Working rules from AGENTS.md (decision 5); what each suite covers | Decision 5; `UT/T11` |
| `.claude/skills/start-review/reviewer-prompt.md` | Line 123 no longer names AGENTS.md | Decision 5 |

The three texts, exactly as merged (approved by Mike, 2026-12-04):

1. `CLAUDE.md`, a new last section:

```
## Working rules

- Prefer test-first: start with or extend a test before changing behaviour, where the workflow allows.
- A change to what the user sees or does in the browser gets a browser test that starts where the user starts: the canvas, Layers, real keyboard input. `docs/canvas-interaction-matrix.md` is the contract ("Contract Rules"): hook tests, mocked wiring and prepared state support a browser test but never replace it, and an interaction change updates the matrix and ends with what it proved and what it left unproven, by matrix ID.
- Stage new files in the change that creates them.
- Keep to the layer table (`layerTable` in `eslint.config.js`, mapped in `ARCHITECTURE.md`). `src/editor/document` owns the document's invariants and imports only `color` and `generators`.
- Keep a canvas gesture's state, resolution and commit math in pure functions under `src/editor/rendering/interaction`, not in React hooks or stage components.
```

2. `CLAUDE.md`, the last paragraph of "Why e2e does not run in GitHub CI":

```
What each suite covers: the unit suite (`npm test`, which CI runs) draws no pixels. It runs with a fake 2D canvas context and a stub of `@pixi/react`'s Application, so it checks what is data: the document model, the reducer and stores, storage on fake-indexeddb, text layout, SVG export's output, and what the stage draws as data. Pixels (the Pixi stage, PNG export, the shader filters) and real mouse and keyboard gestures are checked only by e2e, in the local gate.
```

3. `.claude/skills/start-review/reviewer-prompt.md`, lines 122 and 123. Before:

```
**Documentation** (blocking). Are comments, `ARCHITECTURE.md`, `CLAUDE.md`,
`AGENTS.md`, `docs/` and the README still true after this change?
```

After (the name removed; renaming it to CLAUDE.md would name CLAUDE.md twice):

```
**Documentation** (blocking). Are comments, `ARCHITECTURE.md`, `CLAUDE.md`,
`docs/` and the README still true after this change?
```

## Ledger

| Item | Commit | Checks | Open |
| --- | --- | --- | --- |
| Step 1: this list | `880f2185` | none run: the e2e queue was held (R2's proof capture) and this checkout has no `node_modules` yet | Checked by the coordinator against 4.5's file list: no collision. |
| D2: shortcut tables checked | `518e0d12` | `docs.test.ts` passes: README's Tools, Editing and Font menu tables equal `TOOL_HOTKEYS` with `README_TOOL_NAMES` and the plain lists in `src/test/keyboardShortcuts.ts`. README needed no change. | None. |
| D3 with B27: ARCHITECTURE.md as a map | `0a72b732` | 1,095 words outside the Interaction section (was 7,714 in all; limit 1,500 in `docs.test.ts`). Moved verbatim, line ranges of the old file: 11 to 19 to `docs/document-model.md`; 20 to 38, 42 to 81, 165 and 166 to `docs/rendering.md` (one cross-reference reworded: "see below" for SVG export now names `svg-export.md`); 39 to 41 and 82 to 84 (dedented) to `docs/svg-export.md`; 88 to 141 to `docs/document-library.md`; 158 and 162 to 164 to the Interaction section. `docs.test.ts` (11 tests), `lintGuards.test.ts` pass; eslint and tsc clean on the changed files. | Two departures from the step-1 list, both docs only: `docs/rendering.md` in place of `docs/text-rendering.md` (it also holds the stage's texture and image rules), and a fourth file, `docs/document-model.md`, to stay under 1,500 words. |
| R1: the layer allowance list empty | `09df4046` | The font menu entry case of `fontModel.test.ts` moved to `inspectorModel.test.ts` (ui may import fonts); the family assertion stays in fonts. `layerDebt` is `{}`. Both test files and `lintGuards.test.ts` (its allowance test included) pass. | None. |
| R2: `GoogleFontImportDialog.tsx` under 300 | `7691d767` | The catalog load and the download (progress, failure, abort) moved unchanged into `useGoogleFontCatalog` and `useGoogleFontDownload` (`src/editor/ui/useGoogleFontDownload.ts`), with the request and result types; the dialog is about 288 lines of code by a rough count, and lint passes without its `sizeDebt` entry. `GoogleFontImportDialog.test.tsx` (21 tests) passes with only its type import changed. | The `sizeDebt` line removed sits next to the line PR 13b's E9 removes: a text conflict for whichever merges second, kept by deleting both. |
| R5(a): lint bans on Pixi and persistence mocks | `b66f9163` | Two selectors in the test hygiene list, in string and `import()` form: `vi.mock`/`vi.doMock` of `pixi.js`, `pixi-filters` or `@pixi/react` outside `pixiMockFiles` (3 files), and of a `persistence/` module outside `persistenceMockDebt`. The persistence list is the planning session's call, recorded as a limit, not a rewrite: 6 test files, 12 `vi.mock` calls (step 1 said 13: the 13th grep hit was a `browserFontLoader` mock in a file whose name holds "persistence"). A test inside `src/editor/persistence` that mocks a sibling module (`./x`) is not caught; no test does that today. Three exemption blocks after the required-parameter blocks give those files the rest of the hygiene (and `setup.ts` the listener bans). `lintGuards.test.ts` (25) passes, with a test of both bans and a shrink-only test of both lists; `eslint --max-warnings 0 .` clean. | The three exemption blocks are new blocks of `eslint.config.js`, outside the test hygiene list the coordinator named: needed because a selector cannot see a file name. |
| R5(b): mocks typed | `2b3ad1d2` | The eight package mocks written as strings (pixi.js twice, pixi-filters, opentype.js, `@uiw/react-color` three times, `@pixi/react` in `setup.ts`) are `vi.mock(import('package'))`, so each fake is checked against the type of the real export it replaces, though a factory that spreads `importOriginal()` (`setup.ts`, `ColorPickerControl.test.tsx`, `Toolbar.test.tsx`, `popoverContract.test.tsx`) still lets an extra, misspelt key through; the hygiene list now bans the string form for every module. Each fake that is not the real type says so with `as unknown as typeof <the real export>`. The type check found one real mismatch: `pixiReactStub`'s Application takes any props, where `@pixi/react`'s takes the application's (cast in `setup.ts`, with the reason). `tsc -p .` clean, `eslint --max-warnings 0 .` clean; `lintGuards.test.ts` and the seven touched test files plus `PixiItemView.test.tsx` and `App.startup.test.tsx` (203 tests) pass. | A `vi.fn` object handed in as a service has no lint selector that tells typed from untyped: a stated limit. |
| R4: dead code at zero | `2b3ad1d2` (checked, no change) | `npx knip` and `npx knip --production` both exit 0 with no findings. No store member or editor action was removed, so the hand list is unchanged. | None. |
| R6: exit-criteria greps | `3bfd5cb5` | Output at `2b3ad1d2`, below. | Two did not pass: `as never`, fixed below; `subscribeToFonts` at import, in the hand-over above. |
| R5(e), README part | `3bfd5cb5` | One paragraph under Testing, Unit tests: what the unit suite checks as data, and that pixels and real gestures are checked only by e2e in the local gate. `docs.test.ts` passes. | The CLAUDE.md paragraph waits for Mike. |
| R6, `as never` fixed | `a60121bb` | `imagePlaceholder.test.ts` records over a real Pixi `Graphics` (`createRecorder(new Graphics())`, as `graphicsRecorder.test.ts` does), so the target is a `Graphics` and the four casts go; the recorded calls are the same. Its 4 tests pass; eslint and `tsc -p .` clean. The grep now finds nothing in `src/editor/rendering`. | None. |
| Merge of main | `925c737b` | `origin/main` at `cbdeec03` (PR 273, the B30 diagnostic), a normal merge. `CLAUDE.md` and `bug-followups.md` merged by Git without a conflict, both sides kept (B27's state beside B30, B33 and B34). | None. |
| R5(c) and R5(d): `vite.config.ts` | `152454d1` | The four files above in `coverage.exclude`, each with its reason; floors for eight directories at the measured figures rounded down. Proof, after a queue check before each run: `vitest run src/editor/<dir> --coverage --coverage.include='src/editor/<dir>/**'` passes its floors for each of the eight (color 99.31/94.44/100/99.31, input 90.82/96.66/90.47/90.82, geometry 92.37/94.64/91.11/92.37, fonts 98.69/95.77/98.79/98.69, text 94.58/94.43/95.83/94.58, io 97.11/92.97/100/97.11, ui 97.04/91.34/96.71/97.04, rendering 84.95/89.47/87.76/84.95, as statements, branches, functions, lines). The floors are checked in such a run: with `color` included and its tests not run, the run fails on all four of color's floors. | None. |
| D1: one agent rules file | `d31505a1` | AGENTS.md deleted; CLAUDE.md gains "Working rules" (its five rules) and the R5(e) paragraph; line 123 of `reviewer-prompt.md` drops the name; `TOP_LEVEL_DOCS` in `docs.test.ts` drops AGENTS.md. The three texts diffed against the approved drafts above, with Mike's one later change (", by matrix ID" at the end of the second rule): identical. Outside `docs/reviews` (dated records), nothing names AGENTS.md. | None. |
| R5(d) again: floors from the full run | `def53082` | The gate failed at its unit step on one floor: `input` branches 94.66% against 96% (all 260 test files passed). The per-directory measurement was wrong for the reason given under "R5(c) and R5(d)" above, and is replaced. One full unit run with coverage at `3ddacff0`, after a queue check with no holder and no one waiting, reporters added on the command line only; each directory totalled from `coverage/coverage-summary.json` and rounded down. Every new floor is at or below what that run measured, so that run passes them. | None. |

### R6 output, at `2b3ad1d2`

1. Konva, `git grep -il konva -- . ':!docs/reviews'`: `src/test/docs.test.ts` only (the test that bans the word).
2. A jsdom sniff in production code (files outside tests that read `userAgent` and name jsdom): none.
3. `vi.mock` of `pixi.js`: `downsampledDropShadowFilter.test.ts`, `useFocusVeil.test.tsx`; of `@pixi/react`: `src/test/setup.ts`; of persistence modules: 6 files, all in `persistenceMockDebt`.
4. `as never` with a word boundary in `src/editor/rendering`: 4 lines, all in `stage/items/imagePlaceholder.test.ts` (9, 20, 43, 51). Did not pass; fixed in the next commit (the row "R6, `as never` fixed").
5. A test declaring `rotatePoint`: none.
6. `createElement('a')` outside tests: one line, `src/editor/io/download.ts:6`.
7. `${item.id}` in `src/editor/io/svg`: none.
8. `^subscribeTo\w+\(` in src: `stage/items/PixiTextContent.tsx:293`. Does not pass (Pixi Text is back since R1).
9. Files that should be gone (`poc/`, `fonts/index.ts`, `fonts/fontRegistrations.ts`, `io/svg/documentFontBytes.ts`, `io/svg/fontOutlineProvider.ts`, `io/svg/downloadSvg.ts`, `scripts/check-e2e-hook-usage.mjs`, `src/App.test.tsx`, AGENTS.md): all gone but AGENTS.md, which D1 then deleted (the row "D1: one agent rules file").
10. "CI already has" under `.claude`: none.
11. `grep -c TEMPORARY eslint.config.js`: 4, all PR 13b's (the two listener entries, 4.5; the hook test's `sizeDebt`, E9; `interactionGeometry.test.ts`'s `sizeDebt`, 5.1).
12. `registerAvailableFont` in src: none.
13. `.skip` or `.todo` on a test in src: none.
14. ARCHITECTURE.md's map against `layerTable`: the D3 test in `docs.test.ts` passes.
