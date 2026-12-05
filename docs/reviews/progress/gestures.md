# Gestures: Escape cancels any drag, modifiers take effect at once, B40, decision 17

Branch `claude/gestures`, cut from `origin/main` at `e578bcca` (PR 281). Brief: the planning
session's of 12-05. Protected paths: see the section below.

## Step list for the two approved behaviours (sent to the coordinator; nothing built until the answer)

Read on `e578bcca`: `gesture.ts`, `gestureTypes.ts`, `gestureViewport.ts`, `gestureCrop.ts`,
`gestureContext.ts`, `gestureMachine.ts`, `useCanvasInteraction.ts`, `resolveSession.ts` (PR 280's
vertex edge lock), `modifiers.ts`, `CanvasStage.tsx`'s effect runner.

### A. Escape cancels any drag

What it means, per family. "As before the press": the selection and the polygon vertex
sub-selection the editor had, the document untouched, no undo step, the viewport and the tool as
they were. The button stays held: its later moves and its release do nothing (no marquee starts, no
click), and the click the browser derives from that release reaches no control (as B37's swallow).

| Family | Today on Escape mid-drag | After |
| --- | --- | --- |
| Nine sessions (create, drag, resize, rotate, polygon-vertex, marquee, group-drag, group-resize, group-rotate) | Not the machine's: the canvas shortcuts climb or clear the selection while the drag runs on and commits at release | Gesture idle, nothing committed (no `add-item`, `update-item(s)`); selection and vertex sub-selection back as before the press (a pickup's select, a marquee's live selection, a vertex press's sub-selection undone); a create's tool stays; a group session's frame back to the pre-press frame; guides and snap preview gone (PR 280's vertex snapping included: the vertex goes back where it was, its snap guides with it) |
| Pending presses (`pending-click`, `pending-marquee`) | As above: the click or marquee happens at release | Idle; the selection the press changed (blank canvas clears it at the press) back; the release selects or toggles nothing |
| Crop drags (`crop-resize`, `crop-pan`, `crop-image`) | Leaves crop mode (writes the entry geometry back) | The drag goes back to its base (`dropCropDrag`), crop mode stays; a second Escape leaves crop mode as today (IC-08) |
| Pan | Runs on; in crop mode Escape ends crop mode under it and the pan runs on (PR 279's review rows) | `set-pan` back to the pan's start; idle. In crop mode crop mode stays |
| Zoom box | Runs on; zooms at release | Idle, no zoom, the tool stays Zoom |

Order of Escape's takers (unchanged where no drag runs): a text field keeps its Escape; an open
menu, popover or dialog takes it first (`heldElsewhere`); then a running drag; then crop mode; then
the canvas shortcuts' climb. A drag's Escape is consumed (`preventDefault` and `stopPropagation`),
so it never also climbs the selection.

What the gesture state gains:
- `beforePress: { selectedNodeIds: readonly string[]; vertexSelection: PolygonVertexSelection | null; frame; frameFittedTo } | null`,
  written by every press that starts a gesture (and the `pending-*` ones), from the context and
  the state as they were before the press's effects; cleared when the gesture ends.
- The context gains `vertexSelection` (the store's `selectedPolygonVertex`, passed by `CanvasStage`
  as `selectedNodeIds` is), so step can read and restore it.
- The pan's start is already in `PanGesture.startPan` (from B40 on, the press event's pan).
- After an Escape cancel: `lastItemPress` and `drillClick` null: a cancelled press pairs with
  nothing, and nothing before it pairs across it (otherwise a drill could pair with the press
  before the cancelled one: the drill pairing does not count serials).

`step`: `key` Escape is decided in this order: `inEditableField || heldElsewhere` not consumed; a
running gesture other than idle is cancelled (new `cancelGesture` in `gestureContext.ts` beside
`dropGesture`, with effects `select-exactly(before)`, `select-vertex(before)`, `set-pan(startPan)`
for a pan), consumed; else `escapeCrop` as today.

Event source: none new; the hook's capture-phase `keydown` already dispatches Escape. The hook
gains one flag: a gesture cancelled by Escape still owes its release's click swallow, set at the
cancel, spent at the pressing button's `pointerup` (`dispatchAll`'s `ends` reads it).

Rows:
- Unit (`gesture.escape.test.ts`, new): one row per session kind (nine), each pending press, each
  crop drag kind, pan, pan in crop mode, zoom box; each states the effects (selection back, no
  commit), the state (idle, `lastItemPress`/`drillClick` null, frame back) and consumed; the order
  rows (text field, menu, drag before crop, crop with no drag as today); a move and a release after
  the cancel step nothing. The four PR 279 rows "a pan or a zoom box runs on when crop mode ends
  under it" change for the Escape case (the image-leaving case unchanged): declared.
- Hook (`useCanvasInteraction.sources.test.tsx`): Escape mid-drag is consumed (no listener after
  it hears it); the cancelled gesture's release click is swallowed.
- Browser, real mouse and keyboard, from the opened editor (new `e2e/editor.gesture-escape.spec.ts`):
  drag an unselected item (another selected), Escape, move, release: item where it was, the other
  item selected again, Undo disabled; a corner resize; a polygon vertex dragged onto a snap target
  (guides shown), Escape: vertex and sub-selection back, no guides; a marquee over two items:
  selection back; a rectangle drawn: no item added, tool still Rectangle; a group rotate: frame
  and items back; a crop pan: picture back, crop mode stays, a second Escape leaves it; a middle
  pan, in crop mode too: pan back; a zoom box: zoom unchanged, tool Zoom; a drilled child's drag:
  Escape does not climb the selection; the release over a toolbar button after an Escape activates
  nothing. The PR 279 browser row "a middle-button pan in crop mode runs on through Escape, which
  ends crop mode" changes: declared.
- Matrix: new rows in sections 4 (ST), 5 (IC), 6 (GT), 7 (VP) and 1 (CS, the marquee), each
  naming the spec rows by ID.

### B. Modifiers take effect at once

A `keydown` or `keyup` of Shift, Alt, Control or Meta during a gesture re-steps it at its last
point with the event's keys (`modifiersOf(keyboardEvent, isMacPlatform())`: on keydown of Shift
`shiftKey` is already true, on its keyup false). A key repeat or a key whose change alters no key
the gesture reads steps nothing. A session's release keeps committing with `session.modifiers`,
which are now always the keys held last, so "Shift released just before the button still locks
the axis" is gone.

What the gesture state gains: `lastSample: { at: PointerSample; mods: Modifiers } | null`, written
by the press that starts a gesture and by every move, cleared when the gesture ends. The re-step
uses `at` as it was sampled (the canvas point of the last move; a wheel zoom during the drag is
not re-placed: a pointer move does that, as today).

New event: `{ type: 'keys'; mods: Modifiers }`. `step`: idle, or `mods` equal to `lastSample.mods`:
unchanged; else `move(state, lastSample.at, mods, ctx)` (not `withPairingMoved` and not the
`buttons === 0` drop: no pointer moved), storing the new mods.

Event source: the hook's one effect gains `document.addEventListener('keyup', ..., true)`, and its
`keydown` handler passes modifier keys on as `keys` (Escape as now). Both return at once when no
gesture runs (`listensAt`). Nothing is prevented: the browser's own use of the keys stays.
`useModifierKeys` (the Zoom cursor's `altHeld`) is untouched.

Per family, what changes at once:
| Family | Keys read on a move | After a key change mid-drag |
| --- | --- | --- |
| drag, group-drag | Shift axis lock (sticky once chosen), Ctrl/Cmd snap off | Lock on or off, snapping on or off, at the last point; inside a pickup's slop nothing |
| resize, group-resize | Shift aspect, Alt scale contents (corner), Ctrl/Cmd snap off | Re-resolved at once |
| rotate, group-rotate | Shift 22.5 degree steps | Steps on or off at once |
| polygon-vertex (PR 280) | Shift locks to a neighbour's edge (`edgeLock`, chosen from the drag so far and sticky), Ctrl/Cmd snap off | Shift pressed: locks to the edge the drag set off along at once; released: free again; pressed again: the same edge |
| create | Shift square or aspect (not a line), Ctrl/Cmd snap off | Re-resolved at once |
| marquee | none | nothing |
| crop drags | Ctrl/Cmd snap off (and the release's own keys, as today) | Re-resolved at once |
| pending presses | none until the drag starts | nothing |
| pan | none | nothing |
| zoom box | Alt read at the press (a click zooms out) | nothing (question 3) |

Rows:
- Unit (`gesture.keys.test.ts`, new): per row above, a press, one move, a `keys` event: the preview
  as a move with those keys at that point would give; a repeat steps nothing; a `keys` event while
  idle steps nothing; Shift released before the release commits unlocked (fails today).
- Hook (`useCanvasInteraction.sources.test.tsx`): keyup and keydown of each modifier during a
  gesture dispatch `keys`; none while idle.
- Browser, real mouse and keyboard (new `e2e/editor.gesture-keys.spec.ts`): drag an item off axis,
  hold still, Shift down: it jumps onto the axis; Shift up, release: dropped off axis (today: on
  axis); Ctrl down at a snap with guides: guides gone, item at the pointer; a corner resize, Shift
  down: aspect at once; a polygon vertex, Shift down: on the neighbour's edge at once, up: back to
  the pointer; a rotate, Shift: snaps to 22.5; a crop handle, Ctrl: snapping off at once.
- Matrix: rows in sections 4, 5, 6 by ID; ST-13 notes the at-once case.

### Questions for the coordinator, and the planning session's answers (12-05)

The step list was approved. Each behaviour in commits of its own, so one can be held back. The two
visible consequences are accepted: Escape mid crop drag cancels the drag and keeps crop mode, and
Escape during a pan in crop mode puts the pan back. PR 279's five rows are changed, not deleted,
and the PR text says under "Declared behaviour changes" that they turn, and why.

1. Escape's guards. Proposed: a drag's Escape yields to a text field and an open menu, as crop's
   does. **Changed:** a running drag takes Escape first, whatever has the focus and whatever is
   open. A focused inspector field keeps its focus and its text, and the Escape does not reach it.
   Order: a running drag; then, with nothing running, a text field, an open menu, crop mode and
   the canvas climb, as today. Whether a menu, popover or dialog can be open while a canvas
   gesture runs is checked; if one can, it stays open and the drag is cancelled, with a row.
2. After an Escape cancel, `lastItemPress` and `drillClick` are cleared, as proposed.
3. Zoom box: the press's choice stands. The PR states that it is the one family where a key
   changed mid-press does nothing, and why: Alt picks the tool's direction at the press; it is not
   a constraint on the drag.
4. The release after an Escape cancel swallows its click, by B37's mechanism, not a second one.

Conditions:
- (a) Modifier state is read from the event's own flags (`shiftKey`, `altKey`, `ctrlKey`,
  `metaKey`) at every key event and every move, never from a set the hook keeps, so a keyup that
  never arrives cannot leave a key stuck. Auto-repeat keydowns return at once. A row for a missed
  keyup: the next move corrects the drag.
- (b) The new keyup listener is a document capture listener; it goes under the hook's existing
  "Stays" entry in `eslint.config.js` with its reason (protected path, named below).
- (c) An Escape cancel leaves no undo step and loses no redo: a row shows that undo after a
  cancelled drag undoes the edit made before the drag, and that the redo history is intact.
- (d) Every family's cancel is checked in the browser where a user can do it; the matrix rows say
  what was proved and what was left to unit rows, by ID.

## Protected paths

- `eslint.config.js`, the comment of the hook's D1 "Stays" entry in `documentListenerDebt` (no rule, list or selector changes): in the Escape commit, that the listener is the document's first and takes Escape for a running gesture; in the modifiers commit, the keyup listener and its reason (condition (b)).

  The one changed line, before (main) and after (this branch):

  ```
  -  'src/editor/rendering/interaction/useCanvasInteraction.ts', // Stays (decision D1 of PR 13b): crop mode's Escape, one capture-phase listener for the hook's life, must run before the canvas shortcuts' bubble-phase one (editorShortcuts.ts) so a consumed Escape stops the app's own.
  +  'src/editor/rendering/interaction/useCanvasInteraction.ts', // Stays (decision D1 of PR 13b): Escape, one capture-phase listener for the hook's life, must run before the canvas shortcuts' bubble-phase one (editorShortcuts.ts) so a consumed Escape stops the app's own; added at mount, it is also the document's first, so a running gesture takes Escape before a popover, a dialog or a focused field (Escape cancels any drag). Its keyup listener, capture-phase on the document beside the keydown one, hears a modifier key let go during a gesture wherever the focus is, before anything can stop it, so the gesture takes the new keys at once (modifiers take effect at once).
  ```

## For the PR text

- Failing first, modifiers: the 12 rows of `gesture.keys.test.ts` failed on the code before by crashing (a TypeError: the old `step` had no `keys` event and returned nothing), not on a wrong value. The hook row and the 8 browser rows of `e2e/editor.gesture-keys.spec.ts` failed on behaviour.
- Protected paths: quote the two lines above under the protected-path section.
- Declared behaviour changes: decision 17 (CT-16); Escape cancels any drag, with the rows it turns (PR 279's pan and zoom box through Escape in crop mode, now cancels; two crop Escape rows); modifiers take effect at once, where the zoom box is the one family a key changed mid-press does nothing to, because Alt picks the tool's direction at the press and is not a constraint on the drag.

## Commits

| Commit | What it proves | Test that failed first |
| --- | --- | --- |
| B40: the press carries the pan it starts from | `c75529a6` | The press event carries `pan` (readPan() at the listener); `pressViewport` starts a pan from it; `inputsRef` is no longer swapped around the press's dispatch, so no step, and no effect queued during the press, sees a context other than the one drawn. Checked: every row under `src/editor/rendering/interaction`, typecheck, lint of the folder. B40's row is added to the bug list by the test-reliability PR (its brief); this branch does not touch the bug list for it. | `gesture.viewport.test.ts`, "starts a pan from the pan the press carries, not the pan the context draws (B40)": startPan was the context's (320, 40), not the press's (50, 0). The hook row "starts a pan pressed in the frame of a wheel from the pan the wheel set" passes before and after. |
| Decision 17: one double-click limit, 400 ms | `00d8383e` | Declared behaviour change: drilling into a group from the canvas surface paired presses up to 500 ms apart (inclusive); it now takes the limit every other canvas double-click had, under 400 ms, at most 6 screen px (`DOUBLE_CLICK_MS`, `DOUBLE_CLICK_MAX_POINTER_DELTA` in `itemDoubleClick.ts`). Matrix row CT-16. Checked: interaction rows (702), typecheck (src and e2e), lint, `check-matrix --strict`; CT-16 headless through the queue, 2 passed. | `gesture.press.test.ts`, "takes a second press 400 ms later, or past 6 px, as a new first press" (400 ms drilled); browser row CT-16 "two presses on a group's content from the canvas surface 450 ms apart do not drill in" (selected `['line']`, expected `[]`), real mouse with the page clock set by the test. |
| Escape cancels any drag | `6af209df` | Declared behaviour change (Mike 12-04). Escape during any gesture (the nine sessions, the pending presses, the three crop drags, pan, the zoom box) puts everything back as it was before the press, with no undo step: `GestureState.beforePress` (the selection, the polygon vertex selected, the frame and what it was fitted to), written by the press that starts a gesture and dropped when it ends; `GestureContext.vertexSelection` (CanvasStage passes the store's `selectedPolygonVertex`); `cancelGesture` in `gestureContext.ts` (a pan's `set-pan` back to its start, a crop drag back to its base with crop mode staying; `lastItemPress` and `drillClick` cleared). A running gesture takes Escape first, whatever has the focus or is open (question 1's answer): the hook's capture-phase document listener, added at mount, runs before the Escape stack's and stops the key. The release of the held button swallows its click through B37's `swallowClick`. Rows turned (declared): PR 279's "a pan or a zoom box runs on when crop mode ends under it" (the Escape half, two rows, now cancel rows), its browser row in `editor.chord-buttons.spec.ts` (now VP-23: the pan goes back, crop mode stays), and two crop rows in `gesture.crop.test.ts` (Escape with a crop drag running, with and without a menu open: the drag is cancelled first, the next Escape ends crop mode). Whether a menu, popover or dialog can be open during a gesture: a popover closes on any outside pointerdown (`useOutsidePress`), so one is open during a drag only when opened mid-drag from the keyboard (KB-20 opens the Export menu with Enter: it stays open, the drag is cancelled); a modal dialog can open mid-drag on its own (the broken images question, in place of an export once the export has looked at the images) and stays open: unit row KB-21 in the commit after. Protected path: `eslint.config.js`, the hook's D1 "Stays" reason now says the listener is the document's first and takes Escape for a running gesture. Matrix rows ST-34 to ST-36, CS-30, NI-13, IC-27, GT-23, VP-23, VP-24, KB-20. Checked: every row under `src/editor/rendering`, `src/app`, `src/test` (1,329), typecheck (src, e2e), lint of the changed files, `check-matrix --strict`; `editor.gesture-escape.spec.ts` (18) and the VP-23 row of `editor.chord-buttons.spec.ts`, headless through the queue: all passed. | Unit: on the code before, 17 of the 18 rows of `gesture.escape.test.ts` failed (the one passing pins today's order with nothing running), the two new rows of `gesture.viewport.test.ts` and the hook row "takes Escape first while a drag runs, from a text field too, and swallows the click of its release" failed. Browser, on the code before: all 19 rows failed (four were reworked after a locator mistake or to make one fail for the right reason, and those were run again on the code before: all failed, e.g. ST-34 "a drag of an unselected item" committed the drag (Undo enabled), KB-20's menu closed on the Escape, CS-30's Shift press had its selection cleared by the canvas shortcuts' climb, VP-23's pan in crop mode ran on). |
| Modifiers take effect at once | `ecff9ff1` | Declared behaviour change (Mike 12-04). A keydown or keyup of Shift, Alt, Control or Meta during a session (but the marquee) or a crop drag steps it again at its last point with the key event's own keys (`modifiersOf` on the KeyboardEvent; condition (a): no record of held keys in the hook). `GestureState.lastSample` (the last point and keys of a session or crop drag, written by the press and every move, null for every other gesture); a `keys` event, which `step` answers as a move there with those keys; the same keys again, or a gesture that reads none, step nothing. Auto-repeat keydowns return at once. The release commits with `session.modifiers`, now the keys held last, so Shift released just before the button no longer locks the axis. The zoom box is the one family where a key changed mid-press does nothing: Alt picks its direction at the press and constrains nothing (question 3's answer). New event source: a capture-phase keyup listener on the document beside the keydown one. Protected path: `eslint.config.js`, the hook's D1 "Stays" reason names the keyup listener and why (condition (b)). One existing pin narrowed: `gesture.sessions.test.ts`, "changes nothing for a move inside the slop, keys included", now requires the same gesture object rather than the same state (the state keeps the last sample). Matrix rows ST-37 to ST-40, IC-28. Checked: every row under `src/editor/rendering`, `src/app`, `src/test` (1,342), typecheck (src, e2e), lint of the changed files, `check-matrix --strict`; headless through the queue, `editor.gesture-keys`, `-escape`, `chord-buttons`, `image-crop`, `click-thresholds`, `line`, `transforms`, `keyboard-routing` and `selection-gestures` specs: 119 passed. | On the code before (`6af209df`): every row of `gesture.keys.test.ts` (12) failed, the step there having no `keys` event (a TypeError, not a wrong value); the hook row "steps a drag again on a modifier key going down or up, from the key event's own flags" failed on behaviour (preview y 135, 120 expected); all 8 rows of `e2e/editor.gesture-keys.spec.ts` failed at the key change, each after its set-up assertions passed (e.g. ST-37 "Shift released before the button" dropped the item on the axis; ST-39 the point was 73 px off its neighbor's edge with Shift held at the release). |
| KB-21: Escape during a drag with a dialog that opened by itself | `189fa763` | The planning session's addition before the gate. The broken images dialog opens in place of an export once the export has looked at the images, so it can come up during a drag; no browser test can time that to fall inside a drag, so the row is at the lowest level that mounts both real listeners together: `src/app/dragEscapeWithDialog.test.tsx` renders the interaction hook on the real store and the dialog as App mounts it (its real question store, `useModalDialog`, its `onKeyDown`, the focus on its Cancel button), opens the dialog mid-drag, and sends Escape to the focused element: the first cancels the drag and the dialog stays open, the release commits nothing, the next Escape closes the dialog and settles its question. Matrix row KB-21 (unit level, said so in its coverage). Checked: the row, typecheck, lint, `check-matrix --strict`. | Run with the hook's Escape handling removed (its keydown handler returning at once for Escape, a scratch edit not committed): the row failed at the first Escape, the drag still running ("expected { kind: 'drag', ... } to be null"). |
| Merge of main (`68c8912b`: PRs 282 and 283) | `b796888d` | A normal merge, no conflicts: the only file both sides changed, `docs/canvas-interaction-matrix.md`, merged by itself (main's TL-11 row and this branch's rows are all in). Checked on the merged head: typecheck (src and e2e), `npm run lint` (eslint and check-css), `npx knip` and `npx knip --production`, every row under `src/editor/rendering`, `src/app` and `src/test` (113 files, 1,356 rows), `check-matrix --strict` (358 ids); headless through the queue, the `gesture-keys`, `gesture-escape`, `chord-buttons`, `image-crop`, `click-thresholds`, `line`, `transforms`, `keyboard-routing` and `selection-gestures` specs: 119 passed, none on retry. | Nothing new: a merge. |
| PR 285 review 1, finding 3 (suggestion): the drill rule's stray comment | `d23041ad` | The comment the deleted drill constants left at `gesturePress.ts:57-59` is folded into `completesDrill`'s JSDoc. No behaviour. | None: a comment. |
| PR 285 review 1, finding 2 (blocking, documentation) | `8468c3cc` | `ARCHITECTURE.md`'s Interaction section: the hook's document listeners are a capture-phase `keydown` and `keyup`; Escape cancels a running gesture first, then ends crop mode; modifier keys re-step the gesture; `gestureContext.ts` holds Escape's cancel. 1,496 of the 1,500 words (`docs.test.ts`). | None: documentation. |
| PR 285 review 1, finding 1 (blocking): Escape brings back crop mode a press ended | `b9e30e1e` | Confirmed: in crop mode on image A, a press on another item B runs `commitCrop` (crop mode ends) and starts B's drag; Escape put the selection back on A and left crop mode off. Fix: `BeforePress.crop`, written by the press; `cancelGesture` (`cropAfterCancel` in `gestureContext.ts`) puts it back when the press ended crop mode, unless the image has left the document since. Restoring it redoes no commit: the press's `commitCrop` writes the preview, and every crop drag's release has already written it, so the press writes nothing (unit row: after a released crop drag, the press's effects hold no write); no undo step is added or lost. What else a press changes before its drag starts, checked in `gesturePress.ts`: the selection, the polygon vertex selected and the frame (restored since `6af209df`); `lastItemPress` and `drillClick` (cleared on a cancel, question 2's answer); `drilldownSource` (the test harness's record of how the last drill was made, not editor state; not restored); crop mode (now restored). The other `commitCrop` calls (an Alt-cycle, a surface press in crop mode, the crop picture's double-press) and `enterCrop` start no gesture, so no Escape follows them. A press changes neither the tool nor the viewport, and writes nothing else to the document. Matrix row IC-29. Checked: every row under `src/editor/rendering`, `src/app`, `src/test` (1,359), typecheck (src, e2e), lint of the changed files, `check-matrix --strict`; headless through the queue, `editor.gesture-escape`, `-keys`, `image-crop`, `chord-buttons` specs: 58 passed, none on retry. | On the code before (the implementation of `67caee7f`, the reviewed head): `gesture.escape.test.ts`, "brings crop mode back on its image, with the image selected again; the press wrote nothing" and "after a crop drag released in crop mode, the press still writes nothing, and Escape brings that crop back" failed (crop mode null after the Escape; the no-write asserts passed); the browser row IC-29 in `e2e/editor.gesture-escape.spec.ts` failed (`cropSession` null after the Escape). The third new row, crop mode not coming back for an image the document no longer has, passed before and after: it guards the fix. |
