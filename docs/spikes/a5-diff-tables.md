# Step A5: diff tables

What the two rule changes of step A5 (`docs/reviews/plan-to-a-2026-12-03.md`,
track A; design `TXF/L1` with its Attack verdict; decisions 8 and 9) move, on
the canvas and in the SVG export.

- Base: `01e8114` (PR 5's lane). Change 1: `aeb24e7`, tagged lines aligned by
  their ink. Change 2: `98ab55e`, vertical alignment by the exact height.
- Proof kit: `claude/plan-a-02-proof-kit` at `c82c534`, merged into a scratch
  worktree of the base (two import paths in the kit's capture module
  corrected for A2's moves; nothing else changed). The two changes were cherry-picked onto
  it in turn and captured after each: `before`, `after1`, `after2`.
- Chrome 145.0.7632.6, ANGLE on an NVIDIA GeForce RTX 5090 Laptop GPU
  (Direct3D 11). Each text cell is exported on its own at 11 resolutions (dpr
  1: 1, 1.5, 2, 3, 4, 6; dpr 1.25: 1, 1.25, 1.875, 2.5, 3.75), plus the whole
  document at pixel ratio 0.25 and the screen views of the kit.
- Probe cells. The kit's text matrix has no centred or right-aligned tagged
  text, so 32 cells were added to it in the scratch worktree only, at 24 and
  48 px, centre and right: Barlow italic "fff yfff" (`a5-italic-*`), Arizonia
  "jfy Script gyqf" (`a5-script-*`), each without tags (`plain`) and with a
  colour tag (`color`); Instrument Serif italic "Jeff fjord" underlined
  (`a5-serif-underline-*`); a three-line pangram with a colour and a bold tag
  (`a5-pangram-color-*`); and "Line one / Line two" at line height 1.37,
  middle and bottom, without tags (`a5-valign-plain-*`) and with a bold tag
  (`a5-valign-tagged-*`). The kit's matrix grew from 143 cells to 175.
- SVG: the text matrix without its system-font (Arial) cells, 167 drawn items,
  exported by Export > SVG at each step and compared item by item.
- Noise: a second capture of `after2` (`after2b`) differs from `after2` in 0 of
  3088 captures and regions. One cell outside the change,
  `outline-thick-instrument-48` at dpr 1.25 and pixel ratio 3.75 (6 px, largest
  difference 45), came out different in the `after1` capture only: `before`
  and `after2` agree on it, and neither change touches untagged outlined text.

Columns: px at 1:1 is the differing pixels in the Export > PNG capture (dpr 1,
pixel ratio 1), "-" for none; most px is the most in any one capture; largest
is the largest difference in a premultiplied channel (0 to 255) in any
capture; captures is how many of the 11 exports, and of the screen views, differ.
Moved is the shift of the cell's ink on the canvas (alpha-weighted centroid,
at resolution 6, in canvas px); expected is the shift of the item's glyphs in
the SVG export, which takes the same layout. Negative is left or up.

## 1. Tagged lines aligned by their ink (`aeb24e7`)

| Cell | Class | px at 1:1 | Most px | Largest | Captures | Moved | Expected (SVG) |
| --- | --- | --- | --- | --- | --- | --- | --- |
| a5-italic-color-center-24 | a5-tagged | - | 5769 | 255 | 7 of 11, 0 screen | -0.333 | -0.35 |
| a5-italic-color-right-24 | a5-tagged | 584 | 8825 | 255 | 11, 2 screen | -0.667 | -0.70 |
| a5-pangram-color-center-24 | a5-tagged | 2736 | 45848 | 255 | 11, 2 screen | -0.539 (mean of 3 lines) | 0 to -0.96 by line |
| a5-pangram-color-center-48 | a5-tagged | 4565 | 62486 | 255 | 11, 2 screen | -0.458 (mean) | 0 to -0.91 by line |
| a5-pangram-color-right-24 | a5-tagged | 3089 | 75601 | 255 | 11, 2 screen | -1.185 (mean) | 0 to -1.91 by line |
| a5-pangram-color-right-48 | a5-tagged | 5764 | 104262 | 255 | 11, 2 screen | -0.893 (mean) | 0 to -1.81 by line |
| a5-serif-underline-center-24 | a5-tagged | 1164 | 26535 | 255 | 11, 2 screen | -2.328 | -2.32 |
| a5-serif-underline-center-48 | a5-tagged | 3771 | 94603 | 255 | 11, 2 screen | -4.520 | -4.63 |
| a5-serif-underline-right-24 | a5-tagged | 1101 | 23462 | 255 | 11, 2 screen | -4.520 | -4.63 |
| a5-serif-underline-right-48 | a5-tagged | 3430 | 81708 | 255 | 11, 2 screen | -9.319 | -9.25 |
| a5-script-color-center-24 | a5-tagged | 1575 | 33174 | 255 | 11, 2 screen | -10.167 | -10.13 |
| a5-script-color-center-48 | a5-tagged | 4956 | 116226 | 255 | 11, 2 screen | -18.724 | -18.76 |
| a5-script-color-right-24 | a5-tagged | 1720 | 35334 | 255 | 11, 2 screen | -20.223 | -20.26 |
| a5-script-color-right-48 | a5-tagged | 5321 | 126099 | 255 | 11, 2 screen | -37.573 | -37.52 |
| (whole matrix at pixel ratio 0.25) | | | 5915 | 193 | 2 | | the cells above |

Measured and expected agree to the texel (1/6 px at resolution 6; the
underline cells' centroid includes the underline, whose ends are whole texels).
The Barlow italic cells at 48 px do not move: there the ink of the line is no
wider than its advance.

Unchanged, 0 differing pixels in every capture: the kit's 143 cells, the 8
`plain` probes, `a5-italic-color-center-48`, `a5-italic-color-right-48`, the
4 `a5-valign-*` tagged probes and the 4 untagged ones, every screen view
outside these cells, and the whole render reference.

Where the text now sits, from the glyphs in the SVG export (leftmost and
rightmost glyph point, px from the left of the item's box): every tagged
probe now sits exactly where the same text without tags sits.

| Probe | Without tags | Tagged before | Tagged after |
| --- | --- | --- | --- |
| italic, centre, 24 | 76.68 to 140.83 | 77.03 to 141.18 | 76.68 to 140.83 |
| italic, right, 24 | 151.73 to 215.88 | 152.42 to 216.58 | 151.73 to 215.88 |
| script, centre, 24 | 24.07 to 164.37 | 34.20 to 174.50 | 24.07 to 164.37 |
| script, right, 24 | 60.95 to 201.26 | 81.22 to 221.52 | 60.95 to 201.26 |
| script, centre, 48 | 49.64 to 330.24 | 68.40 to 349.01 | 49.64 to 330.24 |
| script, right, 48 | 124.90 to 405.51 | 162.43 to 443.04 | 124.90 to 405.51 |

(The right-aligned script at 24 px used to reach 5.5 px past its 216 px box.)

**Against the expected movement.** The plan declares tagged text moving "by
up to 2 px". That holds for Barlow (0.35 to 1.91 px here, and the e2e test's
Barlow lines) but not for fonts whose glyphs at the ends of a line reach far past their
advance: Instrument Serif italic moves 2.3 to 9.3 px, and the Arizonia script
10 to 37.5 px. In every case
the tagged text moves to where the same text without tags already sat on the
canvas, which is the rule decision 8 accepts; the bound of 2 px is what does
not hold. It is reported to the coordinator rather than narrowed in code.

SVG export: 14 of 167 items differ, the 14 cells above, and nothing else; the
definitions (gradients, masks, filters) are byte-identical. In each the only
change is a horizontal shift of every glyph point and underline (no vertical
change), by the expected amounts above: one shift for a single-line item, one
per line for the pangram.

## 2. Vertical alignment by the exact height (`98ab55e`, decision 9)

Expected: an untagged block `h = lines x fontSize x lineHeight` tall used to be
placed as if `ceil(h)` tall; it moves down by `(ceil(h) - h) / 2` when middle-
aligned and by `ceil(h) - h` when bottom-aligned.

| Cell | Class | h | px at 1:1 | Most px | Largest | Captures | Moved | Expected |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| valign-middle-24 | fill | 26.4 | 412 | 3566 | 255 | 11, 6 screen | +0.300 | +0.30 |
| valign-middle-48 | fill | 52.8 | 821 | 4788 | 153 | 11, 6 screen | +0.100 | +0.10 |
| valign-bottom-24 | fill | 26.4 | 486 | 6716 | 255 | 11, 6 screen | +0.600 | +0.60 |
| valign-bottom-48 | fill | 52.8 | 990 | 8331 | 255 | 11, 6 screen | +0.201 | +0.20 |
| a5-valign-plain-middle-24 | a5-valign | 65.76 | 954 | 6748 | 184 | 11, 2 screen | +0.121 | +0.12 |
| a5-valign-plain-middle-48 | a5-valign | 131.52 | 2039 | 16999 | 255 | 11, 2 screen | +0.241 | +0.24 |
| a5-valign-plain-bottom-24 | a5-valign | 65.76 | 977 | 8563 | 255 | 11, 2 screen | +0.240 | +0.24 |
| a5-valign-plain-bottom-48 | a5-valign | 131.52 | 2077 | 20955 | 255 | 11, 2 screen | +0.480 | +0.48 |
| (whole matrix at pixel ratio 0.25) | | | | 2074 | 26 | 2 | | the cells above |

Every move is under 1 px, downwards, vertical only (horizontal centroid shift
0.000 to 0.001).

Unchanged, 0 differing pixels: every other cell, including the 4 tagged
middle- and bottom-aligned probes (tagged text was already placed by the exact
height) and all top-aligned text; the render reference; every screen view
outside these cells.

SVG export: byte-identical to change 1's. The export already placed both
untagged and tagged text by the exact height; the canvas now agrees with it.
