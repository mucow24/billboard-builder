# Bugs: export fidelity

Branch `claude/bugs-export`, cut from `origin/main` at `f50d233e` (PR 12). Items B7 (SVG text shadow under see-through ink), B17 (glyph placement, opentype.js against HarfBuzz: measurement only) and B19 (repeatability of Export > PNG: measurement only). B3 and B18 wait for the decision on the canvas's text path; the text rasteriser and PNG export are not touched here.

Every browser run was headless, through the e2e queue. Scratch measurement specs and configs lived in the git-ignored `tmp/measure/` and are not committed.

| Step | Commit | Checks | Open |
| --- | --- | --- | --- |
| B19 measured (NVIDIA and Intel) | none (measurement) | Headless; render reference at DPR 1 and zoom 1, settled as `capture.proof.ts` does. Each GPU ran 16 exports at pixel ratio 1 through `proof.capture` (`exportToDataURL`), plus 8 with the export target's multisampling forced off and 8 at pixel ratio 0.5. Config: the proof config, which forces NVIDIA (RTX 5090 Laptop, D3D11). Intel was the proof config without `--force_high_performance_gpu` (Intel Graphics 0x7D67); both keep 2D canvases in software. Chrome 145.0.7632.6. | **No noise on either GPU.** Each GPU's 16 exports are byte-identical; so are its 8 with multisampling off and its 8 at 0.5. The export is multisampled: Pixi asks for 4 samples on every export (MAX_SAMPLES 8). Multisampled against not: 7,459 px (NVIDIA) and 7,460 px (Intel) differ, by up to 206 and 199 levels, every one of them at an edge (none where the 3x3 neighbourhood is flat), in the 17 cells with slanted or curved edges. `waitForStableExport` did not hide noise: it settles at pixel ratio 0.5 (in 0.6 to 0.7 s) and the capture at 1 is one export; settled at 1 it took 0.9 to 1.0 s, three equal exports in a row. Not asked but seen: NVIDIA's export and Intel's differ from each other in 204,511 px, by up to 23 levels, in every cell. |
| B7 regression cases | this commit | `tsc -p e2e`, eslint of the spec. | Four see-through text cases and one see-through rectangle case added to `editor.export-svg-filter.spec.ts`. **Not run yet**: the slot was cut back to B19. They are expected to fail on main for the text cases. B7's and B17's measurements are still to run (tmp/measure/b7.measure.ts, b17.measure.ts); the fix waits for B7's numbers. |
| Found: proof-kit screen capture comment | none | Read in Pixi 8.17.1 `GenerateTextureSystem`: `antialias = options.antialias \|\| renderer.view.antialias`, and the app sets `antialias`. | `exportCapture.ts` (`screen()`) and `docs/proof-kit.md` say the screen capture is drawn "without multisampling". It goes through the same `extract` → `generateTexture`, so it is multisampled like the export (the B19 run logged 4 samples for the export path). The fix belongs in those two comments; an extract truly without multisampling needs `renderer.view.antialias` turned off around the call, since the option cannot turn it off. |

## PR description draft

## Problem

