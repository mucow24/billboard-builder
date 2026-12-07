# Proof kit

A rendering change is proven by drawing two committed reference documents
before and after it, on this machine, and comparing the pixels. Nothing is
compared with stored pictures: glyph and filter pixels depend on the GPU, its
driver and the Chrome build.

- `e2e/proof/documents/text-matrix.json`: 170 text cells (fonts, sizes,
  wrapping, alignment, spacing, outlines, shadows, gradients, tags, emoji,
  the resolution clamp), each with a class in `text-matrix.cells.json`.
  Classes that take a limit of their own: centred and right-aligned tagged
  text, one class per family (`tagged-align-barlow`, `tagged-align-serif`,
  `tagged-align-script`), since how far a tagged line's ink reaches past its
  advance depends on the font; shadows whose blurred casts overlap
  (`shadow-overlap`: neighbouring lines, spaced letters, a script's touching
  glyphs); shadows of tagged text (`tagged-shadow`); and a faked-bold outline
  around a zero-width joiner, which draws nothing (`faked-bold-joiner`).
- `e2e/proof/documents/render-reference.json`: every shape kind, images,
  all nine generators, blur, shadow, rotation, scale, opacity and groups, in
  36 regions listed in `render-reference.cells.json`. A broken image, `image-broken`,
  whose source is not an image, sits in the free corner of group-opacity's
  region, so the captures hold the broken-image marker.
- `scripts/proof-documents.mjs` writes all four files. Cells, item boxes,
  padding and canvas sizes are on a grid of 8 px, so a cell starts on a whole
  texel at resolutions such as 1.25 and 1.875. `scripts/proofDocuments.test.mjs`
  runs it into a temporary folder and fails unless its output equals the
  committed files: change the documents through the script, then run it.

Commands (each browser run waits its turn in the e2e queue, like `npm run e2e`):

- `npm run proof:capture -- <label>` exports the render reference whole and
  each text cell on its own, at device pixel ratios 1 and 1.25 and ten text
  resolutions (1, 1.25, 1.5, 1.875, 2, 2.5, 3, 3.75, 4, 6), and both
  documents whole at pixel ratio 0.25 (below 1:1, where text is drawn from
  smaller mip levels). It also captures the screen: the whole stage as it
  stands, drawn into a texture of the screen's size (multisampled like the
  screen: Pixi's extract takes the canvas's antialiasing), in the views of
  `SCREEN_VIEWS` (`e2e/proof/proofSupport.ts`), the text matrix at zoom fit,
  25%, 50% and 100% and the render reference at 200% (below 1:1 its screen changes
  from frame to frame on the NVIDIA card the kit forces; see
  `docs/reviews/b6-shimmer-measurement.md`), with a selection in
  some. The screen holds what Export never draws: the filters' on-screen
  branches (clipped to the viewport, blur and shadow downsampled for the
  zoom) and the editing overlays. All of it goes into the git-ignored
  `tmp/proof/<label>/`, with a manifest (commit, Chrome, GPU, fonts loaded,
  time per capture). Two and a half to four minutes, 64 to 116 s of it
  exporting (50 s before B3, 12-05; the most while other runs loaded the
  machine): an export draws text at its own resolution, so each
  capture at device pixel ratio 1.25 exported at pixel ratio 1 or 0.25 draws
  every text of the document again and puts it back, once per cell, 170 times
  over (see Export > PNG in `docs/rendering.md`). It has not hung; the
  manifest's time per capture shows where it goes. A run fails when a bundled font file
  does not load (the page warns "Skipping bundled font" and draws another face
  of the family), when a face the document's fonts name is not loaded, or when
  its tests loaded different fonts.
- `npm run proof:compare -- <before> <after>` reports, per document, cell (or
  screen view) and resolution, the pixels that differ and the largest
  difference in a premultiplied channel, writes a difference image for each
  capture that differs, and exits 1 on any difference. It refuses captures
  made with another Chrome build or GPU, or with other fonts loaded. Each side
  is a label or the path of a capture folder.
- `npm run proof:perf` measures today's text path on the integrated GPU
  (Chromium's own choice of GPU: its config, `playwright.perf.config.ts`,
  drops `--force_high_performance_gpu`), three times: the frame in which a
  zoom to 200% settles, a keystroke, a drag and a resize of a text item, the
  textures and GPU process memory text takes (per item, at the peak of a
  re-raster, after a drag, each with the 2D canvases the stage makes itself
  for text: the shadow of tagged text, the outline of faked bold), the clamp-test headline at 600%, the zoom from 200% to 600% on the
  render reference as well, and the largest
  canvas the GPU shows alone and with two or three more of its size alive. A
  timed action reports its longest frame (`frameMs`), its longest gap between
  frames (`gapMs`), the work of all its frames (`workMs`) and the whole wait
  (`stallMs`: what every gap longer than a frame and a 4 ms margin adds beyond
  one frame, added up, which counts work done outside Pixi's frames, as React's
  and the 2D canvas's are; `e2e/proof/frameStalls.ts`). Since the stage draws
  only when something changed (December 2026, `docs/rendering.md`, "Frames"),
  a tick that draws nothing is still one of the frames but does almost no
  work and ends at once; before, every tick rendered the scene. So `workMs` is
  lower than in any run made before that change, and `gapMs` and `stallMs`
  are higher: the gap that ends on an action's frame now holds that frame's
  whole render, which `stallMs` counts as a wait though it is Pixi's own
  work. Of the timed measures only `frameMs` compares with a run made before
  the change, the baseline's among them; the other three compare only with
  runs made since. A
  time is the best of its repeats. It fails when a measure spreads more than
  15% across the runs, or 25% for a time under 12 ms (the rule the baseline
  states). `--runs <n>` changes the count of runs, `--repeats <n>` (10 to 60)
  the repeats of each timed action. It writes a summary.json, with each
  time's best and median, into the git-ignored tmp/proof/perf folder; the baseline is
  `docs/spikes/0.12-text-perf-baseline.md`. The page side is
  `rendererStats.ts` in the stage, offered as `window.__BB_TEST__.rendererStats`
  with `?bb-test=1` in a build that holds the test harness. About fifteen minutes.
  It runs only on Windows with an Intel GPU: it reads the GPU process's
  memory through PowerShell's Get-Counter, and fails unless the GPU Chromium
  chose is Intel's.

`--cells <regex>` limits a capture to matching cell ids.
The runs use their own config, `playwright.proof.config.ts`, and their files
in `e2e/proof/` end in .proof.ts (the performance probe's in .perf.ts), not
.spec.ts: `npm run e2e` and the gate never run them. That config draws 2D
canvases (Pixi's text, the generators') in software (Chrome's --disable-accelerated-2d-canvas): on the GPU, Chrome's glyphs
of about 180 to 220 px depend on what the page drew before, and two captures
of one commit differed at glyph edges. WebGL stays on the GPU. In the page the
capture is `exportCapture.ts` in the stage, offered on `window.__BB_TEST__`
only with `?bb-test=1`, and only in a build that holds the test harness (the
e2e build and the dev server).

Before and after, in one session on one machine:

1. A worktree of the base (`main`, or the commit before the change) and one
   of the change, both installed.
2. In the base worktree: `npm run proof:capture -- before`.
3. In the change's worktree: `npm run proof:capture -- after`, then
   `npm run proof:compare -- <base worktree>/tmp/proof/before after`.

Run a capture twice on one commit first when the kit itself changed: the two
must differ in no pixel.
