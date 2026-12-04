# PR 13b: Machine and close

Branch `claude/plan-a-13b-machine`, cut from main at `3cab0839` (PR 13a merged). Steps E8a to E8c, E9, 4.5 and 5.1 to 5.3 of `plan-to-a-2026-12-03.md`, from the design `docs/reviews/e6-gesture-machine-types.md` (the types document). The first commit records decision 14 as confirmed (cherry-picked from `claude/plan-a-6b-d14-record`); it belongs to 5.3's close-out.

## Step list

Checked against the types document before building. Its departures are D1 to D6 below, each decided by the planning session before it is built.

### E8a: sessions and pending presses

1. `gestureTypes.ts`, `gesture.ts` and `slop.ts`, each under the required-parameter rule from the commit that creates it. State: `gesture` (idle, `pending-click`, `pending-marquee`, the nine sessions), `frame` with the group commit's frame, `drilldownSource`. Events: `begin`, `move`, `release`, `cancel`. Every effect but 4.5's three. Session fields: `pickup` on both drag kinds, `itemId` on create, `awaitsCommit` required. `slop.ts` names the six sites with today's comparators and units. Rows: the three begin rows, every cell of the release table (the `at: null` column included), lost release, the pickup rule, the pending click built at the slop exit after an undo, both release-modifier families, and purity (every row run twice).
2. The hook dispatches: `advanceSessionAtPointer`, `commitPendingItemGesture`, `commitActiveSession`, `finishSession` and the session half of `cancelLostGesture` go, with the two pending refs and three mirrored `useState`s. Render and guides as section 2 states. Adapters returned until 4.5: `session` and `marqueeInProgress`. Declared differences 1, 2 and 6.

Proof: the hook test untouched and passing; the golden table byte-identical (the harness changes only at the create call); the gate's e2e (create, selection gestures, click thresholds, groups, marquee).

### E8b: crop mode, context changes and the frame refit

1. State: `crop` (13a's `CropMode` plus `sourceItem`), `frameFittedTo`, the three `CropDrag` kinds from `cropDrag.ts`. Events: `key` (Escape), `context-changed` (rules 1 to 4), `crop-enter`, `crop-commit`. Rows: the six context-changed rows, the three ways crop mode ends (each with a crop drag running), Escape outside crop mode not consumed, and the invariant that a crop drag exists only while crop mode does.
2. The crop overlay's adapter calls `beginCropDrag` and dispatches `begin`; one layout effect dispatches `context-changed`; `useCropSession.ts` is deleted, and the hook keeps returning `cropSession` in the old shape, with `cropMode` and `cropDrag`. Wiring test: an Escape dispatched in the same task as the event that entered crop mode leaves crop mode (PR 10's C5 row).

Proof: the hook test untouched; the golden table; the gate's e2e (image crop, groups, transforms).

### E8c: press decisions

1. `press`, the stage-surface drill rule as it is (500 ms `<=`, 6 px `<=`), `drillClick`, `lastItemPress`, `item-double-press`, `renderedItemsOf`, `newItemId`; `crop-enter` deleted. Transliterated in today's order of checks (lock, generator, covered selection, shift, crop). `beginCropDrag` moves into `step`. `cyclesSelection` arrives here, after a golden row for a non-primary button shows the switch from `!button` to `button === 0` changes nothing, or the change is declared.
2. The press adapters, the no-native-event rule, `onToggleSelectNode` required (the hook test's one fixture edit, `createHookParamsBase`). Declared differences 3, 4 and 5.

Proof: the hook test with that one edit; the gate's e2e (scene-handler lag, selection gestures, click thresholds, groups, resize handles).

### 4.5: the scene reports typed presses; one event source; pan and the zoom box

The types document's section 3 and its "Outside until 4.5" list, checked off item by item. Built behaviour-neutral first (D5), then one declared commit per behaviour change. `stage/viewport/useCanvasViewport.test.tsx` is ported by E9's ledger method. **Not built until its own step list is written and checked** (call 9, a blocker): commits with rows and proof as for E8a to E8c, one line per section 3 rule and per "Outside until 4.5" bullet, the three declared behaviour commits besides the chord, what E9 hands over, and G9d's and G9e's proof as their attacks corrected them.

### E9: the hook test ported to table tests of `step`

Every title of `useCanvasInteractionSession.test.tsx` at E9's base (today 115 static, 121 at run time: two tests in the loop run over four cases), and the two of `useCanvasInteractionSession.cropEscape.test.tsx` (D3), gets one fate: a row of `interaction/gesture.test.ts`, a hook wiring test, kept until 4.5, or deleted (the rotated group preview frame test, with `groupTransforms.test.ts` extended to all eight handles). One commit per topic, each with breaks from the fixed list and both failing sets recorded; coverage of `gesture.ts` measured before and after. The 14 `handleItemDoubleClick` tests become `item-double-press` rows; the 7 `lastDrilldownSource` assertions read `drilldownSource`. The legacy `cropSession` goes once no test reads it: its reads become `state.crop` and `gesture.kind`, then the hook's `cropSession` return, `toLegacyCropSession` and `LegacyCropSession` are deleted, with `beginDrag`, `begin` and the adapters the port no longer needs. The hook test's `sizeDebt` entry goes with the file.

### 5.1: interaction close-out

`interactionSession.ts` and `interactionGeometry.ts` split into the files `INT/G10` names, none over 600 lines; the optional and defaulted parameters that exist for tests removed (hit testing's `zoom = 1`, `proportionalSides = false`, `tolerance = 0.01`); `requiredParameterDirectories` widened to `interaction/**`; `interactionGeometry.test.ts` split, so its `sizeDebt` entry goes; the golden table deleted as planned; the matrix rows that cite the old hook test updated; the two rotation snap rules recorded (decision 24).

### 5.2: documents

`ARCHITECTURE.md` as a map with a word limit, text and export decisions in `docs/`; one agent rules file (decision 5); one shared tool hotkey list, with the README's shortcut tables checked against a plain list.

### 5.3: the ratchets close

- The layer allowance list empty: `layerDebt.fonts` still holds `ui/inspector/inspectorModel.ts` ("until B6"; `fontModel.test.ts` imports `buildFontOptions` from ui), after B6 landed.
- Every TEMPORARY entry in `eslint.config.js` gone or turned into a stated limit.
- The size exemptions name only what remains, each with a reason or a split: `GoogleFontImportDialog.tsx`; `PixiCanvasScene.tsx`, whose size is to be checked against `sizeDebt`; `PixiSelectionOverlay.tsx`.
- Dead code at zero, kept there as E9 and 4.5 delete.
- `UT/T11`: the lint bans on removed mocks checked; coverage floors for the directories that have none (rendering, geometry, ui, fonts, text, io) proposed from measured numbers and taken to the planning session before they are set; the Pixi and GL files on a named list; mocks typed; one paragraph in README and CLAUDE.md on what the unit suite covers and what only the local gate does.
- The proof documents' drift: closed by PR 11b; 5.3 checks that it merged.
- `requiredParameterDirectories`: every overlay file 4.5 does not touch recorded as a deliberate limit, with its reason (D6).
- The A definition's exit criteria run as the attacks corrected them (`grep -rl`; the `as never` grep scoped with a word boundary; no test declaring `rotatePoint`), and `ARCHITECTURE.md`'s layer table checked against `eslint.config.js`, with the output in the pull request.
- Decision 17 (one double-click window) stays open, for Mike.

## The step-list check and the planning session's calls (2026-12-04)

The check of this list against the types document, the code and the plan is `pr-13b-check.md` beside this file (42 findings; where a finding has a second reader's correction, the correction is what is acted on). The planning session's calls on it, items 1 to 8, are below; the others are carried in the steps they name (4.5's list, E9, 5.1 to 5.3).

1. **Crop drags and the stage's adapters** (findings 11, 12; blocker for E8b commit 2). Today only the window's listeners advance and end a crop drag (whole-pixel coordinates); the stage's move and release never touch it. Before E8b commit 2, on today's code, two hook wiring tests: a held stage move during a crop drag changes nothing, and a stage mouseup does not end it. E8b commit 2 then states the rule: the stage's move and release adapters dispatch nothing while the gesture is a crop drag; a stage move with no button held still cancels.
2. **Escape with a popover open in crop mode** (findings 5, 16, 24). Today it is two behaviours: straight after entering crop mode, crop mode ends and the popover stays; after any document change (so after any crop drag) the popover closes and crop mode ends too, because crop's listener was added again behind the popover's. Both sequences are recorded as tests on today's code first. E8b mounts the listener once and always gives the first: declared, "Escape with a popover open in crop mode always leaves crop mode and keeps the popover", with its row; the re-registration is not rebuilt to keep the accident. The same-task Escape (heard in the task that entered crop mode) is declared the same way, its wiring test the pin. Mike is asked whether Escape should close only the popover instead; if so, it is one declared commit in 4.5, with the rule in one place.
3. **Crop entered on an item one render behind** (finding 17). crop-enter carries the item's id, and step reads the document's image, not the item the scene handed in. When the scene is one render behind (after a nudge or an undo), today's Escape writes the stale geometry back and undoes the nudge; after E8b it writes nothing. Declared in E8b (the same kind as difference 4), with its row: crop entered on an item one render behind, then Escape writes nothing.
4. **Rows by name** (findings 3, 4, 13). E8b commit 1: the crop drag's cells of the release table (at a point, and `at: null`: the current preview written, no resolve), the crop drag's lost release (back to `base`, crop mode stays), the crop release-modifier row (the release's own Ctrl and Shift, with the last move's keys different), begin row 3 (begin of a crop drag with crop null returns the same state), and the crop half of begin row 2 (begin leaves crop as it was). E8c commit 1: difference 3's pin (Alt-cycling in crop mode hits the image where the preview is), the drill rule at exactly 500 ms and 6 px, `native: false` writes no `lastItemPress`, a handle whose item is gone starts nothing, and the `drillClick` half of begin row 2. Difference 2's pin is `useCanvasInteractionSession.render.test.tsx`.
5. **crop-enter goes in E8c commit 2** (finding 14), with the `handleItemDoubleClick` adapter, not in commit 1.
6. **The dev assertion and the reentrancy test** (finding 9) land when E8c removes the last transitional write: the assertion that step always sees the state it last returned, and a wiring test whose effect callback dispatches (it fails if the queue is removed).
7. **`onToggleSelectNode` required** (finding 8): three fixture edits in E8c commit 2, not one: `createHookParamsBase` in the hook test, `useCanvasInteractionSession.cropEscape.test.tsx` and `useCanvasInteractionSession.render.test.tsx`.
8. **Size** (finding 36), decided now. `gesture.ts` keeps `step`, the state's shape and the event dispatch; each step's rules go into a file of their own beside it: the drag builders and selection frames into `gestureDrags.ts` (moved out of `gesture.ts` in E8b commit 1), crop mode and the context rules into `gestureCrop.ts` and `gestureContext.ts` (E8b), the press decisions into `gesturePress.ts` (E8c), pan and the zoom box into `gestureViewport.ts` (4.5). Each is under the required-parameter rule from its first commit and under 600 lines. The table tests are one file per topic, `gesture.<topic>.test.ts`, with their helpers in `gestureTestKit.ts`, written without defaulted parameters or optional fields (call 18); today's `gesture.test.ts` is split that way in E8b commit 1, and E9 adds one file per topic it ports. 5.1 adds the 600-line `max-lines` entry for `interaction/**` and `geometry/**`.

## Decisions on the departures (planning session, 2026-12-04)

- **D1.** Crop's Escape stays a capture-phase keydown on the document when `useCropSession.ts` goes: the hook takes its entry in `documentListenerDebt` until 4.5. A golden or wiring row pins the order, a popover open in crop mode and then Escape, if none exists.
- **D2.** The hook's entry in `windowCaptureListenerDebt` is relabelled "until 4.5"; when 4.5 lands it becomes "Stays", with its reason.
- **D3.** `useCanvasInteractionSession.cropEscape.test.tsx` stays through E8 as a wiring test and is counted in E9's ledger.
- **D4.** The create builders take the new item's id as a parameter (declared difference 6).
- **D5** (revised by call 10). 4.5 is built behaviour-neutral first: today's chorded rule (any button's release ends the gesture), through mapping a `pointermove` that releases a button to a release. Golden rows pin the chord first: a second button down mid-drag; a second button up mid-drag; the first button up while the second is held. "The drag runs until the last button is up" is Mike's choice; if he takes it, it is its own declared commit, with `contextmenu` prevented while a gesture runs. Revised: pan and the zoom box do not end on any release today; they end on `pointerup`, when the last button is up, and keep it. The mapping of a button-releasing `pointermove` to a release covers only the nine sessions, the pending presses and crop drags. Both are pinned by rows before the switch, in the table tests or a wiring test, since the golden table cannot hold them and 5.1 deletes it (call 13); the chord itself is pinned on today's code by a real-mouse e2e spec before 4.5's first commit, kept past 5.1 (finding 15).
- **D6.** The four overlay files outside the required-parameter rule (`PixiSelectionOverlay.tsx`, `PixiImageCropOverlay.tsx`, `hoverOutline.ts`, `overlayGeometry.ts`) come under it in 4.5; any file 4.5 does not touch is recorded in 5.3 as a deliberate limit, with its reason.

## Transitional writes outside dispatch

Accepted until E8b and E8c (planning session, on E8a). When E8c ends nothing outside the dispatch writes the machine state, proved by something that fails if such a write returns (the state setter kept out of reach of the hook's other code, or a test), not by a comment. Each is ticked off by the step that removes it.

- [ ] The frame refit: a React effect in the hook writes `state.frame` (E8b: context-changed rule 2).
- [ ] The drill source: the press handlers and `handleItemDoubleClick` write `state.drilldownSource` (E8c: the press moves into step).
- [ ] `ctx.cropPreview`: the crop preview stands in for crop mode, which is outside the state (E8b: crop mode moves in).

## Ledger

| Step | Commit | Checks | Open |
| --- | --- | --- | --- |
| Decision 14 record | `8278df1` | Cherry-pick of `56070dd0`, docs only. | |
| Step list | `89f8641` | Docs only. | The planning session checks it against the types document's R1 to R14. |
| E8a (1) step | `dab5ed7` | Typecheck, lint, every test under `src/editor/rendering` and `src/editor/document` (71 files, 1,466 tests), `gesture.test.ts` (22 rows, each played twice). | Declared difference 6 lands here, not in (2): the create builders take the id (D4), so the hook mints it in this commit. |
| E8a (2) the hook dispatches | `26a5ebe` | Typecheck, lint, both knip runs, every test under `src/editor/rendering` with `lintGuards` and `docs`; the hook test untouched (121 tests), the golden table unchanged. | Declared differences 1, 2 and 6. Transitional until E8b and E8c: the frame refit effect and the press handlers' drill source write the machine state directly; `ctx.cropPreview` until crop mode is in the state. By the guides rule, a session's start reports its empty guides, and a release with nothing held reports none. e2e not run here (the gate). |
| E8a: guides after every ending | this commit | `useCanvasInteractionSession.render.test.tsx` (6 tests), typecheck, lint. | Guides are empty after the stage's release, a release only the window hears, and a lost release (blur, pointercancel, a move with no button): already so, nothing to fix. The empty report at a session's start costs the guides state's owner no render of its own (it lands in the render that draws the session), but it replaces the owner's empty array with another, so a reader of that state sees a new value in that render: reported, not changed. |
| E8a: one empty guides list | this commit | Typecheck; lint; `useCanvasInteractionSession.render.test.tsx`, the hook test and `gesture.test.ts` (149 tests). | Taken on the planning session's answer: every empty report passes one array, `NO_GUIDES` (gesture.ts), and App starts and resets its guides state from it, so the owner keeps one array across a session's start and its release (the row in the render test). A shared constant rather than "the array reported last", so the identity holds from the first report too. |
| E8b (1) crop mode, context changes, the frame refit in step | this commit | Typecheck, lint, both knip runs, every test under `src/editor/rendering` and `src/editor/document` with `lintGuards` and `docs` (75 files, 1,497 tests); the hook test untouched, the golden table unchanged. | Call 4's E8b rows: `gesture.crop.test.ts` (the crop release at a point with the release's own keys, at no point, lost release and cancel, begin row 3, the crop half of begin row 2, crop mode ended three ways with a drag running, Escape in a text field and outside crop mode, crop entered one render behind) and `gesture.context.test.ts` (the context-changed rows). Call 8: `gesture.ts` split into `gestureDrags.ts`, `gestureCrop.ts`, `gestureContext.ts`; the rows into `gesture.sessions.test.ts`, `gesture.crop.test.ts` and `gesture.context.test.ts` with `src/test/gestureTable.ts`, no defaults. A group session's end refits the frame at once from the document before the commit; the committed document's refit then gives today's frame (row in `gesture.sessions.test.ts`). `CropMode` gains `sourceItem`. The hook is unchanged: crop mode reaches step only in E8b commit 2. |
| Merge PR 11b | `2fe4b4e`, `2541e85` | `8cb98840` merged clean; main `1e459193` with `-s ours`, its tree equal (`e76f1a7`). After it: `npm install`, `tsc -p .`, every test under `src/editor/rendering/interaction` with `lintGuards` and `docs` (21 files, 535 tests). | |
| Before E8b (2): today's crop behaviours recorded | this commit | `useCanvasInteractionSession.cropStage.test.tsx` (call 1: a held stage move during a crop drag changes nothing; a stage mouseup does not end it) and `src/app/cropEscapeWithPopover.test.tsx` (call 2: Escape with a popover open in crop mode, straight after entering crop mode ends crop mode and keeps the popover; after a document change the popover closes and crop mode ends too). All four pass on today's code. | E8b (2) keeps call 1's pair and turns the second Escape case into its declared difference. |
