# Bugs: fonts and start-up

Branch `claude/bugs-fonts-startup`, from `origin/main` at `f50d233e`, continued
12-05 as `claude/fonts-startup` with `origin/main` at `e578bcca` merged in.
From the programme's bug follow-up list: B4 (a bold text's saved font
reference depends on load order), B20 (a document asks "save or discard?"
although nothing was changed) and B5 (start-up waits behind the background
fonts); and plan decision 22 (ask the browser to keep the storage).

Protected paths: none changed.

| Step | Commit | Checks | Open |
| --- | --- | --- | --- |
| B4, tests first | `e986bff0` | The `it.fails` case in `src/test/fontListReferences.test.ts` became plain tests: bold Barlow in each of the six orders the Barlow, Barlow Extrabold and Barlow Black groups can load in (Barlow is the only reference), a saved document holding a Barlow Black reference (dropped once both are in), bold Barlow Light whose Barlow SemiBold has not loaded yet (its reference stays; the document is left the same object when the fonts arrive in order), and an uploaded Barlow Black (kept). Against main's reducer 6 of the 10 tests in the file fail: the four orders that load a heavier weight before Barlow, the saved document, and the weight not loaded yet. | None. |
| B4, fix | `b834da4d` | `reconcileFontReferences` (`src/editor/core/editorReducer.ts`) drops a reference to a bundled family that has loaded and that no text is drawn with (`withoutUndrawnBundledWeights`); every other unused reference is already dropped by the normalizer, so this only ever removes a heavier weight bold was drawn in until the weight it is drawn in loaded. A weight not loaded yet keeps its reference (no back and forth while fonts load); uploaded files keep theirs (storage keeps a file only while something references it, and loading fonts is no edit of the user's). The look-up of the font list runs only when some bundled reference is not drawn. The 190-reference snapshot test (text without bold) passes unchanged: no reference in it changed. tsc -p ., eslint on both files, vitest on `src/test/fontListReferences.test.ts` and `src/editor/{core,document,fonts,persistence,actions}`: 58 files, 1,275 passed. | A saved document holding a stale bundled reference gets the corrected one on the first action after its fonts load, so it counts as changed (`hasUnsavedChanges`) from then on, as one missing a reference does today. Uploaded heavier weights still keep a reference the order of uploads gave them (deliberate, see the fix). The order of references inside `document.fonts` still follows the order they were added in (a list, compared in order by `documentContentsEqual`); which references it holds no longer depends on load order. |
| B4, e2e specs read | (no commit) | No full suite run. Every `fonts` assertion and fixture in `e2e/` read: B4 can drop only a bundled family that has loaded, that no text is set in, and that no bold text is drawn in, and no spec asserts or relies on one. The Barlow Black references in `editor.export-svg.spec.ts` (cap-centred baseline, heavy bold) belong to text set in Barlow Black, so they are drawn and stay. FL-18 (`editor.bold-weight.spec.ts`) waits for the bundled fonts before the Bold button, so Barlow Semibold is in and is what bold Barlow Light is drawn in: kept. `expectPersistedCanvasToReferenceFontFamily` is only called for families text is set in, without bold. Every `expectPersistedCanvasFontFiles` call is on uploaded files, which B4 never drops. The proof documents (`e2e/proof/documents/*.json`) reference only families their text is set in. | None. |
| B5, measurement of the deployed site | (no commit) | Method: a headless Chromium script outside the repository (Playwright, run in an e2e queue turn through `withE2eTurn`), recording CDP Network events per request (sent, `sendStart`, finished, bytes, protocol) and when the page's first `<canvas>` appears. No sign-in, no personal data. Site: `https://mucow24.github.io/billboard-builder/`, deployed from `e578bcca`. Each load asks for 209 bundled font files, 17.07 MB. **The site is served over HTTP/2**, so the six-connection queue of the e2e server (HTTP/1.1, PR 9's finding) does not happen there. Unthrottled, three cold and three warm loads: the renderer's five chunks (WebGLRenderer, BufferResource, RenderTargetSystem, browserAll, webworkerAll; 46 KB) waited 1 to 191 ms to be sent cold and 8 to 21 ms warm, and were all in 0.90 to 0.93 s after the page request (cold; 4.39 s on the first cold load, whose fonts only started at 3.5 s) and 0.60 to 0.66 s warm. Cold at 150 ms latency and 9 Mbit/s (CDP `emulateNetworkConditions`), four loads: the renderer is asked for at about 1.4 s and is in at 5.66, 5.69, 5.79 and 7.56 s; WebGLRenderer alone takes 3.1 to 5.3 s to arrive, as it shares the bandwidth with the 17 MB of fonts that start with it; all fonts are in at 16.8 to 17.0 s. Experiment, same throttle, two loads: font requests made after the first stage held until the renderer chunks were in: renderer in at 1.78 and 1.84 s (0.4 s after it was asked for), all fonts in at 17.2 to 17.3 s (0.3 s later). A first try that held every font deadlocked (the canvas waits for the first stage) until a 20 s fallback and was discarded. | The wait is real on a slow network, from shared bandwidth, not from a connection queue: built (next rows). |
| B4, re-run on today's main | `714f40df` (merge of `origin/main` at `e578bcca`, no conflicts) | `src/test/fontListReferences.test.ts` with the fix: 10 of 10 pass. With main's `editorReducer.ts` put back: 6 of 10 fail, the same six as on `f50d233e` (the four orders that load a heavier weight before Barlow, the saved document, the weight not loaded yet). | None. |
| B20, tests first | `0c9541e7` | Four tests, failing on the code before the fix: in `documentComparison.test.ts`, font references compared in any order, a stale bundled weight the editor dropped is no change, a reference the editor added is no change (and a reference removed by an edit still is; the saved version is left as it is while its fonts are not in); in `documentLibrary.test.ts`, a bold Barlow document saved with a stale Barlow Black reference, then the fonts arrive (the editor drops the reference) and New asks nothing. | None. |
| B20, fix | `72714dd7` | The font-reference correction moves unchanged from the reducer to `src/editor/document/fontReferences.ts` (`reconcileFontReferences(document, availableFonts)`), so the document layer can run it; the reducer calls it after every action as before. `hasUnsavedChanges(document, saved, availableFonts)` corrects the saved version the same way, against the same fonts, before comparing, and `documentContentsEqual` compares the font lists as sets (each reference as many times). Callers pass the editor's fonts: `documentLibrary.ts` (three) and `useUnsavedChanges`. About 36 lines besides the move. tsc clean; eslint clean on the changed files; vitest on `src/editor/{document,core,actions}`, `Toolbar.test.tsx` and `fontListReferences.test.ts`: 35 files, 1,027 passed. | None. |
| Keep storage (decision 22) | `26925ca7` | Tests first, both failing before (persist never called): asked once, after the first save that worked (not after a failed one, not again after a second save); a browser that turns it down or has no `navigator.storage` saves as before, with no error shown. Built: `askToKeepStorage()` in `storeInLibrary` (`src/editor/actions/documentLibrary.ts`), so Save, Duplicate and Make a copy all count, once a session (`storageKeepAsked` in the library session); no UI of ours. The document library's save, not the favorites library PR 274 changed. vitest `src/editor/actions`: 10 files, 139 passed. | None. |
| B5, WIP (hand-over) | `f6fe54fd` | **Not checked yet** (checked in the next row). Tests first: `browserFontLoader.test.ts` ("asks for the others only once the first families are in and `othersAfter` has settled") and `editorStartup.test.ts` ("wait for the renderer to start", "wait at most RENDERER_WAIT_MS ...") failed on `26925ca7` (assertion failures: started too early, spy not called). Added since, not yet run: "leave the fonts of the open document first, without waiting for the renderer" (its expected event order is a guess). Fix written, not yet run: `FontLoadOptions.othersAfter` (`browserFontLoader.ts`), `RENDERER_WAIT_MS = 5000` and the race in `editorStartup.ts`, `src/editor/rendering/rendererStarted.ts` marked from `PixiCanvasScene`'s `onInit`, passed by `useEditorStartup.ts`; `src/test/setup.ts` marks it started because the jsdom stand-in for Pixi never calls `onInit` (without it the App startup tests waiting for `data-fonts-ready` would wait out the 5 s fallback); setup.ts is not a protected path. | Successor: wait for a free queue; run `npx vitest run src/app src/editor/fonts src/App.startup.test.tsx`, tsc, eslint on the changed files; amend nothing, commit fixes on top. Then the local before/after measurement: build `26925ca7`'s B5 files and HEAD into scratch outDirs with `npx vite build --outDir`, run `measure-local.mjs <outDir> <label>` from the scratch b5 folder (HTTPS/HTTP/2 with a throwaway cert, headless, queue turn, three cold loads at 150 ms / 9 Mbit/s); put the figures here, in the bug list's B5 row (now quoting the experiment) and in the PR draft (`AFTER_FIGURES`). Then fetch, `git merge-base --is-ancestor origin/main HEAD`, final checks. |
| B5, WIP checked (continued as `claude/fonts-startup-2`) | `f104b717` | `npx vitest run src/app src/editor/fonts src/App.startup.test.tsx`: 33 files, 415 passed, on the WIP code as it was. **Neither the test nor the code needed fixing**: the guessed event order of "leave the fonts of the open document first, without waiting for the renderer" was right (first fonts asked for, uploaded fonts restored, document loaded, canvas ready, with the renderer never started). That test passed on `26925ca7` too, so it guards rather than failing first; to show it can fail, `runEditorStartup` was made to wait for the renderer before asking for any font: it failed (with 20 others), and the change was taken out again. Fixed besides: the two tests that wait on `othersAfter` dropped its promise with `void`, which lint rejects (`no-floating-promises` with `ignoreVoid: false`): they now keep it and await it at the end. In `editorStartup.ts` `RENDERER_WAIT_MS` had been put between `collectFirstFontFamilies` and its doc comment, so the comment documented the constant: moved back, and step 4 of `runEditorStartup`'s comment says the background fonts wait for the renderer. tsc -p . clean; eslint on the eight changed files clean; `editorStartup.test.ts` 24 of 24 after the lint fix. | None. |
| B5, measured on the built branch | `c134d00e` | Two production builds (`npx vite build --outDir` into scratch folders): "before", the eight B5 files as at `26925ca7` (the rest as at `f104b717`); "after", `f104b717`. The source tree was put back afterwards (git status clean); the after build holds `othersAfter`, the before build does not. Each measured with the B5 scratch script: the build served by `vite preview` over HTTPS and HTTP/2 (throwaway self-signed certificate), headless Chromium on the GPU in an e2e queue turn, three cold loads at 150 ms latency and 9 Mbit/s (CDP `emulateNetworkConditions`), times from the page request. Served uncompressed: 209 font files, 36.4 MB (the deployed site sends 17.07 MB compressed), so every time is longer than on the deployed site; compare before with after only. **Before:** the renderer's five chunks asked for at 1.53 to 1.63 s with 205 font requests in flight, in at 15.37, 15.39 and 15.43 s; all fonts in at 33.98, 34.02 and 34.07 s. **After:** the renderer asked for at 1.56 to 1.71 s with no font request in flight, in at 1.95, 2.00 and 2.10 s (0.4 s after it was asked for); all fonts in at 34.50, 34.52 and 34.76 s (0.5 to 0.7 s later than before). The canvas element appeared at 1.56 to 1.74 s in both. The earlier estimate (the experiment on the deployed site, font requests held by the test browser: renderer in at 1.78 and 1.84 s, all fonts 0.3 s later) holds. | None. The figures were first read from the runs' printed output while the scratch folder holding the raw results had been moved for a minute by another author's slip (it was not lost); checked afterwards against the raw result files: they match (font bytes 36.38 MB in all six loads, HTTP/2 throughout, no font from cache). |
| Final checks | `26fc6373` (ledger correction `9bb18555`) | `git fetch origin`: `origin/main` is still `e578bcca`, already merged (`git merge-base --is-ancestor origin/main HEAD` succeeds), so no merge. `npm run typecheck` (tsc -p . and tsc -p e2e) clean; `npm run lint` (eslint on the whole repository with no warnings allowed, and the CSS check) clean; `npx knip` and `npx knip --production` clean; vitest on `src/app`, `src/editor/fonts`, `src/editor/document`, `src/editor/actions` and `src/test`: 67 files, 1,340 passed. Each after a queue check showing no holder and nobody waiting. No e2e run (none asked for in this hand-over). | None. |
| Review round 1 (PR 282, reviewed at `9bb18555`) | `65d5d5cb`, `79e96f4a`, `f667b08a`, merge `c46658f8`, `37087074` | Finding 1 (`65d5d5cb`): `docs/rendering.md` no longer calls B4 a known bug; it says which references are dropped and which kept, and names `reconcileFontReferences` in `src/editor/document/fontReferences.ts` where it said "`drawnFontFamiliesOf` in the reducer". Finding 2 (`79e96f4a`): `docs/document-library.md` gives the B20 exception to unsaved changes (Save and Revert stay unavailable, the correction is written with the next real save), lists `storageKeepAsked`, and describes the `persist()` request. Suggestion 3 (`f667b08a`), test first: "saves as before where the request throws at once, or returns no promise" failed on `9bb18555` (the save returned false); `askToKeepStorage` now wraps the request in its own try/catch and turns whatever `persist` returns into a promise before catching it. Merge of `origin/main` at `02e069ef` (PR 283), no conflicts. Checks on the merge, each after a queue check: `npm run typecheck` clean; eslint on the four changed source files clean; vitest on `src/editor/actions` and `src/test/docs.test.ts`: 11 files, 152 passed. | None. |
| Two retries in the gate on `37087074` (both font tests) | `6ea152de`, `8e5e4a57`, `1b3b0c30`, `94677e54`, `3640cbed` | Both specs, `--repeat-each=5 --retries=0`, headless, in queue turns: on `37087074` 8 of 10 failed (FL-15 4 of 5 at "the control layer is not drawn again", the SVG baseline test 4 of 5 timing out on the download); on main (`02e069ef`) 10 of 10 passed. Caused by this PR. **FL-15, (b) the product**: instrumented (temporary, not committed: every face added to `document.fonts` and every draw of the control text, timed), the extra draw of the ASCII control text "Steady" came 12 to 14 ms after Noto Emoji was added, in every failing run; the held font arrived about a second later. Every text followed the emoji fallback's registrations (`getTextFontRegistrationCount`), though text with no character from U+80 up is never drawn from it; with B5 the background fonts start once the renderer has, so Noto Emoji now arrives inside the test's window. The same redraw of every text happens at each start-up on main too, only earlier. Fixed in `6ea152de`: `mayUseEmojiFallback(text)` (a character in the fallback's range once drawn, `drawnText`), and `PixiTextContent` passes it, so ASCII text does not follow the fallback. Test first: the new `emojiFallback.test.ts` case failed (the count moved for ASCII text: expected 1 to be 0). **SVG baseline test, (a) the test**: its failure screenshot shows the export refused, "The font of "Text" (Modernia) did not load in this session". Modernia is a background font, and the test exported right after `openFreshEditor`, which waits for the renderer, which is now when the background fonts are asked for. Fixed in `8e5e4a57`: it waits with `waitForBundledFonts` before exporting, as its siblings in the file do. No shared helper changed. The misleading message for a font that is still loading is older than the programme: B43 in the bug list (`1b3b0c30`, added as B40 and renumbered, as B40 to B42 were taken by other PRs). Proof: both specs `--repeat-each=10 --retries=0`: 20 of 20 passed. vitest on `src/editor/fonts`, `src/editor/rendering` and `src/test/docs.test.ts`: 97 files, 1,205 passed; `npm run typecheck` clean; eslint on the four changed files clean. | None. |
| Emoji edit rows, the window, B43 (gate on `3640cbed`: 431 passed, none on retry) | this commit | Two rows in `PixiTextContent.test.tsx` ("the emoji fallback"; a new style given to Pixi is a new rasterisation): an ASCII text edited to have an emoji is drawn anew when the fallback arrives after the edit; and with the fallback in before the edit, the ASCII text is not drawn anew when it arrives, is drawn at once on the edit, and follows the fallback from then on. Both checked to fail: with every text following the fallback again (the behaviour before `6ea152de`), the second fails at "ASCII text is not drawn anew"; with no text following it, both fail. From the code, for the PR text: before the renderer has started, Pixi has not attached its canvas, so the canvas draws nothing and takes no presses, while the toolbar, panels and library already work (the editor mounts on `canvasReady`); the font menu lists only loaded families, the web-safe ones and the document's own references. The PR draft's B5 section now gives the window from the renderer to the last font before and after (slow connection, local builds: about 19 s, from 15.4 s to 34.0 s, before; about 33 s, from about 2 s to 34.5 to 34.8 s, after) and names B43 as its known consequence, fixed in the next PR; the emoji bullet says the fix removes a redraw of every text at each start-up that main does too. B43's row: reachable on main, widened by B5 on slow connections, "fixed in the next PR (exports wait for the fonts, option A)". vitest on `PixiTextContent.test.tsx`, `emojiFallback.test.ts` and `src/test/docs.test.ts`: 35 passed. | None. |
| Two font-reference functions (plan leftover) | (no commit) | **Closed by decision**: the reducer's `reconcileFontReferences` (now `src/editor/document/fontReferences.ts`) and the normaliser's `normalizeDocumentFonts` stay separate. Merging them would change behaviour: the normaliser drops references by family name without the font list (it runs on files, favorites and every command, where the fonts are not known), and the correction needs the font list (it does nothing without one). Both are now in the document layer. | None: not for the clean-up PR. |

## What B4 changes for a user

- **What is drawn and exported: nothing.** Canvas, PNG and SVG take bold text's
  file from the registered fonts, not from the document's references (PR 9's
  finding, `drawnFontFile`), so a dropped reference changes no pixel and no
  outline.
- **A document saved with a stale reference is not marked as changed (B20).**
  Example: a document saved with bold Barlow text and a reference to Barlow
  Black, opened. When Barlow and Barlow Black are both in, the first action
  after that (the font list update itself is one) drops the Barlow Black
  reference. The saved version is corrected the same way before the two are
  compared (`hasUnsavedChanges`), so the document still counts as unchanged:
  no unsaved-changes mark, no "save or discard?" when another is opened, and
  Save and Revert stay unavailable. The correction is written with the next
  real save; the autosaved canvas takes it on its next write. The same holds
  for a reference the editor adds (one that was missing), which used to mark
  the document as changed. Documents without a stale reference see no change:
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
bundled fonts happen to load in; a document whose font references the editor
corrects asks "save or discard?" although nothing was changed; and on a slow
network the canvas's renderer arrives seconds late, sharing the bandwidth with
17 MB of background fonts.

## What changes

- **B4.** A reference to a bundled heavier weight that bold text is no longer
  drawn in is dropped once the weight it is drawn in has loaded, so which
  references a document holds no longer depends on load order. What any
  document draws does not change. Uploaded files keep every reference they
  have.
- **B20.** When the only difference from the saved version is font
  references the editor corrected (one added, or with B4 a stale one
  dropped), the document does not count as changed: no unsaved-changes mark,
  no "save or discard?" when another document is opened, and Save and Revert
  stay unavailable. The correction is saved with the next real save.
- **B5.** The renderer goes first: the background fonts are asked for once
  the canvas's renderer has started, at most 5 s after the fonts the canvas
  waits for (which never wait for it). Measured at 150 ms latency and
  9 Mbit/s: the renderer was in at 5.7 to 7.6 s on the deployed site. Local
  production builds of this branch without and with the B5 change, served over HTTP/2 without
  compression (36 MB of fonts, so every time is longer than on the deployed
  site), three cold loads each: the renderer was in at 15.4 s before and at
  1.9 to 2.1 s after; all fonts were in at 34.0 s before and 0.5 to 0.7 s
  later after. (An earlier experiment on the deployed site, holding the font
  requests in the test browser, estimated 1.8 s and 0.3 s.) On a fast network
  the deployed site showed no wait (HTTP/2).
- **B5's consequence: a longer window with background fonts still loading.**
  The canvas cannot be used before its renderer has started: until then
  Pixi has not attached its canvas, so nothing is drawn and nothing on it can
  be pressed (the toolbar, panels and library already work). So the window in
  which a user works on the canvas while background fonts are still loading
  runs from the renderer to the last font. On the slow connection above
  (local builds) it ran from 15.4 s to 34.0 s before (about 19 s) and from
  about 2 s to 34.5 to 34.8 s after (about 33 s); on the deployed site, from
  5.7 to 7.6 s to about 17 s before (about 10 s), and by the experiment's
  estimate from about 1.8 s to about 17.3 s after (about 15 s). On a fast
  connection the renderer was in at about 0.9 s on main already (cold; one
  load of three at 4.4 s), so there the window hardly changes. Text in a bundled font that is still loading (a project or
  library document opened, a favorite inserted, or text pasted in that
  window) is drawn in a fallback until its font arrives, as on main. The
  known consequence is B43: in that window SVG export refuses such text with
  wrong advice ("did not load in this session"), and PNG export, Copy to
  clipboard and the library thumbnail come out in the fallback font. It is
  reachable on main and fixed in the next PR (exports wait for the fonts).
- **Text without emoji is not drawn again when the emoji font arrives.**
  Every text was rasterised anew when Noto Emoji, a background font, arrived
  at start-up; now only text with a character the emoji font may draw (past
  ASCII) is. This removes a needless redraw of every text at each start-up,
  which main does too. Found by FL-15 once B5 moved the background fonts
  later.
- **Keeping the storage (plan decision 22).** After the first library save
  that worked, the browser is asked once a session to keep the site's
  storage (`navigator.storage.persist()`), with no UI of our own. Chromium
  decides silently; Firefox asks the user.

## Tests

- `src/test/fontListReferences.test.ts`: the `it.fails` case is now plain
  tests, one per load order, plus a saved document, a weight not loaded yet,
  and an uploaded weight. The 190-reference snapshot is unchanged.
- `documentComparison.test.ts`, `documentLibrary.test.ts`: B20, and keeping
  the storage.
- `browserFontLoader.test.ts`, `editorStartup.test.ts`: B5 (the open
  document's fonts first, the others after the renderer, or after
  `RENDERER_WAIT_MS` without one).
- `emojiFallback.test.ts`: text with no character in the emoji fallback's
  range does not follow its registrations (failed first).
- `e2e/editor.export-svg.spec.ts`, "places text baselines so that the
  capitals are centred in the line box": now waits for the bundled fonts
  before exporting, as its sibling tests do. No shared helper changed.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
