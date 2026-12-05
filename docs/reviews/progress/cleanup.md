# The clean-up PR

Branch `claude/cleanup`, cut from main at `e578bcca` (PR 281 merged). Scope, from the brief (Mike's choice 2, 12-05): one hex colour parser (plan B2b), the reducer's first normalize pass and `sameValue` (MOD/M4's leftovers), UT/T4's group 4 and group 5's clipboard leg, and a test that pins the canvas-clearing case of PR 5. Not in scope: the two font-reference functions stay separate.

No protected path is touched by any step below.

## Step list (sent to the coordinator before anything is built)

Order: S1 (parser), S2 (canvas-clearing pin) and S3 (the two test groups) do not touch the files of the fonts-and-start-up PR (`claude/fonts-startup`, in review). S4 (reducer) does: that PR rewrites parts of `editorReducer.ts` and `documentComparison.ts`, so S4 is built after it merges, on a merge of main.

### S1. One hex colour parser (plan B2b)

**Today: five parsers, three fallbacks.**

| Site | Accepts | Fallback | Used by |
| --- | --- | --- | --- |
| `color/colorUtils.ts:8` `parseColorChannels` | `#` optional (the first `#` anywhere is removed, then trimmed); 3, 6 or 8 digits; **not 4** | **white**, alpha 1 | `rgba`, `mixColor`, `splitColorAlpha`: bands, burst and scanlines generators; the scanlines migration in the normalizer (`documentNormalizer.ts:324`); text stroke (`text/textStroke.ts:37`) |
| `color/hexColor.ts:10` `parseHexColor` | `#` required; 6 or 8 digits; **not 3 or 4** | **black**, alpha 1 | image tint normalize (`document/imageAdjustments.ts:33`) and render (`renderableImageAdjustments.ts:16`); SVG export paint (`io/svg/svgColor.ts:11`); faked-bold outline alpha checks (`text/vectorTextOutline.ts:76, 90`); shadow paint (`color/shadowPaint.ts:22`, behind its own regex at :4); colour picker display (`toStoredHexColor`, `ui/ColorPickerControl.tsx:53`, `ui/colors.ts:28`) |
| `ui/inspector/favoritesSort.ts:57` `parseRgb` | `#` required; 6 or 8 digits (alpha dropped) | **black** | favourites sorted by colour (`hexToHsl`, `buildColorSortKey`) |
| `document/richText.ts:50` `parseRichTextColor` | `#` required; 3, 4, 6 or 8 digits; CSS names and `transparent` | **null** (the tag is then text) | `<color=...>` and `<gradient start= end=>` |
| `ui/colors.ts:11` `commitHexColorInput` | `#` optional (prefixed when missing); 6 or 8 digits; **not 3 or 4** | **null** (the box goes back to the stored colour) | the colour picker's hex box |

**The single parser.** In `color/hexColor.ts`: `normalizeHexColor(value): string | null` takes `#rgb`, `#rgba`, `#rrggbb` or `#rrggbbaa` in any case with spaces around, and gives lower-case `#rrggbb` or `#rrggbbaa` (short forms expanded); `hexColorChannels(value): { r, g, b, alpha } | null` reads its channels. The `#` is required. Its one fallback is **null**: the parser never invents a colour.

**Each site keeps the fallback it has today** (recommended; see decision D2):
- `colorUtils`: `hexColorChannels(withHash(value)) ?? WHITE`, where `withHash` prefixes a `#` when there is none (as the picker's box does today), so hash-less colours still parse here.
- `parseHexColor` (and through it the image tint, SVG export, outline, shadow and picker): `?? BLACK`.
- `favoritesSort`: `?? BLACK`, alpha dropped as today.
- `richText`: `normalizeHexColor(value)`, then its CSS names and `transparent` as today; null otherwise. The `#` stays required here, or words such as `bad`, `cab` or `decade` in `<color=...>` would become colours.
- `commitHexColorInput`: `normalizeHexColor(withHash(value))`; 6 digits (and 3, if D1 is yes) take the current alpha, 8 (and 4) are kept as typed.
- `shadowPaint`: its own regex goes; a colour the parser reads has its alpha folded into the shadow's, any other string goes to Pixi as today.
- `renderableImageAdjustments.hexToRgb`: reads the channels instead of slicing the string.

**Every input whose result changes.** No colour the editor itself writes changes: the picker stores `#rrggbbaa`, the factories and generator defaults `#rrggbb`. All changes below need a colour written into a file by hand or by another tool.
1. `#rgba` (4 digits) in a generator colour or a text stroke: white today, its own colour and alpha after. *Visible.*
2. `#rgb` and `#rgba` where `parseHexColor` reads them, today black:
   - image tint: `#fff` loads (and is re-saved) as `#000000` today, `#ffffff` after; *visible* (tint colour, once Tint Strength is above 0);
   - SVG export of a fill, stroke, shadow or gradient stop: black today, while the canvas (Pixi) draws the real colour; the real colour after; *visible*;
   - colour picker: its wheel and hex box show black today for such a stored colour, the real colour after; *visible*;
   - faked-bold outline: `#fff0` (alpha 0) counts as opaque today, as see-through after; *visible only as the outline being skipped*;
   - drop shadow with `#rgba`: Pixi gets the colour with Opacity alone today, the colour's alpha folded in after (the shadow gets lighter, as it does in the SVG export after); *visible*.
3. `#rgb`, `#rgba` in a favourite's colour: sorted as black today, as their colour after. *Visible* (order of the favourites under the colour sort).
4. Typing `fff` or `#f008` in the picker's hex box: rejected today, taken after. *Visible*; only if D1 is yes.
5. Nonsense with a `#` inside it in a generator colour or stroke (`00#0000`, ` # fff`): parsed today because the first `#` anywhere is removed, white after. Not worth keeping; *visible* only for such strings.
6. Rich text: no change for any input.
7. Unchanged on purpose: CSS names (`red`) and any other non-hex string keep today's fallbacks: white in generators and stroke, black in SVG export, picker, tint and favourites, Pixi's own reading on the canvas. That mismatch is a bug row (B42), not this step.

**Decisions for the planning session (visible changes).**
- D1. The picker's hex box takes `#rgb` and `#rgba` (change 4). Recommended: yes, as CSS and rich-text tags do.
- D2. Keep each site's fallback (white for generators and stroke, black for the rest, null for tags and the hex box), or one fallback for all. Recommended: keep; changing a fallback changes what an unreadable colour draws, with no gain.
- D3. Changes 1, 2, 3 and 5 (3- and 4-digit colours read as what they say everywhere). Recommended: yes; they make the export, picker, tint and generators agree with the canvas.

**Tests, failing first.** `hexColor.test.ts`: a table over the accepted and rejected forms of the new parser (fails: the function does not exist). Then one failing test per changed site before it moves: `colorUtils.test.ts` (`rgba('#f008')`), `hexColor.test.ts` (`parseHexColor('#fff')` is white), `imageAdjustments` (tint `#fff`), `svgColor` (paint of `#fff`), `favoritesSort.test.ts` (`#fff` sorts with white), `shadowPaint.test.ts` (`#0008`), `colors.test.ts` (`fff`, if D1), `vectorTextOutline` (`#fff0`). Existing tests that pin today's fallbacks for invalid strings stay as they are. The `.replace('#', '')` quirk (change 5) gets no test.

**Proof.** The plan asks for the proof kit: `proof:capture` and `proof:compare` on main and on the branch; expected zero difference, since the reference documents hold no 3- or 4-digit colours (checked on `e578bcca`: none in `e2e/proof/documents/*.json`). One run at a time through the queue.

### S2. Pin the canvas-clearing case (PR 5's CanvasSource fix)

`stage/items/canvasTexture.test.ts` (new): PR 5's `drawnCanvasTexture.test.ts` (in `f7b6d91e`) ported to main's `canvasTexture(canvas)`: a canvas that records every write of its size gets none, for every size from 1 to 1024 (and as many heights) at resolutions 1, 1.25, 1.5, 1.875, 2, 2.5, 3, 3.75, 4 and 6; the texture's source has resolution 1 and is as large in px as the canvas. `PixiTextContent.test.tsx`: the tagged-text shadow sprite is scaled by `1 / resolution` at zoom times pixel ratio 1.875 and 3.75 (and the faked-bold outline sprite too, if the test can draw one without real font files). These pin today's code, so "failing first" is shown on a deliberately broken copy: `new CanvasSource({ resource: canvas, resolution })` in `canvasTexture` (the PR 5 bug) fails the first test, and a sprite scale of 1 fails the second. Recorded here; the break is not committed.

### S3. UT/T4 group 4, and group 5's clipboard leg

- Group 4, in `documentRoundTrip.test.ts`: `it.each` over every node of `everyItemKindDocument()` (each item kind and the group), inserted through the reducer (`insert_nodes` into a new document), serializes to something `parseProjectDocument` accepts and gets back equal. Then for every generator, every `range` field set through `update_node` to its slider `min` and its slider `max` (not the file limits) serializes, parses, and keeps the value.
- Group 5's clipboard leg, in `src/app/clipboard.test.ts`: the every-item-kind nodes (the group with all its children) written with `writeSelectionToClipboardData` and read back with `readSelectionFromClipboardData` equal the normalized nodes.
- These pin today's code. Failing first is shown on a deliberate break, as the plan's proof asks: a field dropped from the schema fails group 4's insert row and the clipboard test; a range field whose `fileMax` is below its slider `max` fails the min and max row. Recorded here, not committed.
- A field these find stripped today is a data-loss bug: a row on the bug list at once.

### S4. The reducer's first normalize pass and `sameValue` (MOD/M4's leftovers; after the fonts-and-start-up PR merges)

- Delete the first pass, `normalizeProjectDocument(document)` at `editorReducer.ts:86`: each command then works on the document it is given (always the reducer's own normalized output, or a test helper's normalized one) and normalizes once, at the end (:217). `load_document` and `replace_document` keep theirs (their input comes from outside). Failing first: a test that counts `normalizeProjectDocument` calls for one `update_node` and expects 1 (2 today).
- Delete `sameValue` (:240-266). History (:300, :383, :411) uses `documentComparison.ts`'s comparison, exported under its own name (today's private `valuesEqual`) over the whole document. Not `documentContentsEqual`: it leaves the name out (`set_canvas_name` must still record an undo step) and, after the fonts PR, compares font references in any order (reordering references must still count, as today). The two comparisons then differ only in NaN: `sameValue` takes NaN equal to NaN, `valuesEqual` does not. Before the change, a test over the every-item-kind fixture with NaN put into each number field shows whether a NaN can survive normalization. If none can, the NaN rule goes with `sameValue`; if one can, `valuesEqual` takes the rule (which changes `hasUnsavedChanges` only for such a document). The doc comments in `keepIdentity.ts:20-26` and `editorReducer.ts` that compare the two functions are rewritten.
- No behaviour change intended. The existing reducer tests pin it (no undo step for typing that ends where it started, for a transaction whose steps undo each other, for a key reorder, for a key set to `undefined`); shown to guard the change by breaking `valuesEqual`'s `undefined` rule and watching them fail (not committed).

## Commits

| # | SHA | What it proved | Test that failed first |
| --- | --- | --- | --- |

## Found bugs

- B42 (bug list; first written as B40, renumbered because B40 and B41 are taken by other PRs): a colour from a file that is not `#rrggbb` or `#rrggbbaa` is drawn by the canvas and read differently elsewhere.
