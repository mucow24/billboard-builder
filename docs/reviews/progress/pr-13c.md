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

## Ledger

| Item | Commit | Checks | Open |
| --- | --- | --- | --- |
| Step 1: this list | `880f2185` | none run: the e2e queue was held (R2's proof capture) and this checkout has no `node_modules` yet | Checked by the coordinator against 4.5's file list: no collision. |
| D2: shortcut tables checked | (this commit) | `docs.test.ts` passes: README's Tools, Editing and Font menu tables equal `TOOL_HOTKEYS` with `README_TOOL_NAMES` and the plain lists in `src/test/keyboardShortcuts.ts`. README needed no change. | None. |
| D3 with B27: ARCHITECTURE.md as a map | (this commit) | 1,095 words outside the Interaction section (was 7,714 in all; limit 1,500 in `docs.test.ts`). Moved verbatim, line ranges of the old file: 11 to 19 to `docs/document-model.md`; 20 to 38, 42 to 81, 165 and 166 to `docs/rendering.md` (one cross-reference reworded: "see below" for SVG export now names `svg-export.md`); 39 to 41 and 82 to 84 (dedented) to `docs/svg-export.md`; 88 to 141 to `docs/document-library.md`; 158 and 162 to 164 to the Interaction section. `docs.test.ts` (11 tests), `lintGuards.test.ts` pass; eslint and tsc clean on the changed files. | Two departures from the step-1 list, both docs only: `docs/rendering.md` in place of `docs/text-rendering.md` (it also holds the stage's texture and image rules), and a fourth file, `docs/document-model.md`, to stay under 1,500 words. |
| R1: the layer allowance list empty | (this commit) | The font menu entry case of `fontModel.test.ts` moved to `inspectorModel.test.ts` (ui may import fonts); the family assertion stays in fonts. `layerDebt` is `{}`. Both test files and `lintGuards.test.ts` (its allowance test included) pass. | None. |
| R2: `GoogleFontImportDialog.tsx` under 300 | (this commit) | The catalog load and the download (progress, failure, abort) moved unchanged into `useGoogleFontCatalog` and `useGoogleFontDownload` (`src/editor/ui/useGoogleFontDownload.ts`), with the request and result types; the dialog is about 288 lines of code by a rough count, and lint passes without its `sizeDebt` entry. `GoogleFontImportDialog.test.tsx` (21 tests) passes with only its type import changed. | The `sizeDebt` line removed sits next to the line PR 13b's E9 removes: a text conflict for whichever merges second, kept by deleting both. |
| R5(a): lint bans on Pixi and persistence mocks | (this commit) | Two selectors in the test hygiene list, in string and `import()` form: `vi.mock`/`vi.doMock` of `pixi.js`, `pixi-filters` or `@pixi/react` outside `pixiMockFiles` (3 files), and of a `persistence/` module outside `persistenceMockDebt`. The persistence list is the planning session's call, recorded as a limit, not a rewrite: 6 test files, 12 `vi.mock` calls (step 1 said 13: the 13th grep hit was a `browserFontLoader` mock in a file whose name holds "persistence"). Three exemption blocks after the required-parameter blocks give those files the rest of the hygiene (and `setup.ts` the listener bans). `lintGuards.test.ts` (25) passes, with a test of both bans and a shrink-only test of both lists; `eslint --max-warnings 0 .` clean. | The three exemption blocks are new blocks of `eslint.config.js`, outside the test hygiene list the coordinator named: needed because a selector cannot see a file name. |
| R5(b): mocks typed | (this commit) | The eight package mocks written as strings (pixi.js twice, pixi-filters, opentype.js, `@uiw/react-color` three times, `@pixi/react` in `setup.ts`) are `vi.mock(import('package'))`, so their exports are checked against the package's; the hygiene list now bans the string form for every module. Each fake that is not the real type says so with `as unknown as typeof <the real export>`, which still fails on a misspelt export. The type check found one real mismatch: `pixiReactStub`'s Application takes any props, where `@pixi/react`'s takes the application's (cast in `setup.ts`, with the reason). `tsc -p .` clean, `eslint --max-warnings 0 .` clean; `lintGuards.test.ts` and the seven touched test files plus `PixiItemView.test.tsx` and `App.startup.test.tsx` (203 tests) pass. | A `vi.fn` object handed in as a service has no lint selector that tells typed from untyped: a stated limit. |
