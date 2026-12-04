# Bugs: fonts and start-up

Branch `claude/bugs-fonts-startup`, from `origin/main` at `f50d233e`. Two bugs
from the programme's bug follow-up list: B4 (a bold text's saved font
reference depends on load order) and B5 (start-up waits behind the
background fonts).

| Step | Commit | Checks | Open |
| --- | --- | --- | --- |
| B4, tests first | `e986bff0` | The `it.fails` case in `src/test/fontListReferences.test.ts` became plain tests: bold Barlow in each of the six orders the Barlow, Barlow Extrabold and Barlow Black groups can load in (Barlow is the only reference), a saved document holding a Barlow Black reference (dropped once both are in), bold Barlow Light whose Barlow SemiBold has not loaded yet (its reference stays; the document is left the same object when the fonts arrive in order), and an uploaded Barlow Black (kept). Against main's reducer 6 of the 10 tests in the file fail: the four orders that load a heavier weight before Barlow, the saved document, and the weight not loaded yet. | None. |
| B4, fix | `b834da4d` | `reconcileFontReferences` (`src/editor/core/editorReducer.ts`) drops a reference to a bundled family that has loaded and that no text is drawn with (`withoutUndrawnBundledWeights`); every other unused reference is already dropped by the normalizer, so this only ever removes a heavier weight bold was drawn in until the weight it is drawn in loaded. A weight not loaded yet keeps its reference (no back and forth while fonts load); uploaded files keep theirs (storage keeps a file only while something references it, and loading fonts is no edit of the user's). The look-up of the font list runs only when some bundled reference is not drawn. The 190-reference snapshot test (text without bold) passes unchanged: no reference in it changed. tsc -p ., eslint on both files, vitest on `src/test/fontListReferences.test.ts` and `src/editor/{core,document,fonts,persistence,actions}`: 58 files, 1,275 passed. | A saved document holding a stale bundled reference gets the corrected one on the first action after its fonts load, so it counts as changed (`hasUnsavedChanges`) from then on, as one missing a reference does today. Uploaded heavier weights still keep a reference the order of uploads gave them (deliberate, see the fix). The order of references inside `document.fonts` still follows the order they were added in (a list, compared in order by `documentContentsEqual`); which references it holds no longer depends on load order. |
| B5, measurement | not run | Script ready (headless Chromium, CDP Network events: protocol, queued, started, end per request; three cold and three warm loads, one cold load at 150 ms latency and 9 Mbit/s). The deployed site is `https://mucow24.github.io/billboard-builder/` (repository Pages settings), deployed from `f50d233e`, this branch's base. | Waiting for a browser slot. |

## PR description draft

## Problem

A document's saved font references for bold text depend on the order the
bundled fonts happen to load in, and the editor's start-up may wait behind
the background font downloads before its renderer can start.

## What changes

- **B4.** A reference to a bundled heavier weight that bold text is no longer
  drawn in is dropped once the weight it is drawn in has loaded, so which
  references a document holds no longer depends on load order. What any
  document draws does not change; a document saved with a stale reference
  (for example bold Barlow referencing Barlow Black) gets the corrected one
  on its next save. Uploaded files keep every reference they have.
- **B5.** To follow the measurement of the deployed site.

## Tests

- `src/test/fontListReferences.test.ts`: the `it.fails` case is now plain
  tests, one per load order, plus a saved document, a weight not loaded yet,
  and an uploaded weight. The 190-reference snapshot is unchanged.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
