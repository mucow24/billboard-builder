# Architecture

A map of the code: what each directory owns, what it may import, how an edit and an export flow, and the rules every change keeps. The decisions behind each part are in `docs/`:

- `docs/document-model.md`: how a file is read, normalized and edited.
- `docs/rendering.md`: fonts, bold, emoji, line breaking, text layout, how the canvas draws text, the stage's textures, images and frames.
- `docs/svg-export.md`: SVG export's text, filters and refusals.
- `docs/document-library.md`: the working copy, the library, storage and their invariants.
- `docs/canvas-interaction-matrix.md`: canvas interaction scenarios and the browser-test contract.

## Map

Each directory of `src/editor` is a layer. Which may import which is one table, `layerTable` in `eslint.config.js`, and lint holds every file under `src` to it, tests included. The last column below is that table (`src/test/docs.test.ts` checks it). It is not an order: `io` may not import `core` or `state`, nor `text` import `generators`, though each sits above them.

| Directory | Owns | May import |
| --- | --- | --- |
| `color` | Colour parsing, CSS colour names, colour matrices, shadow paint | nothing |
| `generators` | The nine pattern generators, each with its own parameter types and limits | `color` |
| `document` | Document types, schema, normalizer, defaults, the scene graph, rich text tags | `color`, `generators` |
| `geometry` | Pure geometry: render boxes, transforms, handles, snapping, shape drawing data | `document` |
| `core` | Editor state, actions, the reducer, selectors, selection commands, tool hotkeys | `document` |
| `state` | The editor store, history commands, image load status | `document`, `core` |
| `fonts` | The font registry and loader, the font list, the emoji fallback, Google Fonts | `document` |
| `persistence` | IndexedDB stores and services: working copy, library, favourites, uploaded fonts, set-aside records | `document`, `fonts` |
| `text` | Text measurement, line breaking, layout, shaping, glyph outlines | `color`, `document`, `geometry`, `fonts`, `persistence` |
| `input` | Keyboard and pointer-focus helpers | nothing |
| `actions` | What the UI asks for, as plain functions and small stores: library, files, fonts, favourites, autosave, app status | `color`, `generators`, `document`, `geometry`, `core`, `state`, `fonts`, `persistence`, `text`, `io` |
| `io` | PNG download, SVG export, image and project file import, library previews | `color`, `generators`, `document`, `geometry`, `fonts`, `persistence`, `text` |
| `rendering` | The canvas: `CanvasStage`, the Pixi stage (`stage/`) and canvas gestures (`interaction/`) | `color`, `generators`, `document`, `geometry`, `core`, `state`, `fonts`, `text`, `input` |
| `ui` | Toolbar, tool palette, inspector, layers, favourites, font menu, dialogs, popovers | `color`, `generators`, `document`, `geometry`, `core`, `state`, `fonts`, `persistence`, `input`, `actions` |
| `src/app` | Startup, shortcuts, clipboard, persistence hooks, the error boundary, the tab lock | everything |

- `rendering` and `ui` never import each other. `actions` never imports `rendering`: a rendering handle an action needs, such as the stage the PNG export draws from, is passed to it as an argument.
- Nothing in `src/editor` imports `src/app`, `App.tsx` or `main.tsx`; only tests import `src/test`.
- Inside `rendering`, `interaction` never imports `stage`. Only `stage` imports Pixi (`pixi.js`, `@pixi/react`, `pixi-filters`).
- Imports that break the table are listed beside it, each with the step that removes it, and the lists may only shrink (`src/test/lintGuards.test.ts`).

## State

- `useEditorStore` (`state/store.ts`) holds `editor`, an `EditorState` (`core/editorState.ts`): the `document`, the `session` (tool, selection, font list, missing fonts), the undo `history` and the `interactionSnapshot` a gesture commits from. Beside it: whether a canvas gesture is under way, and the store's actions.
- `useDocumentLibrarySession` (`actions/documentLibrarySession.ts`): which library document is open, and what the library lists (`docs/document-library.md`).
- `useFavorites` (`actions/favorites.ts`), `useAppStatus` (`actions/appStatus.ts`) and `useShellStore` (`ui/shellStore.ts`, UI state that belongs to no document).
- Font state is module state of `fonts/fontRegistry.ts` (`docs/rendering.md`).

## Flow

- An edit is an `EditorAction` (`core/editorActions.ts`) dispatched to the store. `reduceEditorState` applies it; every document it produces passes the normalizer (`docs/document-model.md`), and the history keeps the undo step.
- Components read the stores themselves. The stage draws the document; canvas gestures are under "Interaction" below.
- The working copy is autosaved after a change (`useCanvasPersistence`, `autosaveWorkingCopy`). Only `actions/documentLibrary.ts` writes the library.
- PNG export (`exportPng` in `actions/fileActions.ts`) draws from the stage it is handed. SVG export (`runSvgExport`) builds the file from the document, with text laid out by `layoutText`, as the canvas lays it out (`docs/svg-export.md`).

## Dead code

The gate runs knip twice with `knip.json`: `npx knip` counts tests and e2e as users of an export, and `npx knip --production` does not, so an export that only a test calls fails the gate. The one exemption is a JSDoc `@internal` tag on a seam a test truly needs: a reset of module-level state between tests, or a type only the e2e suite reads. Otherwise delete the export, or stop exporting it.

Knip cannot see these, so they stay unguarded and are checked by hand whenever one is added or its last caller goes:

- The members of the Zustand stores, `EditorStoreState` in `src/editor/state/store.ts`, `DocumentLibrarySessionState` in `src/editor/actions/documentLibrarySession.ts`, `FavoritesState` in `src/editor/actions/favorites.ts` and `ShellState` in `src/editor/ui/shellStore.ts`: each needs a caller outside tests.
- The editor's actions, the `EditorAction` union in `src/editor/core/editorActions.ts`, with their cases in `editorReducer.ts`: each needs something outside tests that dispatches it.

Every member and action on both lists had a production caller when the check was added (step 2.5 of the plan to A, December 2026).

## Shell rules

- App, stage, and inspector shells should orchestrate rather than own large amounts of behavior.
- Extract pure logic before splitting JSX when refactoring large modules.
- Inspector derivation, labeling, and edit-payload helpers belong in pure UI helper modules, not in `PropertiesPanel`.
- `PropertiesPanel` is a shell-only entrypoint that owns tab and scroll wiring while internal inspector modules own layers and selection editing behavior.
- Components read the stores themselves rather than take what they show as props. A selector returns something already in the state (a document, a list it holds, an action) or a primitive computed from it; one that builds a new array or object would render on every change of the store. Lists derived from the state are built in `src/editor/ui/editorHooks.ts`, with useMemo. UI state that belongs to no document, such as the groups collapsed in Layers, is in `src/editor/ui/shellStore.ts`.
- Avoid optional fallback APIs that duplicate behavior across hooks or layers.

## Refactor stop conditions

- Remove duplicate implementations instead of leaving compatibility copies behind.
- If a module becomes a behavior sink, split it before adding more responsibility.
- If a new helper does not reduce duplication or clarify ownership, do not add it.

## Interaction

Every canvas gesture, from a press to its commit, is one pure state machine. What each part owns, under `src/editor/rendering`:

- `CanvasStage.tsx`: the shell. It composes the viewport, the hook, the scene and the harness, and runs the machine's effects (`run`, one switch onto the store's and the viewport's actions).
- `interaction/useCanvasInteraction.ts`: the hook. It feeds the machine from one event source, mounted once: the scene's presses, the window's `pointermove`, `pointerup`, `pointercancel`, `blur` and `contextmenu`, a capture-phase `pointerdown` that numbers presses, and the document's capture-phase `keydown` and `keyup`: Escape cancels a running gesture first, then ends crop mode; modifier keys re-step the gesture. It returns `{ state, view, press }`.
- `interaction/gestureMachine.ts`: the machine's store (`useGestureMachine`); nothing else writes the state.
- `interaction/windowPointer.ts`: window pointer events as gesture events. A gesture belongs to the pointer and the button that pressed; a move whose buttons let that button go is its release; points keep their fractions.
- `interaction/gesture.ts`: `step(state, event, ctx)`, pure, giving the next state and its effects. Its rules: `gesturePress.ts` (what a press starts), `gestureDrags.ts`, `gestureCrop.ts`, `gestureContext.ts` (what a change of tool, selection or document drops; Escape's cancel), `gestureViewport.ts` (pan and the zoom box), `itemDoubleClick.ts` (pairing presses). Types in `gestureTypes.ts`, thresholds in `slop.ts`, keys in `modifiers.ts`.
- The sessions `step` drives: types in `interactionSession.ts`, then `createSession.ts`, `resolveSession.ts` and `commit.ts`; one item's geometry in `solvers.ts`, a selection's in `groupTransforms.ts` and `selectionFrame.ts`, new items in `createdItem.ts`, crop in `cropDrag.ts` and `imageCropGeometry.ts`, hits in `interactionHitTesting.ts`.
- `interaction/stageView.ts`: `deriveStageView(scene, state)`, what the stage draws: the items with their previews, guides, crop mode, cursor and overlays. Items a gesture does not touch keep their identity.
- `stage/viewport/`: zoom and pan arithmetic (`viewportMath.ts`), the wheel and Space (`useCanvasViewport.ts`).
- `stage/testHarness/`: what e2e uses on `window.__BB_TEST__`: reads (`state()`, `.point()`), a synthetic pointer dispatcher (`canvasTestApi.ts`, wrapped by `e2e/support/canvas.ts`), the proof kit's capture and renderer stats (`SceneProbes.tsx`). Only the dev server, Vitest and the e2e build (`VITE_BB_TEST=1`) hold it (`scripts/check-bundle.mjs`). Production keeps one seam for it: `textCanvasCount.ts`.

Rules:

- Gesture state, resolution and commit math stay in pure functions under `interaction/`, not in hooks or stage components.
- Under `interaction/` and `geometry/` no parameter, field or member is optional or defaulted, tests included, and no file is over 600 lines (`eslint.config.js`).
- `step` is tested by table tests, one file per topic (`gesture.<topic>.test.ts`, helpers in `src/test/gestureTable.ts`); the hook by wiring tests; what the user does by e2e, as `docs/canvas-interaction-matrix.md` lists.
