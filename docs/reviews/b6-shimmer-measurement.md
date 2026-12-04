# B6: the diagonal shimmer, measured (2026-12-04)

B6 in the programme's bug follow-up list (`docs/reviews/bug-followups.md`) was "blurred and effect items shimmer at fit and 25% zoom". The measurement below replaced that statement with this one: on one graphics card, any textured quad drawn into the multisampled canvas flickers along its diagonal. **Decision: Mike, 2026-12-04, "leave it".** The flicker stays, recorded as the NVIDIA card's behaviour; no fix was built.

## What was run

Every run went through the e2e queue. The first, which located the changing pixels and the filter quads, ran in a visible browser window; every run after it was headless. The probes were scratch specs and were not committed. They ran under the proof kit's configs:

```
npm run e2e -- --config playwright.proof.config.ts e2e/proof/<scratch spec>.proof.ts
npm run e2e -- --config playwright.perf.config.ts e2e/proof/<scratch spec>.perf.ts
```

The first config forces the NVIDIA card (`--force_high_performance_gpu`). The second drops that flag, so Chrome takes the Intel GPU, its default on this machine. Neither config sets `headless`, so Playwright's default (headless) applies. A temporary local edit added a switch for the Application's `antialias` and gave the spec access to the Pixi application.

Each run opened the render reference at DPR 1 in a 1600 x 1200 window, at fit (66%) and at 25%, with antialiasing on (4 samples) and off. It recorded:

- the canvas read back (`readPixels` of the default framebuffer) right after each of 8 renders, driven by the ticker, and then after 8 renders called by hand with the ticker stopped;
- for each of those renders, what was fed to the GPU: the sequence of GL calls, uniform values and draw arguments, buffer and texture uploads, and the stage's world transforms;
- 8 composited screenshots (`page.screenshot`) and 8 stage readbacks (the proof kit's `screen()`);
- 8 composited screenshots with the ticker stopped after one render;
- the rectangle of each filter pass that draws onto the screen.

Chrome was 145.0.7632.6, with ANGLE on D3D11.

## Results

**NVIDIA GeForce RTX 5090 Laptop GPU.** With antialiasing on, every frame differs from the one before (changed pixels / largest change in levels, per pair):

| | fit | 25% |
|---|---|---|
| canvas after ticker renders | 37 to 152 px, up to 54 | 1 to 30 px, up to 5 |
| canvas after renders called by hand | 52 to 290 px, up to 51 | 0 to 9 px, up to 6 |
| composited screenshots | 66 to 106 px, up to 54 | 0 to 10 px, up to 7 |
| stage readbacks | 0 to 128 px, 1 level | 41 to 89 px, up to 52 |
| screenshots, ticker stopped | 0 | 0 |

- **Nothing we feed the GPU changes between frames.** In every frame the GL call sequence, the uniforms and draw arguments, the 109 draw calls and the stage's transforms were identical, with no buffer or texture uploads. Identical commands give different multisampled pixels; the variation comes from the card or its driver, not from the application.
- **It needs multisampling.** With antialiasing off, every comparison above is 0.
- **Where the pixels change.** In the first run, at fit, 277 pixels changed across the 8 frames:
  - 112 lie on the top-left to bottom-right diagonal of shadowed items' filter quads, only where the item has content: shadow-rectangle up to 55 levels, image-shadow up to 51, shadow-rotation up to 49, shadow-ellipse-see-through up to 13;
  - 87 lie on the diagonal of the whole canvas square, the quad of the background generators' texture, which has no filter (up to 44 levels);
  - 78 lie along the canvas's right edge (1 level).

  So the bug is not limited to filtered items.
- **The filter quads already sit on whole device pixels** (12 of 12, at both zooms). Snapping them to the pixel grid, the first idea for a fix, would change nothing.

**Intel Graphics (0x7D67), Chrome's default GPU here.** Every comparison above is 0, with antialiasing on (4 samples) and off, at fit and at 25%. The flicker is specific to the card.

## The candidates

| | Route | Why it was not taken |
|---|---|---|
| A | Antialiasing off (`antialias={false}`, one line) | It removes the flicker: 0 at fit and 25% on the NVIDIA card. It also hardens every edge on screen for everyone, including users whose cards never flickered. Against today, 15,496 of 1,920,000 pixels differ at fit (7,180 by more than 16 levels, up to 128) and 3,675 at 25% (2,072 by more than 16). |
| B | Draw only when something changes (stop the continuous ticker) | It stops the flicker only at rest. With one render after each change, every hover, click or other redraw still moves about half of the unstable pixels at fit (up to 54 levels), and returning to an identical scene does not give identical pixels. During drags and pans, which redraw every frame, the flicker is as today. @pixi/react has no commit hook, so B must catch every source of a redraw itself: the store, viewport, gestures, the image store, textures updated in place, fonts, filters changed outside React, resize, device pixel ratio, context restore, exports and probes. That is an estimated 100 to 200 lines with its own design, and a missed source shows a stale or blank frame. |
| C | Render into a multisampled texture and copy it to the screen | Already ruled out: the stage readback takes exactly this route and flickers by up to 52 levels at 25%. |
| D | Supersample instead of multisampling | It changes edges, costs about four times the fill, and changes every texture whose resolution follows the device pixel ratio. Not measured. |
| E | A post-process antialiasing pass (FXAA-like) | It changes edges, text included, and adds a full-screen pass per frame. Not measured. |
| F | Draw textured quads as one triangle | It means replacing Pixi's batcher geometry (internals). Not pursued. |

Snapping the filters' quads to whole pixels, and drawing only the filters' last pass as one triangle, were dropped first: the quads are already on whole pixels, and unfiltered quads flicker too.

## What this means for the proof kit

The proof kit forces the NVIDIA card, so its screen captures and readbacks carry this diagonal noise.

`npm run proof:compare` does nothing about it. `comparePictures` counts every pixel whose premultiplied channels differ at all, with no tolerance and no masks, and the compare exits 1 on any difference. The kit avoids the noise when capturing instead:

- `stableScreen` keeps reading the screen until three readbacks in a row are identical, and fails after 60 s;
- `SCREEN_VIEWS` leaves out the render reference at fit and at 25%, where no two readbacks agree.

## Exports

These figures come from the export-fidelity measurement, not from this one:

- **Consecutive exports are byte-identical on both GPUs.** Sixteen PNG exports of one document were identical on the NVIDIA card and on the Intel GPU, so the flicker is on screen only. B19 in the bug list asked whether exports carry it, and was closed as not a bug.
- **The two GPUs export slightly different pictures.** PNG exports of the same document from the NVIDIA card and from the Intel GPU differ in 204,511 pixels, by up to 23 levels, spread across every cell. That is ordinary rasterisation by different GPUs, not a bug, and it has no number.

## The leftover after Escape

In the draw-only-on-change probe, the frame after Escape (following a selection) still differed from the first frame in 1,262 pixels outside the unstable diagonals at fit, and 320 at 25%. This is the hover outline under a pointer that never left: expected behaviour, not a bug.

- The harness's `clickItem` sends a pointermove to the item's centre before it presses. After the shift-click on `blur`, the app's pointer was therefore over `blur`, while the real mouse was parked elsewhere.
- The leftover is the size of a hover outline. A hover outline alone measured 809 to 1,117 pixels at fit and 279 to 304 at 25%. One selection frame with its handles measured 3,010 and 2,319.
- The leftover was gone once the real mouse moved: 11 pixels at 1 level remained after the next pan.
- Hover is React state, so the normal ticker path draws the same outline.

That probe saved counts, not frames. This conclusion rests on those counts and on the harness's code.
