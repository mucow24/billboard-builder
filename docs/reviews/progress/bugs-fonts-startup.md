# Bugs: fonts and start-up

Branch `claude/bugs-fonts-startup`, from `origin/main` at `f50d233e`. Two bugs
from the programme's bug follow-up list: B4 (a bold text's saved font
reference depends on load order) and B5 (start-up waits behind the
background fonts).

| Step | Commit | Checks | Open |
| --- | --- | --- | --- |
| B4, tests first | `e986bff0` | The `it.fails` case in `src/test/fontListReferences.test.ts` became plain tests: bold Barlow in each of the six orders the Barlow, Barlow Extrabold and Barlow Black groups can load in (Barlow is the only reference), a saved document holding a Barlow Black reference (dropped once both are in), bold Barlow Light whose Barlow SemiBold has not loaded yet (its reference stays; the document is left the same object when the fonts arrive in order), and an uploaded Barlow Black (kept). Against main's reducer 6 of the 10 tests in the file fail: the four orders that load a heavier weight before Barlow, the saved document, and the weight not loaded yet. | None. |
| B4, fix | `b834da4d` | `reconcileFontReferences` (`src/editor/core/editorReducer.ts`) drops a reference to a bundled family that has loaded and that no text is drawn with (`withoutUndrawnBundledWeights`); every other unused reference is already dropped by the normalizer, so this only ever removes a heavier weight bold was drawn in until the weight it is drawn in loaded. A weight not loaded yet keeps its reference (no back and forth while fonts load); uploaded files keep theirs (storage keeps a file only while something references it, and loading fonts is no edit of the user's). The look-up of the font list runs only when some bundled reference is not drawn. The 190-reference snapshot test (text without bold) passes unchanged: no reference in it changed. tsc -p ., eslint on both files, vitest on `src/test/fontListReferences.test.ts` and `src/editor/{core,document,fonts,persistence,actions}`: 58 files, 1,275 passed. | A saved document holding a stale bundled reference gets the corrected one on the first action after its fonts load, so it counts as changed (`hasUnsavedChanges`) from then on, as one missing a reference does today. Uploaded heavier weights still keep a reference the order of uploads gave them (deliberate, see the fix). The order of references inside `document.fonts` still follows the order they were added in (a list, compared in order by `documentContentsEqual`); which references it holds no longer depends on load order. |
| B4, e2e specs read | (no commit) | No full suite run. Every `fonts` assertion and fixture in `e2e/` read: B4 can drop only a bundled family that has loaded, that no text is set in, and that no bold text is drawn in, and no spec asserts or relies on one. The Barlow Black references in `editor.export-svg.spec.ts` (cap-centred baseline, heavy bold) belong to text set in Barlow Black, so they are drawn and stay. FL-18 (`editor.bold-weight.spec.ts`) waits for the bundled fonts before the Bold button, so Barlow Semibold is in and is what bold Barlow Light is drawn in: kept. `expectPersistedCanvasToReferenceFontFamily` is only called for families text is set in, without bold. Every `expectPersistedCanvasFontFiles` call is on uploaded files, which B4 never drops. The proof documents (`e2e/proof/documents/*.json`) reference only families their text is set in. | None. |
| B5, measurement | not run | Script ready (headless Chromium, CDP Network events: protocol, queued, started, end per request; three cold and three warm loads, one cold load at 150 ms latency and 9 Mbit/s). The deployed site is `https://mucow24.github.io/billboard-builder/` (repository Pages settings), deployed from `f50d233e`, this branch's base. | Waiting for a browser slot. |

## What B4 changes for a user

- **What is drawn and exported: nothing.** Canvas, PNG and SVG take bold text's
  file from the registered fonts, not from the document's references (PR 9's
  finding, `drawnFontFile`), so a dropped reference changes no pixel and no
  outline.
- **A document saved with a stale reference is marked as changed once its
  fonts load.** Example: a document saved with bold Barlow text and a
  reference to Barlow Black, opened. When Barlow and Barlow Black are both in,
  the first action after that (the font list update itself is one) drops the
  Barlow Black reference, and the document then differs from its saved
  version (`hasUnsavedChanges` compares `fonts` too). The editor shows it as
  having unsaved changes until it is saved. Opening or creating another
  document then asks whether to save, discard or cancel
  (`leaveCurrentDocument`), as for any unsaved change, although the user
  changed nothing. Either answer is harmless: saving writes the corrected
  list, and discarding leaves the stale reference to be dropped again next
  time. The autosaved canvas takes the
  corrected list on its next write. Today a document that lacks a reference
  gets the same mark when the reference is added, so this is the same mark
  for the opposite repair. Documents without a stale reference see no change:
  a weight that has not loaded yet keeps its reference, so nothing is dropped
  and put back while the fonts load.
- **The saved file.** On its next save such a document no longer lists the
  heavier weight. Opening it in an older build changes nothing visible, since
  bundled fonts load at every start whether referenced or not.
- **Favorites.** A favorite copies the document's references when it is made
  (`collectFavoriteFontReferences`), so one made after the fix gets the
  corrected list. Favorites saved before keep a stale bundled reference. That
  costs nothing. Inserting such a favorite registers its references in the
  same transaction as its nodes (`insertFavorite`), and the reconcile that
  runs after the transaction drops the stale one again, so the document never
  keeps it.
- **Uploaded fonts: unchanged.** An uploaded heavier weight keeps its
  reference, so its file stays in storage.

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
