# PR 11b: Broken images

Base: PR 11's head 1a19300b (squashed onto main as 4d25c2e; main's tree equals 1a19300b, recorded with a `-s ours` merge, 0bffbbc).

| Step | Commit | Checks | Open |
| --- | --- | --- | --- |
| Image store: retry and diagnostics | 8d12ff5 | tsc (src, e2e); per-file eslint; imageStore.test.tsx (21 tests). | `retryImages`, through `state/imageLoadStatus.ts` (actions may not import the stage): a failed image is loaded anew, one that timed out gets the deadline again (its first load may still come), one no item shows is loaded once. The marker stays while it is tried. The one console warning per broken image says error or 10 s timeout, data URL or not, its type and byte length. "Once per image" is once per store entry: an image shown again after 30 s idle warns again. |
| Marker | 6252541 | imagePlaceholder.test.ts, PixiImageContent.test.tsx. | In PixiImageContent's placeholder path, no new layer. Red tint (alpha 0.3), outline inside the bounds and corner-to-corner cross, 4 screen px each with a 1 px white edge, drawn for the settled zoom (`useSettledZoom`: during a zoom gesture the lines scale for 150 ms, then are redrawn). Drawn inside the item's container, so the item's opacity and blur apply to it: a broken image at opacity 0.1 shows a faint marker. |
| Dialog, remove and export | 1a8ff4e | tsc; eslint; lint:css; brokenImages, fileActions, BrokenImagesDialog, useEditorServices, App, docs tests. | PNG, clipboard and SVG open the dialog instead of the banner. Remove dispatches one `delete_nodes` (one undo step) and reruns the same export with `afterChange` (the stage waits two frames so the removal is drawn). Cancel selects the images. The dialog counts in `dialogOpen`, so paste does not reach the canvas behind it. After a copy through the dialog, the "Copied to clipboard" toast does not show (the toast belongs to the toolbar's own click). |
| Merge of main | 0bffbbc | `git diff --quiet origin/main 1a19300b`: equal. | Records main; no file changes. |
| Proof document | 34c56d4 | `node scripts/proof-documents.mjs`; only render-reference.json kept. | `image-broken` (48 x 48, source `data:image/png;base64,AAAA`) in the free bottom-left corner of group-opacity's region at (288, 1200). No region, canvas size or other item moves; the region list is unchanged. Moves expected: group-opacity's region in every whole render-reference capture, and the zoom2 screen view, which shows that corner. **Found:** the script no longer reproduces the committed text-matrix.json (it writes no `zIndex`; the file has `zIndex` on 25 items); text-matrix.json was left as committed. |
| e2e spec | a3f41c1 | tsc -p e2e; eslint. Not run (browser held). | `e2e/editor.broken-images.spec.ts`: Enter cancels and selects; Remove and export downloads a PNG with no red pixels; one undo brings it back. |
| Clipboard toast after the dialog | b6e1c25 | The new fileActions test failed first (resolved false); then tsc, eslint, the actions, ui, useEditorServices tests (950 passed in 42 files with the proof scripts). | 11b's own bug: the toolbar's "Copied to clipboard" needs the copy to resolve true, and with a broken image it resolved false as the dialog opened. Now `askToRemoveBrokenImages` waits for the answer and the export resolves with what it did (false on cancel, the export's own result on remove, false if that throws). |
| Proof documents drift | 2fd6e22 | `scripts/proofDocuments.test.mjs` failed first (text-matrix.json differs), passes after. | The 25 newest text-matrix items carried `zIndex` (added in b84d18ca, before d745da04 stopped the script writing it; the merge kept them). Loading drops `zIndex`, so the file is regenerated rather than the script made to write it again. The test runs the script into a temporary folder (`PROOF_DOCUMENTS_DIR`) and requires all four files equal to the committed ones, line endings aside. `image-broken` reached render-reference.json by running the script after adding it, then restoring the files that drifted. proof:compare will note text-matrix.json as a different document; it opens the same. |
| Marker at full strength (asked, then built on the planning session's yes) | see the next row | Read Pixi 8's alpha code and @pixi/react 8.0.5's exports. | Not possible inside PixiImageContent: the blur, shadow and adjustment filters sit on the item's container in PixiItemView, which wraps PixiImageContent, and no child escapes its parent's filters (@pixi/react has no portal). Opacity alone could be undone there (Pixi multiplies alpha per container and clamps, so alpha 1/opacity gives full strength above 0; at 0 Pixi skips the container). What it takes: in PixiItemView, a broken image's container gets alpha 1 and no filters (`useLoadedImage` there, with a form for items that are not images). About 10 to 12 production lines, no new layer or node; position, size, rotation and crop bounds stay the container's, and hidden items are still never drawn. Tests about 40 lines. Waiting for the planning session. |
| Marker at full strength (built) | e81f2a2 | PixiItemView.test.tsx (low opacity, blurred and shadowed, opacity 0, loads after the retry, loaded image), brokenImages.test.ts (opacity 0 blocks the export). | `useImageBroken` in the image store; a broken image's container in PixiItemView takes alpha 1 and no filters, and the item's own opacity and filters again once the image loads. Position, size, rotation and crop bounds are the container's; hidden items are never drawn (PixiItemLayer). |
| Merge of PR 6b and main | 8b42c55, 5f73412 | `git diff --quiet origin/main c89fe2bb`: equal. The merge of c89fe2bb was clean; the script still writes all four proof documents byte for byte as committed (PR 6b's two new text cells included). | Main is 51eeae8 (PR 6b squashed). The proof compare's base is now main, not 1a19300b. |
| Merge of PR 13a and main | 84355c5, fcf8c4e | `git diff --quiet origin/main fa398581`: equal; merge clean, lock file unchanged. | Main is 3cab083 (PR 13a squashed). 13a is interaction-only, so the captures and the proof compare below stand; the compare was in any case run on fcf8c4e against 3cab083. |
| Run (a): today's box and the marker | none (scratch spec, not committed) | `npm run e2e` of a scratch spec in this worktree and in a worktree of main (51eeae8), 1280 x 720, DPR 1. | Pictures: `tmp/q1/before/` (main) and `tmp/q1/after/` (this branch), each `fit.png`, `zoom100.png`, `zoom25.png`. Document: white left half, near-black right half; a broken image across both, one at opacity 0.2 on white, one at opacity 0.2 with blur 6 on black. Before: a faint pink box with hairlines, the two faint ones nearly invisible (the blurred one on black not visible at all). After: all three show the same thick red outline and cross with white edges over a red tint, at fit (58%), 100% and 25%. |
| Run (b): e2e spec | none | `npm run e2e -- e2e/editor.broken-images.spec.ts`: 1 passed. | |
| Run (c): full checks | fcf8c4e | tsc (src, e2e), `npm run lint`, `npx knip`, `npx knip --production`: clean. Full `npm test`: 251 files, 4,357 tests passed. | |
| Run (d): proof | fcf8c4e against 3cab083 | proof:capture of each (1,885 captures), proof:compare: 3,013 compared, 14 differ. | Every difference is the new `image-broken` item in group-opacity's region, and only it: 2,304 px at pixel ratio 1 (48 x 48), 3,600 at 1.25 (60 x 60), 144 at 0.25 (12 x 12), 9,216 and 14,400 on the zoom2 screen at DPR 1 and 1.25 (96 x 96, 120 x 120); each whole capture differs by exactly its group-opacity region. Text matrix: 0 differ, in every capture and screen view (the same document on both sides since PR 6b). No other region moved. | (a) today's box vs. the marker at fit, 100%, 25%; (b) the spec; (c) full checks; (d) proof:capture of 1a19300b and of this branch, proof:compare. |

## PR description draft

## Problem

When the canvas cannot load an image, it draws a faint red crossed box that is easy to miss, and every export refuses through the error banner with no way forward but finding and deleting the image by hand.

## What changed

- **Marker.** A broken image is drawn with a red tint, a thick red outline inside its bounds and a red cross from corner to corner, each line 4 screen pixels with a 1 pixel white edge, at every zoom, selected or not. It replaces the faint red crossed box (`imagePlaceholder.ts`, in `PixiImageContent`'s existing placeholder path). It is drawn at full strength whatever the item's opacity, blur, shadow or colour adjustments: a broken image's container in `PixiItemView` takes alpha 1 and no filters until the image loads. So the marker casts no shadow, and an image at opacity 0 shows it (and, being shown, blocks the export).
- **Dialog in place of the banner.** Export > PNG, Copy to clipboard and Export > SVG open a dialog when the canvas shows a broken image. It names the images, says they are shown on the canvas as a red box with a cross (with a small drawing of the marker), and that nothing can be exported until they are removed (the app cannot replace an image; the dialog says to add the file again to show the picture). Buttons: "Remove N broken image(s) and export" and "Cancel".
- **Remove and export.** Removes the named images in one step that undo takes back (the existing `delete_nodes` action), then runs the export the user asked for. Cancel selects the broken images.
- **Retry.** Before the dialog opens, each broken image is tried once more.
- **Diagnostics.** The console line for a broken image now says whether the browser fired an error or nothing within 10 s, and whether the source is a data URL, of what type and how many bytes.
- **Proof kit.** The render reference gains a broken image (`image-broken`) in a free corner of an existing region. The reference documents are the script's output again (text-matrix.json had kept 25 `zIndex` keys that loading drops), and a test keeps them so.
- **Copy through the dialog.** "Copied to clipboard" shows after a copy made by "Remove and export": the export resolves with what the dialog's answer did.

## Declared visible changes

1. The broken-image marker on the canvas (replaces the red crossed box). It has no shadow, ignores the item's opacity and blur, and shows at opacity 0.
2. The broken images dialog in place of the error banner, for PNG, clipboard and SVG export.

## The planning session's calls (Mike can change any of these)

1. Marker: thick red outline and corner-to-corner cross, constant thickness on screen, over a tint; canvas only (exports refuse). Built as 4 px red lines with 1 px white edges over a 30% red tint.
2. The refusal is a modal dialog (the `useModalDialog` contract), not the banner, for PNG, clipboard and SVG alike, saying in words what the marker looks like, with a small drawing.
3. Buttons "Remove N broken image(s) and export" and "Cancel"; Cancel has the focus, so Enter does not delete; removal is one undo step through the existing delete action; the export that follows is the one asked for; Cancel selects the broken images.
4. Only the shown broken images block and are removed. A hidden broken image does neither; the dialog mentions hidden broken images only when there are some (the hidden images are loaded once to find out).
5. Each broken image is tried once more before the dialog opens.
6. Each broken image is reported once on the console with its reason; and the question below is answered from the code.
7. The marker at full strength whatever the item's opacity and blur (no shadow, shown at opacity 0), by dropping the item's alpha and filters from a broken image's container.

## Decided by Mike, 2026-12-04

- A broken image inside a faded group: leave it as is. As built, a parent group's opacity does not dim the marker: groups have no container or filters of their own, their opacity is multiplied into each item's (`buildRenderableCanvasItems`), and a broken image's container ignores it. A broken image in a group at opacity 0 shows the marker and blocks the export. The dialog's Cancel also selects the image, which shows where it is.

## What the retry costs

An image that failed outright is decoded once more: a few milliseconds for a data URL. An image that timed out gets the 10 s deadline again, since its first load may still finish. Hidden images are loaded once, in the same go, only when a shown image is broken. So the user waits at most 10 s before the dialog (one deadline), and only when an image times out.

## Is a file the browser cannot decode refused when it is added?

Yes. Adding an image from the image picker or by pasting goes through `importImageFile` (`src/editor/io/images.ts`), which loads it into an `<img>` before anything reaches the canvas. When the browser fires `error`, the import fails with "Failed to import image: “<name>” is not an image the browser can open." and nothing is added. There is no drag-and-drop route. So a broken image on the canvas is our failure (a load that fails or times out later, for example under memory pressure) or comes from a project file whose image source is damaged: opened JSON, the library, the saved canvas, a favourite or pasted layers all carry `src` as written, and the schema only checks that it is a string. One more case: a file opened in a browser that cannot decode a format the first browser could. One gap found: the import's own load has no deadline, so an image that fires neither event would leave the import waiting for ever.

## Size

Final, against main (3cab083): production in `src` (CSS included) +466 / -79, net +387; `scripts/proof-documents.mjs` +9 / -2; ARCHITECTURE.md +1 / -1. Tests: +593 / -47 (unit and the e2e spec, `scripts/proofDocuments.test.mjs` included). Accepted by the planning session at its earlier size.

Earlier figures, kept for the record:

(Before the clipboard and proof-document fixes, below.) 

Production (src, scripts, CSS, ARCHITECTURE.md): +435 / -79 lines (src alone +427 / -78, net +349, much of it comments). Tests: +403 / -44 (unit) and +63 (e2e).

Clipboard toast fix: production +50 / -31 (brokenImages.ts, fileActions.ts), tests +65 / -19. Proof documents: script +2 / -1, test +25, text-matrix.json -25.

## Review round (#267)

| Point | Commit | Test that failed first | Done |
| --- | --- | --- | --- |
| 1. Overlapping requests strand the first export | 2a5ead5 | brokenImages.test.ts, two exports asking at once | The newer request replaces the open one, and the earlier export resolves false: the dialog runs the export the user asked for last. |
| 2. Up to about 20 s before the dialog | 2a5ead5 | fileActions.test.ts, fake timers: dialog by 10 s, one retryImages call | `retryBrokenImages` loads the hidden images in the same `retryImages` call as the shown broken ones; `askToRemoveBrokenImages` loads nothing. |
| 3. White edge on one side of the outline | 33807b6 | imagePlaceholder.test.ts | Made 1 px on each side (alignment 5/6 at 4 px); the outline now reaches 1 screen px past the bounds. |
| 4. "removed or replaced" | e2f312a | BrokenImagesDialog.test.tsx | "removed", plus one line: to show the picture, add its file again. |
| 5. Console line for a hidden image only checked | 2947d84 | imageStore.test.tsx | Its own line; the "drawn" line follows once an item shows it. |
| 6. proof-kit.md | f2a07ee | (docs test) | The broken image in the render reference, and `scripts/proofDocuments.test.mjs`. |
| Group at opacity 0 | 48319c0 | (new tests, passing at once: the behaviour was already so) | Blocks the export; Cancel selects exactly the broken images; the marker is at full strength (groups have no container). |
