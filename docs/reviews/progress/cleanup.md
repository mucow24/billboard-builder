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
| 0 | `9365c46c`, `8b36f718` | The step list; B42 on the bug list (first numbered B40). | none (documents) |
| m | `f5cd6262` | Merge of main at `02e069ef` (PR 283). PR 283 names a text favourite by `parseRichText(text).plain`, which reads colour tags through `parseRichTextColor`; S1 changes no rich-text result, so its names do not change. It adds no colour parse of its own. | none (merge) |
| S1 | `4532498c` | One hex colour parser, `normalizeHexColor` and `hexColorChannels` in `color/hexColor.ts`; the five parsers and `shadowPaint`'s regex go, each site keeps its fallback. 34 test files of colour, document, export, generator and picker code pass (1,067 tests); typecheck and lint clean. Proof kit: `cleanup-before` (`f5cd6262`) against `cleanup-after` (`4532498c`), 3,078 captures and regions compared, 0 differ. | On `f5cd6262`: every row of the new parser's table (no such function), and one row per site: `colorUtils` (`rgba('#f008')`), `parseHexColor('#fff')`, `shadowPaintOf('#0008')`, `paintAttrs('#fff')`, `getRenderableImageAdjustments` (tint `#f80`), `hexToHsl('#fff')`, `commitHexColorInput('fff')` and the picker's long form, `hasSeeThroughFill('#fff8')`, and the tint `#fff` saved again as `#ffffff` (`documentSchema.test.ts`). The rich-text rows for `bad`, `cab`, `decade` and `fff` passed before and after (unchanged on purpose). |
| S2 | `57abbcee` | `canvasTexture` never writes its canvas's size (every size 1 to 1024) and builds at resolution 1; the tagged-text shadow sprite is scaled by 1 / resolution at 1.875 and 3.75. Pins correct code. | Not committed: `new CanvasSource({ resource: canvas, resolution: 1.875 })` failed both canvasTexture tests (3 x 1022 got `width = 3`); a sprite `scale={1}` failed both shadow rows. |
| S3 | `d3d8d128` | Group 4: each item kind and the group, inserted through the reducer, save and load back the same (17 rows: 16 items and the group); every generator range field at its slider minimum and maximum keeps its value and saves and loads back the same (43 rows, both ends each). Group 5: the fixture's group survives copy and paste. Pins correct code. The group-4 test is in `src/test`, as `core` may not import `generators` (no exemption). | Not committed: `lineHeight` dropped from the text schema failed the text and group rows and the clipboard test; a Band Count `fileMax` of 32 failed the bands `stripeCount` row (`stripeCount = 64: expected 32`). |
| B42 | `6c51743d` | Every colour field loads as a long hex; see "B42's remainder" below. | 321 of 329 rows of `documentColors.test.ts` on `e5ab0b93` |
| doc | `5541135b` | The PR-text section; the empty-tint question answered (only a hand-written file can hold one). | none (documents) |
| m2 | `62de4214` | Merge of main at `68c8912b` (PR 282). Two conflicts, additions on each side, both kept: the bug list (B42 here, B43 from main) and `PixiTextContent.test.tsx` (S2's sprite rows here, main's emoji-fallback rows). Check: the full unit suite, 295 of 296 files, 5,373 tests passed; the one failing file was S4's new count test, failing as it should (below). | none (merge) |
| S4a | `5617a2a3` | The reducer normalizes once per command: the first pass (`editorReducer.ts:69` on `62de4214`) is gone, and a load or replace hands its document to the one last pass. Full unit suite 296 files, 5,376 tests; typecheck (project and e2e) and lint clean. | `editorReducerNormalize.test.ts` on `62de4214`: an edit called `normalizeProjectDocument` 2 times (expected 1), a two-step transaction 4 (expected 2), a load 3 (expected 1). |
| S4b | `c3ed35f9` | `sameValue` and its NaN rule removed; history uses `valuesEqual` (exported, unchanged); the pin `documentNaN.test.ts`, "no NaN survives normalization", over the 320 number fields walked from the fixture. No behaviour change. | Pins correct code. Not committed: `lineHeight` stored as given instead of `clampFinite(item.lineHeight, 1)` failed the pin at `nodes.0.children.0.lineHeight`; `valuesEqual` made identity-only failed two history rows (a transaction that leaves the document as it was; an interaction that ends where it started). |
| doc | (this commit) | The final checks, below. | none (documents) |

## Final checks (head `c3ed35f9`, main merged at `68c8912b`)

- Unit tests with coverage (`npm test`, as the gate runs them): 296 files, 5,376 tests passed; coverage thresholds met (all files: 94.88% lines and statements, 93.81% branches, 96.58% functions).
- Typecheck, project and e2e (`npm run typecheck`): clean.
- Lint (`npm run lint`, ESLint and the CSS check): clean.
- Knip and knip `--production`: clean, no exemption.
- Proof kit, main against the head: `cleanup-main` (`68c8912b`) against `cleanup-head` (`c3ed35f9`), 1,887 captures each, 3,078 compared (whole captures and their regions), 0 differ.
- E2e not run: the gate runs it.

The clipboard test's first version compared the nodes read straight from the clipboard and failed on current code: `parseCanvasNodes` has no canvas, so it sizes generator layers to the default 2048 x 2048 canvas, and the paste fits them to the canvas they land on. That is by design (generator x, y, width and height are the canvas's), so the test compares the nodes as a paste fits them.

## The planning session's conditions on S1, checked

- The hex box takes 3 and 4 digits and always commits the long form, `#rrggbbaa` (rows for `fff` and `#f008` in `colors.test.ts`); the box shows what was committed.
- No site writes a 3- or 4-digit colour into a document: the image tint is saved again as `#ffffff` (row in `documentSchema.test.ts`), and the picker writes `#rrggbbaa` from the wheel and from the box. Favourites parse a colour only to sort it and never write what they parse. A favourite's own colour (`favorite.color`, `actions/favorites.ts:264`) is the first item's fill copied as it stands, not parsed, so a `#fff` fill from a hand-written file is stored as `#fff` in the favourite, as before S1. Not a write by any site S1 changes; the B42 fix below would make the fill itself long first.
- Rich text unchanged, `#` required: rows for `bad`, `cab`, `decade` and `fff` in `parseRichTextColor` and as tag text in `parseRichText`.

## B42's remainder: built as the last commit (planning session 12-05)

`Every colour field loads as a long hex (B42)`: this commit (the ledger and the bug row are in it).

- What it does: `normalizeColor` in `documentNormalizer.ts` runs on every colour field (fills, second fills, strokes of every kind including an old-format line, shadow colours, the image tint, the background) and, in `normalizeParamField`, on every generator colour setting. A hex colour in any of the four forms, a CSS colour name or `transparent` is kept as its long hex; anything else, `rgb()` and `hsl()` included, is read as missing: the field's default (a second fill's is the first fill; a closed polygon's stroke and a line's differ, as their factories do), noted as of the wrong type. No `rgb()` or `hsl()` parser.
- What it buys, pinned by a row: after loading, every colour field of a document is a long hex.
- Visible change, hand-written or foreign files only: a colour that is not hex or a CSS colour name loads with that field's default colour. Two smaller ones of the same kind: upper-case hex is stored in lower case, and a CSS name as its hex (same colour). An empty tint, which loaded as the default unnoted, is now noted too; only a hand-written file can hold one (planning session's question, 12-05; evidence under "PR text", item 11), so the note stays.
- Condition 1, found from the schema: the schema's colour fields are `ColorSchema`, a `z.string()` with a `colour` mark; `ProjectFileSchema` is exported (used in its own file, so knip needs nothing). `documentColors.test.ts` reads the schema through `z.toJSONSchema` and finds 26 colour fields (the background and 25 node fields across the eight kinds), and the generators' field lists give 14 colour settings. Each field is opened with seven colours in other forms and five that are not colours. A guard fails on any string field of the schema that is neither a colour nor named as something else (ids, names, text, font family, image source and type, preset id, font references), so a new string field needs a decision.
- Condition 2, byte-identical loads: the golden corpus test (`documentCorpus.test.ts`) passes unchanged, with no golden file rewritten; the two scanlines exceptions are turned to long hex by the migration before the step, as before. The proof documents hold only long lower-case hex (checked by search), so the step returns them as they are.
- Condition 3, rich text untouched: `parseRichTextColor` returns `cssColorToHex(value)`, the same function the lookup became; its tests pass unchanged.
- Condition 4, the name table moved once: the table was already in `color/cssColorNames.ts`; the lookup (3 lines) moved there beside it as `cssColorToHex`, and the table is no longer exported. `richText.ts` and the normalizer import the function; there is no copy.
- Condition 6, proof kit: `cleanup-after` (`4532498c`; the commits up to this one change only tests and documents) against `cleanup-b42` (`4774e26f`): 3,078 compared, 0 differ.
- Checks: the full unit suite (294 files, 5,027 tests), typecheck (project and e2e), lint of `color` and `document`, knip and knip `--production`: all clean, no exemption.
- Failing first, on `e5ab0b93` with only the schema's mark and the test in place: 321 of 329 rows failed, every colour form on every field (for example the background kept `#ABC`, a generator colour kept `Red`). The 8 rows that passed: the colour fields found, from the schema and from the generators; the fixture all long hex (a pin: the fixture is written in long hex); and five hex rows of the image tint, which S1's parser already read in every hex form (`#ABC`, `#abcd`, `#AbCdEf`, `#AbCdEf80`, and `transparent` as `#000000` through the black fallback, the same value by chance). The tint's name and non-colour rows failed. Two failures were the test's own and were fixed before the step went in: the guard first took enum fields for plain strings, and the old-format line in the test had no shadow to set.

## B42's remainder: the proposal as sent

Today the schema takes any string in a colour field (`z.string()` for `fill`, `secondaryFill`, `stroke`, `shadow.color`, `adjustments.tintColor`, `background`), and the normalizer passes them through as they are: items' fills and strokes as given, generator `color` fields if they are strings (`normalizeParamField`, case `'color'`), the document's background as given. Two places already change a colour: the image tint (`parseHexColor`, black for anything else) and the old scanlines migration (`splitColorAlpha`, white for anything else).

Smallest fix: one function in the normalizer, `normalizeColor(value, fallback, note, path)`, used by every colour field above and by generator `color` fields. It keeps a hex colour in its long form (`normalizeHexColor`), turns a CSS colour name or `transparent` into its long form (the lookup moves from `richText.ts` into `color/`, and both use it), and gives anything else (`rgb()`, `hsl()`, nonsense) the field's default, noted as `wrongType` as other wrong values are. The image tint keeps dropping its alpha, as today.

- Size: S. About 35 production lines (the function, the moved name lookup, about ten call sites) and a table test over every colour field of every kind with `#fff`, `#ABC`, `red`, `transparent`, `rgb(1, 2, 3)`, `nonsense` and a long colour (about 60 lines).
- Documents the editor wrote: no change. It writes only lower-case `#rrggbb` and `#rrggbbaa`, which come back as the same string. Checked: no colour in the golden corpus (`src/test/fixtures/documents`), the proof documents or the e2e specs is anything else, except `legacy-scanlines.json`'s `#abc` and `not-a-colour`, which the scanlines migration already turns into `#aabbcc` and `#ffffff` before this would run.
- Changes, all for hand-written or foreign files: upper-case hex is stored in lower case; names are stored as their hex (the canvas draws the same colour; the export, picker, tint, generators and stroke then agree with it); `rgb()` and `hsl()` strings, which the canvas draws today and the rest reads as black or white, become the field's default. That last is a visible change on the canvas. The alternative that avoids it is to read `rgb()` and `hsl()` too (a CSS colour parser, size M), or to leave such strings as they are (the mismatch stays for them only).

## PR text (sections to carry into the PR description)

### Changes a user can see, all needing a hand-written or foreign file (except the hex box)

From S1, the one hex parser (3- and 4-digit colours, `#rgb` and `#rgba`):
1. A 4-digit colour in a generator colour or a text stroke draws as its colour and alpha, not white.
2. The SVG export paints a 3- or 4-digit colour as its colour, not black.
3. The colour picker shows a 3- or 4-digit colour as its colour, not black.
4. An image tint given as `#fff` loads, and is saved again, as `#ffffff`, not `#000000`.
5. The faked-bold outline and the drop shadow read a 4-digit colour's alpha.
6. Favourites sort a 3- or 4-digit colour as its colour, not black.
7. Not needing a file: the picker's hex box takes `fff` and `#f008` and commits the long form, `#rrggbbaa`.

From B42's load step:
8. A colour that is not hex or a CSS colour name (`rgb()`, `hsl()`, anything else) loads as that field's default colour, noted in the console as a setting of the wrong type.
9. Side effect: an upper-case hex colour is stored in lower case (the same colour).
10. Side effect: a CSS colour name is stored as its long hex (the same colour).
11. An empty image tint still loads as the default, as before, but is now noted as a setting of the wrong type. Only a hand-written file can hold one: the editor writes the tint only from the colour widget (`ui/inspector/fields/imageFields.ts:96`, the picker's committed `#rrggbbaa`), the default is `#ffffff` (`document/imageAdjustments.ts:8`), the old normalizer turned an empty tint into `#ffffff` before any save (`imageAdjustments.ts:16`), no file in the golden corpus holds one (`legacy-image.json` has no adjustments, `out-of-range.json` and `every-kind.json` hold `#ffffff` and `#ff00ff`), and in the history `tintColor: ''` was only ever written in tests (`git log -S`: `ac8cefaa` and `12c22dcb`, both in `documentNormalizer.test.ts` and `rendering/imageAdjustments.test.ts`).
12. An empty stroke (`stroke: ''`) loads as transparent, `#00000000`, as `transparent` does, so it still draws no stroke. No other colour field gave `''` a meaning of its own.
13. Scanlines saved before Opacity existed (no `opacity` setting): a CSS colour name or `transparent` now loads as its colour, its alpha going to Opacity. Any other colour there, `rgb()` and `hsl()` included, still loads as white and is not noted, as before: the golden corpus pins that (`legacy-scanlines.json`, `"not-a-colour"` loads as `#ffffff`, not listed as repaired), and telling `rgb()` and `hsl()` apart from other strings would need a colour parser of their own.

Leftover, not removed in this PR: the four checks that skip a stroke that is `''` or `'transparent'` (`geometry/shapeDrawing.ts:53`, `io/svg/documentToSvg.ts:141`, `io/svg/svgPrimitives.ts:103`, `text/textStroke.ts:36`) can no longer be reached from a loaded document, which holds only long hex. They stay; the planning session carries them on its list of leftovers.

### Rows that pin correct code

S2 and S3 add tests of code that was already right. Each was shown failing on a deliberate break that was not committed:
- S2, `canvasTexture.test.ts`: a `CanvasSource` given resolution 1.875 (a 3 x 1022 canvas got `width = 3`). `PixiTextContent.test.tsx`'s two shadow-sprite rows: a sprite scale of 1.
- S3, `everyItemKindCommands.test.ts` and `clipboard.test.ts`: `lineHeight` dropped from the text schema (the text and group rows and the clipboard test); a Band Count `fileMax` of 32, below its slider maximum of 64 (the bands `stripeCount` row).
- S4b, `documentNaN.test.ts` ("no NaN survives normalization", 320 number fields walked from the fixture): the text normalizer storing `lineHeight` as given instead of `clampFinite(item.lineHeight, 1)` (`at 'nodes.0.children.0.lineHeight'` failed).

### The reducer's history comparison

The reducer's own NaN rule is removed with `sameValue`: no NaN can reach it, since every document the reducer holds comes out of the normalizer and no NaN survives normalization, which `documentNaN.test.ts` now guards. History compares documents with `documentComparison.ts`'s `valuesEqual`.

## Found bugs

- B42 (bug list; first written as B40, renumbered because B40 and B41 are taken by other PRs): a colour from a file that is not `#rrggbb` or `#rrggbbaa` is drawn by the canvas and read differently elsewhere. Fixed: the 3- and 4-digit half by S1, the rest by the last commit (above). The row says fixed.

## S4b, `sameValue`: the NaN question (answered: option A with the pin, planning session 12-05)

Built as option A: `sameValue` and its NaN rule are gone; history uses `valuesEqual`, exported as it was (plain); the probe is committed as the pin `documentNaN.test.ts`. One correction to the step list: it said the existing reducer tests pin the `undefined` rule. They do not, and cannot: removing `valuesEqual`'s `undefined` filter (not committed) failed no test in `core` or `documentComparison.test.ts`, because every document the reducer compares comes out of the normalizer with the same keys, so that rule decides nothing there either (as NaN did not). What does guard the swap: `valuesEqual` made identity-only (not committed) failed two history rows, "record no undo step for a transaction that leaves the document as it was" and "for an interaction that ends where it started".

As asked before building:

The reducer's `sameValue` (history: `editorReducer.ts`, no undo step when a command, a transaction or an interaction changed nothing) and `documentComparison.ts`'s private `valuesEqual` agree on everything but NaN: `sameValue` takes NaN as equal to NaN, `valuesEqual` does not. Replacing the first by the second decides what the NaN rule becomes, so it waits for the planning session.

The finding, from a probe test (not committed; kept at `tmp/cleanup/documentNaN.test.ts`, git-ignored): each of the 320 number fields of the every-item-kind fixture (every field of every item kind, the group, the canvas, every generator setting) was set to NaN in turn and the document normalized, as every command and every load does. No NaN survived in any of the 320. Every document the reducer holds comes out of that normalizer (loads, replaces and, since S4a, the one pass at the end of each command), so a NaN never reaches the history comparison, and `sameValue`'s NaN rule never decides anything today.

Options for the planning session:
- A. Drop the rule with `sameValue` (history uses `valuesEqual` as it is). No behaviour change today. If a later field escaped the normalizer with a NaN, an edit that left it NaN would record an undo step that does nothing.
- B. Move the rule into `valuesEqual`. No behaviour change today either; it also changes `hasUnsavedChanges` and `documentContentsEqual` for a document holding a NaN (a NaN would no longer count as unsaved against a saved NaN), which today cannot happen either.
- In both: commit the probe as a pin ("no NaN survives normalization"), so a field that lets one through fails a test before it reaches the history.

## Review 1 (#287, on `ddf0ecde`): answers

The new rows of findings 1 and 3 were run together on `ddf0ecde`'s code first: 8 of 334 rows of `documentColors.test.ts` failed (the six strokes and two scanlines rows below), every other row passed.

1. **[blocking] Old scanlines missed B42's step** (`withLegacySettings`). Fixed in `27e99b8c`: the migration reads the colour through `cssColorToHex` before `splitColorAlpha`, so a CSS name or `transparent` loads as its colour, its alpha going to Opacity. Failed first on `ddf0ecde`: `Red` loaded as `#ffffff` (expected `#ff0000`, opacity 1), `transparent` as `#ffffff` at opacity 1 (expected `#000000`, opacity 0). The planning session asked whether `rgb()` and `hsl()` there could end as the field's default with the note: the corpus pins otherwise. `legacy-scanlines.json`'s `"not-a-colour"` loads as `#ffffff`, unnoted, and is not in `documentCorpus.test.ts`'s repaired list. `rgb()` and `hsl()` are strings of the same class, and telling them apart would need a colour parser of their own, which the planning session ruled out. So they load as white, unnoted, pinned by a row; the PR text says so (item 13). Every golden byte is unchanged.
2. **[blocking] Documentation.** Fixed in `4f3aba6d`: `docs/document-model.md` states the rule (every colour field a long lower-case hex after a load and after every command, how each form loads, the empty stroke, the old scanlines exception), and its sentence on the console's second line and `parseProjectDocument`'s JSDoc now name colour fields beside generator settings. Documentation only; `docs.test.ts` passes.
3. **An empty stroke** (the planning session's version, which replaced the suggestion). The check first, from the code and the history: the editor never wrote `''` or `'transparent'` into a stroke. It writes a stroke only from the colour widget (`ui/inspector/fields/commonFields.ts:141-142`, the picker's committed `#rrggbbaa`). In the history, `git log -S"stroke: ''"` finds `32c8d4d4` (#166) and `4d25c2e2` (#264), and `-S"stroke: 'transparent'"` adds `325314ae` (#168). In all three the literals are only in tests (`shapeDrawing.test.ts`'s "no colour" and "a transparent colour" rows, `documentToSvg.test.ts`, `rendering/textStroke.test.ts`). The other `'transparent'` literals in source history are the four checks themselves (from the Konva code, `PixiItemLayer.tsx` before `svgPrimitives.ts`) and CSS backgrounds in the inspector, not document fields. No other colour field is treated as "none" when empty: the checks are all on `stroke` (plus `vectorTextOutline.ts:90`, which skips an empty or zero-alpha stroke). So `''` in a stroke is not something the editor wrote, and turning it into the default would not have changed a real document. Still, `''` always meant "no stroke", so it now loads as `#00000000`, as `transparent` does, unnoted. Fixed in `67a9ced9`, one row per stroke field found from the schema (text, rectangle, ellipse, n-gon, polygon, old-format line). Failed first on `ddf0ecde`: each loaded the kind's default stroke (`#000000ff`, `#c2410cff`, `#0369a1ff`, `#6d28d9ff`, `#6d28d9ff`, `#ffffffff`). The golden corpus holds no empty stroke and is unchanged. The PR text (item 12) says `''` loads as transparent; the four checks stay, unreachable from a loaded document, as a leftover for the planning session's list.

### Merges of main in this round

- `09169265`: main at `c6b56b65` (PR 285, gestures). No conflicts; no lock-file change.
- `50c7578c`: main at `5675cf80` (PR 286, test reliability). One conflict, in `docs/reviews/bug-followups.md`: main changed its B38 and B39 rows and added B40 where this branch added B42. Resolved by keeping both sides: main's list with B42 added after B40 (checked: the resolved file differs from main's only by that row). No product code in conflict; no lock-file change.

### Checks on `50c7578c` (main merged at `5675cf80`)

- Unit tests with coverage (`npm test`): 300 files, 5,423 tests passed; thresholds met (all files 94.93% lines and statements, 93.84% branches, 96.61% functions). A first run on `09169265` failed one file, a scratch copy of a test I had left in the git-ignored `tmp/` folder, which vitest also collects; deleted, and the run repeated clean.
- Typecheck, project and e2e: clean.
- Lint (ESLint and the CSS check): clean.
- Knip and knip `--production`: clean.
- Proof kit, main against the head: `cleanup-main2` (`5675cf80`) against `cleanup-head2` (`50c7578c`), 1,887 captures each, 3,078 compared, 0 differ.

## Hand-over

Every step is committed (S1, S2, S3, B42's remainder, S4a, S4b) and the first review's three findings are fixed, main merged at `5675cf80`.
