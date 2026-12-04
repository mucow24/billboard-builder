# E6 to 4.5: the gesture machine's state, event and effect types

Design for steps E6 to E9 and 4.5 of `docs/reviews/plan-to-a-2026-12-03.md` (big move 4), revised
on 2026-12-04 from the planning session's review (R1 to R14). Facts were checked on
`claude/plan-a-step-b5` at 669be44, whose hook test is e5's, and E6's first commit re-anchored them
to PR 13's base, 5155466: PR 11's regroup of `src/editor/rendering` with main merged in (PRs 1 to 5,
7, 8 and 10, so C2 to C4 are in). "Hook" is `rendering/interaction/useCanvasInteractionSession.ts`,
"hook test" its test; line numbers are that base's (section 11 lists what moved). PR 9 (B6) came in
later, with PR 11's head (41855422); it changed none of the hook's callbacks (section 11). Inputs: `INT/G6`, `INT/G7`, `INT/G9a` to `INT/G9e` with
their attack verdicts (the corrections win), the E1 spike, PR 3's window `pointerup` release,
`stage/items/itemDoubleClick.ts`, decisions 17 and 24, and the E3 golden table. Nothing is built yet.

## Shape in one paragraph

`step(state, event, ctx)` is pure and returns `{ state, effects, consumed }`. The state holds one
`gesture` (what the held button is doing), plus what outlives a gesture: crop mode, the selection
frame, the drill-in source and the click records for double-clicks. Events are raw input with every
pointer event carrying a viewport point, a canvas point and the time. Effects are store intents
only; the preview, the guides and the cursor are read from the state, never sent. The context is
what the editor is now, rebuilt every render. Snap candidates are not in it: they are built at the
press and carried by the gesture (E5), with one exception, the pending click's drag (section 2).
Nothing `step` reaches reads a clock, a random source or a store: times and new item ids are read at
the listener and ride on events. Each type below is marked with the step that adds it.

## 1. The types

```ts
// geometry/transform2d.ts already has Point. New: interaction/gestureTypes.ts.

/** The raw keys of one input event (E6). Their meaning is given in one place, section 4. */
export interface Modifiers { readonly shift: boolean; readonly ctrl: boolean; readonly alt: boolean }

/** Where and when a pointer event happened, all read at the listener. */
export interface PointerSample {
  viewport: Point;   // CSS px from the canvas element's top-left: client less its rectangle
  canvas: Point;     // (viewport - pan) / zoom, with the viewport that ctx holds
  timeMs: number;    // Date.now() at the listener; rows set it explicitly
}
```
Both points ride on the event because until 4.5 most presses arrive from Pixi as canvas points
(`handleItemPointerDown(item, id, pointer)`, the `begin*` handlers); converting them to viewport
and back inside `step` would not be bit-exact, and the hook test asserts exact commits. Pan and the
zoom box (4.5) need the viewport point. The listener computes one point from the other with the same
viewport `ctxRef` holds, and `step` never recomputes either, so the two cannot disagree. The hook
test uses no fake timers; the stage-surface drill reads `Date.now()` (hook:1297), and rows give
`timeMs` by hand.

```ts
export interface GestureState {
  gesture: Gesture;
  crop: CropMode | null;                                 // E8b: crop mode outlives its drags
  frame: OwnedSelectionFrame | null;                     // E8a: the multi-selection's frame
  frameFittedTo: readonly CanvasItem[] | null;           // E8b: the selectedItems of the last refit
  drilldownSource: 'item-hit' | 'stage-surface' | null;  // E8a: today's lastDrilldownSource
  drillClick: DrillClick | null;                         // E8c: lastStageDescendantClickRef
  lastItemPress: ItemPressRecord | null;                 // E8c: lastHandledItemPointerEventRef's 2nd job
}

export type PendingMarquee = { kind: 'pending-marquee'; start: Point };  // E8a: the first move makes the marquee
export type Gesture =
  | { kind: 'idle' }
  | PendingClick                      // E8a
  | PendingMarquee                    // E8a
  | InteractionSession                // E8a: the nine kinds, typed as in section 4
  | CropDrag                          // E8b: from E7, only while crop !== null
  | { kind: 'pan'; start: Point; startPan: Point }       // 4.5, viewport space
  | { kind: 'zoom-box'; start: Point; current: Point; zoomOut: boolean; boxing: boolean }; // 4.5

/** A press whose click and drag are decided by the travel before release (shift-toggle, covered selection). */
export interface PendingClick {
  kind: 'pending-click';
  start: Point;                                     // canvas
  click: { kind: 'toggle'; nodeId: string } | { kind: 'select'; nodeId: string };
  dragOf: { item: CanvasItem; nodeId: string };     // today's pending.item and selectionNodeId
}

export interface CropMode { itemId: string; originalItem: ImageCanvasItem; previewItem: ImageCanvasItem;
  fullImageItem: ImageCanvasItem;                   // E7; `crop` is previewItem.crop
  sourceItem: ImageCanvasItem }                     // E8b: the document item crop last followed
export type CropDrag =                              // E7; each starts from `base`, the preview at press
  | { kind: 'crop-resize'; base: ImageCanvasItem; handle: ResizeHandle; pointerOffset: Point;
      snap: SnapCandidates; guides: GuideLine[] }
  | { kind: 'crop-pan'; base: ImageCanvasItem; pointerStart: Point; snap: SnapCandidates; guides: GuideLine[] }
  | { kind: 'crop-image'; base: ImageCanvasItem; session: ResizeSession | RotateSession; guides: GuideLine[] };

export interface DrillClick { groupId: string; itemId: string; timeMs: number; viewport: Point; button: number }
export interface ItemPressRecord { itemId: string; nodeId: string }
// 4.5 replaces ItemPressRecord with itemDoubleClick.ts's ItemPress, the item pairing record.

// Session fields this design adds (E8a), all required:
//   DragSession, GroupDragSession: pickup: boolean     (section 2, the pickup rule)
//   CreateSession: itemId: string                     (the new item's id, minted at the listener)
//   OwnedSelectionFrame.awaitsCommit becomes required (false) when `frame` enters the state.
```
The pickup drag is the bare drag session with `pickup: true` (section 2). `pending-click` is only
shift-toggle and covered selection, where nothing moves until the slop is left; for covered
selection `dragOf` is the covered selection and `click` selects the pressed node (hook:82-95).

`CropDrag` is a gesture kind, not a field of `CropMode`, so one `switch (gesture.kind)` answers what
the button is doing. The invariant "a crop drag exists only while `crop !== null`" is kept by `step`:
every event that ends crop mode sets the gesture to idle (section 2), and `begin` ignores a crop drag
when crop is null. One row pins each. Pan stays possible in crop mode because crop mode is a field.

```ts
export type GestureEvent =
  | { type: 'press'; target: PressTarget; at: PointerSample; button: number; mods: Modifiers;
      native: boolean; newItemId: string; serial: number }  // E8c; serial is read from 4.5 on
  | { type: 'move'; at: PointerSample; buttons: number; mods: Modifiers }
  | { type: 'release'; at: PointerSample | null; mods: Modifiers }  // null: no container (E8 only)
  | { type: 'cancel' }                       // blur, pointercancel, a no-button move with no container
  | { type: 'key'; key: 'Escape'; inEditableField: boolean; heldElsewhere: boolean } // E8b; heldElsewhere after E8c
  | { type: 'context-changed' }              // E8b: dispatched as section 2 says
  // Transitional, each deleted when its source moves into step:
  | { type: 'begin'; gesture: InteractionSession | PendingClick | PendingMarquee | CropDrag } // E8a to E9
  | { type: 'crop-enter'; itemId: string }   // E8b: gone in E8c (double-click decides it)
  | { type: 'item-double-press'; itemId: string }  // E8c to 4.5: pairing still in the scene
  | { type: 'crop-commit' };                 // until 4.5: the crop overlay's double-press

export type PressTarget =
  | { kind: 'canvas'; surface: boolean }      // surface: a canvas-surface label was hit; else nothing happens
  | { kind: 'item'; itemId: string; nodeId: string }   // nodeId: what a click selects
  | { kind: 'handle'; owner: { itemId: string } | 'selection'; handle: TransformBoxHandle }
  | { kind: 'vertex'; itemId: string; index: number }
  | { kind: 'edge'; itemId: string; index: number }
  | { kind: 'crop-frame-handle'; handle: ResizeHandle }
  | { kind: 'crop-image-handle'; handle: TransformBoxHandle }
  | { kind: 'crop-image' };
```
Targets carry ids, never item objects: `step` reads the item from `ctx` as it is now, which replaces
`currentRenderedItem`; a handle whose item is gone starts nothing, as today (hook test 373, 'starts
no handle gesture on an item that is no longer in the document'). `native` is false for a press
made without a native event (section 3, E8c); it goes in 4.5. `newItemId` is minted at the
listener with `crypto.randomUUID()` and read only when the press starts a create session. There is
no `modifiers-changed` event: today a Shift pressed mid-drag without a move changes nothing, and
`key` carries only Escape.

```ts
export type GestureEffect =
  | { kind: 'select'; nodeId: string | null }             // onSelectNode
  | { kind: 'select-exactly'; nodeIds: string[] }         // onSelectNodes (marquee)
  | { kind: 'toggle-select'; nodeId: string }             // onToggleSelectNode (core builder)
  | { kind: 'select-vertex'; selection: PolygonVertexSelection | null }
  | { kind: 'update-item'; itemId: string; changes: Partial<CanvasItem> }  // one undo step
  | { kind: 'update-items'; updates: Array<{ itemId: string; changes: Partial<CanvasItem> }> }
  | { kind: 'add-item'; item: CanvasItem }                // item.id is the event's newItemId
  | { kind: 'set-tool'; tool: CanvasTool }
  | { kind: 'set-pan'; pan: Point }                       // 4.5
  | { kind: 'zoom-step'; around: Point; zoomOut: boolean }             // 4.5
  | { kind: 'zoom-to-box'; box: ViewportArea };                        // 4.5
```
Effects are intents run in list order after the state is stored. They are not `EditorAction`s
because two of them (toggle, update-items) go through core builders that read the live editor
state, and because until 4.5 the hook must call its unchanged callbacks, which the hook test spies
on. Not effects, by choice: the preview and guides (read from `state`, so a cancel cannot forget to
clear them), the cursor (derived from `gesture.kind` and ctx, including pan's `grabbing`), the undo
gate (`gestureActive` derived as today: a session or a crop drag), pointer capture (none; E1 showed
window listeners see every move and release), and stopping a key event: `step` returns `consumed`,
which the key listener reads synchronously to call `preventDefault` and `stopPropagation`.

```ts
export interface GestureContext {
  tool: CanvasTool;
  document: ProjectDocument;
  selectedNodeIds: readonly string[];
  scene: GestureScene;        // deriveScene(document, selectedNodeIds): today's useInteractionDerivedState
  viewport: { zoom: number; pan: Point; size: { width: number; height: number } };  // size: 4.5
  spaceHeld: boolean;         // 4.5
  altHeld: boolean;           // 4.5: the zoom tool's cursor reads Alt with no pointer event
}
export interface StepResult { state: GestureState; effects: readonly GestureEffect[]; consumed: boolean }
export function step(state: GestureState, event: GestureEvent, ctx: GestureContext): StepResult;
export const IDLE_STATE: GestureState;
export function guidesOf(state: GestureState): GuideLine[];  // the gesture's or the crop drag's
/** The scene's items with the gesture's preview and crop.previewItem laid over them (today's renderedItems). */
export function renderedItemsOf(state: GestureState, ctx: GestureContext): RenderableCanvasItem[];
```
Modifiers are on events, not in `ctx`: they belong to one input event, and sessions store the ones
they last resolved with. The hook memoises `scene` by document and selection, and updates a
`ctxRef` in a layout effect so a press right after a selection change sees it. Every hit test in
`step` (Alt-cycling, covered selection, drill) reads `renderedItemsOf`, as today's press handlers
read `renderedItems` (hook:242-258). `dispatch` is not reentrant: an event raised while effects run
is queued and stepped after them, so `step` always sees the state it last returned (a dev assertion
checks it).

## 2. Step rules

**Render and guides (E8a).** After every dispatch whose `step` returns a new state object, the hook
calls today's `updateGuides(guidesOf(next))` with no comparison: an empty list goes out at once, a
non-empty one on the next frame (hook:192-206). It does so before it runs the effects, as today
(`finishSession` clears guides at hook:579 before its callbacks at 587-627). A dispatch that
returns the same state object calls nothing and renders nothing. Render: a move that leaves
`gesture.kind` unchanged on one of the nine sessions renders on the next frame; every other new
state renders at once. Pins: hook test 226, 1108 and 2633 each expect `onGuidesChange([])` when the
guides were already empty. A diff may come in 4.5, when the callback goes.

**begin (E8a to E9).** `begin` carries an interaction session, a pending click, a pending marquee
or a crop drag. It replaces the running gesture without resolving or committing it, as
`updateSession` does today, and leaves crop, frame and the click records alone. It ignores a crop
drag when crop is null (same state object, no effects). One difference from today: a pending item
gesture survives a `begin*` today (hook:931-934 leaves the pending record set), and `begin` ends it
(section 7). Rows:
- begin over a pending click: shift-press a selected item, `begin` a drag, release inside the slop:
  no `toggle-select`, gesture idle.
- begin leaves crop, frame and `drillClick` as they were.
- begin of a crop drag with crop null returns the same state.

**release.** One rule per gesture kind:

| Gesture | Release at a point | Release with `at: null` (no container, E8 only) |
|---|---|---|
| session | resolve at the point with `session.modifiers`, commit, idle | resolve and commit at `pointerStart` with `session.modifiers` (hook:631-640) |
| pending-click | the click if `stayedClick`; else build the drag from `dragOf` and commit | the click (hook:792-794) |
| pending-marquee | idle, no effects (hook:847-851) | the same |
| crop drag | resolve at the point with the release's Ctrl and Shift, write the preview, crop stays | write the current preview, no resolve (useCropSession.ts:333, 430-442) |
| idle | nothing | nothing |

One row for each cell of the null column. The adapter sends a no-button move it cannot locate as
`cancel` (today the `buttons === 0` check runs before the pointer is read, hook:743); it drops other
moves it cannot locate.

**Lost release.** A `move` with `buttons === 0`, or `cancel`, while not idle drops the gesture: no
commit, a marquee keeps the selection it made, a crop drag returns to `base` and crop mode stays,
pan stays where it is, the zoom box closes. One rule replaces three. A group-* session that ends
this way still refits the frame (context-changed, rule 2).

**Pickup and pending click.** While a pickup session (`pickup: true`) is within its click slop, a
move returns the state unchanged, stored modifiers included: today the pending record returns before
the resolve (hook:651-664), so the session keeps its creation flags. Plain selected-item drags
(`pickup: false`) resolve inside the slop and store the move's modifiers, as today. Row: pickup
press, a 1 px move with Ctrl, release 20 screen px away with no move between: the commit snaps.
The pending click's drag is built at the slop exit, as today, not at the press. An undo during a
held shift or covered press is reachable: the undo gate counts only a session or a crop drag
(CanvasStage.tsx:176, read at src/app/editorShortcuts.ts:84), and a pending press is neither. A drag
built at the press would then commit the selection as it was before the undo. A single-item drag
already uses the press-time item today (`pending.item`, hook:555-567); the group branches read the
live selection. The drag is still built once per gesture, so E5's "no rebuild" holds; this is the
one place its candidates are built after the press. Row: shift-press a member of a multi-selection,
a `{ ctx }` entry with the undone document, a move past the slop, a release: the commit is from the
undone document. A drag that cannot be built at the slop exit (today's `createPendingItemSession`
returns null) leaves the gesture idle.

**context-changed (E8b).** The hook dispatches it from one layout effect keyed on tool, document,
selectedNodeIds, zoom and pan (4.5 adds spaceHeld and altHeld), never on ctx identity. It emits no
effects. Each rule compares a ctx value with what the state recorded, by identity, and runs only
when they differ; `step` returns the same state object when no rule ran, and the hook then skips
`setState`. A viewport-only change runs nothing.
1. Create ends: a create session ends, with no `add-item`, when the tool is select, pan or zoom
   (hook:357-362). The check is idempotent and needs no record.
2. Frame refit: when `ctx.scene.selectedItems !== state.frameFittedTo` and no group-* session runs,
   `frame` becomes null for one item or none, else `nextOwnedSelectionFrame(frame, selectedItems)`,
   and `frameFittedTo` records the items (hook:364-377). During a group session the rule waits.
   `step` also refits when a group-* session ends (release, cancel, lost release), after a release
   has set the commit frame: that is today's `session?.kind` dependency. `awaitsCommit` absorbs
   that refit's look at the pre-commit document once (interactionSession.ts:289-306).
3. Crop follows: when crop is not null, no crop drag runs, and the document's item for
   `crop.itemId` is an image other than `crop.sourceItem`, the preview becomes `bakeItemScale` of
   it, `fullImageItem` is rebuilt and `sourceItem` records it (useCropSession.ts:160-178). Without
   the record a scaled image would re-bake on every context change, since `bakeItemScale` returns a
   new object then. A document change during a crop drag is followed at the next context change
   after the drag; undo is gated during a crop drag, so this is hard to reach.
4. Image gone: when crop is not null and the document's item is not an image, crop becomes null and
   the gesture idle, with no effects (useCropSession.ts:182-187).

Rows:
- group-rotate commit, a zoom-only context-changed (same state object), then the committed document:
  the frame equals today's (rotation kept; the zoom consumes nothing).
- a selection change during a group drag, then cancel: the frame is fitted to the new selection.
- two context-changed with nothing changed: the identical state object.
- a create session, context-changed with tool select: idle, no effects.
- crop mode, a document edit to the image between drags: the preview follows.
- image gone during a crop drag: crop null, idle, no effects.

**Ending crop mode (E8b).** Three events end it, and each sets the gesture to idle without
resolving a running crop drag:
- Escape (`key`, crop not null, not `inEditableField`, not `heldElsewhere`): when the document's item is an image other
  than `originalItem` and its crop geometry differs from `originalItem`'s, field by field,
  `update-item(itemId, cropGeometry(originalItem))`; `consumed: true`; crop null
  (useCropSession.ts:201-216, 223-237).
- `crop-commit`: write `crop.previewItem` as it stands, which already holds a running drag's last
  move (`update-item` with today's commit changes, when there are any); crop null; no re-resolve
  (useCropSession.ts:189-198).
- Image gone: context-changed rule 4.

One row each, with a crop drag running. Outside crop mode `step` ignores Escape (`consumed: false`).
It also ignores an Escape that a popover, a menu or a dialog takes (`heldElsewhere`, decided by Mike
on 2026-12-04, built straight after E8c): the listener sets it when something was on the Escape stack
as the key went down (`input/escapeStackOpen.ts`, written from the stack's effects) or the event is
already `defaultPrevented`, so the menu closes first whichever listener runs first, and a second
Escape leaves crop mode.
The app's own Escape (editorShortcuts.ts:172-182) then selects the parent node, or clears the
selection and sets the tool to select, which ends a create session through rule 1 (row above).

## 3. Step by step, and what waits for 4.5

E6 is section 4 and E9 is section 6.

**E7, crop drags pure.** Adds `interaction/cropDrag.ts`: `CropMode`, `CropDrag`,
`beginCropDrag(mode, target, pointer, ctx)`, `resolveCropDrag` (section 4), and G7's
`cropFollowsDocument` and `cropCommitChanges`. `useCropSession` keeps its React state, now a mode
and a drag, and its Escape listener. Deleted: `cropSessionRafRef` and its effect, and the
`buildCroppedImagePreviewItem` alias; a field comparison replaces the `JSON.stringify` at
useCropSession.ts:210. Old-shape adapter: `toLegacyCropSession(mode, drag)` returns today's
`cropSession`, with `crop: mode.previewItem.crop` and `activeInteraction` derived from the drag.
The hook returns it from E7 until E9 ports the tests that read it (hook test 2326, 2350, 2384 read
`crop`; 3464 and 3525 read `activeInteraction`). From E7 the test harness maps `crop` from
`previewItem.crop` (stage/testHarness/harnessState.ts:96, the reader C3 left;
e2e/editor.image-crop.spec.ts reads it).

**E8a, sessions and pending presses.** Adds `gestureTypes.ts`, `gesture.ts` and `slop.ts` with
`gesture` (idle, `pending-click`, `pending-marquee`, the nine sessions), `frame` with its commit
rule, and `drilldownSource`; events `begin`, `move`, `release`, `cancel`; all effects but the 4.5
ones. `frame` lands here because `finishSession` writes the group commit's frame today
(hook:614-622, `ownedFrameForGroupCommit`), which no effect could carry. `advanceSessionAtPointer`,
`commitPendingItemGesture`, `commitActiveSession`, `finishSession` and the session half of
`cancelLostGesture` become `dispatch(event)`; the two pending refs and three mirrored `useState`s
go. The press handlers still decide and build their gesture and dispatch `begin`; `beginCreate`'s
adapter mints the new item's id. Render and guides follow section 2. Adapters the hook returns until
4.5: `session` (the gesture when it is one of the nine sessions, else null; hook test 1618 expects
null during a shift press) and `marqueeInProgress` (`pending-marquee` or a marquee session,
hook:885).

**E8b, crop mode, context changes and the frame refit.** Adds `crop`, `frameFittedTo`, the three
`CropDrag` kinds, `key`, `context-changed`, `crop-enter` and `crop-commit`. Only `resolveCropDrag`
is called from `step` here: the crop overlay's adapter calls `beginCropDrag` on the current state's
crop and dispatches `begin`; `beginCropDrag` moves into `step` with `press` in E8c.
`context-changed` replaces four React effects (section 2). Crop drags render at once on every move,
as today (useCropSession.ts:115-121 says why). `useCropSession.ts` is deleted; the hook keeps
returning `toLegacyCropSession`. A wiring test beside its rows: Escape dispatched in the same task as
the event that entered crop mode leaves crop mode (PR 10's C5 row).

**E8c, press decisions.** Adds `press`, `drillClick`, `lastItemPress` and `item-double-press`;
deletes `crop-enter`. `handleItemPointerDown`, `handleStageMouseDown`, `handleItemDoubleClick`, the
ten `begin*` with a press target and `cycleSelectionAtPointer` become one-line adapters that build a
`press`, transliterated in today's order of checks (lock, generator, covered selection, shift,
crop). The stage-surface drill pairing moves in (`isGroupDrillDoubleClick`, hook:116-134, as it
is). `begin` stays, for the body drag that has no press target: `beginDrag(item, pointer)`, which
makes no selection decision (hook:931-934; the hook test calls it 14 times, and nothing else in `src`
does). `beginGroupDrag` is gone: C4 deleted it with the hook divs (PR 10). `beginDrag` and `begin`
go at E9 with the hook test's port. Check the callers when E8c starts. Press adapter with no native event (`nativeEvent` is optional on
`handleItemPointerDown`, hook:1060-1080; many hook tests press without one): `native: false`,
`mods = { shift: shiftKey, ctrl: false, alt: false }`, `button: 0`, `at.canvas` the given point and
`at.viewport` from it with ctx's viewport, `timeMs` from `Date.now()`. With `native: false`, `step`
writes no `lastItemPress` and does not try Alt-cycling, as today's `if (nativeEvent)` guards. The
press handler reads `onToggleSelectNode &&` today (hook:1118, 1139, 1150); `step` cannot see a
callback, so the hook makes it required here (section 7). `cyclesSelection` (section 4) arrives
here, not in E6: today's `isSelectionCycleClick` (hook:139-141) tests `!button`, not `button === 0`,
so a press whose button is undefined counts as primary. Before the switch, a golden row with a
non-primary button shows it changes nothing, or the change is declared.

**Outside until 4.5**, each listed so 4.5 can check it off:
- Item and crop-overlay double-click pairing (`trackPresses`, `pairPress` in the scene, reported as
  `item-double-press` and `crop-commit`).
- `onGuidesChange` and App's guides state (src/App.tsx:84, reset at 168-173), including its reset on a document
  switch, which becomes a context-changed rule once guides live in the state.
- The pan and zoom-box decisions (`isPanGesture`, `readItemPressMode`, `readHandlesTakePress`,
  `passHandlePress`) and their drags in `useCanvasViewport`; the overlays' `button !== 0` guards.
- An item press under a non-select tool becoming a canvas press (scene).
- The two move sources with `isClientPointInsideStage` (hook:760); the `mouseup`, stage `onMouseUp`
  and window `pointerup` release sources; the timestamp dedupe of item and stage presses.
- The wheel handler and stageHandlers.test.ts, which read `StagePointerEvent` (interaction/stageTypes.ts,
  PR 11's name for `CanvasPointerEvent`) and `stage/normalizePixiEvent.ts` (G9d attack, point 2).
- The hover outline (CanvasStage.tsx:231, `gestureInProgress: Boolean(session)`), the undo gate
  (CanvasStage.tsx:176) and the cursor, which read the old returns.
- stage/viewport/useCanvasViewport.test.tsx, ported by the same ledger method as E9.
- The test dispatcher's port: `stage/testHarness/canvasTestApi.ts` survives on PR 13's base, mounted
  by C3's `TestHarness`; since C4 it calls no hook function itself (no `startPanDrag`, no
  `beginGroupDrag`).

**4.5.** Adds `pan`, `zoom-box`, their three effects, `spaceHeld`, `altHeld`, the viewport size
and `serial`; deletes the last transitional events and `native`; makes `release.at` non-null.
Rules it adds:
- The listener records the pointerId of the press and forwards only that pointer's `pointermove`
  and `pointerup` to `step` (today's `isPrimary` filter, hook:865), so the `buttons === 0` rule
  applies only to the gesture's own pointer.
- A zoom box ends when the tool is no longer zoom (context-changed; today stage/viewport/useCanvasViewport.ts:437-442).
- Item pairing calls itemDoubleClick.ts's `pairPress` and `dropIfDragged` (step 1.8), moved next
  to `gesture.ts`; it does not re-implement them. `lastItemPress` becomes its `ItemPress`.
- A press that completes an item or crop pair runs only the double-click (drill, crop entry or crop
  commit). It is not also a press: no selection, pickup, `lastItemPress` or `drillClick` write, and
  the pairing record becomes null (stage/items/PixiItemView.tsx:103-109,
  stage/overlays/PixiImageCropOverlay.tsx:178-191).
  One row each.
- `keydown` is exempt from the listeners' idle early return, or Escape stops leaving crop mode.
- The derived StageView keeps object identity for items the gesture does not touch, with a unit
  assertion (G9d attack, point 5).

The refactor lands first. Each behaviour change then has its own commit after it, declared in the
PR: the chorded release, if Mike takes it (section 5); Hand or Space over crop targets (today crop
targets check only the button); the Zoom tool with a non-left button (today it does nothing,
stageHandlers.ts:38-43); and fractional coordinates for crop and off-stage drags (the refactor
commit floors them at the listener as today; the next commit drops the floor).

## 4. Modifiers (E6) and the stage boundary

```ts
export const NO_MODIFIERS: Modifiers = { shift: false, ctrl: false, alt: false };
export function modifiersOf(e: { shiftKey: boolean; ctrlKey: boolean; altKey: boolean }): Modifiers;
// The one place keys get meaning:
export const snapOff = (m: Modifiers) => m.ctrl;               // every kind; rotations never snap anyway
export const constrain = (m: Modifiers) => m.shift;            // square, axis lock, angle steps, aspect
export const scaleContents = (m: Modifiers) => m.alt;          // corner resize only, never in crop mode
export const cyclesSelection = (m: Modifiers, button: number) => m.alt && button === 0;
export const togglesSelection = (m: Modifiers) => m.shift;    // a press on an item (E8c)

interface InteractionSessionBase {
  kind: InteractionSession['kind']; pointerStart: Point; guides: GuideLine[];
  modifiers: Modifiers;              // required; NO_MODIFIERS at creation
}
// DragSession and GroupDragSession: axisLock: 'x' | 'y' | null; leftClickSlop: boolean (both required).
// Gone: snapDisabled, SessionWithModifiers, shiftConstrain, scaleContents, the six-kind Ctrl list.
export function resolveInteractionSession(session: InteractionSession, pointer: Point,
  modifiers: Modifiers, ctx: { zoom: number }): InteractionSession;  // stores modifiers
export function createMarqueeSession(pointer: Point): MarqueeSession;  // today built inline, hook:681-686
export function resolveCropDrag(mode: CropMode, drag: CropDrag, pointer: Point,
  modifiers: Modifiers, ctx: { zoom: number }): { mode: CropMode; drag: CropDrag };  // E7
```
Three raw keys, not meanings like `snapDisabled`, because Ctrl, Shift and Alt each mean different
things per kind and per phase (Alt cycles on press, scales on a corner resize). Gesture code reads
no Meta key; `editorShortcuts.ts:65` reads `ctrlKey || metaKey` for shortcuts, and the hook
forwards `metaKey` in its synthetic `mouseup` (hook:874). Decision 24 is untouched: group rotation
keeps 15 degrees relative and single items 22.5 absolute under `constrain`; the golden table pins
both.

**Crop reads Ctrl and Shift only.** Today crop's moves take `{ ctrlKey, shiftKey }`
(useCropSession.ts:328-331), its full-image resize and rotate pass only `snapDisabled` and
`shiftConstrain` (375-379, 402-406), and its release builds no Alt (hook:830-834). With `scaleContents
= m.alt`, a raw Alt would make an Alt+corner drag of the full image proportional and scaling. So
crop resolves its inner session with `{ ...mods, alt: false }`, on moves and on release: in E6 inside
useCropSession, from E7 inside `resolveCropDrag`. Before E6's signature change, on today's code,
record golden rows 'alt z1' for crop-full-resize, and 'ctrl' rows for rotate, group-rotate and
crop-full-rotate (named 'ctrl' to sit beside those families' 'free' and 'shift'). From E7 the
golden harness's `runCropFull` calls `resolveCropDrag` with the variant's full modifiers, so the Alt
rows check the masking itself rather than a copy of it. Plus one `resolveCropDrag` row: Alt on a
corner equals no key.

The release rule is per family: a session resolves its release with the modifiers stored by its last
move (`session.modifiers`, ignoring the release's), a crop drag with the release event's own Ctrl
and Shift. `step` writes both. One row pins each, with the last move's keys different from the
release's (no golden row or hook test separates them today).

Stage boundary (E6, after C2 to C4): `buildStageDerivedState`, `PixiCanvasScene` and the reader of
the session that C3 left for e2e (the `TestHarness` mount, whose `harnessState.ts` reads it) take
`session: InteractionSession | null` and `cropSession: ImageCropSessionState | null` (E7 then
changes the latter to `CropMode` plus the crop drag) and narrow by `kind`. On PR 13's base
CanvasStage.tsx has 6 `as never`: 216 and 217 (buildStageDerivedState), 317 and 337
(PixiCanvasScene), and 362 and 376 (the `TestHarness` mount, which replaced the CanvasStageDebug
mount in C3; C4 deleted CanvasTestHooks with its two). E6 removes all six.
`stageDerived.ts:69` reads `Boolean(params.session?.shiftConstrain)` for the group-rotate overlay;
it becomes `constrain(session.modifiers)`. Tests that built partial literals use the `create*Session`
functions, `createMarqueeSession` included. The harness keeps mapping crop to `'image-crop'`
(harnessState.ts:74; e2e reads `sessionKind`). 4.5 replaces both props with one `StageView` derived from the state.

## 5. Where each behaviour choice is encoded

| Choice | Encoded in | Kept | Alternative |
|---|---|---|---|
| Chorded buttons | The release source. `step`: any `release` ends the gesture; a `move` with `buttons !== 0` is a move. | Today's through E9: a right click (its `mouseup`) ends a left drag. 4.5's choice is held for Mike (section 9, Q3). | 4.5's `pointerup` only, so the drag runs until the last button is up; it must then also `preventDefault` `contextmenu` while not idle. |
| Lost release | `step`: section 2. | As today. E1: the first move after each release outside the window had `buttons: 0` (24 of 24), releases the window did see; the truly lost release was injected by CDP with `buttons: 0`. | Commit at the last known point. |
| Release over a disabled control | E8: the adapter keeps PR 3's window `pointerup` (hook:864-877) turned into a release at floored coordinates, primary pointer only; a release in idle is a no-op, so the `mouseup` after it finds nothing. 4.5: `pointerup` is the only release. | Floor until 4.5, then a separate commit drops it (section 3). Crop and off-stage drags then move by up to 1 CSS px at fractional input (E1 fact 3). | Floor every event: crop stays byte-identical but in-stage drags, fractional today, coarsen. |
| Double-click windows (decision 17) | Drill (E8c): today's rule moved into `gesture.ts`, 500 ms `<=`, 6 px `<=`, both left button, same group and item, not broken by other presses. Item (4.5): itemDoubleClick.ts as it is, 400 ms `<`, 6 px `<=`, adjacent `serial`, dropped by a held move (`dropIfDragged`), cleared by an Alt press. | Both as they are through 4.5. 4.5 keeps "any press on the page breaks an item pair" by numbering every window `pointerdown` and carrying it as `press.serial`; rows state serials explicitly. | One 400 ms rule and dropping the page-wide break, after E9, if Mike asks. |
| Click slop comparisons | `slop.ts`: one named function per site, table below. | Today's comparators and units. | One function, declared as a change at exactly the threshold. |
| Escape | `step` on `key`: section 2, ending crop mode. A session goes on. | As today. | Escape also cancels a session: not in this programme (Q10). |
| Right press | 4.5: `step` ignores `press` with `button === 2` (today Pixi sends `rightdown`, not `mousedown`, so no handler sees it). | As today. | None proposed. |

The slop sites, with `PICKUP_DRAG_THRESHOLD = 3` (interactionSession.ts:208). Thresholds over
zoom are screen pixels measured in canvas units:

| Name | Where | Comparator | Threshold |
|---|---|---|---|
| `leftSlop` | pending press leaves its slop, hook:657 | `>=` | 3 / zoom |
| `stayedClick` | pending release, hook:801; `withinClickSlop`, interactionSession.ts:850-856, latched by `leftClickSlop` | `<` | 3 / zoom |
| `vertexMoved` | a vertex click selects the vertex, hook:621-622 | `>` | 3 / zoom |
| `lineTapStayed` | a line's "+" tap commits nothing, interactionSession.ts:1211-1217 | `<=` | 3 / zoom |
| `createStayedClick` | interactionGeometry.ts:709 and interactionSession.ts:1136 (`CREATE_CLICK_THRESHOLD = 4`, interactionGeometry.ts:50) | `<=` | 4 / zoom |
| `axisLock` | Shift locks an axis, interactionSession.ts:899 and 965 (`SHIFT_AXIS_LOCK_DISTANCE = 6`, :211) | `>=` | 6 / zoom |
| `pairDragged` (4.5) | stage/items/itemDoubleClick.ts:51 | `>=` | 3 client px, no zoom |
| `zoomBoxPastMin` (4.5) | either axis, stage/viewport/useCanvasViewport.ts:54-58, again on release at 406 and 412 (`ZOOM_BOX_MIN_DRAG = 4`, :33) | `>=` | 4 viewport px |

Only create uses 4. The pairing distances (6 px, `<=`) are part of the pairing rules above.

## 6. Table tests replace the hook test (E9)

`interaction/gesture.test.ts` folds `step` with a helper of about 30 lines and no React:
```ts
type CtxPatch = Partial<Pick<GestureContext, 'tool' | 'document' | 'selectedNodeIds' | 'viewport' | 'spaceHeld' | 'altHeld'>>;
type Script = Array<GestureEvent | { ctx: CtxPatch }>;  // a ctx entry is a rerender
function play(ctx: GestureContext, script: Script, from = IDLE_STATE): Array<StepResult>;
```
A ctx entry never sets `scene`: `play` recomputes it with `deriveScene`, dispatches
`context-changed`, and records that dispatch as the entry's slot. After each event `play` applies
`select`, `select-exactly` and `toggle-select` to `ctx.selectedNodeIds`, rebuilds the scene and
dispatches `context-changed`, as the store and the rerender would; that dispatch emits nothing, and
the state it returns is the one recorded for the event. Without this a second marquee move touching
the same nodes would list a second `select-exactly`.

A row names the old test (or matrix id), the context, the script, the effects of each event in
order (all of them, so a stray effect fails), and what to read: `last`, and `states`, keyed by
script index, for reads between events. A read is `{ gesture?: Partial<Gesture>; guides?;
drilldownSource?; crop?: Partial<CropMode> | null; frame?; consumed? }` or `{ sameAs: index }`, which
compares with the state at another index (the 'before' and 'dragged' patterns of hook tests 3430 and
3488). Fixture helpers build `at(x, y)` samples from canvas points with the row's zoom and pan.
Example, porting "at 800% a 16-screen-pixel drag of an unselected item moves it":
```ts
row('click-thresholds: at 800% a 16-screen-pixel drag of an unselected item moves it', {
  ctx: ctxOf({ items: [rect('r', 200, 120, 120, 80)], zoom: 8 }),
  script: [press(item('r'), at(220, 140)), move(at(222, 140)), release(at(222, 140))],
  effects: [[select('r')], [], [updateItem('r', objectContaining({ x: 202, y: 120 }))]],
  last: { gesture: 'idle', guides: [] },
});
```
One test runs every row twice and requires deep-equal states and effects, which pins purity.

**The ledger** is keyed on the run-time test titles at E9's base commit, restated when E9 starts.
On PR 13's base the file has 115 static `it(` and 121 tests at run time (b5 had 114 and 120; PR 11's
step 4.4 added 'adds its window listeners once for a gesture, not again on each render of it'): two
`it(` inside the loop at hook test 3080 run over four cases. Each title gets one fate:
- A row.
- A hook wiring test, kept beside the table: events reach `step` once; the marquee holds through
  its first move without a frame; a gesture end, and a press that starts a session, render at once;
  an emptied or still-empty guide list reaches `onGuidesChange` at once and non-empty guides once
  per frame (hook test 226, 1108, 1326, 1345, 2633, 2947); effects call the callbacks; one
  `onSelectNodes` per selection change across consecutive marquee moves; blur and `pointercancel`
  dispatch `cancel`; `inEditableField` is computed from the target; `consumed` stops the key event;
  a press after a selection change sees it; context-changed is dispatched from the layout effect,
  and a rerender with unchanged inputs dispatches nothing. PR 3's window `pointerup`: one release at
  floored coordinates; a non-primary `pointerup` is ignored; after the stage's release the window
  `pointerup` and `mouseup` find idle and do nothing (titles at 3488, 3543 and 3574).
- Kept until 4.5 removes the second move source, then deleted in 4.5's ledger: 'ignores window
  mousemove while the pointer remains inside the stage bounds for stage-owned drags', 'applies each
  move of an overlay-owned drag once, from the stage, while it stays inside the stage', 'advances
  overlay-owned resize sessions from stage moves, not window moves, inside the stage', and
  'advances a crop gesture from window moves inside the stage'. 'commits an active drag on window
  mouseup even when the release stays inside the stage' and 'clears a pending marquee on stage
  mouseup when the release stays inside the stage' become release rows.
- Derived values: tests of `renderedSelectionFrame`, `renderedGroupBounds`, `renderedItems`'
  `selectableNodeId`, `renderedSelectedItems`, `selectionLocked` and `selectionHasGenerator` stay as
  hook tests until 4.5's StageView. Tests of `marqueeInProgress` become `gesture.kind` reads.
- Deleted: 'keeps rotated group preview frames aligned across all resize handles' (TR/RT-1; it
  ends in `toBeTruthy`), with groupTransforms.test.ts's handle list extended to all eight handles,
  unless an earlier step has done it.

The 14 tests that call `handleItemDoubleClick` (16 calls) become `item-double-press` rows,
rewritten as two timed presses in 4.5. The 7 `lastDrilldownSource` assertions (6 tests) read
`drilldownSource`.

**Breaks.** The port runs topic by topic, one commit each. Each topic applies at least three breaks
from a fixed list to `step`: flip one comparator in `slop.ts`; drop the last effect of a release;
resolve a session's release with the release's modifiers instead of the stored ones; make
`context-changed` run no rule. In that commit the hook test is still present and reaches `step`
through the hook, so each break runs against the old tests and the new rows: every row mapped from
an old test that the break fails must fail too. The ledger records both failing sets. Coverage of
`gesture.ts` by the table is measured before and after.

## 7. Declared differences

Each is a change from today's behaviour (or from this design's first draft), stated in the PR that
makes it, with its pin.

1. **begin ends a pending press (E8a).** Today a pending item gesture survives a `begin*`
   (hook:931-934 leaves the pending record set) and a release inside the slop then runs its click.
   `begin` replaces the gesture. Pin: the 'begin over a pending click' row (section 2).
2. **A press that starts a session, and the slop exit, render at once (E8a).** Today
   `updateSession` defers them to the next frame unless the session is null or a starting marquee
   (hook:291-311); window listeners and the undo gate then follow one frame sooner. Pin: the hook
   wiring test 'a press that starts a session renders before the next frame'.
3. **Hit tests read `renderedItemsOf(state, ctx)` (E8c).** In crop mode they hit the crop preview,
   as today's `renderedItems` does (hook:242-258, read at 1030). This keeps today's behaviour; it
   differs from the first draft, which read `ctx.scene`. Pin: a row that Alt-cycles in crop mode
   over the cropped image and hits it where the preview is.
4. **A body-press drag starts from ctx's item (E8c).** Today `createDragSession` receives the item
   object Pixi handed in, which can be one render behind after a nudge or an undo. Targets carry ids,
   so `step` takes the document's item. A fix for the scene-lag case only. Pin:
   `e2e/editor.scene-handler-lag.spec.ts` in the gate. Two more of the same kind (planning session,
   2026-12-04), each pinned by a row of `gesture.press.test.ts`: (a) a body press on an item the
   document no longer has records the press and may Alt-cycle, but selects and drags nothing;
   (b) `item-double-press` reads hidden and locked from the document's item.
5. **`onToggleSelectNode` is required on the hook (E8c).** Today, without it, a Shift press on a
   selected item starts a plain drag and on an unselected one a pickup (hook:1118, 1139, 1150).
   The app always passes it (CanvasStage.tsx:162). This needs one edit to the hook test before E9:
   `createHookParamsBase` (hook test 138) passes `vi.fn()` instead of `undefined`. The four other
   tests that call the hook pass a callback too (pr-13b.md, E8c commit 2). No test presses
   an item with Shift without the callback (the three Shift tests without it use the marquee or
   `beginDrag`). Pin: typecheck, and the hook test's shift-toggle tests pass.
6. **A created item keeps one id for the whole gesture (E8a).** Today every create move mints a new
   id (`createBaseItem`, documentDefaults.ts:107, reached from `getCreatePreview` and
   `buildCreatedItem`), so the preview remounts its Pixi view on every move (the item layer keys by
   `item.id`, stage/items/PixiItemLayer.tsx:98) and the added item mounts fresh. With the id minted once at the
   listener, the preview updates in place and the added item can take over the preview's view.
   Golden output is unchanged: create rows serialise no id. Pin: a row whose `add-item` id equals
   the starting event's id, and the e2e create specs in the gate.

## 8. Commit plan

- **E6.** (1) Re-anchor this document to PR 13's base, after PR 11's rename: paths, line numbers,
  the cast count, the hook's callbacks after B6, the hook test's titles and count, the callers of
  `beginDrag` and `beginGroupDrag`. (2) On today's code, the golden rows of section 4. (3)
  `Modifiers` and its meanings; `resolveInteractionSession` stores them; crop masks Alt;
  `stageDerived` reads `constrain`; `createMarqueeSession`. (4) Sessions typed at the stage
  boundary. Proof: golden table byte-identical, hook test untouched.
- **E7.** (1) `cropDrag.ts` with `resolveCropDrag` table tests (each kind; Ctrl, Shift, Alt on a
  corner). (2) useCropSession on it, `toLegacyCropSession`, the deletions of section 3. (3)
  `runCropFull` calls `resolveCropDrag`. Proof: golden byte-identical, hook test untouched,
  image-crop e2e.
- **E8a.** (1) `gestureTypes.ts`, `gesture.ts`, `slop.ts`; `pickup`, `itemId`, required
  `awaitsCommit`; `step` for sessions, pending presses, the frame's commit and `drilldownSource`,
  with rows for begin, release, the pickup rule and purity. (2) The hook dispatches, with the render
  and guides rules and the `session` and `marqueeInProgress` adapters; declared differences 1, 2, 6.
- **E8b.** (1) Crop mode, `frameFittedTo`, `key`, `context-changed`, `crop-enter`, `crop-commit`,
  with their rows. (2) The crop overlay's adapter; `useCropSession.ts` deleted.
- **E8c.** (1) `press`, the drill rule, `drillClick`, `lastItemPress`, `item-double-press`,
  `renderedItemsOf`, `newItemId`; `crop-enter` deleted. (2) The press adapters, the
  no-native-event rule, `onToggleSelectNode` required; declared differences 3 to 5.
- **E9.** One commit per topic (rows, deletions, ledger, breaks); then `beginDrag`, `begin` and the
  adapters the port no longer needs go; coverage before and after in the PR.
- **4.5.** The refactor first (section 3's rules, the "Outside until 4.5" list checked off), then one
  declared commit per behaviour change.

Every new file joins `requiredParameterDirectories` (eslint.config.js:160) in the commit that
creates it. E8a to E8c each prove themselves by the hook test passing untouched (E8c with its one
fixture edit) and the full gate.

## 9. Decisions on the twelve questions

1. Both points on the sample: yes; the listener derives one from the other with ctx's viewport.
2. The pickup is the bare session, with section 2's rule. The pending click's drag is built at the
   slop exit, as today.
3. Chorded buttons: **held for Mike, at 4.5.** Today's rule stays through E9; 4.5's "until the last
   button is up" is a behaviour change, brought to Mike then, with `contextmenu` handled.
4. Release modifiers stay per family through E9. Unifying them is a behaviour change, not in this
   programme unless Mike asks.
5. Modifier keys pressed mid-drag stay ignored.
6. Meta: **held for Mike.** `Modifiers` keeps three keys through E9. If he wants Cmd to turn
   snapping off on macOS, it is one field and one line in `snapOff`, declared, with a row.
7. Item pairing in 4.5 keeps the page-wide break through `press.serial`; rows state serials.
8. Crop drags keep rendering on every move.
9. Effects stay an intent union through 4.5; `add-item` carries the event's id, and key
   consumption is the `consumed` flag, not an effect.
10. Escape cancelling a session: **held for Mike, as an option**; not in this programme.
11. The transitional `begin`: yes, narrowed as in section 2, kept until E9 for the body drags.
12. `drilldownSource` stays in the state.

## 10. Corrections to the first draft's facts

On b5 the hook test had 114 static tests and 120 at run time, not 111 (PR 3 added b5's 3472, 3527
and 3558; two run over four cases at b5's 3064); the plan's E9 row (plan-to-a-2026-12-03.md:328)
has since been corrected to 120. `lastDrilldownSource` is 7 assertions in 6 hook tests, plus, on
PR 13's base, three reads through C3's harness, e2e/editor.groups.spec.ts:438, 487 and 540
(useCanvasDebugSnapshot.test.tsx went with C3). Only create's slop is 4 px. E1's 24 of 24 were releases the window
saw. Meta is read by editorShortcuts.ts:65. Escape also writes crop geometry back. `step` would
have reached `crypto.randomUUID()` through the create builders.

## 11. Re-anchor to PR 13's base (E6, commit 1)

Base 5155466: PR 11's stage regroup with main merged in (PRs 1 to 5, 7, 8 and 10). Everything above
now cites it. What moved since b5:

- Paths (PR 11, step 4.1): `stage/itemDoubleClick.ts` is `stage/items/itemDoubleClick.ts`; the item
  pairing of `PixiItemLayer.tsx` is in `stage/items/PixiItemView.tsx` (4.2's split), its `key` in
  `stage/items/PixiItemLayer.tsx`; `PixiImageCropOverlay.tsx` is under `stage/overlays/`;
  `useCanvasViewport.ts` and its test under `stage/viewport/`; `canvasTestApi.ts` under
  `stage/testHarness/`; `normalizePixiEvent.ts` from `renderer/` to `stage/`. `CanvasPointerEvent` is
  `StagePointerEvent` in `interaction/stageTypes.ts` (4.4).
- The hook: unchanged to line 377. From 555 on it is 14 lines shorter (4.4 deleted `getCurrentPointer`:
  window moves and releases read `getCanvasPointerFromClient`, the client point less the canvas
  element's rectangle, null without a canvas element), at 931 11 shorter (the listener effect
  gained three comment lines), and from 935 on 23 shorter (C4 deleted `beginGroupDrag`).
- The hook test: 115 static tests and 121 at run time (PR 11 added one); a line before 290 has a number
  2 smaller than on b5, a test after it a number 15 or 16 larger. `beginDrag` is called 14 times, `handleItemDoubleClick` 16
  times in 14 tests; 7 `lastDrilldownSource` assertions in 6 tests; no fake timers.
- Callers: `beginDrag` has none outside the hook test (CanvasStage.test.tsx mocks it; e2e's
  `__BB_TEST__.beginDrag` is canvasTestApi's own function). `beginGroupDrag` is gone (C4).
- The stage boundary: 6 `as never` in CanvasStage.tsx, not 4 (section 4). C3 replaced the debug
  snapshot with the read-only harness, which still takes `session` and `cropSession`: the session
  reader is `TestHarness` and `stage/testHarness/harnessState.ts` (crop at 96, `'image-crop'` at 74),
  so E6 types three consumers, as planned, and E7's `crop` mapping lands in `harnessState.ts`.
- Other lines: CanvasStage.tsx 162, 176, 231; stageDerived.ts:69; interactionGeometry.ts:50 and 709;
  eslint.config.js:196; the plan's E9 row is at 328 and says 120. Unchanged: useCropSession.ts,
  interactionSession.ts, the viewport hook, stageHandlers.ts, documentDefaults.ts.
- B6 (PR 9, merged in with PR 11's head 41855422) changed none of the hook's callbacks: still
  `onGuidesChange`, `onSelectNode`, `onSelectNodes`, `onToggleSelectNode?`, `onUpdateItem`,
  `onUpdateItems?`, `onAddItem`, `onSetActiveTool`, `onSelectPolygonVertex?`, wired by CanvasStage.tsx
  as before. It moved the shortcuts into one module listener, `src/app/editorShortcuts.ts`: the undo
  gate is read at 84, Meta at 65 and Escape is 172-182, with the same rules. App's guides state is at
  App.tsx:84, its reset on a document switch at 168-173.
- E8b's same-task Escape wiring test (PR 10's C5 row) arrived with main and is in section 3.

Departures accepted while E6 and E7 were built (planning session, 2026-12-04):

- `Modifiers`, `NO_MODIFIERS`, `modifiersOf` and the meanings live in `interaction/modifiers.ts`,
  which is under the required-parameter rule; E8a's `gestureTypes.ts` imports them from there.
- The stage boundary's crop prop is `cropMode: CropMode | null` (`buildStageDerivedState`,
  `PixiCanvasScene`, `TestHarness`), not `cropSession`; CanvasStage's undo gate reads `cropDrag`.
  The hook returns `cropMode` and `cropDrag`, and `cropSession` (`toLegacyCropSession`) until E9.
- `cyclesSelection` waits for E8c (section 3, E8c), which first adds a golden row for a non-primary
  button.
- Escape compares the image's crop geometry field by field (`cropEscapeChanges`), not by
  `JSON.stringify`. Equal geometry whose keys are in another order is no longer written back. The
  reducer recorded no undo step for that write, but it made the document a new object. Pinned by
  `cropDrag.test.ts` and `useCanvasInteractionSession.cropEscape.test.tsx`, which also pins that
  Escape with nothing changed leaves the undo stack and the document as they were.
