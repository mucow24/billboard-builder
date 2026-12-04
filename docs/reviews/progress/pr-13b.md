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
2. The press adapters, the no-native-event rule, `onToggleSelectNode` required. That takes five fixture edits, each the same one line: `createHookParamsBase` in the hook test, `useCanvasInteractionSession.cropEscape.test.tsx`, `useCanvasInteractionSession.render.test.tsx` (call 7), and two tests E8b added after call 7, `useCanvasInteractionSession.cropStage.test.tsx` and `src/app/cropEscapeWithPopover.test.tsx` (planning session, 2026-12-04). Declared differences 3, 4 and 5. Under difference 4, each with its row (planning session, 2026-12-04): (4a) a body press on an item the document no longer has records the press and may Alt-cycle, but selects and drags nothing; (4b) `item-double-press` reads hidden and locked from the document's item. Both replace acting on a stale scene object, the bug difference 4 exists for. Accepted as test-only: a stage press with no sample (no viewport pointer and no canvas element) dispatches nothing. Every app press comes through `normalizePixiEvent`, which always gives a viewport pointer. `press.serial` waits for 4.5.

Proof: the hook test with only its fixture edit; the gate's e2e (scene-handler lag, selection gestures, click thresholds, groups, resize handles).

### Escape in crop mode closes an open menu first (decided by Mike, 2026-12-04)

One declared behaviour commit, built straight after E8c commit 2 (ledger). Escape is already crop mode's `key` event in `step` there, so this commit does not wait for 4.5. Mike: "Yes, menu first". In crop mode with a menu, popover or dialog open, Escape closes only that, and crop mode stays; a second Escape leaves crop mode.

- It replaces E8b's declared difference "Escape with a popover open in crop mode always ends crop mode and keeps the popover", whose pin (`src/app/cropEscapeWithPopover.test.tsx`) flips again.
- The rule lives in one place: while anything is on the Escape stack, crop mode does not handle Escape. It does not depend on the order the listeners were added in. Mechanism, settled before building (planning session's option (b), with (a) as well):
   - The question it answers is "was anything on the Escape stack when this keydown started", not "is anything on it now". If the popover's listener ran first, closed the popover and cleared a flag in the same event, crop's listener would then read false and end crop mode too. That is today's second accident.
   - `src/editor/input/escapeStackOpen.ts` holds one module-level flag. It has one writer, `ui/popover/useEscapeStack.ts`, which sets it from the stack's layout effects as entries are added and removed. So it changes only after the event that closes a popover: closing takes a React render, and the entry leaves in that render's effect cleanup. It has one reader, the interaction hook's Escape listener. It is reset in `src/test/setup.ts`, and a comment names the writer and the reader. Both layers may import `input` (eslint.config.js `layerTable`).
   - The listener also reads the event itself: an Escape that is already `defaultPrevented` has been handled. The stack's handler calls `preventDefault` on every Escape it takes.
   - So the `key` event gains `heldElsewhere: boolean` (`event.defaultPrevented || escapeStackOpen()`), and `step` declines Escape when it is true: not consumed, nothing written, crop mode stays. That is the rule's one place.
   - Either listener order gives the same result. If crop's listener runs first, the stack is non-empty, so it declines and the popover then closes. If the popover's runs first, the event is prevented (and the flag has not yet changed), so crop declines.
   - The three order tests run against the real popover stack (`useEscapeStack`), as `src/app/cropEscapeWithPopover.test.tsx` does, so both listener orders really happen. The three cases: a popover opened before crop mode is entered, after it, and after a document change. Crop's listener is added once, when the hook mounts, so the order of the two listeners depends on when the stack's listener was added. In one case the popover is opened before the hook mounts, so the stack's listener runs first. In the others it is opened later, so crop's runs first. Each test asserts which order it exercised.
- Tests: a popover opened before crop mode was entered, after it, and after a document change. Each time, the first Escape closes the popover and crop mode stays, and the second Escape ends crop mode. Also, Escape with nothing open still ends crop mode in the same task. A `step` row: Escape declined while the stack has an entry. One e2e row in `e2e/editor.image-crop.spec.ts` with the Export menu open.
- PR description: under "Decided by Mike, 2026-12-04", with today's two accidental behaviours. Straight after entering crop mode, Escape ended crop mode and left the popover open. After a document change, one Escape closed the popover and ended crop mode too.

### B1: snapping off with Cmd on macOS (decided by Mike, 2026-12-04)

One declared behaviour commit, beside the Escape one, built before E9 ports the topics it touches. Today Ctrl held during a gesture turns snapping off on Windows and Linux; on a Mac Cmd does nothing. Mike: "not intentional at all. MacOS should feel similar to Windows/Linux".

- The rule is in one place, `snapOff` in `interaction/modifiers.ts`: Ctrl, or Cmd on macOS. `Modifiers` gains `command`, Cmd on macOS and always false elsewhere, where Meta is the system's key (Windows, Super). This is the "one field and one line in `snapOff`" of the types document's question 6.
- The platform is read at the listener, never in `step`. `input/platform.ts` (`isMacPlatform`, `navigator.platform` read on each call) is called by the hook's adapters, which hand it to `modifiersOf(event, mac)` as a required parameter; `step` sees only `command`.
- How it is tested on this Windows machine: the platform is injected. `modifiers.test.ts` calls `modifiersOf` with each platform; a row of `gesture.sessions.test.ts` gives a Cmd move the same commit as a Ctrl move; a wiring test of `useCanvasInteractionSession.dispatch.test.tsx` replaces `navigator.platform` (`MacIntel`, then `Win32`) and reads the session's stored keys after a move with Meta held. No macOS browser runs here, so nothing measures a real Mac.
- Ctrl on a Mac: the browser makes a press with Ctrl held a secondary click (the context menu opens, and no drag starts), so Ctrl cannot start a snap-free drag there; Cmd is the key. Ctrl pressed once the drag runs still turns snapping off, as on every platform, and is kept.
- Docs: README's snapping sentence and matrix row ST-13 name Cmd on macOS.

### 4.5: the scene reports typed presses; one event source; pan and the zoom box

**B9: a gesture ends only when its own button comes up (declared behaviour commit; NOT approved to build: it goes to Mike first).** Today, from the code (not measured in a browser): a second button's release during a drag fires a `pointermove` and a compatibility `mouseup`; the hook's capture-phase window `mouseup` takes any button and dispatches `release`, so it ends the nine sessions (committing), a pending press (its click, or its drag) and a crop drag (written, crop mode stays). Pan and the zoom box end only on `pointerup`, when the last button is up. Nothing in `src` prevents `contextmenu`. The rule, if Mike takes it:
- A gesture belongs to the button that started it, and ends only when that button is released. Any other button going down or up during it is a move. This covers the nine sessions, pending presses, crop drags, pan and the zoom box.
- The one change for pan: a middle-button pan with left also held ends when the middle button comes up (today: when both are up).
- The browser's context menu is suppressed on the canvas from a right press during a gesture until that right button is up. A right press with no gesture running is unchanged: the browser's menu opens as today.
- Proof: rows per family; the real-mouse e2e with two buttons. Today's macOS and Linux behaviour (the menu at `mousedown`, mid-drag) cannot be measured on this Windows machine; the rule is tested instead with a dispatched `contextmenu` during a drag, which is `defaultPrevented`, and the same event with no gesture, which is not.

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

- [x] The frame refit: a React effect in the hook writes `state.frame` (E8b: context-changed rule 2). Gone in E8b commit 2.
- [x] The drill source: the press handlers and `handleItemDoubleClick` write `state.drilldownSource` (E8c: the press moves into step). Gone in E8c commit 2. Nothing outside dispatch writes the state now. The state, its setter and the last returned state live in `useGestureMachine`, which hands the hook only `{ state, read, dispatch }`. `useCanvasInteractionSession.dispatch.test.tsx` fails if any of the three is named outside it, or if the module exports anything but the hook, or if the hook returns a key that starts with `set` or `write`. In development, `dispatch` throws if `step` is handed any state but the one it last returned.
- [x] `ctx.cropPreview`: the crop preview stands in for crop mode, which is outside the state (E8b: crop mode moves in). Gone in E8b commit 2.

## E9: the fate of every hook test title

Restated before porting (call 15) from the run-time titles at E9's base, `28323681`: `useCanvasInteractionSession.test.tsx` runs 121 tests (115 static `it(`; the two `it(` of the covered-selection loop run over four cases), `useCanvasInteractionSession.cropEscape.test.tsx` 2 (D3) and `src/app/cropEscapeWithPopover.test.tsx` 5. Each title has one fate from the types document's section 6.

| Fate | Titles |
| --- | --- |
| A row of a `gesture.<topic>.test.ts` (call 8) | 103 |
| A hook wiring test | 9 of the hook test, and the 7 of the two kept wiring files |
| Kept until 4.5: the four inside-stage move-source tests | 4 |
| Kept until 4.5's StageView: derived values (section 6's fifth fate; finding 6) | 4 |
| Deleted | 1 |

How the fates are carried (findings 6, 18 and 33):

- Every title leaves `useCanvasInteractionSession.test.tsx`, so the file is deleted in the commit that moves its last tests out; its `sizeDebt` entry and the eight matrix rows that cite it (`docs/canvas-interaction-matrix.md` CS-08, CS-27, CS-28, CT-11, GD-17, ST-23, ST-26, ST-30) change in that same commit.
- The hook tests that stay go to files named for what they test, each under 1,200 lines: the move and release sources (PR 3's three window `pointerup` titles, blur and `pointercancel`, the listeners added once, and the four kept until 4.5) to `useCanvasInteractionSession.sources.test.tsx`; the derived values to `useCanvasInteractionSession.derived.test.tsx`; the marquee's first move without a frame to the render test; Escape's `consumed` and `inEditableField` to the crop Escape test. They are moved off `beginDrag` (onto a press on a selected item, which starts the same plain drag) and off `cropSession` (onto `cropMode` and `cropDrag`) in the commit that moves them, before `beginDrag`, `begin` and `cropSession` go.
- A row reads what the hook derives from the state through the same pure functions: the selection frame and group bounds through `selectionFramesOf`, the drawn items through `renderedItemsOf`. The `selectionLocked` and `selectionHasGenerator` reads of rows' old tests (H78, H107, H110, H115, H116, H117) go to the derived file beside H121.
- The guides reads that section 6 names as wiring (old lines 226, 1108, 1326, 1345, 2633, 2947) are the render test's: an emptied or still-empty list reaches `onGuidesChange` at once, a non-empty one once per frame. The titles that hold them become rows, which read `guides` from the state.
- Section 6's wiring list without a title of its own gets new wiring tests: events reach `step` once, effects call the callbacks, one `onSelectNodes` per selection change across marquee moves, a press after a selection change sees it, and context-changed from the layout effect (a rerender with unchanged inputs dispatches nothing).
- `handleItemDoubleClick` is called in 14 tests (16 calls). 10 become `item-double-press` rows (H59, H61, H62, H63, H66, H67, H69, H90, H98, H103). The other 4 are a wiring test or kept until 4.5 by section 6 (H64, H65, H68, H104): they enter crop mode through the adapter, which stays until 4.5. The 7 `lastDrilldownSource` assertions (H52, H53, H55, H58, H59, H60) read `drilldownSource`.
- `play` applies `select`, `select-exactly` and `toggle-select` to the context's selection after each event and records the state of the `context-changed` it then dispatches (section 6).

| # | Title at run time | Fate | Note |
| --- | --- | --- | --- |
| H1 | starts a create session from a blank-canvas mouse down | row, `gesture.create.test.ts` |  |
| H2 | starts a create session from checkerboard surface clicks | row, `gesture.create.test.ts` |  |
| H3 | commits a created item and returns to arrow mode on mouse up | row, `gesture.create.test.ts` |  |
| H4 | clears selection when the select tool clicks blank canvas | row, `gesture.marquee.test.ts` | Its empty-guides read (old line 226): the render wiring test. |
| H5 | commits drag geometry from the final pointer position | row, `gesture.transforms.test.ts` |  |
| H6 | commits an active drag on window mouseup even when the release stays inside the stage | row, `gesture.transforms.test.ts` | Section 6's release row. |
| H7 | adds its window listeners once for a gesture, not again on each render of it | wiring, `useCanvasInteractionSession.sources.test.tsx` | Moved off `beginDrag` onto a press. |
| H8 | commits resize geometry using the solver output | row, `gesture.transforms.test.ts` |  |
| H9 | commits rotate geometry using the resolved preview box | row, `gesture.transforms.test.ts` |  |
| H10 | starts no handle gesture on an item that is no longer in the document | row, `gesture.transforms.test.ts` |  |
| H11 | starts a resize from the item as the document has it, not as the handle handed it in | row, `gesture.transforms.test.ts` |  |
| H12 | preserves the rotated group selection frame after commit | row, `gesture.group.test.ts` |  |
| H13 | turns the selection frame back upright when the group rotation is undone, and forward on redo | row, `gesture.group.test.ts` |  |
| H14 | starts a second group rotation from the committed rotated frame | row, `gesture.group.test.ts` |  |
| H15 | gives a different multi-selection an upright frame after a rotated one | row, `gesture.group.test.ts` |  |
| H16 | keeps the rotated frame when the same items are selected again in another order | row, `gesture.group.test.ts` |  |
| H17 | resizes a rotated group using the rotated frame axes | row, `gesture.group.test.ts` |  |
| H18 | keeps rotated group preview frames aligned across all resize handles | deleted | Ends in `toBeTruthy`; `groupTransforms.test.ts` ('keeps rotated group resize previews tight across handle and angle matrices') already runs all eight handles at three angles. |
| H19 | preserves the logical rotated group frame after a resize commit | row, `gesture.group.test.ts` |  |
| H20 | commits only the dragged line endpoint | row, `gesture.transforms.test.ts` |  |
| H21 | selects a tapped point of a bent line, and splits a line only when its "+" is dragged | row, `gesture.transforms.test.ts` |  |
| H22 | updates preview geometry and guides during drag mousemove | row, `gesture.transforms.test.ts` | Guides read from the state; their report once per frame: the render wiring test. |
| H23 | ignores window mousemove while the pointer remains inside the stage bounds for stage-owned drags | kept until 4.5, `useCanvasInteractionSession.sources.test.tsx` | Moved off `beginDrag` onto a press. |
| H24 | cancels a create session when the active tool changes back to select | row, `gesture.create.test.ts` | Its empty-guides read (old line 1108): the render wiring test. |
| H25 | selects exactly the marquee hits when shift is held (no toggle, CS-10) | row, `gesture.marquee.test.ts` | Keeps CS-10 in its title. |
| H26 | live marquee selection > selects and deselects items while the marquee is still being dragged | row, `gesture.marquee.test.ts` | The effects applied by `play`; one `onSelectNodes` per selection change: a new wiring test. |
| H27 | live marquee selection > leaves the box selected on release after the selection was cleared mid-drag | row, `gesture.marquee.test.ts` |  |
| H28 | live marquee selection > holds the marquee state from the press through its first move, without waiting for a frame | wiring, `useCanvasInteractionSession.render.test.tsx` | Section 6: the marquee holds through its first move without a frame. |
| H29 | live marquee selection > applies the release point when the last move was missed | row, `gesture.marquee.test.ts` |  |
| H30 | live marquee selection > keeps selecting a touched group as a whole after selecting it live | row, `gesture.marquee.test.ts` |  |
| H31 | clears a pending marquee without committing when the pointer never moves | row, `gesture.marquee.test.ts` | Its empty-guides read (old line 1326): the render wiring test. |
| H32 | clears a pending marquee on stage mouseup when the release stays inside the stage | row, `gesture.marquee.test.ts` | Section 6's release row. Its empty-guides read (old line 1345): the render wiring test. |
| H33 | locks drag motion to a dominant axis while shift is held | row, `gesture.transforms.test.ts` |  |
| H34 | click-versus-drag thresholds are in screen pixels > at 800% a 16-screen-pixel drag of an unselected item moves it | row, `gesture.clicks.test.ts` |  |
| H35 | click-versus-drag thresholds are in screen pixels > at 10% a Shift-click with a pixel of jitter on a selected item toggles it and moves nothing | row, `gesture.clicks.test.ts` |  |
| H36 | click-versus-drag thresholds are in screen pixels > at 800% Shift locks a drag to its axis once it has gone 6 screen pixels | row, `gesture.clicks.test.ts` |  |
| H37 | applies each move of an overlay-owned drag once, from the stage, while it stays inside the stage | kept until 4.5, `useCanvasInteractionSession.sources.test.tsx` | Moved off `beginDrag` onto a press. |
| H38 | advances overlay-owned resize sessions from stage moves, not window moves, inside the stage | kept until 4.5, `useCanvasInteractionSession.sources.test.tsx` |  |
| H39 | disables snapping while ctrl-dragging | row, `gesture.transforms.test.ts` |  |
| H40 | toggles selection instead of dragging when shift-clicking an item | row, `gesture.clicks.test.ts` |  |
| H41 | starts dragging instead of toggling when shift is held on an already-selected item | row, `gesture.clicks.test.ts` |  |
| H42 | toggles selection on mouseup when shift-clicking an already-selected item without dragging | row, `gesture.clicks.test.ts` |  |
| H43 | starts a group drag when clicking an already-selected item in a multi-selection | row, `gesture.clicks.test.ts` |  |
| H44 | selects a group without committing movement when clicking grouped content that is not already selected | row, `gesture.clicks.test.ts` |  |
| H45 | starts a pickup drag for an unselected leaf item after the pointer moves | row, `gesture.clicks.test.ts` |  |
| H46 | starts a pickup drag for an unselected group after the pointer moves | row, `gesture.clicks.test.ts` |  |
| H47 | commits a pickup drag for an unselected leaf item on mouseup when move events were missed | row, `gesture.clicks.test.ts` |  |
| H48 | commits a pickup drag for an unselected group on mouseup when move events were missed | row, `gesture.clicks.test.ts` |  |
| H49 | uses the outermost group as the selectable target before drill-in for nested groups | kept until 4.5 (derived value), `useCanvasInteractionSession.derived.test.tsx` |  |
| H50 | makes sibling leaves directly selectable when editing a child inside a group | kept until 4.5 (derived value), `useCanvasInteractionSession.derived.test.tsx` |  |
| H51 | computes rendered bounds for multi-group selections and drilled-in child editing | kept until 4.5 (derived value), `useCanvasInteractionSession.derived.test.tsx` |  |
| H52 | does not drill into the next descendant on single click when a group is selected | row, `gesture.drill.test.ts` |  |
| H53 | treats stage-surface descendant single-click as a no-op when a group is selected | row, `gesture.drill.test.ts` |  |
| H54 | blank press inside a grouped straight line's box, off its stroke > clears the selection and starts a marquee | row, `gesture.drill.test.ts` |  |
| H55 | blank press inside a grouped straight line's box, off its stroke > still drills into the line on a double-click there | row, `gesture.drill.test.ts` |  |
| H56 | blank press inside a grouped straight line's box, off its stroke > keeps the group selected for a press on the line's stroke | row, `gesture.drill.test.ts` |  |
| H57 | blank press inside a grouped straight line's box, off its stroke > measures the stroke's corridor in screen pixels (#108) | row, `gesture.drill.test.ts` |  |
| H58 | treats selected-group descendant drag as group movement instead of drill-in | row, `gesture.drill.test.ts` |  |
| H59 | drills into the next descendant on item double-click when a group is selected | row, `gesture.drill.test.ts` |  |
| H60 | drills into the next descendant on stage-surface fallback double-click when a group is selected | row, `gesture.drill.test.ts` |  |
| H61 | keeps grouped-image double-click drill-in precedence before entering crop mode | row, `gesture.drill.test.ts` |  |
| H62 | enters crop mode from a selected image double-click without requiring custom pointer cadence samples | row, `gesture.crop.test.ts` |  |
| H63 | enters crop mode when a direct image double-click outruns the selection rerender | row, `gesture.crop.test.ts` |  |
| H64 | cancels crop mode on Escape before selection-climb behavior can run | wiring, `useCanvasInteractionSession.cropEscape.test.tsx` | Section 6: `consumed` stops the key event. Reads `cropMode`, not `cropSession`. |
| H65 | leaves Escape from a text field to that field during crop mode | wiring, `useCanvasInteractionSession.cropEscape.test.tsx` | Section 6: `inEditableField` from the target. Reads `cropMode`, not `cropSession`. |
| H66 | keeps the crop frame fixed while crop-mode rotation changes only the source transform | row, `gesture.crop.test.ts` |  |
| H67 | snaps crop-resize previews to guides and disables that snapping while ctrl is held | row, `gesture.crop.test.ts` | Its guides read (old line 2633): the render wiring test. |
| H68 | advances a crop gesture from window moves inside the stage | kept until 4.5, `useCanvasInteractionSession.sources.test.tsx` | Reads `cropDrag`, not `cropSession`. |
| H69 | writes each crop gesture to the document as it ends, follows the document, and puts the image back on Escape | row, `gesture.crop.test.ts` |  |
| H70 | snaps group drag previews and emits guides | row, `gesture.group.test.ts` |  |
| H71 | disables group drag snapping while ctrl is held | row, `gesture.group.test.ts` |  |
| H72 | snaps unrotated group resize previews and emits guides | row, `gesture.group.test.ts` |  |
| H73 | disables unrotated group resize snapping while ctrl is held | row, `gesture.group.test.ts` |  |
| H74 | single-item resize snapping > snaps the dragged edge to a sibling and emits the guide | row, `gesture.transforms.test.ts` |  |
| H75 | single-item resize snapping > disables that snapping while ctrl is held | row, `gesture.transforms.test.ts` | Its guides read (old line 2947): the render wiring test. |
| H76 | ignores non-canvas stage mouse downs and clears selection for pan tool clicks | row, `gesture.marquee.test.ts` |  |
| H77 | blocks group drag when any selected item is locked | row, `gesture.locks.test.ts` |  |
| H78 | treats a selected group as locked when a group nested inside it is locked | row, `gesture.locks.test.ts` | `selectionLocked` read: the derived file. |
| H79 | pressing an unselected item that covers the selection > selects the pressed item on a click over a single covered item | row, `gesture.covered.test.ts` |  |
| H80 | pressing an unselected item that covers the selection > moves the selection on a drag from over a single covered item | row, `gesture.covered.test.ts` |  |
| H81 | pressing an unselected item that covers the selection > selects the pressed item on a click over a multi-selection with one item covered | row, `gesture.covered.test.ts` |  |
| H82 | pressing an unselected item that covers the selection > moves the selection on a drag from over a multi-selection with one item covered | row, `gesture.covered.test.ts` |  |
| H83 | pressing an unselected item that covers the selection > selects the pressed item on a click over a selected group with one item covered | row, `gesture.covered.test.ts` |  |
| H84 | pressing an unselected item that covers the selection > moves the selection on a drag from over a selected group with one item covered | row, `gesture.covered.test.ts` |  |
| H85 | pressing an unselected item that covers the selection > selects the pressed item on a click over a drilled-in child covered by a sibling | row, `gesture.covered.test.ts` |  |
| H86 | pressing an unselected item that covers the selection > moves the selection on a drag from over a drilled-in child covered by a sibling | row, `gesture.covered.test.ts` |  |
| H87 | pressing an unselected item that covers the selection > selects the pressed item at once when the selection is not under the pointer | row, `gesture.covered.test.ts` |  |
| H88 | pressing an unselected item that covers the selection > still adds the pressed item to the selection on shift-press | row, `gesture.covered.test.ts` |  |
| H89 | pressing an unselected item that covers the selection > picks up the pressed item when the selection underneath is locked or a generator | row, `gesture.covered.test.ts` |  |
| H90 | pressing an unselected item that covers the selection > addresses the pressed item, not the covered selection, on double-click | row, `gesture.covered.test.ts` |  |
| H91 | alt-click selection cycling > selects the item under the pointer without starting a drag when nothing there is selected | row, `gesture.altCycle.test.ts` |  |
| H92 | alt-click selection cycling > steps to the locked item underneath when the pressed item is already selected | row, `gesture.altCycle.test.ts` |  |
| H93 | alt-click selection cycling > wraps from the bottom of the stack back to the top | row, `gesture.altCycle.test.ts` |  |
| H94 | alt-click selection cycling > selects a locked item from a canvas-surface press, which is where clicks on locked items land | row, `gesture.altCycle.test.ts` |  |
| H95 | alt-click selection cycling > behaves like a plain blank-canvas click when nothing is under the pointer | row, `gesture.altCycle.test.ts` |  |
| H96 | alt-click selection cycling > leaves a plain click on a locked item alone | row, `gesture.altCycle.test.ts` |  |
| H97 | alt-click selection cycling > does not cycle with a non-select tool or the middle button | row, `gesture.altCycle.test.ts` |  |
| H98 | alt-click selection cycling > commits an open crop session before moving the selection on | row, `gesture.altCycle.test.ts` |  |
| H99 | a gesture whose release is lost > is cancelled when the window loses focus | wiring, `useCanvasInteractionSession.sources.test.tsx` | Section 6: blur dispatches `cancel`. Moved off `beginDrag`. |
| H100 | a gesture whose release is lost > is cancelled on pointercancel | wiring, `useCanvasInteractionSession.sources.test.tsx` | Section 6: `pointercancel` dispatches `cancel`. Moved off `beginDrag`. |
| H101 | a gesture whose release is lost > is cancelled by a stage move with no button held | row, `gesture.sessions.test.ts` |  |
| H102 | a gesture whose release is lost > is cancelled by a window move outside the stage with no button held | row, `gesture.sessions.test.ts` |  |
| H103 | a gesture whose release is lost > puts a crop gesture back where it started and stays in crop mode | row, `gesture.crop.test.ts` |  |
| H104 | a release that arrives as a pointerup with no mouseup > ends a crop drag where its last move left it, and the move after it keeps the drag | wiring, `useCanvasInteractionSession.sources.test.tsx` | PR 3's window `pointerup`. Reads `cropDrag`, not `cropSession`. |
| H105 | a release that arrives as a pointerup with no mouseup > commits a drag released outside the stage, once | wiring, `useCanvasInteractionSession.sources.test.tsx` | PR 3's window `pointerup`. Moved off `beginDrag`. |
| H106 | a release that arrives as a pointerup with no mouseup > leaves a release inside the stage to the stage, which ends it first | wiring, `useCanvasInteractionSession.sources.test.tsx` | PR 3's window `pointerup`. Moved off `beginDrag`. |
| H107 | locked selections > refuses to resize, rotate or drag a selected locked item | row, `gesture.locks.test.ts` | `selectionLocked` read: the derived file. |
| H108 | locked selections > refuses to move the endpoints of a selected locked line | row, `gesture.locks.test.ts` |  |
| H109 | locked selections > refuses to move or insert vertices on a selected locked polygon | row, `gesture.locks.test.ts` |  |
| H110 | locked selections > refuses group resize and rotate when any selected item is locked | row, `gesture.locks.test.ts` | `selectionLocked` read: the derived file. |
| H111 | locked selections > body drags > does not move a selected locked group dragged by a child, and keeps it selected | row, `gesture.locks.test.ts` |  |
| H112 | locked selections > body drags > selects an unselected locked group on a press-drag without picking it up | row, `gesture.locks.test.ts` |  |
| H113 | locked selections > body drags > does not pick up an unselected group that holds a locked item | row, `gesture.locks.test.ts` |  |
| H114 | locked selections > body drags > does not move a multi-selection holding a locked item when its unlocked member is dragged | row, `gesture.locks.test.ts` |  |
| H115 | locked selections > still transforms an unlocked selection | row, `gesture.locks.test.ts` | `selectionLocked` read: the derived file. |
| H116 | generator selections > refuses to resize, rotate or drag a selected generator | row, `gesture.locks.test.ts` | `selectionHasGenerator` read: the derived file. |
| H117 | generator selections > refuses group drag, resize and rotate when the selection includes a generator | row, `gesture.locks.test.ts` | `selectionHasGenerator` read: the derived file. |
| H118 | generator selections > shift-click on a selection that holds a generator > removes a selected generator from the selection | row, `gesture.locks.test.ts` |  |
| H119 | generator selections > shift-click on a selection that holds a generator > removes a selected group that holds a generator from the selection | row, `gesture.locks.test.ts` |  |
| H120 | generator selections > shift-click on a selection that holds a generator > removes the other member of the selection, not the generator | row, `gesture.locks.test.ts` |  |
| H121 | generator selections > reports no generator for an ordinary selection | kept until 4.5 (derived value), `useCanvasInteractionSession.derived.test.tsx` |  |
| E1 | leaves the undo stack and the document as they were when nothing was changed | wiring, kept (`useCanvasInteractionSession.cropEscape.test.tsx`, D3) | |
| E2 | writes nothing back for geometry equal value for value but with its keys in another order | wiring, kept (`useCanvasInteractionSession.cropEscape.test.tsx`, D3) | |
| P1 | opened before crop mode was entered, its listener first: the popover closes, then crop mode ends | wiring, kept (`src/app/cropEscapeWithPopover.test.tsx`) | |
| P2 | opened after crop mode was entered, crop mode's listener first: the popover closes, then crop mode ends | wiring, kept (`src/app/cropEscapeWithPopover.test.tsx`) | |
| P3 | after a document change too: the popover closes, then crop mode ends | wiring, kept (`src/app/cropEscapeWithPopover.test.tsx`) | |
| P4 | crop mode leaves an Escape a handler before it has taken alone, whatever the stack holds | wiring, kept (`src/app/cropEscapeWithPopover.test.tsx`) | |
| P5 | with nothing open, hears an Escape in the same task as the event that entered crop mode | wiring, kept (`src/app/cropEscapeWithPopover.test.tsx`) | |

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
| E8b (2) the hook on crop mode and context-changed | this commit | Typecheck, lint, both knip runs, every test under `src/editor/rendering`, `src/editor/document`, `src/app` and `src/test` (101 files, 1,766 tests); the hook test untouched, the golden table unchanged. e2e not yet (asked for a slot). | Declared: Escape with a popover open in crop mode always ends crop mode and keeps the popover (pin: `cropEscapeWithPopover.test.tsx`, its second case turned); the same-task Escape (pin: the same file); crop entered one render behind writes nothing on Escape (pin: `gesture.crop.test.ts`). The stage leaves crop drags to the window (call 1, pinned by `useCanvasInteractionSession.cropStage.test.tsx`). Two transitional writes ticked off. A selection of one item or none, with no frame to clear, no longer records itself, so a caller that hands the hook a new selection array on every render does not render it again forever. |
| E8c (1) the press in step | this commit | Typecheck (both), lint, both knip runs, every test under `src/editor/rendering`, `src/app` and `src/test` (87 files, 1,095 tests); the hook untouched (it dispatches presses in (2)), the golden table unchanged. `gesture.press.test.ts`: 18 rows, each played twice; breaking the drill comparators (`<` for `<=`, on the time and on the travel), Alt-cycling on the scene instead of the drawn items, and dropping the `native` guard each fails its row. | Call 8: the press decisions in `gesturePress.ts` (419 lines, under the required-parameter rule), today's checks in their order. Call 4's rows: difference 3's pin (Alt-cycle in crop mode hits the widened preview, not the document's image), the drill at exactly 500 ms and 6 px and one past each, `native: false` records no item press (and so no crop entry by a direct hit, and no Alt-cycle), a handle whose item is gone, the `drillClick` half of begin row 2; call 13: `cyclesSelection` pinned by a row (Alt with the middle button drags, not cycles). The drill pairs `at.viewport` points, today the native events' client points: the same event less the same canvas rectangle. `beginCropDrag` is called from `step` (the crop press targets). `drop` moved to `gestureContext.ts` as `dropGesture` (a press drops what runs, and `import/no-cycle` forbids `gesturePress.ts` importing `gesture.ts`). `togglesSelection` joins `modifiers.ts` beside `cyclesSelection`, as that file's E6 note said the Shift read would. `renderedItemsOf` has been in `gestureDrags.ts` since E8b. Not added: `press.serial`, which section 3 gives to 4.5. A body press on an item the document no longer has records the press (and may Alt-cycle) and starts nothing else: part of difference 4. |
| E8c (2) the press adapters | this commit | Typecheck (both), lint, both knip runs, every test under `src/editor/rendering`, `src/editor/document`, `src/app` and `src/test` (103 files, 1,789 tests). The hook test passes with only its fixture edit (121 tests). The golden table is unchanged. e2e not yet (a slot is asked for). | `handleItemPointerDown`, `handleStageMouseDown`, `handleItemDoubleClick` and the ten `begin*` with a press target are adapters that dispatch `press` or `item-double-press`. Without a native event an adapter sends `native: false`, `button: 0`, Shift only, `at.canvas` as given, `at.viewport` from the viewport, and `Date.now()`. `crop-enter` is deleted (call 5); its two rows in `gesture.crop.test.ts` now enter crop mode by `item-double-press`. `beginDrag` still dispatches `begin` (until E9). The stage's timestamp dedupe stays in the adapter until 4.5: a stage press that repeats the item press's native event, outside crop mode, is sent as a canvas press with `surface: false`. In `step` that is what today's dedupe did: it ends the item press a double-click would pair with, and nothing else. `onToggleSelectNode` is required (difference 5): five fixture edits, one line per hook call (three in the render test). Differences pinned: 3 and 4a/4b by rows of `gesture.press.test.ts`, 4 by `e2e/editor.scene-handler-lag.spec.ts` in the gate, 5 by typecheck and the hook test's Shift tests. The last transitional write is gone (ticked above). Call 6: the dev assertion, plus a wiring test whose effect callback dispatches; it fails with the queue removed (checked). Accepted as test-only: a stage press with no sample dispatches nothing (row in `useCanvasInteractionSession.dispatch.test.tsx`). Every app press comes through `normalizePixiEvent`, which always gives a viewport pointer. |
| E8c e2e | `11e8826` | One `npm run e2e` on `11e8826d`: scene-handler lag, selection gestures, click thresholds, groups, grouped regressions, drilled-selection actions, resize handles, group resize, image crop, smoke, entrypoints, line, polygon, ngon, transforms, small item, hover outline, item scale. 160 passed in 1.1 min, none on retry. | |
| Escape in crop mode: the menu first (decided by Mike) | this commit | Typecheck (both), lint, both knip runs, `check-matrix --strict`, every test under `src/editor/rendering`, `src/editor/document`, `src/editor/ui`, `src/editor/input`, `src/app` and `src/test` (143 files, 2,700 tests); the golden table unchanged. The new e2e row (IC-26) is not run yet (asked for a slot). | Declared: in crop mode with a popover, a menu or a dialog open, Escape closes only that; a second Escape leaves crop mode. It replaces E8b's declared "Escape with a popover open in crop mode always ends crop mode and keeps the popover". Mechanism as settled above: `input/escapeStackOpen.ts` (written by the stack's layout effects, read by the hook's listener, reset in `src/test/setup.ts`) or an already `defaultPrevented` Escape gives the `key` event's `heldElsewhere`, and `escapeCrop` declines it. Pins: `src/app/cropEscapeWithPopover.test.tsx` against the real stack. Its three order cases each assert which listener ran first: the stack's when the popover opened before the hook mounted, crop's otherwise. A fourth case: an Escape a listener before it took. The same-task Escape with nothing open still ends crop mode. Also a `gesture.crop.test.ts` row (declined with a crop drag running, then the next Escape ends crop mode) and e2e IC-26 with the Export menu, a new row of `docs/canvas-interaction-matrix.md`. Removing either half of `heldElsewhere` fails a case: without the flag the crop-first cases fail, and without `defaultPrevented` the taken-Escape case fails. For the PR description, under "Decided by Mike, 2026-12-04", today's two accidental behaviours. Straight after entering crop mode, Escape ended crop mode and left the popover open. After a document change, one Escape closed the popover and ended crop mode too. E8b made the first the only one. |
| Escape e2e | `ae81c0c` | `npm run e2e -- e2e/editor.image-crop.spec.ts` on `ae81c0ce`: 20 passed in 19.2 s, IC-26 among them, none on retry. | |
| E9: the fate ledger | this commit | Docs only. The titles from a run of the three files on `28323681` (121, 2 and 5 tests). | Before any porting (call 15). Fates in the section above: 103 rows, 9 + 7 wiring, 4 kept until 4.5, 4 derived values kept until 4.5's StageView, 1 deleted. |
| B1: Cmd turns snapping off on macOS (decided by Mike) | this commit | Typecheck (both), lint, both knip runs, `check-matrix --strict`, every test under `src/editor/rendering`, `src/editor/input`, `src/app` and `src/test` (92 files, 1,140 tests); the golden table unchanged (its harness hands `command: false`). Reverting `snapOff` to Ctrl alone fails `modifiers.test.ts` and the new row. | Declared behaviour commit (section B1 above). Also in this docs change: B9's proposed rule in 4.5's list, not approved to build (Mike first). |
