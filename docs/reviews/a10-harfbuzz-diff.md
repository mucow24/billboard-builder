# A10: the GSUB port against HarfBuzz

The measurement behind decision 12 of docs/reviews/plan-to-a-2026-12-03.md:
should SVG export take glyph ids from HarfBuzz (`harfbuzzjs`) and delete the
GSUB port (src/editor/text/glyphSubstitution.ts, 1,070 lines, with 1,168 test
lines)? This is the first part of step A10 (move `TXA/T7`). Nothing here
depends on the decision: the port is untouched and HarfBuzz is a
devDependency used only by the test.

- **Test:** src/editor/text/glyphSubstitution.harfbuzz.test.ts, part of
  `npm test`. The comparison is src/test/harfbuzzDiff.ts; where the two
  disagree is pinned in
  src/editor/text/__snapshots__/glyphSubstitution.harfbuzz.txt.
- **Report:** `npm run harfbuzz:diff` rewrites the second half of this file
  (below the marker) and writes every disagreement to
  tmp/a10-harfbuzz-diff.json. It needs no browser, but it runs two
  production builds (for the size tables), so it falls under the rule for
  builds: while a gate (preflight) or a perf run holds the e2e queue
  (`npm run e2e:status`), wait.
- **Since the last part of A10** the port is deleted, and with it the test, its snapshot and
  `npm run harfbuzz:diff`, which cannot run without it. The second half of
  this file is their last run, with both shapers present (PR 12, after the
  safety net's last run); it stays as the record.

## How the two are compared

Every bundled font (209 files in src/assets/fonts, all TrueType or CFF
OpenType) shapes a fixed corpus of 112 strings in twelve categories: ligatures,
contextual alternates, small caps, kerning pairs, combining marks, a sample per
script, language-specific rules, emoji and keycaps (with Noto Emoji only),
characters that leave no ink, right-to-left text, and characters the font
lacks.

- **The port:** `createGlyphSubstituter(font)(text, 'en-US')`, the engine
  under `createTextSubstitutions`; a null answer means each character's own
  glyph.
- **HarfBuzz:** harfbuzzjs 1.6.4 with its default features, language en-US.
  Chromium shapes canvas text with HarfBuzz, so its output is the closest
  reference we have for what the canvas draws. The text is cut as a browser
  cuts it: into runs of one script (digits, spaces, punctuation and marks
  join the letter before them), each shaped whole with its direction; a
  character that comes out as glyph 0 keeps its own glyph, as Chromium hands
  it to the next font.
- **The comparison:** the glyph ids drawn at each character (code point), in
  the port's form: a ligature's glyphs at its first character, none at the
  others. Positions are not compared: decision 12 keeps them measured from
  the canvas, so the advance-equality check that `TXA/T8` proposed was not
  needed and no browser was run.

What the test cannot show:

- **Positions and small caps.** Only glyph ids per character are compared.
  "Kerning 836/836" says that kerning pairs get the same glyph ids, not that
  they are placed alike (kerning is GPOS, and legacy `kern` tables, which
  harfbuzzjs's reduced build ignores). "Small caps 136/136" says that neither
  side applies `smcp` or `c2sc` with the canvas's default features, not that
  small caps are drawn right.
- **Run cutting.** Both sides cut a line into runs by the same rule (script
  changes, characters the font lacks), written here to imitate Chromium. The
  test therefore cannot show where that rule differs from Chromium's; only a
  browser can.

## Findings

**The port's substitution engine matches HarfBuzz, with two exceptions.** On
ligatures, contextual alternates, small caps, kerning pairs, missing
characters and the scripts it shapes, every font agrees on every string,
except that HarfBuzz groups CalSans's f-ligature glyphs differently (14
strings): the same glyph ids in the same order, with HarfBuzz putting `f` and
the glyph after it in one cluster. Small caps are applied by neither, as the
canvas asks for none. The planning session's own checks (46,928 random Latin
strings over all 209 fonts, and 12,415 normalised Latin, Cyrillic and Greek
strings with marks) found no glyph difference either.

The two exceptions are places where the port does attempt something and gets
it wrong:

- **U+034F.** The port has an explicit rule never to look past the combining
  grapheme joiner (`isNeverSkipped`), and it is wrong here: HarfBuzz forms
  ligatures and applies contextual rules across it (the 105 rows below).
- **The language table.** The port maps language codes to OpenType language
  systems with a table of its own, which has no entry for some codes
  HarfBuzz knows: with language `sh`, PoiretOne gets its Serbian forms from
  HarfBuzz and its default forms from the port (found by the planning
  session's checks; `sh` is not in this corpus).

Every other disagreement is something the port does not try to do, and in
each one HarfBuzz is what Chromium does:

| Kind | Count | Cause | Which looks right |
|---|---:|---|---|
| normalization | 727 | HarfBuzz composes a base and its combining mark into the font's precomposed glyph (`e` + U+0301 becomes `é`), and decomposes a character the font lacks into a base and a mark it has (`ţ` in 15 fonts). The port does neither: it draws `e` and the mark's own glyph, or glyph 0 where the font has no mark, which the exporter then treats as missing. | HarfBuzz |
| no ink, port draws ink | 1,731 | HarfBuzz hides default ignorables (ZWJ, ZWNJ, ZWSP, word joiner, LRM, BOM, soft hyphen, variation selectors) by drawing an empty glyph, and draws the font's space for Unicode spaces it lacks (U+2009, U+3000). The port keeps the character's own glyph, which in these fonts is .notdef with ink (a box) or, for the soft hyphen, a hyphen. | HarfBuzz |
| no ink, neither draws ink | 588 | The same characters, in fonts whose .notdef is empty: the ids differ, nothing visible does. | no difference |
| no ink, HarfBuzz draws ink | 14 | The same characters in Jersey 10 Charted and Libre Barcode 128 Text, whose space glyph has ink; HarfBuzz uses the space glyph for them. | unknown without a browser |
| fewer, more or other glyphs from HarfBuzz | 105 | All `f` + U+034F (combining grapheme joiner) + `i`: HarfBuzz forms the fi ligature across the joiner (or, in Linefont, applies its contextual rule across it); the port never looks past U+034F. | HarfBuzz |
| unshaped script | 25 | The port shapes only Latin, Cyrillic, Greek, Armenian and Georgian. GajrajOne, the one bundled font with Devanagari, gets no conjuncts or reordered vowel signs from the port. Digits and spaces after Hebrew or Arabic letters are left unshaped too (Linefont's chart digits, Libre Barcode's space). | HarfBuzz |
| same glyphs, other grouping | 14 | CalSans, above. | either |

The scripts the bundled fonts cover (table below): Latin everywhere, Cyrillic
in 17 fonts, Thai in 12 (the Kodchasan family, which agree: neither applies
anything to the Thai sample), Greek in 2, and Hebrew, Devanagari, Hangul and
Han in one font each. No bundled font has Arabic, Armenian or Georgian.

### A bug on main, found on the way

The "no ink, port draws ink" rows are not only ids: the exporter draws them.
Run through `exportToSvg` (unit test setup, fake measurer), `x`, ZWJ, `y`
in Albertus MT Std, AROW or Barlow Regular gets three to five extra
contours (the .notdef box) where the canvas draws nothing; ZWSP and U+FE0E do the same, and
a soft hyphen draws a hyphen in Albertus and Barlow. Counted over all fonts
at the glyph level (`lineGlyphs` and `glyphPath`), 135 to 158 bundled fonts
draw ink for each of ZWJ, ZWNJ, ZWSP, word joiner, U+034F, LRM, BOM, U+FE0E
and the soft hyphen. Only U+FE0F is safe, because `drawnText` removes it.
`hasGlyphsFor` treats these characters as drawn and nothing skips them
later. This is independent of decision 12 and has a small fix (skip
characters that leave no ink, and glyph 0 inside a substituted group, when
outlining).

## What shipping HarfBuzz for export would cost

From the generated tables below:

- **Size:** a lazy `import('harfbuzzjs')` adds a 41.6 KB chunk and the
  434 KB WASM file: 188.5 KB gzipped (154 KB brotli), 177 KB of it the WASM.
  Today's JS and CSS are 616 KB gzipped, so the export-only download is about
  31% of the app's code, fetched once, on the first SVG export. It is about
  1% of the whole build with its 16 MB (gzipped) of bundled fonts.
- **Load:** in Node, importing harfbuzzjs (compiling and instantiating the
  WASM) takes about 21 ms, and a face, a font and the first shaped string
  about 9 ms more. A browser adds the fetch; not measured, as no browser was
  run.
- **Deleted:** the port (1,070 lines) and its test (1,168), plus what `TXA/T8`
  lists around it (the five-script limit, `chainsGlyphs`, the
  `navigator.language` guess).
- **Added:** script and direction runs before shaping (HarfBuzz shapes one
  script and one direction per buffer; about 80 lines in
  src/test/harfbuzzDiff.ts), the per-character mapping from HarfBuzz's
  clusters, the WASM load in the export wait, and a reason for a failed load.

## Recommendation

**Take decision 12: yes.** The port is a faithful copy of the part of
HarfBuzz it copies; every real disagreement is in what it leaves out
(normalization, hidden default ignorables, the combining grapheme joiner,
other scripts), and in each one HarfBuzz is what the canvas draws. Closing
those gaps in the port means writing more of HarfBuzz by hand; switching
deletes 2,200 lines and fixes them, for a 188 KB lazy download on the first
SVG export. Conditions for the second part of A10:

1. Keep the port's rule that glyphs which are just the characters' own (the
   CalSans grouping) stay at their own characters, so each still goes where
   the canvas measures it. HarfBuzz's clusters alone would put them at the
   first character with HarfBuzz's advances.
2. Never outline the glyph HarfBuzz puts in place of a character that leaves
   no ink; that is the exemption the plan names. Check in a browser what
   Chromium draws for a ZWJ in Jersey 10 Charted before deciding the two
   fonts whose space glyph has ink.
3. Cut runs by script and direction before shaping, and keep shaping each
   grapheme alone when letter spacing is not 0, as Pixi draws it.
4. Uploaded WOFF files need unwrapping before HarfBuzz can read them (each
   table is zlib data, which the browser's DecompressionStream can inflate).
   WOFF2 cannot be read by opentype.js today either, so it loses nothing.
5. Fix the .notdef bug above whatever is decided; it is on main now.

Not covered here: the HarfBuzz in Chromium is another version and a full
build (harfbuzzjs is built with HB_TINY); only letter spacing 0 was
compared; Chromium's own run segmentation and font fallback were imitated,
not measured.

## After decision 12: what PR 12 changes

Decision 12 was taken: yes, with conditions. What the export does now, for
the PR's description:

- **Glyphs from HarfBuzz.** Every font read for its outlines gets one
  HarfBuzz font, kept with the file for as long as the registry has it.
  Positions between characters stay the canvas's (`kernedOffsets`); inside a
  cluster HarfBuzz places the glyphs, so a mark sits at its anchor.
- **What loads when.** HarfBuzz is not only for export. harfbuzzjs (pinned
  to 1.6.4, 188.5 KB gzipped, about 21 ms to start in Node) is kept out of
  the first download by a build check, and is fetched once per page load,
  the first time one of these happens:
  - the Export menu is hovered, focused or opened (`prefetchShaper`);
  - an SVG export reads a text's font files;
  - the canvas draws a text whose outline comes from the fonts' contours
    (an outline, faked bold and a see-through fill): such a text shows the
    browser's own outline until the shaper is in, and keeps it if the
    shaper cannot load; the canvas does not try again.

  SVG export therefore needs the network once per page load. If the shaper
  cannot be fetched, the export is refused with a message to check the
  connection and export again; if its JavaScript did not import, which the
  browser does not retry, the message says to reload the page.
- **PR 6b's two rules hold on the HarfBuzz path**:
  - *A tab is drawn as the font's space.* `shapeText` gives HarfBuzz each
    character the canvas draws as a space as U+0020 (`asCanvasShapes`,
    `drawnAsSpace.ts`), so a tab shapes as a space; where it is left to its
    own glyph, `glyphsPath` draws it as the font's space
    (`drawnCharacter`, the same function). Pinned on the shaper by
    `svgText.test.ts` ("outlines a tab as the font's space", Jersey 10
    Charted, through the export), `outlineText.test.ts` (now run with
    HarfBuzz and with the port) and `shape.test.ts` (ASCII white space).
  - *Bug found and fixed:* SVG export drew a missing-glyph box where the
    canvas shows a space, for a line tabulation (U+000B) or a form feed
    (U+000C) in a text. Both reach a line (only LF and CR break one), and
    neither the port nor `drawsNothing` treated them as spaces. Chromium,
    Firefox and WebKit all draw both as U+0020, U+000B included, which the
    HTML rule does not name (`e2e/shaper/probes.shaper.ts`, measured in
    Libre Barcode 128 Text, whose space draws a bar). The export now draws
    them as the font's space, or nothing where the font has none, like a
    tab. Pinned by `svgText.test.ts` and `shape.test.ts`.
  - *Default ignorables, and a space or tab the font lacks, draw nothing.*
    `shapeText` has HarfBuzz remove default ignorables and gives them no
    glyph, and gives a space the font lacks none either; a character left
    to its own glyph goes through `drawsNothing` in `glyphsPath`. Pinned by
    `svgText.test.ts` ("outlines nothing for a space or a tab the font has
    no glyph for", the fi ligature around a soft hyphen or a joiner),
    `outlineText.test.ts` with HarfBuzz, and `shape.test.ts`.
  The safety net's model of what each path draws now follows `glyphsPath`
  (nothing where `drawsNothing`, a tab as the space), and the corpus gains
  "a, tab, b". A tab draws the same on both paths wherever the font's GSUB
  leaves the space alone. In Libre Barcode 128 Text it does not: the font
  turns every space into its barcode space (glyph 304 to 400, a plain single
  substitution in calt), so HarfBuzz, given the tab as a space, draws 400,
  as the canvas does, while the port draws the plain space 304, with no ink.
  The safety net files that as "a tab shaped as the space the canvas draws".

  What the 6b merge changed in the A10 differential test's snapshot
  (`src/editor/text/__snapshots__/glyphSubstitution.harfbuzz.txt`),
  disagreements per class, before `e5fd604e` and after; the corpus also
  gained "a, tab, b", which agrees in all 209 fonts ("no ink" 704 of 3,135
  agree before, 913 of 3,344 after):

  | Class | Before | After |
  | --- | ---: | ---: |
  | same glyphs, other grouping | 14 | 14 |
  | unshaped script | 25 | 25 |
  | no ink, port draws ink | 1,731 | 1,387 |
  | no ink, neither draws ink | 588 | 549 |
  | no ink, HarfBuzz draws ink | 14 | 14 |
  | normalization | 727 | 727 |
  | fewer glyphs from HarfBuzz | 94 | 94 |
  | more glyphs from HarfBuzz | 10 | 393 |
  | other glyphs | 2 | 2 |

  "More glyphs from HarfBuzz" grew because 6b's port no longer keeps an
  ignorable's glyph inside a ligature, while that test compares with
  HarfBuzz's raw output, which keeps the ignorable as a hidden glyph: 95
  fonts for each of f + ZWJ, soft hyphen, word joiner or LRM + i, and the
  three emoji and keycap rows of Noto Emoji. The export draws none of those
  hidden glyphs: it shapes with default ignorables removed and gives them no
  glyph. Checked over all 393 rows (no glyph at any ignorable, the rest the
  same glyphs as the text without it, Noto Emoji's flag aside, whose
  joiner the ligature needs), and pinned by `shape.test.ts` ("draws nothing
  for default ignorables, also inside a ligature") and `svgText.test.ts`
  ("outlines the fi ligature alone where a soft hyphen or a joiner sits
  inside it").
- **Newly refused** (decision 13), with "You can still export as PNG.": text
  with right-to-left characters, which came out mirrored, and characters
  that neither the text's font nor the emoji fallback has a glyph for, which
  came out as the missing-glyph box. Both exports completed wrongly before.
- **Drawn differently, on purpose.** Accents typed as a separate combining
  mark are composed into the font's precomposed letter where it has one. In
  six bundled fonts (Aronder, Broke, OverglowFont-Demo, Rahkshi Font, VlaShu,
  vector line) the precomposed A-ring, o-diaeresis or i-acute is an empty
  glyph, so such a letter typed with a separate accent now draws nothing,
  where the port drew the base and a box. In CalSans, "fi" typed with an
  invisible character between the letters (a joiner, a soft hyphen) no
  longer draws the i at the ligature's spacing: each letter is drawn at its
  own measured place. "fí" typed with a separate accent no longer forms the
  fi ligature, as in the browser: the accent composes with the i first. And
  the export no longer applies a language's forms
  (the port used the browser's language): the canvas draws the default
  forms whatever the browser's language, measured in Chromium, Firefox and
  WebKit, so the export now does too, on purpose.
- **The safety net.** `npm run harfbuzz:safety-net` exported the whole corpus
  through the port and through HarfBuzz before the port was deleted; every
  difference fell in a declared class. Its table stays as the record,
  docs/reviews/a10-harfbuzz-safety-net.md; the harness, its classifier and
  the font-table readers it judged with went with the port, as none can
  run without it.
- **The port deleted, the last part of A10.** (Its commit, 15b92c74, calls
  it "A11"; that was wrong.) glyphSubstitution.ts and its test, and
  glyphOutline.ts's branch that used it: a font read without the shaper now
  has no substitutions (each character its own glyph), for the tests that
  need only contours. Tests that read substitutions read them through
  HarfBuzz (`shapedBundledFont`).
- **A11 is not done.** The plan's A11 takes the contours from HarfBuzz too, so
  that opentype.js leaves the runtime, and only if a contour-equality test over
  every bundled font passes. Two font parsers remain in the runtime: HarfBuzz
  for the glyphs, opentype.js for their contours. The decision is Mike's. The
  measurement, a11-contour-equality.md beside this file (written by
  a11-contour-equality.mjs, about 50 s in Node): of 135,239 glyphs in the 209
  files, 2,507 are equal, 131,185 equal after normalising (the close written
  out, the start point, a quadratic with its control point on an end) and
  1,547 differ. 1,105 of those, in 15 CFF fonts and the two Codystar
  TrueType files, differ by float rounding alone (at most 6.1e-5 font units:
  HarfBuzz computes in 32-bit floats). The other 442, in 11 TrueType fonts, are moved as a whole, each by
  exactly its hmtx left side bearing less its glyf xMin: HarfBuzz puts the
  glyph where the bearing says, opentype.js where the coordinates say. Most
  are 1 unit; Rahkshi Font moves 69 glyphs by up to 2,823 units, VlaShu,
  edusong-big5 and Sarina single glyphs by 75 to 117. Which of the two the
  canvas draws was not measured. No bundled CFF font leans by its FontMatrix,
  so whether HarfBuzz applies such a lean (the export applies it to
  opentype.js's outlines itself) is not measured either.
- **Where opentype.js runs today** (read, not run). It is imported in one
  runtime module, glyphOutline.ts, reached only through fontOutlines.ts's
  `parseFile`, which runs after the shaper has loaded (`readFile` awaits
  `loadShaper` first). So none of its uses runs before HarfBuzz is in,
  though the module is in the startup download (the canvas's faked-bold
  outline imports fontOutlines statically). Its uses: parsing the file (a
  file it cannot parse is kept as `parse-failed`); the cmap (`hasGlyph`,
  through `hasChar`: the missing-glyph refusal, `drawsNothing`,
  `hasGlyphsFor` and the emoji fallback's routing; and `glyphPath`'s
  character-to-glyph lookup); `unitsPerEm`; the contours (`glyphPath`);
  and the CFF FontMatrix's lean (`fontMatrixSlant`). Nothing else at run
  time reads a font's tables: family names, weights and styles come from file
  names (`parseFontSourceName`) and the Google Fonts API, the registry at
  start-up and imports go through the browser's FontFace, and the faked-bold
  question asks the browser (`drawsBoldAsRegular`). HarfBuzz has the cmap
  (`nominalGlyph`, which shape.ts already uses), the units per em and the
  contours; not the FontMatrix, nor opentype.js's refusal of a broken file.
- **Third-party notices** (a declared addition, Mike's scope).
  `public/THIRD-PARTY-NOTICES.txt` ships in the build and covers every npm
  package of the production dependency tree (54 packages: 51 MIT, 2
  BSD-3-Clause, 1 ISC), each with its own licence file, or, for the 23 that
  ship none, the standard MIT text with the holder their package.json names;
  and HarfBuzz 15.0.0's COPYING. `npm run notices` writes the packages part
  from `package-lock.json`, and a test fails when a production dependency is
  added, removed or at another version until it is run. It does not cover
  the bundled fonts, whose licences are audited separately. Of the tools
  that develop and build the app, only the code Vite writes into the build
  ships (its preload helpers, a stand-in module, and a helper of
  @rollup/plugin-commonjs): those are under a heading of their own, with
  Vite's licence and the plugin's. The rest do not ship.

<!-- written by npm run harfbuzz:diff; do not edit below -->

Generated by `npm run harfbuzz:diff`: harfbuzzjs 1.6.4 (HarfBuzz 15.0.0), 209 bundled fonts, 114 strings in the corpus. The differential test takes 1.2 s in Node for all fonts.

### Agreement by category

A string agrees when the port and HarfBuzz draw the same glyph ids at every character. "Scripts" shapes each sample only with the fonts that have all of its characters; "small caps" only with the fonts that have `smcp` or `c2sc`; "emoji" and "keycaps" only with Noto Emoji.

| Category | Strings shaped | Agree exactly | Share |
|---|---:|---:|---:|
| ligatures | 3344 | 3337 | 99.8% |
| contextual | 2508 | 2508 | 100.0% |
| small caps | 136 | 136 | 100.0% |
| kerning | 836 | 836 | 100.0% |
| combining marks | 1254 | 542 | 43.2% |
| scripts | 493 | 492 | 99.8% |
| language | 1672 | 1654 | 98.9% |
| emoji | 15 | 10 | 66.7% |
| keycaps | 6 | 4 | 66.7% |
| no ink | 3344 | 913 | 27.3% |
| right to left | 1254 | 1228 | 97.9% |
| missing | 1881 | 1878 | 99.8% |

### Disagreements by kind

| Kind | Disagreements |
|---|---:|
| same glyphs, other grouping | 14 |
| unshaped script | 25 |
| no ink, port draws ink | 1387 |
| no ink, neither draws ink | 549 |
| no ink, HarfBuzz draws ink | 14 |
| normalization | 727 |
| fewer glyphs from HarfBuzz | 94 |
| more glyphs from HarfBuzz | 393 |
| other glyphs | 2 |
| **all** | 3205 |

### Scripts the bundled fonts cover

Fonts that have every character of the sample.

| Script | Fonts | Which |
|---|---:|---|
| Latin (Western European) | 153 |  |
| Latin (Central European) | 120 |  |
| Latin (Turkish) | 118 |  |
| Latin (Vietnamese) | 67 |  |
| Cyrillic | 17 |  |
| Greek | 2 | PressStart-2P-Regular.ttf, comic.ttf |
| Armenian | 0 |  |
| Georgian | 0 |  |
| Hebrew | 1 | RubikVinyl-Regular.ttf |
| Arabic | 0 |  |
| Devanagari | 1 | GajrajOne-Regular.ttf |
| Thai | 12 |  |
| Hangul | 1 | BagelFatOne-Regular.ttf |
| Han and kana | 1 | edusong-big5.ttf |

### Every disagreement

Glyph ids per character, in text order: `[a,b]` is two glyphs drawn at one character, `[]` a character an earlier glyph covers. Groups of more than 15 fonts show one example and the fonts' names; `npm run harfbuzz:diff` writes all of them to tmp/a10-harfbuzz-diff.json.

#### same glyphs, other grouping

**`fi`** (ligatures): 1 font

- CalSans-Regular.ttf: port `[254] [267]`, HarfBuzz `[254,267] []`

**`fl`** (ligatures): 1 font

- CalSans-Regular.ttf: port `[254] [288]`, HarfBuzz `[254,288] []`

**`ffi`** (ligatures): 1 font

- CalSans-Regular.ttf: port `[254] [254] [267]`, HarfBuzz `[254] [254,267] []`

**`ffl`** (ligatures): 1 font

- CalSans-Regular.ttf: port `[254] [254] [288]`, HarfBuzz `[254] [254,288] []`

**`office floor`** (ligatures): 1 font

- CalSans-Regular.ttf: port `[308] [254] [254] [267] [225] [236] [475] [254] [288] [308] [308] [334]`, HarfBuzz `[308] [254] [254,267] [] [225] [236] [475] [254,288] [] [308] [308] [334]`

**`affluent waffle`** (ligatures): 1 font

- CalSans-Regular.ttf: port `[200] [254] [254] [288] [354] [236] [299] [348] [475] [374] [200] [254] [254] [288] [236]`, HarfBuzz `[200] [254] [254,288] [] [354] [236] [299] [348] [475] [374] [200] [254] [254,288] [] [236]`

**`efficient fluffy`** (ligatures): 1 font

- CalSans-Regular.ttf: port `[236] [254] [254] [267] [225] [267] [236] [299] [348] [475] [254] [288] [354] [254] [254] [380]`, HarfBuzz `[236] [254] [254,267] [] [225] [267] [236] [299] [348] [475] [254,288] [] [354] [254] [254] [380]`

**`fi fl ffi`** (language, language tr): 1 font

- CalSans-Regular.ttf: port `[254,272] [] [475] [254] [288] [475] [254] [254,272] []`, HarfBuzz `[254,272] [] [475] [254,288] [] [475] [254] [254,272] []`

**`fi fl ffi`** (language, language az): 1 font

- CalSans-Regular.ttf: port `[254,272] [] [475] [254] [288] [475] [254] [254,272] []`, HarfBuzz `[254,272] [] [475] [254,288] [] [475] [254] [254,272] []`

**`abc שלום fi`** (right to left): 1 font

- CalSans-Regular.ttf: port `[200] [224] [225] [475] [0] [0] [0] [0] [475] [254] [267]`, HarfBuzz `[200] [224] [225] [475] [0] [0] [0] [0] [475] [254,267] []`

**`fi אבג fl`** (right to left): 1 font

- CalSans-Regular.ttf: port `[254] [267] [475] [0] [0] [0] [475] [254] [288]`, HarfBuzz `[254,267] [] [475] [0] [0] [0] [475] [254,288] []`

**`fi☃fi`** (missing): 1 font

- CalSans-Regular.ttf: port `[254] [267] [0] [254] [267]`, HarfBuzz `[254,267] [] [0] [254,267] []`

**`😀fi`** (missing): 1 font

- CalSans-Regular.ttf: port `[0] [254] [267]`, HarfBuzz `[0] [254,267] []`

**`中文fi`** (missing): 1 font

- CalSans-Regular.ttf: port `[0] [0] [254] [267]`, HarfBuzz `[0] [0] [254,267] []`

#### unshaped script

**`नमस<U+094D>त<U+0947> द<U+0941>न<U+093F>य<U+093E>`** (scripts): 1 font

- GajrajOne-Regular.ttf: port `[98] [104] [114] [135] [94] [129] [3] [96] [123] [98] [121] [105] [120]`, HarfBuzz `[98] [104] [345] [] [94] [129] [3] [96] [123] [528,546,532,530,98] [] [105] [120]`

**`abc שלום fi`** (right to left): 1 font

- LibreBarcode-128-Text-Regular.ttf: port `[369] [370] [371] [400] [0] [0] [0] [0] [304] [374] [377]`, HarfBuzz `[369] [370] [371] [400] [0] [0] [0] [0] [400] [374] [377]`

**`fi אבג fl`** (right to left): 1 font

- LibreBarcode-128-Text-Regular.ttf: port `[374] [377] [400] [0] [0] [0] [304] [374] [380]`, HarfBuzz `[374] [377] [400] [0] [0] [0] [400] [374] [380]`

**`عام 2024`** (right to left): 11 fonts

- LibreBarcode-128-Text-Regular.ttf: port `[0] [0] [0] [304] [322] [320] [322] [324]`, HarfBuzz `[0] [0] [0] [400] [322] [320] [322] [324]`
- Linefont-Black.ttf: port `[0] [0] [0] [1] [23] [4] [23] [43]`, HarfBuzz `[0] [0] [0] [1] [23] [169,2] [298,2] [300,2]`
- Linefont-Bold.ttf: port `[0] [0] [0] [1] [23] [4] [23] [43]`, HarfBuzz `[0] [0] [0] [1] [23] [169,2] [298,2] [300,2]`
- Linefont-ExtraBlack.ttf: port `[0] [0] [0] [1] [23] [4] [23] [43]`, HarfBuzz `[0] [0] [0] [1] [23] [169,2] [298,2] [300,2]`
- Linefont-ExtraBold.ttf: port `[0] [0] [0] [1] [23] [4] [23] [43]`, HarfBuzz `[0] [0] [0] [1] [23] [169,2] [298,2] [300,2]`
- Linefont-ExtraLight.ttf: port `[0] [0] [0] [1] [23] [4] [23] [43]`, HarfBuzz `[0] [0] [0] [1] [23] [169,2] [298,2] [300,2]`
- Linefont-Light.ttf: port `[0] [0] [0] [1] [23] [4] [23] [43]`, HarfBuzz `[0] [0] [0] [1] [23] [169,2] [298,2] [300,2]`
- Linefont-Medium.ttf: port `[0] [0] [0] [1] [23] [4] [23] [43]`, HarfBuzz `[0] [0] [0] [1] [23] [169,2] [298,2] [300,2]`
- Linefont-Regular.ttf: port `[0] [0] [0] [1] [23] [4] [23] [43]`, HarfBuzz `[0] [0] [0] [1] [23] [169,2] [298,2] [300,2]`
- Linefont-SemiBold.ttf: port `[0] [0] [0] [1] [23] [4] [23] [43]`, HarfBuzz `[0] [0] [0] [1] [23] [169,2] [298,2] [300,2]`
- Linefont-Thin.ttf: port `[0] [0] [0] [1] [23] [4] [23] [43]`, HarfBuzz `[0] [0] [0] [1] [23] [169,2] [298,2] [300,2]`

**`שלום 123`** (right to left): 11 fonts

- LibreBarcode-128-Text-Regular.ttf: port `[0] [0] [0] [0] [304] [321] [322] [323]`, HarfBuzz `[0] [0] [0] [0] [400] [321] [322] [323]`
- Linefont-Black.ttf: port `[0] [0] [0] [0] [1] [13] [23] [33]`, HarfBuzz `[0] [0] [0] [0] [1] [13] [261,2] [261,2]`
- Linefont-Bold.ttf: port `[0] [0] [0] [0] [1] [13] [23] [33]`, HarfBuzz `[0] [0] [0] [0] [1] [13] [261,2] [261,2]`
- Linefont-ExtraBlack.ttf: port `[0] [0] [0] [0] [1] [13] [23] [33]`, HarfBuzz `[0] [0] [0] [0] [1] [13] [261,2] [261,2]`
- Linefont-ExtraBold.ttf: port `[0] [0] [0] [0] [1] [13] [23] [33]`, HarfBuzz `[0] [0] [0] [0] [1] [13] [261,2] [261,2]`
- Linefont-ExtraLight.ttf: port `[0] [0] [0] [0] [1] [13] [23] [33]`, HarfBuzz `[0] [0] [0] [0] [1] [13] [261,2] [261,2]`
- Linefont-Light.ttf: port `[0] [0] [0] [0] [1] [13] [23] [33]`, HarfBuzz `[0] [0] [0] [0] [1] [13] [261,2] [261,2]`
- Linefont-Medium.ttf: port `[0] [0] [0] [0] [1] [13] [23] [33]`, HarfBuzz `[0] [0] [0] [0] [1] [13] [261,2] [261,2]`
- Linefont-Regular.ttf: port `[0] [0] [0] [0] [1] [13] [23] [33]`, HarfBuzz `[0] [0] [0] [0] [1] [13] [261,2] [261,2]`
- Linefont-SemiBold.ttf: port `[0] [0] [0] [0] [1] [13] [23] [33]`, HarfBuzz `[0] [0] [0] [0] [1] [13] [261,2] [261,2]`
- Linefont-Thin.ttf: port `[0] [0] [0] [0] [1] [13] [23] [33]`, HarfBuzz `[0] [0] [0] [0] [1] [13] [261,2] [261,2]`

#### no ink, port draws ink

**`a<U+2009>b`** (no ink): 128 fonts

AROW.otf: port `[23] [0] [24]`, HarfBuzz `[23] [4] [24]` (example)

<details><summary>Fonts</summary>

AROW.otf, Albertus MT Std Regular.otf, Arizonia-Regular.ttf, Aronder.ttf, Azonix.otf, BagelFatOne-Regular.ttf, Barlow-Black.ttf, Barlow-BlackItalic.ttf, Barlow-Bold.ttf, Barlow-BoldItalic.ttf, Barlow-ExtraLight.ttf, Barlow-ExtraLightItalic.ttf, Barlow-Extrabold.ttf, Barlow-ExtraboldItalic.ttf, Barlow-Italic.ttf, Barlow-Light.ttf, Barlow-LightItalic.ttf, Barlow-Medium.ttf, Barlow-MediumItalic.ttf, Barlow-Regular.ttf, Barlow-Semibold.ttf, Barlow-SemiboldItalic.ttf, Barlow-Thin.ttf, Barlow-ThinItalic.ttf, Bionicle.ttf, BitcountGridSingle-Black.ttf, BitcountGridSingle-Bold.ttf, BitcountGridSingle-ExtraBold.ttf, BitcountGridSingle-ExtraLight.ttf, BitcountGridSingle-Light.ttf, BitcountGridSingle-Medium.ttf, BitcountGridSingle-Regular.ttf, BitcountGridSingle-SemiBold.ttf, BitcountGridSingle-Thin.ttf, BitcountSingle-Black.ttf, BitcountSingle-Bold.ttf, BitcountSingle-ExtraBold.ttf, BitcountSingle-ExtraLight.ttf, BitcountSingle-Light.ttf, BitcountSingle-Medium.ttf, BitcountSingle-Regular.ttf, BitcountSingle-SemiBold.ttf, BitcountSingle-Thin.ttf, Boldonse-Regular.ttf, Broadway BT.ttf, Broke.otf, BungeeHairline-Regular.ttf, BungeeInline-Regular.ttf, BungeeOutline-Regular.ttf, BungeeShade-Regular.ttf, Clickuper.ttf, DASH-Early.ttf, DecolmaxRegular-nAZz4.ttf, Draco.otf, Droid.otf, Dune_Rise.otf, EP-Boxi-Bi.otf, Elite Hacker (Corroded).ttf, GENAU.otf, GajrajOne-Regular.ttf, Halfomania.ttf, InstrumentSerif-Italic.ttf, InstrumentSerif-Regular.ttf, JUD.otf, Kemlyn.ttf, Kodchasan-Bold.ttf, Kodchasan-BoldItalic.ttf, Kodchasan-ExtraLight.ttf, Kodchasan-ExtraLightItalic.ttf, Kodchasan-Italic.ttf, Kodchasan-Light.ttf, Kodchasan-LightItalic.ttf, Kodchasan-Medium.ttf, Kodchasan-MediumItalic.ttf, Kodchasan-Regular.ttf, Kodchasan-Semibold.ttf, Kodchasan-SemiboldItalic.ttf, Kosmos.otf, LLDEtechnoGlitchGX.ttf, LLDEtechnoTwistGX.ttf, Lacquer-Regular.ttf, Lexa.otf, MajorMonoDisplay-Regular.ttf, MeowScript-Regular.ttf, Michroma-Regular.ttf, Mistral Regular.ttf, Modernia.otf, Monobloco.otf, Monofett-Regular.ttf, Morena.otf, NIKEA.otf, NewRocker-Regular.ttf, NotoEmoji-Regular.ttf, Orbitron-Black.ttf, Orbitron-Bold.ttf, Orbitron-ExtraBold.ttf, Orbitron-Medium.ttf, Orbitron-Regular.ttf, Orbitron-SemiBold.ttf, OverglowFont-Demo.otf, PAPYRUS.ttf, Piraka Theory GF.ttf, Piraka.ttf, Plaster-Regular.ttf, PoiretOne-Regular.ttf, PressStart-2P-Regular.ttf, Rahkshi Font.ttf, RubikVinyl-Regular.ttf, Ryomen.ttf, Sapphiresativa-0vJ9.ttf, Sarina-Regular.ttf, Showtime-R9Ke.ttf, Sixtyfour-Regular.ttf, Space.otf, SquareGlyphs-Regular.ttf, SulphurPoint-Bold.ttf, SulphurPoint-Light.ttf, SulphurPoint-Regular.ttf, TrickShot.ttf, VlaShu.ttf, Voya Nui.ttf, WAVY.otf, Workbench-Regular.ttf, ZenDots-Regular.ttf, ZenTokyoZoo-Regular.ttf, comic.ttf, skyer.otf, vector line.ttf

</details>

**`a<U+3000>b`** (no ink): 156 fonts

AROW.otf: port `[23] [0] [24]`, HarfBuzz `[23] [4] [24]` (example)

<details><summary>Fonts</summary>

AROW.otf, Albertus MT Std Regular.otf, Arizonia-Regular.ttf, Aronder.ttf, Azonix.otf, BBH-Bartle-Regular.ttf, BagelFatOne-Regular.ttf, Barlow-Black.ttf, Barlow-BlackItalic.ttf, Barlow-Bold.ttf, Barlow-BoldItalic.ttf, Barlow-ExtraLight.ttf, Barlow-ExtraLightItalic.ttf, Barlow-Extrabold.ttf, Barlow-ExtraboldItalic.ttf, Barlow-Italic.ttf, Barlow-Light.ttf, Barlow-LightItalic.ttf, Barlow-Medium.ttf, Barlow-MediumItalic.ttf, Barlow-Regular.ttf, Barlow-Semibold.ttf, Barlow-SemiboldItalic.ttf, Barlow-Thin.ttf, Barlow-ThinItalic.ttf, BigShoulders-Black.ttf, BigShoulders-Bold.ttf, BigShoulders-ExtraBold.ttf, BigShoulders-ExtraLight.ttf, BigShoulders-Light.ttf, BigShoulders-Medium.ttf, BigShoulders-Regular.ttf, BigShoulders-SemiBold.ttf, BigShoulders-Thin.ttf, BigShouldersInline-Black.ttf, BigShouldersInline-Bold.ttf, BigShouldersInline-ExtraBold.ttf, BigShouldersInline-ExtraLight.ttf, BigShouldersInline-Light.ttf, BigShouldersInline-Medium.ttf, BigShouldersInline-Regular.ttf, BigShouldersInline-SemiBold.ttf, BigShouldersInline-Thin.ttf, Bionicle.ttf, BitcountGridSingle-Black.ttf, BitcountGridSingle-Bold.ttf, BitcountGridSingle-ExtraBold.ttf, BitcountGridSingle-ExtraLight.ttf, BitcountGridSingle-Light.ttf, BitcountGridSingle-Medium.ttf, BitcountGridSingle-Regular.ttf, BitcountGridSingle-SemiBold.ttf, BitcountGridSingle-Thin.ttf, BitcountSingle-Black.ttf, BitcountSingle-Bold.ttf, BitcountSingle-ExtraBold.ttf, BitcountSingle-ExtraLight.ttf, BitcountSingle-Light.ttf, BitcountSingle-Medium.ttf, BitcountSingle-Regular.ttf, BitcountSingle-SemiBold.ttf, BitcountSingle-Thin.ttf, BlackOpsOne-Regular.ttf, Boldonse-Regular.ttf, Broadway BT.ttf, Broke.otf, BungeeHairline-Regular.ttf, BungeeInline-Regular.ttf, BungeeOutline-Regular.ttf, BungeeShade-Regular.ttf, CalSans-Regular.ttf, Clickuper.ttf, DASH-Early.ttf, DecolmaxRegular-nAZz4.ttf, Draco.otf, Droid.otf, Dune_Rise.otf, EP-Boxi-Bi.otf, Elite Hacker (Corroded).ttf, GENAU.otf, GajrajOne-Regular.ttf, Halfomania.ttf, InstrumentSerif-Italic.ttf, InstrumentSerif-Regular.ttf, JUD.otf, Kemlyn.ttf, Kodchasan-Bold.ttf, Kodchasan-BoldItalic.ttf, Kodchasan-ExtraLight.ttf, Kodchasan-ExtraLightItalic.ttf, Kodchasan-Italic.ttf, Kodchasan-Light.ttf, Kodchasan-LightItalic.ttf, Kodchasan-Medium.ttf, Kodchasan-MediumItalic.ttf, Kodchasan-Regular.ttf, Kodchasan-Semibold.ttf, Kodchasan-SemiboldItalic.ttf, Kosmos.otf, LLDEtechnoGlitchGX.ttf, LLDEtechnoTwistGX.ttf, Lacquer-Regular.ttf, Lexa.otf, MajorMonoDisplay-Regular.ttf, MeowScript-Regular.ttf, Michroma-Regular.ttf, Mistral Regular.ttf, Modernia.otf, Monobloco.otf, Monofett-Regular.ttf, Morena.otf, NIKEA.otf, NewRocker-Regular.ttf, NotoEmoji-Regular.ttf, Orbitron-Black.ttf, Orbitron-Bold.ttf, Orbitron-ExtraBold.ttf, Orbitron-Medium.ttf, Orbitron-Regular.ttf, Orbitron-SemiBold.ttf, OverglowFont-Demo.otf, PAPYRUS.ttf, PinyonScript-Regular.ttf, Piraka Theory GF.ttf, Piraka.ttf, Plaster-Regular.ttf, PlayfairDisplaySC-Black.ttf, PlayfairDisplaySC-BlackItalic.ttf, PlayfairDisplaySC-Bold.ttf, PlayfairDisplaySC-BoldItalic.ttf, PlayfairDisplaySC-Italic.ttf, PlayfairDisplaySC-Regular.ttf, PoiretOne-Regular.ttf, PressStart-2P-Regular.ttf, Rahkshi Font.ttf, RubikVinyl-Regular.ttf, Ryomen.ttf, Sapphiresativa-0vJ9.ttf, Sarina-Regular.ttf, Showtime-R9Ke.ttf, Sixtyfour-Regular.ttf, Space.otf, SquareGlyphs-Regular.ttf, SulphurPoint-Bold.ttf, SulphurPoint-Light.ttf, SulphurPoint-Regular.ttf, TrickShot.ttf, VlaShu.ttf, Voya Nui.ttf, WAVY.otf, Workbench-Regular.ttf, ZenDots-Regular.ttf, ZenTokyoZoo-Regular.ttf, comic.ttf, skyer.otf, vector line.ttf

</details>

**`a<U+200B>b`** (no ink): 134 fonts

AROW.otf: port `[23] [0] [24]`, HarfBuzz `[23] [4] [24]` (example)

<details><summary>Fonts</summary>

AROW.otf, Albertus MT Std Regular.otf, Arizonia-Regular.ttf, Aronder.ttf, Azonix.otf, BagelFatOne-Regular.ttf, Barlow-Black.ttf, Barlow-BlackItalic.ttf, Barlow-Bold.ttf, Barlow-BoldItalic.ttf, Barlow-ExtraLight.ttf, Barlow-ExtraLightItalic.ttf, Barlow-Extrabold.ttf, Barlow-ExtraboldItalic.ttf, Barlow-Italic.ttf, Barlow-Light.ttf, Barlow-LightItalic.ttf, Barlow-Medium.ttf, Barlow-MediumItalic.ttf, Barlow-Regular.ttf, Barlow-Semibold.ttf, Barlow-SemiboldItalic.ttf, Barlow-Thin.ttf, Barlow-ThinItalic.ttf, Bionicle.ttf, BitcountGridSingle-Black.ttf, BitcountGridSingle-Bold.ttf, BitcountGridSingle-ExtraBold.ttf, BitcountGridSingle-ExtraLight.ttf, BitcountGridSingle-Light.ttf, BitcountGridSingle-Medium.ttf, BitcountGridSingle-Regular.ttf, BitcountGridSingle-SemiBold.ttf, BitcountGridSingle-Thin.ttf, BitcountSingle-Black.ttf, BitcountSingle-Bold.ttf, BitcountSingle-ExtraBold.ttf, BitcountSingle-ExtraLight.ttf, BitcountSingle-Light.ttf, BitcountSingle-Medium.ttf, BitcountSingle-Regular.ttf, BitcountSingle-SemiBold.ttf, BitcountSingle-Thin.ttf, Boldonse-Regular.ttf, Broadway BT.ttf, Broke.otf, BungeeHairline-Regular.ttf, BungeeInline-Regular.ttf, BungeeOutline-Regular.ttf, BungeeShade-Regular.ttf, Clickuper.ttf, DASH-Early.ttf, DecolmaxRegular-nAZz4.ttf, Draco.otf, Droid.otf, Dune_Rise.otf, EP-Boxi-Bi.otf, Elite Hacker (Corroded).ttf, GENAU.otf, GajrajOne-Regular.ttf, Halfomania.ttf, InstrumentSerif-Italic.ttf, InstrumentSerif-Regular.ttf, JUD.otf, Kemlyn.ttf, Kodchasan-Bold.ttf, Kodchasan-BoldItalic.ttf, Kodchasan-ExtraLight.ttf, Kodchasan-ExtraLightItalic.ttf, Kodchasan-Italic.ttf, Kodchasan-Light.ttf, Kodchasan-LightItalic.ttf, Kodchasan-Medium.ttf, Kodchasan-MediumItalic.ttf, Kodchasan-Regular.ttf, Kodchasan-Semibold.ttf, Kodchasan-SemiboldItalic.ttf, Kosmos.otf, LLDEtechnoGlitchGX.ttf, LLDEtechnoTwistGX.ttf, Lacquer-Regular.ttf, Lexa.otf, MajorMonoDisplay-Regular.ttf, MeowScript-Regular.ttf, Michroma-Regular.ttf, Mistral Regular.ttf, Modernia.otf, Monobloco.otf, Monofett-Regular.ttf, Morena.otf, NIKEA.otf, NewRocker-Regular.ttf, NotoEmoji-Regular.ttf, Orbitron-Black.ttf, Orbitron-Bold.ttf, Orbitron-ExtraBold.ttf, Orbitron-Medium.ttf, Orbitron-Regular.ttf, Orbitron-SemiBold.ttf, OverglowFont-Demo.otf, PAPYRUS.ttf, Piraka Theory GF.ttf, Piraka.ttf, Plaster-Regular.ttf, PlayfairDisplaySC-Black.ttf, PlayfairDisplaySC-BlackItalic.ttf, PlayfairDisplaySC-Bold.ttf, PlayfairDisplaySC-BoldItalic.ttf, PlayfairDisplaySC-Italic.ttf, PlayfairDisplaySC-Regular.ttf, PoiretOne-Regular.ttf, PressStart-2P-Regular.ttf, Rahkshi Font.ttf, RubikVinyl-Regular.ttf, Ryomen.ttf, Sapphiresativa-0vJ9.ttf, Sarina-Regular.ttf, Showtime-R9Ke.ttf, Sixtyfour-Regular.ttf, Space.otf, SquareGlyphs-Regular.ttf, SulphurPoint-Bold.ttf, SulphurPoint-Light.ttf, SulphurPoint-Regular.ttf, TrickShot.ttf, VlaShu.ttf, Voya Nui.ttf, WAVY.otf, Workbench-Regular.ttf, ZenDots-Regular.ttf, ZenTokyoZoo-Regular.ttf, comic.ttf, skyer.otf, vector line.ttf

</details>

**`f<U+200D>i`** (no ink): 68 fonts

AROW.otf: port `[28] [0] [31]`, HarfBuzz `[28] [4] [31]` (example)

<details><summary>Fonts</summary>

AROW.otf, Aronder.ttf, Azonix.otf, BBH-Bartle-Regular.ttf, Bionicle.ttf, Broadway BT.ttf, Broke.otf, BungeeHairline-Regular.ttf, BungeeInline-Regular.ttf, BungeeOutline-Regular.ttf, BungeeShade-Regular.ttf, Clickuper.ttf, DASH-Early.ttf, Draco.otf, Droid.otf, Dune_Rise.otf, EP-Boxi-Bi.otf, Elite Hacker (Corroded).ttf, GENAU.otf, GajrajOne-Regular.ttf, Halfomania.ttf, JUD.otf, Kemlyn.ttf, Kosmos.otf, LLDEtechnoGlitchGX.ttf, LLDEtechnoTwistGX.ttf, Lacquer-Regular.ttf, Lexa.otf, LibreBarcode-128-Text-Regular.ttf, MajorMonoDisplay-Regular.ttf, Mistral Regular.ttf, Modernia.otf, Monobloco.otf, Monofett-Regular.ttf, Morena.otf, NIKEA.otf, Orbitron-Black.ttf, Orbitron-Bold.ttf, Orbitron-ExtraBold.ttf, Orbitron-Medium.ttf, Orbitron-Regular.ttf, Orbitron-SemiBold.ttf, OverglowFont-Demo.otf, PAPYRUS.ttf, Piraka Theory GF.ttf, Piraka.ttf, Plaster-Regular.ttf, Rahkshi Font.ttf, Ryomen.ttf, Sapphiresativa-0vJ9.ttf, Sarina-Regular.ttf, Showtime-R9Ke.ttf, Sixtyfour-Regular.ttf, Space.otf, SquareGlyphs-Regular.ttf, SulphurPoint-Bold.ttf, SulphurPoint-Light.ttf, SulphurPoint-Regular.ttf, TrickShot.ttf, VlaShu.ttf, Voya Nui.ttf, WAVY.otf, Workbench-Regular.ttf, ZenDots-Regular.ttf, ZenTokyoZoo-Regular.ttf, comic.ttf, skyer.otf, vector line.ttf

</details>

**`f<U+200C>i`** (no ink): 154 fonts

AROW.otf: port `[28] [0] [31]`, HarfBuzz `[28] [4] [31]` (example)

<details><summary>Fonts</summary>

AROW.otf, Albertus MT Std Regular.otf, Arizonia-Regular.ttf, Aronder.ttf, Azonix.otf, BBH-Bartle-Regular.ttf, BagelFatOne-Regular.ttf, Barlow-Black.ttf, Barlow-BlackItalic.ttf, Barlow-Bold.ttf, Barlow-BoldItalic.ttf, Barlow-ExtraLight.ttf, Barlow-ExtraLightItalic.ttf, Barlow-Extrabold.ttf, Barlow-ExtraboldItalic.ttf, Barlow-Italic.ttf, Barlow-Light.ttf, Barlow-LightItalic.ttf, Barlow-Medium.ttf, Barlow-MediumItalic.ttf, Barlow-Regular.ttf, Barlow-Semibold.ttf, Barlow-SemiboldItalic.ttf, Barlow-Thin.ttf, Barlow-ThinItalic.ttf, BigShoulders-Black.ttf, BigShoulders-Bold.ttf, BigShoulders-ExtraBold.ttf, BigShoulders-ExtraLight.ttf, BigShoulders-Light.ttf, BigShoulders-Medium.ttf, BigShoulders-Regular.ttf, BigShoulders-SemiBold.ttf, BigShoulders-Thin.ttf, BigShouldersInline-Black.ttf, BigShouldersInline-Bold.ttf, BigShouldersInline-ExtraBold.ttf, BigShouldersInline-ExtraLight.ttf, BigShouldersInline-Light.ttf, BigShouldersInline-Medium.ttf, BigShouldersInline-Regular.ttf, BigShouldersInline-SemiBold.ttf, BigShouldersInline-Thin.ttf, Bionicle.ttf, BitcountGridSingle-Black.ttf, BitcountGridSingle-Bold.ttf, BitcountGridSingle-ExtraBold.ttf, BitcountGridSingle-ExtraLight.ttf, BitcountGridSingle-Light.ttf, BitcountGridSingle-Medium.ttf, BitcountGridSingle-Regular.ttf, BitcountGridSingle-SemiBold.ttf, BitcountGridSingle-Thin.ttf, BitcountSingle-Black.ttf, BitcountSingle-Bold.ttf, BitcountSingle-ExtraBold.ttf, BitcountSingle-ExtraLight.ttf, BitcountSingle-Light.ttf, BitcountSingle-Medium.ttf, BitcountSingle-Regular.ttf, BitcountSingle-SemiBold.ttf, BitcountSingle-Thin.ttf, Boldonse-Regular.ttf, Broadway BT.ttf, Broke.otf, BungeeHairline-Regular.ttf, BungeeInline-Regular.ttf, BungeeOutline-Regular.ttf, BungeeShade-Regular.ttf, Clickuper.ttf, DASH-Early.ttf, DecolmaxRegular-nAZz4.ttf, Draco.otf, Droid.otf, Dune_Rise.otf, EP-Boxi-Bi.otf, Elite Hacker (Corroded).ttf, GENAU.otf, GajrajOne-Regular.ttf, Halfomania.ttf, InstrumentSerif-Italic.ttf, InstrumentSerif-Regular.ttf, JUD.otf, Kemlyn.ttf, Kodchasan-Bold.ttf, Kodchasan-BoldItalic.ttf, Kodchasan-ExtraLight.ttf, Kodchasan-ExtraLightItalic.ttf, Kodchasan-Italic.ttf, Kodchasan-Light.ttf, Kodchasan-LightItalic.ttf, Kodchasan-Medium.ttf, Kodchasan-MediumItalic.ttf, Kodchasan-Regular.ttf, Kodchasan-Semibold.ttf, Kodchasan-SemiboldItalic.ttf, Kosmos.otf, LLDEtechnoGlitchGX.ttf, LLDEtechnoTwistGX.ttf, Lacquer-Regular.ttf, Lexa.otf, MajorMonoDisplay-Regular.ttf, MeowScript-Regular.ttf, Michroma-Regular.ttf, Mistral Regular.ttf, Modernia.otf, Monobloco.otf, Monofett-Regular.ttf, Morena.otf, NIKEA.otf, NewRocker-Regular.ttf, NotoEmoji-Regular.ttf, Orbitron-Black.ttf, Orbitron-Bold.ttf, Orbitron-ExtraBold.ttf, Orbitron-Medium.ttf, Orbitron-Regular.ttf, Orbitron-SemiBold.ttf, OverglowFont-Demo.otf, PAPYRUS.ttf, PinyonScript-Regular.ttf, Piraka Theory GF.ttf, Piraka.ttf, Plaster-Regular.ttf, PlayfairDisplaySC-Black.ttf, PlayfairDisplaySC-BlackItalic.ttf, PlayfairDisplaySC-Bold.ttf, PlayfairDisplaySC-BoldItalic.ttf, PlayfairDisplaySC-Italic.ttf, PlayfairDisplaySC-Regular.ttf, PoiretOne-Regular.ttf, PressStart-2P-Regular.ttf, Rahkshi Font.ttf, RubikVinyl-Regular.ttf, Ryomen.ttf, Sapphiresativa-0vJ9.ttf, Sarina-Regular.ttf, Showtime-R9Ke.ttf, Sixtyfour-Regular.ttf, Space.otf, SquareGlyphs-Regular.ttf, SulphurPoint-Bold.ttf, SulphurPoint-Light.ttf, SulphurPoint-Regular.ttf, TrickShot.ttf, VlaShu.ttf, Voya Nui.ttf, WAVY.otf, Workbench-Regular.ttf, ZenDots-Regular.ttf, ZenTokyoZoo-Regular.ttf, comic.ttf, skyer.otf, vector line.ttf

</details>

**`f<U+2060>i`** (no ink): 69 fonts

AROW.otf: port `[28] [0] [31]`, HarfBuzz `[28] [4] [31]` (example)

<details><summary>Fonts</summary>

AROW.otf, Aronder.ttf, Azonix.otf, BBH-Bartle-Regular.ttf, Bionicle.ttf, Broadway BT.ttf, Broke.otf, BungeeHairline-Regular.ttf, BungeeInline-Regular.ttf, BungeeOutline-Regular.ttf, BungeeShade-Regular.ttf, Clickuper.ttf, DASH-Early.ttf, Draco.otf, Droid.otf, Dune_Rise.otf, EP-Boxi-Bi.otf, Elite Hacker (Corroded).ttf, GENAU.otf, GajrajOne-Regular.ttf, Halfomania.ttf, JUD.otf, Kemlyn.ttf, Kosmos.otf, LLDEtechnoGlitchGX.ttf, LLDEtechnoTwistGX.ttf, Lacquer-Regular.ttf, Lexa.otf, LibreBarcode-128-Text-Regular.ttf, MajorMonoDisplay-Regular.ttf, Mistral Regular.ttf, Modernia.otf, Monobloco.otf, Monofett-Regular.ttf, Morena.otf, NIKEA.otf, NotoEmoji-Regular.ttf, Orbitron-Black.ttf, Orbitron-Bold.ttf, Orbitron-ExtraBold.ttf, Orbitron-Medium.ttf, Orbitron-Regular.ttf, Orbitron-SemiBold.ttf, OverglowFont-Demo.otf, PAPYRUS.ttf, Piraka Theory GF.ttf, Piraka.ttf, Plaster-Regular.ttf, Rahkshi Font.ttf, Ryomen.ttf, Sapphiresativa-0vJ9.ttf, Sarina-Regular.ttf, Showtime-R9Ke.ttf, Sixtyfour-Regular.ttf, Space.otf, SquareGlyphs-Regular.ttf, SulphurPoint-Bold.ttf, SulphurPoint-Light.ttf, SulphurPoint-Regular.ttf, TrickShot.ttf, VlaShu.ttf, Voya Nui.ttf, WAVY.otf, Workbench-Regular.ttf, ZenDots-Regular.ttf, ZenTokyoZoo-Regular.ttf, comic.ttf, skyer.otf, vector line.ttf

</details>

**`f<U+034F>i`** (no ink): 69 fonts

AROW.otf: port `[28] [0] [31]`, HarfBuzz `[28] [4] [31]` (example)

<details><summary>Fonts</summary>

AROW.otf, Aronder.ttf, Azonix.otf, BBH-Bartle-Regular.ttf, Bionicle.ttf, Broadway BT.ttf, Broke.otf, BungeeHairline-Regular.ttf, BungeeInline-Regular.ttf, BungeeOutline-Regular.ttf, BungeeShade-Regular.ttf, Clickuper.ttf, DASH-Early.ttf, Draco.otf, Droid.otf, Dune_Rise.otf, EP-Boxi-Bi.otf, Elite Hacker (Corroded).ttf, GENAU.otf, GajrajOne-Regular.ttf, Halfomania.ttf, JUD.otf, Kemlyn.ttf, Kosmos.otf, LLDEtechnoGlitchGX.ttf, LLDEtechnoTwistGX.ttf, Lacquer-Regular.ttf, Lexa.otf, LibreBarcode-128-Text-Regular.ttf, MajorMonoDisplay-Regular.ttf, Mistral Regular.ttf, Modernia.otf, Monobloco.otf, Monofett-Regular.ttf, Morena.otf, NIKEA.otf, NotoEmoji-Regular.ttf, Orbitron-Black.ttf, Orbitron-Bold.ttf, Orbitron-ExtraBold.ttf, Orbitron-Medium.ttf, Orbitron-Regular.ttf, Orbitron-SemiBold.ttf, OverglowFont-Demo.otf, PAPYRUS.ttf, Piraka Theory GF.ttf, Piraka.ttf, Plaster-Regular.ttf, Rahkshi Font.ttf, Ryomen.ttf, Sapphiresativa-0vJ9.ttf, Sarina-Regular.ttf, Showtime-R9Ke.ttf, Sixtyfour-Regular.ttf, Space.otf, SquareGlyphs-Regular.ttf, SulphurPoint-Bold.ttf, SulphurPoint-Light.ttf, SulphurPoint-Regular.ttf, TrickShot.ttf, VlaShu.ttf, Voya Nui.ttf, WAVY.otf, Workbench-Regular.ttf, ZenDots-Regular.ttf, ZenTokyoZoo-Regular.ttf, comic.ttf, skyer.otf, vector line.ttf

</details>

**`f<U+200E>i`** (no ink): 69 fonts

AROW.otf: port `[28] [0] [31]`, HarfBuzz `[28] [4] [31]` (example)

<details><summary>Fonts</summary>

AROW.otf, Aronder.ttf, Azonix.otf, BBH-Bartle-Regular.ttf, Bionicle.ttf, Broadway BT.ttf, Broke.otf, BungeeHairline-Regular.ttf, BungeeInline-Regular.ttf, BungeeOutline-Regular.ttf, BungeeShade-Regular.ttf, Clickuper.ttf, DASH-Early.ttf, Draco.otf, Droid.otf, Dune_Rise.otf, EP-Boxi-Bi.otf, Elite Hacker (Corroded).ttf, GENAU.otf, GajrajOne-Regular.ttf, Halfomania.ttf, JUD.otf, Kemlyn.ttf, Kosmos.otf, LLDEtechnoGlitchGX.ttf, LLDEtechnoTwistGX.ttf, Lacquer-Regular.ttf, Lexa.otf, LibreBarcode-128-Text-Regular.ttf, MajorMonoDisplay-Regular.ttf, Mistral Regular.ttf, Modernia.otf, Monobloco.otf, Monofett-Regular.ttf, Morena.otf, NIKEA.otf, NotoEmoji-Regular.ttf, Orbitron-Black.ttf, Orbitron-Bold.ttf, Orbitron-ExtraBold.ttf, Orbitron-Medium.ttf, Orbitron-Regular.ttf, Orbitron-SemiBold.ttf, OverglowFont-Demo.otf, PAPYRUS.ttf, Piraka Theory GF.ttf, Piraka.ttf, Plaster-Regular.ttf, Rahkshi Font.ttf, Ryomen.ttf, Sapphiresativa-0vJ9.ttf, Sarina-Regular.ttf, Showtime-R9Ke.ttf, Sixtyfour-Regular.ttf, Space.otf, SquareGlyphs-Regular.ttf, SulphurPoint-Bold.ttf, SulphurPoint-Light.ttf, SulphurPoint-Regular.ttf, TrickShot.ttf, VlaShu.ttf, Voya Nui.ttf, WAVY.otf, Workbench-Regular.ttf, ZenDots-Regular.ttf, ZenTokyoZoo-Regular.ttf, comic.ttf, skyer.otf, vector line.ttf

</details>

**`fi<U+FE0F>`** (no ink): 156 fonts

AROW.otf: port `[28] [31] [0]`, HarfBuzz `[28] [31] [4]` (example)

<details><summary>Fonts</summary>

AROW.otf, Albertus MT Std Regular.otf, Arizonia-Regular.ttf, Aronder.ttf, Azonix.otf, BBH-Bartle-Regular.ttf, BagelFatOne-Regular.ttf, Barlow-Black.ttf, Barlow-BlackItalic.ttf, Barlow-Bold.ttf, Barlow-BoldItalic.ttf, Barlow-ExtraLight.ttf, Barlow-ExtraLightItalic.ttf, Barlow-Extrabold.ttf, Barlow-ExtraboldItalic.ttf, Barlow-Italic.ttf, Barlow-Light.ttf, Barlow-LightItalic.ttf, Barlow-Medium.ttf, Barlow-MediumItalic.ttf, Barlow-Regular.ttf, Barlow-Semibold.ttf, Barlow-SemiboldItalic.ttf, Barlow-Thin.ttf, Barlow-ThinItalic.ttf, BigShoulders-Black.ttf, BigShoulders-Bold.ttf, BigShoulders-ExtraBold.ttf, BigShoulders-ExtraLight.ttf, BigShoulders-Light.ttf, BigShoulders-Medium.ttf, BigShoulders-Regular.ttf, BigShoulders-SemiBold.ttf, BigShoulders-Thin.ttf, BigShouldersInline-Black.ttf, BigShouldersInline-Bold.ttf, BigShouldersInline-ExtraBold.ttf, BigShouldersInline-ExtraLight.ttf, BigShouldersInline-Light.ttf, BigShouldersInline-Medium.ttf, BigShouldersInline-Regular.ttf, BigShouldersInline-SemiBold.ttf, BigShouldersInline-Thin.ttf, Bionicle.ttf, BitcountGridSingle-Black.ttf, BitcountGridSingle-Bold.ttf, BitcountGridSingle-ExtraBold.ttf, BitcountGridSingle-ExtraLight.ttf, BitcountGridSingle-Light.ttf, BitcountGridSingle-Medium.ttf, BitcountGridSingle-Regular.ttf, BitcountGridSingle-SemiBold.ttf, BitcountGridSingle-Thin.ttf, BitcountSingle-Black.ttf, BitcountSingle-Bold.ttf, BitcountSingle-ExtraBold.ttf, BitcountSingle-ExtraLight.ttf, BitcountSingle-Light.ttf, BitcountSingle-Medium.ttf, BitcountSingle-Regular.ttf, BitcountSingle-SemiBold.ttf, BitcountSingle-Thin.ttf, BlackOpsOne-Regular.ttf, Boldonse-Regular.ttf, Broadway BT.ttf, Broke.otf, BungeeHairline-Regular.ttf, BungeeInline-Regular.ttf, BungeeOutline-Regular.ttf, BungeeShade-Regular.ttf, CalSans-Regular.ttf, Clickuper.ttf, DASH-Early.ttf, DecolmaxRegular-nAZz4.ttf, Draco.otf, Droid.otf, Dune_Rise.otf, EP-Boxi-Bi.otf, Elite Hacker (Corroded).ttf, GENAU.otf, GajrajOne-Regular.ttf, Halfomania.ttf, InstrumentSerif-Italic.ttf, InstrumentSerif-Regular.ttf, JUD.otf, Kemlyn.ttf, Kodchasan-Bold.ttf, Kodchasan-BoldItalic.ttf, Kodchasan-ExtraLight.ttf, Kodchasan-ExtraLightItalic.ttf, Kodchasan-Italic.ttf, Kodchasan-Light.ttf, Kodchasan-LightItalic.ttf, Kodchasan-Medium.ttf, Kodchasan-MediumItalic.ttf, Kodchasan-Regular.ttf, Kodchasan-Semibold.ttf, Kodchasan-SemiboldItalic.ttf, Kosmos.otf, LLDEtechnoGlitchGX.ttf, LLDEtechnoTwistGX.ttf, Lacquer-Regular.ttf, Lexa.otf, LibreBarcode-128-Text-Regular.ttf, MajorMonoDisplay-Regular.ttf, MeowScript-Regular.ttf, Michroma-Regular.ttf, Mistral Regular.ttf, Modernia.otf, Monobloco.otf, Monofett-Regular.ttf, Morena.otf, NIKEA.otf, NewRocker-Regular.ttf, Orbitron-Black.ttf, Orbitron-Bold.ttf, Orbitron-ExtraBold.ttf, Orbitron-Medium.ttf, Orbitron-Regular.ttf, Orbitron-SemiBold.ttf, OverglowFont-Demo.otf, PAPYRUS.ttf, PinyonScript-Regular.ttf, Piraka Theory GF.ttf, Piraka.ttf, Plaster-Regular.ttf, PlayfairDisplaySC-Black.ttf, PlayfairDisplaySC-BlackItalic.ttf, PlayfairDisplaySC-Bold.ttf, PlayfairDisplaySC-BoldItalic.ttf, PlayfairDisplaySC-Italic.ttf, PlayfairDisplaySC-Regular.ttf, PoiretOne-Regular.ttf, PressStart-2P-Regular.ttf, Rahkshi Font.ttf, RubikVinyl-Regular.ttf, Ryomen.ttf, Sapphiresativa-0vJ9.ttf, Sarina-Regular.ttf, Showtime-R9Ke.ttf, Sixtyfour-Regular.ttf, Space.otf, SquareGlyphs-Regular.ttf, SulphurPoint-Bold.ttf, SulphurPoint-Light.ttf, SulphurPoint-Regular.ttf, TrickShot.ttf, VlaShu.ttf, Voya Nui.ttf, WAVY.otf, Workbench-Regular.ttf, ZenDots-Regular.ttf, ZenTokyoZoo-Regular.ttf, comic.ttf, skyer.otf, vector line.ttf

</details>

**`A<U+FE0E>`** (no ink): 156 fonts

AROW.otf: port `[23] [0]`, HarfBuzz `[23] [4]` (example)

<details><summary>Fonts</summary>

AROW.otf, Albertus MT Std Regular.otf, Arizonia-Regular.ttf, Aronder.ttf, Azonix.otf, BBH-Bartle-Regular.ttf, BagelFatOne-Regular.ttf, Barlow-Black.ttf, Barlow-BlackItalic.ttf, Barlow-Bold.ttf, Barlow-BoldItalic.ttf, Barlow-ExtraLight.ttf, Barlow-ExtraLightItalic.ttf, Barlow-Extrabold.ttf, Barlow-ExtraboldItalic.ttf, Barlow-Italic.ttf, Barlow-Light.ttf, Barlow-LightItalic.ttf, Barlow-Medium.ttf, Barlow-MediumItalic.ttf, Barlow-Regular.ttf, Barlow-Semibold.ttf, Barlow-SemiboldItalic.ttf, Barlow-Thin.ttf, Barlow-ThinItalic.ttf, BigShoulders-Black.ttf, BigShoulders-Bold.ttf, BigShoulders-ExtraBold.ttf, BigShoulders-ExtraLight.ttf, BigShoulders-Light.ttf, BigShoulders-Medium.ttf, BigShoulders-Regular.ttf, BigShoulders-SemiBold.ttf, BigShoulders-Thin.ttf, BigShouldersInline-Black.ttf, BigShouldersInline-Bold.ttf, BigShouldersInline-ExtraBold.ttf, BigShouldersInline-ExtraLight.ttf, BigShouldersInline-Light.ttf, BigShouldersInline-Medium.ttf, BigShouldersInline-Regular.ttf, BigShouldersInline-SemiBold.ttf, BigShouldersInline-Thin.ttf, Bionicle.ttf, BitcountGridSingle-Black.ttf, BitcountGridSingle-Bold.ttf, BitcountGridSingle-ExtraBold.ttf, BitcountGridSingle-ExtraLight.ttf, BitcountGridSingle-Light.ttf, BitcountGridSingle-Medium.ttf, BitcountGridSingle-Regular.ttf, BitcountGridSingle-SemiBold.ttf, BitcountGridSingle-Thin.ttf, BitcountSingle-Black.ttf, BitcountSingle-Bold.ttf, BitcountSingle-ExtraBold.ttf, BitcountSingle-ExtraLight.ttf, BitcountSingle-Light.ttf, BitcountSingle-Medium.ttf, BitcountSingle-Regular.ttf, BitcountSingle-SemiBold.ttf, BitcountSingle-Thin.ttf, BlackOpsOne-Regular.ttf, Boldonse-Regular.ttf, Broadway BT.ttf, Broke.otf, BungeeHairline-Regular.ttf, BungeeInline-Regular.ttf, BungeeOutline-Regular.ttf, BungeeShade-Regular.ttf, CalSans-Regular.ttf, Clickuper.ttf, DASH-Early.ttf, DecolmaxRegular-nAZz4.ttf, Draco.otf, Droid.otf, Dune_Rise.otf, EP-Boxi-Bi.otf, Elite Hacker (Corroded).ttf, GENAU.otf, GajrajOne-Regular.ttf, Halfomania.ttf, InstrumentSerif-Italic.ttf, InstrumentSerif-Regular.ttf, JUD.otf, Kemlyn.ttf, Kodchasan-Bold.ttf, Kodchasan-BoldItalic.ttf, Kodchasan-ExtraLight.ttf, Kodchasan-ExtraLightItalic.ttf, Kodchasan-Italic.ttf, Kodchasan-Light.ttf, Kodchasan-LightItalic.ttf, Kodchasan-Medium.ttf, Kodchasan-MediumItalic.ttf, Kodchasan-Regular.ttf, Kodchasan-Semibold.ttf, Kodchasan-SemiboldItalic.ttf, Kosmos.otf, LLDEtechnoGlitchGX.ttf, LLDEtechnoTwistGX.ttf, Lacquer-Regular.ttf, Lexa.otf, LibreBarcode-128-Text-Regular.ttf, MajorMonoDisplay-Regular.ttf, MeowScript-Regular.ttf, Michroma-Regular.ttf, Mistral Regular.ttf, Modernia.otf, Monobloco.otf, Monofett-Regular.ttf, Morena.otf, NIKEA.otf, NewRocker-Regular.ttf, Orbitron-Black.ttf, Orbitron-Bold.ttf, Orbitron-ExtraBold.ttf, Orbitron-Medium.ttf, Orbitron-Regular.ttf, Orbitron-SemiBold.ttf, OverglowFont-Demo.otf, PAPYRUS.ttf, PinyonScript-Regular.ttf, Piraka Theory GF.ttf, Piraka.ttf, Plaster-Regular.ttf, PlayfairDisplaySC-Black.ttf, PlayfairDisplaySC-BlackItalic.ttf, PlayfairDisplaySC-Bold.ttf, PlayfairDisplaySC-BoldItalic.ttf, PlayfairDisplaySC-Italic.ttf, PlayfairDisplaySC-Regular.ttf, PoiretOne-Regular.ttf, PressStart-2P-Regular.ttf, Rahkshi Font.ttf, RubikVinyl-Regular.ttf, Ryomen.ttf, Sapphiresativa-0vJ9.ttf, Sarina-Regular.ttf, Showtime-R9Ke.ttf, Sixtyfour-Regular.ttf, Space.otf, SquareGlyphs-Regular.ttf, SulphurPoint-Bold.ttf, SulphurPoint-Light.ttf, SulphurPoint-Regular.ttf, TrickShot.ttf, VlaShu.ttf, Voya Nui.ttf, WAVY.otf, Workbench-Regular.ttf, ZenDots-Regular.ttf, ZenTokyoZoo-Regular.ttf, comic.ttf, skyer.otf, vector line.ttf

</details>

**`a<U+FEFF>b`** (no ink): 157 fonts

AROW.otf: port `[23] [0] [24]`, HarfBuzz `[23] [4] [24]` (example)

<details><summary>Fonts</summary>

AROW.otf, Albertus MT Std Regular.otf, Arizonia-Regular.ttf, Aronder.ttf, Azonix.otf, BBH-Bartle-Regular.ttf, BagelFatOne-Regular.ttf, Barlow-Black.ttf, Barlow-BlackItalic.ttf, Barlow-Bold.ttf, Barlow-BoldItalic.ttf, Barlow-ExtraLight.ttf, Barlow-ExtraLightItalic.ttf, Barlow-Extrabold.ttf, Barlow-ExtraboldItalic.ttf, Barlow-Italic.ttf, Barlow-Light.ttf, Barlow-LightItalic.ttf, Barlow-Medium.ttf, Barlow-MediumItalic.ttf, Barlow-Regular.ttf, Barlow-Semibold.ttf, Barlow-SemiboldItalic.ttf, Barlow-Thin.ttf, Barlow-ThinItalic.ttf, BigShoulders-Black.ttf, BigShoulders-Bold.ttf, BigShoulders-ExtraBold.ttf, BigShoulders-ExtraLight.ttf, BigShoulders-Light.ttf, BigShoulders-Medium.ttf, BigShoulders-Regular.ttf, BigShoulders-SemiBold.ttf, BigShoulders-Thin.ttf, BigShouldersInline-Black.ttf, BigShouldersInline-Bold.ttf, BigShouldersInline-ExtraBold.ttf, BigShouldersInline-ExtraLight.ttf, BigShouldersInline-Light.ttf, BigShouldersInline-Medium.ttf, BigShouldersInline-Regular.ttf, BigShouldersInline-SemiBold.ttf, BigShouldersInline-Thin.ttf, Bionicle.ttf, BitcountGridSingle-Black.ttf, BitcountGridSingle-Bold.ttf, BitcountGridSingle-ExtraBold.ttf, BitcountGridSingle-ExtraLight.ttf, BitcountGridSingle-Light.ttf, BitcountGridSingle-Medium.ttf, BitcountGridSingle-Regular.ttf, BitcountGridSingle-SemiBold.ttf, BitcountGridSingle-Thin.ttf, BitcountSingle-Black.ttf, BitcountSingle-Bold.ttf, BitcountSingle-ExtraBold.ttf, BitcountSingle-ExtraLight.ttf, BitcountSingle-Light.ttf, BitcountSingle-Medium.ttf, BitcountSingle-Regular.ttf, BitcountSingle-SemiBold.ttf, BitcountSingle-Thin.ttf, BlackOpsOne-Regular.ttf, Boldonse-Regular.ttf, Broadway BT.ttf, Broke.otf, BungeeHairline-Regular.ttf, BungeeInline-Regular.ttf, BungeeOutline-Regular.ttf, BungeeShade-Regular.ttf, CalSans-Regular.ttf, Clickuper.ttf, DASH-Early.ttf, DecolmaxRegular-nAZz4.ttf, Draco.otf, Droid.otf, Dune_Rise.otf, EP-Boxi-Bi.otf, Elite Hacker (Corroded).ttf, GENAU.otf, GajrajOne-Regular.ttf, Halfomania.ttf, InstrumentSerif-Italic.ttf, InstrumentSerif-Regular.ttf, JUD.otf, Kemlyn.ttf, Kodchasan-Bold.ttf, Kodchasan-BoldItalic.ttf, Kodchasan-ExtraLight.ttf, Kodchasan-ExtraLightItalic.ttf, Kodchasan-Italic.ttf, Kodchasan-Light.ttf, Kodchasan-LightItalic.ttf, Kodchasan-Medium.ttf, Kodchasan-MediumItalic.ttf, Kodchasan-Regular.ttf, Kodchasan-Semibold.ttf, Kodchasan-SemiboldItalic.ttf, Kosmos.otf, LLDEtechnoGlitchGX.ttf, LLDEtechnoTwistGX.ttf, Lacquer-Regular.ttf, Lexa.otf, LibreBarcode-128-Text-Regular.ttf, MajorMonoDisplay-Regular.ttf, MeowScript-Regular.ttf, Michroma-Regular.ttf, Mistral Regular.ttf, Modernia.otf, Monobloco.otf, Monofett-Regular.ttf, Morena.otf, NIKEA.otf, NewRocker-Regular.ttf, NotoEmoji-Regular.ttf, Orbitron-Black.ttf, Orbitron-Bold.ttf, Orbitron-ExtraBold.ttf, Orbitron-Medium.ttf, Orbitron-Regular.ttf, Orbitron-SemiBold.ttf, OverglowFont-Demo.otf, PAPYRUS.ttf, PinyonScript-Regular.ttf, Piraka Theory GF.ttf, Piraka.ttf, Plaster-Regular.ttf, PlayfairDisplaySC-Black.ttf, PlayfairDisplaySC-BlackItalic.ttf, PlayfairDisplaySC-Bold.ttf, PlayfairDisplaySC-BoldItalic.ttf, PlayfairDisplaySC-Italic.ttf, PlayfairDisplaySC-Regular.ttf, PoiretOne-Regular.ttf, PressStart-2P-Regular.ttf, Rahkshi Font.ttf, RubikVinyl-Regular.ttf, Ryomen.ttf, Sapphiresativa-0vJ9.ttf, Sarina-Regular.ttf, Showtime-R9Ke.ttf, Sixtyfour-Regular.ttf, Space.otf, SquareGlyphs-Regular.ttf, SulphurPoint-Bold.ttf, SulphurPoint-Light.ttf, SulphurPoint-Regular.ttf, TrickShot.ttf, VlaShu.ttf, Voya Nui.ttf, WAVY.otf, Workbench-Regular.ttf, ZenDots-Regular.ttf, ZenTokyoZoo-Regular.ttf, comic.ttf, skyer.otf, vector line.ttf

</details>

**`f<U+00AD>i`** (no ink): 57 fonts

Aronder.ttf: port `[73] [16] [76]`, HarfBuzz `[73] [3] [76]` (example)

<details><summary>Fonts</summary>

Aronder.ttf, BBH-Bartle-Regular.ttf, BONG GIO.ttf, Bionicle.ttf, Broadway BT.ttf, BungeeHairline-Regular.ttf, BungeeInline-Regular.ttf, BungeeOutline-Regular.ttf, BungeeShade-Regular.ttf, Clickuper.ttf, Codystar-Light.ttf, Codystar-Regular.ttf, Creepster-Regular.ttf, Dune_Rise.otf, GENAU.otf, Halfomania.ttf, LLDEtechnoGlitchGX.ttf, LLDEtechnoTwistGX.ttf, Lacquer-Regular.ttf, Lexa.otf, LibreBarcode-128-Text-Regular.ttf, MajorMonoDisplay-Regular.ttf, Mistral Regular.ttf, Modernia.otf, Monofett-Regular.ttf, NotoEmoji-Regular.ttf, Orbitron-Black.ttf, Orbitron-Bold.ttf, Orbitron-ExtraBold.ttf, Orbitron-Medium.ttf, Orbitron-Regular.ttf, Orbitron-SemiBold.ttf, PAPYRUS.ttf, PermanentMarker-Regular.ttf, Piraka Theory GF.ttf, Piraka.ttf, Righteous-Regular.ttf, Ryomen.ttf, Sapphiresativa-0vJ9.ttf, Showtime-R9Ke.ttf, Sixtyfour-Regular.ttf, Skyscraper-Y5Ao.ttf, Space.otf, SquareGlyphs-Regular.ttf, SulphurPoint-Bold.ttf, SulphurPoint-Light.ttf, SulphurPoint-Regular.ttf, Ticketing.otf, TrickShot.ttf, VlaShu.ttf, Voya Nui.ttf, Workbench-Regular.ttf, ZenDots-Regular.ttf, ZenTokyoZoo-Regular.ttf, comic.ttf, skyer.otf, vector line.ttf

</details>

**`a<U+00A0>b`** (no ink): 14 fonts

- Dune_Rise.otf: port `[65] [0] [66]`, HarfBuzz `[65] [2] [66]`
- GENAU.otf: port `[0] [0] [0]`, HarfBuzz `[0] [1] [0]`
- LLDEtechnoGlitchGX.ttf: port `[28] [0] [29]`, HarfBuzz `[28] [1] [29]`
- LLDEtechnoTwistGX.ttf: port `[28] [0] [29]`, HarfBuzz `[28] [1] [29]`
- Lexa.otf: port `[27] [0] [39]`, HarfBuzz `[27] [83] [39]`
- Modernia.otf: port `[2] [0] [10]`, HarfBuzz `[2] [1] [10]`
- NotoEmoji-Regular.ttf: port `[0] [0] [0]`, HarfBuzz `[0] [3] [0]`
- Piraka Theory GF.ttf: port `[45] [0] [46]`, HarfBuzz `[45] [3] [46]`
- Ryomen.ttf: port `[40] [0] [41]`, HarfBuzz `[40] [3] [41]`
- Sapphiresativa-0vJ9.ttf: port `[68] [0] [69]`, HarfBuzz `[68] [3] [69]`
- Space.otf: port `[57] [0] [58]`, HarfBuzz `[57] [1] [58]`
- TrickShot.ttf: port `[46] [0] [47]`, HarfBuzz `[46] [3] [47]`
- Voya Nui.ttf: port `[45] [0] [46]`, HarfBuzz `[45] [3] [46]`
- skyer.otf: port `[53] [0] [59]`, HarfBuzz `[53] [147] [59]`

#### no ink, neither draws ink

**`a<U+00A0>b`** (no ink): 18 fonts

AKONY.ttf: port `[68] [0] [69]`, HarfBuzz `[68] [3] [69]` (example)

<details><summary>Fonts</summary>

AKONY.ttf, Boldness Outline.otf, Elianto.ttf, En Garde.ttf, Gabana.ttf, LabyrinthNF.ttf, ParkLaneNF.ttf, Plena.otf, Project Space.ttf, SHADOW60.otf, SantaClausRegular-2OlLW.ttf, SantaClausStandardRegular-vm5aZ.ttf, Skyscraper-Y5Ao.ttf, Super16Bit-Bold.ttf, Super16Bit-BoldOblique.ttf, dredd.otf, edusong-big5.ttf, terminator real nfi.otf

</details>

**`a<U+2009>b`** (no ink): 41 fonts

AKONY.ttf: port `[68] [0] [69]`, HarfBuzz `[68] [3] [69]` (example)

<details><summary>Fonts</summary>

AKONY.ttf, Aldrich-Regular.ttf, Audiowide-Regular.ttf, BONG GIO.ttf, Boldness Outline.otf, COSMO.otf, Codystar-Light.ttf, Codystar-Regular.ttf, Creepster-Regular.ttf, Elianto.ttf, En Garde.ttf, FasterOne-Regular.ttf, Gabana.ttf, LabyrinthNF.ttf, M290.ttf, MetroRetroNF.ttf, Monoton-Regular.ttf, Newyorkcity.ttf, NightAtTheOperaNF.ttf, ParkLaneNF.ttf, PermanentMarker-Regular.ttf, Plena.otf, Project Space.ttf, Quantum.otf, RacingSansOne-Regular.ttf, RalewayDots-Regular.ttf, Righteous-Regular.ttf, SHADOW60.otf, SantaClausRegular-2OlLW.ttf, SantaClausStandardRegular-vm5aZ.ttf, SedgwickAveDisplay-Regular.ttf, Shape.otf, Skyscraper-Y5Ao.ttf, Super16Bit-Bold.ttf, Super16Bit-BoldOblique.ttf, Ticketing.otf, Warnes-Regular.ttf, Zero-G.otf, dredd.otf, edusong-big5.ttf, terminator real nfi.otf

</details>

**`a<U+3000>b`** (no ink): 40 fonts

AKONY.ttf: port `[68] [0] [69]`, HarfBuzz `[68] [3] [69]` (example)

<details><summary>Fonts</summary>

AKONY.ttf, Aldrich-Regular.ttf, Audiowide-Regular.ttf, BONG GIO.ttf, Boldness Outline.otf, COSMO.otf, Codystar-Light.ttf, Codystar-Regular.ttf, Creepster-Regular.ttf, Elianto.ttf, En Garde.ttf, FasterOne-Regular.ttf, Gabana.ttf, LabyrinthNF.ttf, M290.ttf, MetroRetroNF.ttf, Monoton-Regular.ttf, Newyorkcity.ttf, NightAtTheOperaNF.ttf, ParkLaneNF.ttf, PermanentMarker-Regular.ttf, Plena.otf, Project Space.ttf, Quantum.otf, RacingSansOne-Regular.ttf, RalewayDots-Regular.ttf, Righteous-Regular.ttf, SHADOW60.otf, SantaClausRegular-2OlLW.ttf, SantaClausStandardRegular-vm5aZ.ttf, SedgwickAveDisplay-Regular.ttf, Shape.otf, Skyscraper-Y5Ao.ttf, Super16Bit-Bold.ttf, Super16Bit-BoldOblique.ttf, Ticketing.otf, Warnes-Regular.ttf, Zero-G.otf, dredd.otf, terminator real nfi.otf

</details>

**`a<U+200B>b`** (no ink): 64 fonts

AKONY.ttf: port `[68] [0] [69]`, HarfBuzz `[68] [3] [69]` (example)

<details><summary>Fonts</summary>

AKONY.ttf, Aldrich-Regular.ttf, Audiowide-Regular.ttf, BBH-Bartle-Regular.ttf, BONG GIO.ttf, BigShoulders-Black.ttf, BigShoulders-Bold.ttf, BigShoulders-ExtraBold.ttf, BigShoulders-ExtraLight.ttf, BigShoulders-Light.ttf, BigShoulders-Medium.ttf, BigShoulders-Regular.ttf, BigShoulders-SemiBold.ttf, BigShoulders-Thin.ttf, BigShouldersInline-Black.ttf, BigShouldersInline-Bold.ttf, BigShouldersInline-ExtraBold.ttf, BigShouldersInline-ExtraLight.ttf, BigShouldersInline-Light.ttf, BigShouldersInline-Medium.ttf, BigShouldersInline-Regular.ttf, BigShouldersInline-SemiBold.ttf, BigShouldersInline-Thin.ttf, BlackOpsOne-Regular.ttf, Boldness Outline.otf, COSMO.otf, CalSans-Regular.ttf, Codystar-Light.ttf, Codystar-Regular.ttf, Creepster-Regular.ttf, Elianto.ttf, En Garde.ttf, FasterOne-Regular.ttf, Gabana.ttf, LabyrinthNF.ttf, LibreBarcode-128-Text-Regular.ttf, M290.ttf, MetroRetroNF.ttf, Monoton-Regular.ttf, Newyorkcity.ttf, NightAtTheOperaNF.ttf, ParkLaneNF.ttf, PermanentMarker-Regular.ttf, PinyonScript-Regular.ttf, Plena.otf, Project Space.ttf, Quantum.otf, RacingSansOne-Regular.ttf, RalewayDots-Regular.ttf, Righteous-Regular.ttf, SHADOW60.otf, SantaClausRegular-2OlLW.ttf, SantaClausStandardRegular-vm5aZ.ttf, SedgwickAveDisplay-Regular.ttf, Shape.otf, Skyscraper-Y5Ao.ttf, Super16Bit-Bold.ttf, Super16Bit-BoldOblique.ttf, Ticketing.otf, Warnes-Regular.ttf, Zero-G.otf, dredd.otf, edusong-big5.ttf, terminator real nfi.otf

</details>

**`f<U+200D>i`** (no ink): 35 fonts

AKONY.ttf: port `[73] [0] [76]`, HarfBuzz `[73] [3] [76]` (example)

<details><summary>Fonts</summary>

AKONY.ttf, Aldrich-Regular.ttf, BONG GIO.ttf, Boldness Outline.otf, COSMO.otf, Codystar-Light.ttf, Codystar-Regular.ttf, Creepster-Regular.ttf, Elianto.ttf, En Garde.ttf, Gabana.ttf, LabyrinthNF.ttf, M290.ttf, MetroRetroNF.ttf, Monoton-Regular.ttf, Newyorkcity.ttf, NightAtTheOperaNF.ttf, NotoEmoji-Regular.ttf, ParkLaneNF.ttf, PermanentMarker-Regular.ttf, Project Space.ttf, Quantum.otf, Righteous-Regular.ttf, SHADOW60.otf, SantaClausRegular-2OlLW.ttf, SantaClausStandardRegular-vm5aZ.ttf, Shape.otf, Skyscraper-Y5Ao.ttf, Super16Bit-Bold.ttf, Super16Bit-BoldOblique.ttf, Ticketing.otf, Zero-G.otf, dredd.otf, edusong-big5.ttf, terminator real nfi.otf

</details>

**`f<U+200C>i`** (no ink): 44 fonts

AKONY.ttf: port `[73] [0] [76]`, HarfBuzz `[73] [3] [76]` (example)

<details><summary>Fonts</summary>

AKONY.ttf, Aldrich-Regular.ttf, Audiowide-Regular.ttf, BONG GIO.ttf, BlackOpsOne-Regular.ttf, Boldness Outline.otf, COSMO.otf, CalSans-Regular.ttf, Codystar-Light.ttf, Codystar-Regular.ttf, Creepster-Regular.ttf, Elianto.ttf, En Garde.ttf, FasterOne-Regular.ttf, Gabana.ttf, LabyrinthNF.ttf, LibreBarcode-128-Text-Regular.ttf, M290.ttf, MetroRetroNF.ttf, Monoton-Regular.ttf, Newyorkcity.ttf, NightAtTheOperaNF.ttf, ParkLaneNF.ttf, PermanentMarker-Regular.ttf, Plena.otf, Project Space.ttf, Quantum.otf, RacingSansOne-Regular.ttf, RalewayDots-Regular.ttf, Righteous-Regular.ttf, SHADOW60.otf, SantaClausRegular-2OlLW.ttf, SantaClausStandardRegular-vm5aZ.ttf, SedgwickAveDisplay-Regular.ttf, Shape.otf, Skyscraper-Y5Ao.ttf, Super16Bit-Bold.ttf, Super16Bit-BoldOblique.ttf, Ticketing.otf, Warnes-Regular.ttf, Zero-G.otf, dredd.otf, edusong-big5.ttf, terminator real nfi.otf

</details>

**`f<U+00AD>i`** (no ink): 56 fonts

AKONY.ttf: port `[73] [0] [76]`, HarfBuzz `[73] [3] [76]` (example)

<details><summary>Fonts</summary>

AKONY.ttf, AROW.otf, Aldrich-Regular.ttf, Azonix.otf, Boldness Outline.otf, Broke.otf, COSMO.otf, DASH-Early.ttf, Draco.otf, Droid.otf, EP-Boxi-Bi.otf, Elianto.ttf, Elite Hacker (Corroded).ttf, En Garde.ttf, Gabana.ttf, GajrajOne-Regular.ttf, JUD.otf, Kemlyn.ttf, Kosmos.otf, LabyrinthNF.ttf, Linefont-Black.ttf, Linefont-Bold.ttf, Linefont-ExtraBlack.ttf, Linefont-ExtraBold.ttf, Linefont-ExtraLight.ttf, Linefont-Light.ttf, Linefont-Medium.ttf, Linefont-Regular.ttf, Linefont-SemiBold.ttf, Linefont-Thin.ttf, M290.ttf, MetroRetroNF.ttf, Monobloco.otf, Monoton-Regular.ttf, Morena.otf, NIKEA.otf, Newyorkcity.ttf, NightAtTheOperaNF.ttf, OverglowFont-Demo.otf, ParkLaneNF.ttf, Plaster-Regular.ttf, Project Space.ttf, Quantum.otf, Rahkshi Font.ttf, SHADOW60.otf, SantaClausRegular-2OlLW.ttf, SantaClausStandardRegular-vm5aZ.ttf, Sarina-Regular.ttf, Shape.otf, Super16Bit-Bold.ttf, Super16Bit-BoldOblique.ttf, WAVY.otf, Zero-G.otf, dredd.otf, edusong-big5.ttf, terminator real nfi.otf

</details>

**`f<U+2060>i`** (no ink): 34 fonts

AKONY.ttf: port `[73] [0] [76]`, HarfBuzz `[73] [3] [76]` (example)

<details><summary>Fonts</summary>

AKONY.ttf, Aldrich-Regular.ttf, BONG GIO.ttf, Boldness Outline.otf, COSMO.otf, Codystar-Light.ttf, Codystar-Regular.ttf, Creepster-Regular.ttf, Elianto.ttf, En Garde.ttf, Gabana.ttf, LabyrinthNF.ttf, M290.ttf, MetroRetroNF.ttf, Monoton-Regular.ttf, Newyorkcity.ttf, NightAtTheOperaNF.ttf, ParkLaneNF.ttf, PermanentMarker-Regular.ttf, Project Space.ttf, Quantum.otf, Righteous-Regular.ttf, SHADOW60.otf, SantaClausRegular-2OlLW.ttf, SantaClausStandardRegular-vm5aZ.ttf, Shape.otf, Skyscraper-Y5Ao.ttf, Super16Bit-Bold.ttf, Super16Bit-BoldOblique.ttf, Ticketing.otf, Zero-G.otf, dredd.otf, edusong-big5.ttf, terminator real nfi.otf

</details>

**`f<U+034F>i`** (no ink): 34 fonts

AKONY.ttf: port `[73] [0] [76]`, HarfBuzz `[73] [3] [76]` (example)

<details><summary>Fonts</summary>

AKONY.ttf, Aldrich-Regular.ttf, BONG GIO.ttf, Boldness Outline.otf, COSMO.otf, Codystar-Light.ttf, Codystar-Regular.ttf, Creepster-Regular.ttf, Elianto.ttf, En Garde.ttf, Gabana.ttf, LabyrinthNF.ttf, M290.ttf, MetroRetroNF.ttf, Monoton-Regular.ttf, Newyorkcity.ttf, NightAtTheOperaNF.ttf, ParkLaneNF.ttf, PermanentMarker-Regular.ttf, Project Space.ttf, Quantum.otf, Righteous-Regular.ttf, SHADOW60.otf, SantaClausRegular-2OlLW.ttf, SantaClausStandardRegular-vm5aZ.ttf, Shape.otf, Skyscraper-Y5Ao.ttf, Super16Bit-Bold.ttf, Super16Bit-BoldOblique.ttf, Ticketing.otf, Zero-G.otf, dredd.otf, edusong-big5.ttf, terminator real nfi.otf

</details>

**`f<U+200E>i`** (no ink): 34 fonts

AKONY.ttf: port `[73] [0] [76]`, HarfBuzz `[73] [3] [76]` (example)

<details><summary>Fonts</summary>

AKONY.ttf, Aldrich-Regular.ttf, BONG GIO.ttf, Boldness Outline.otf, COSMO.otf, Codystar-Light.ttf, Codystar-Regular.ttf, Creepster-Regular.ttf, Elianto.ttf, En Garde.ttf, Gabana.ttf, LabyrinthNF.ttf, M290.ttf, MetroRetroNF.ttf, Monoton-Regular.ttf, Newyorkcity.ttf, NightAtTheOperaNF.ttf, ParkLaneNF.ttf, PermanentMarker-Regular.ttf, Project Space.ttf, Quantum.otf, Righteous-Regular.ttf, SHADOW60.otf, SantaClausRegular-2OlLW.ttf, SantaClausStandardRegular-vm5aZ.ttf, Shape.otf, Skyscraper-Y5Ao.ttf, Super16Bit-Bold.ttf, Super16Bit-BoldOblique.ttf, Ticketing.otf, Zero-G.otf, dredd.otf, edusong-big5.ttf, terminator real nfi.otf

</details>

**`fi<U+FE0F>`** (no ink): 52 fonts

AKONY.ttf: port `[73] [76] [0]`, HarfBuzz `[73] [76] [3]` (example)

<details><summary>Fonts</summary>

AKONY.ttf, Aldrich-Regular.ttf, Audiowide-Regular.ttf, BONG GIO.ttf, Boldness Outline.otf, COSMO.otf, Codystar-Light.ttf, Codystar-Regular.ttf, Creepster-Regular.ttf, Elianto.ttf, En Garde.ttf, FasterOne-Regular.ttf, Gabana.ttf, LabyrinthNF.ttf, Linefont-Black.ttf, Linefont-Bold.ttf, Linefont-ExtraBlack.ttf, Linefont-ExtraBold.ttf, Linefont-ExtraLight.ttf, Linefont-Light.ttf, Linefont-Medium.ttf, Linefont-Regular.ttf, Linefont-SemiBold.ttf, Linefont-Thin.ttf, M290.ttf, MetroRetroNF.ttf, Monoton-Regular.ttf, Newyorkcity.ttf, NightAtTheOperaNF.ttf, NotoEmoji-Regular.ttf, ParkLaneNF.ttf, PermanentMarker-Regular.ttf, Plena.otf, Project Space.ttf, Quantum.otf, RacingSansOne-Regular.ttf, RalewayDots-Regular.ttf, Righteous-Regular.ttf, SHADOW60.otf, SantaClausRegular-2OlLW.ttf, SantaClausStandardRegular-vm5aZ.ttf, SedgwickAveDisplay-Regular.ttf, Shape.otf, Skyscraper-Y5Ao.ttf, Super16Bit-Bold.ttf, Super16Bit-BoldOblique.ttf, Ticketing.otf, Warnes-Regular.ttf, Zero-G.otf, dredd.otf, edusong-big5.ttf, terminator real nfi.otf

</details>

**`A<U+FE0E>`** (no ink): 52 fonts

AKONY.ttf: port `[36] [0]`, HarfBuzz `[36] [3]` (example)

<details><summary>Fonts</summary>

AKONY.ttf, Aldrich-Regular.ttf, Audiowide-Regular.ttf, BONG GIO.ttf, Boldness Outline.otf, COSMO.otf, Codystar-Light.ttf, Codystar-Regular.ttf, Creepster-Regular.ttf, Elianto.ttf, En Garde.ttf, FasterOne-Regular.ttf, Gabana.ttf, LabyrinthNF.ttf, Linefont-Black.ttf, Linefont-Bold.ttf, Linefont-ExtraBlack.ttf, Linefont-ExtraBold.ttf, Linefont-ExtraLight.ttf, Linefont-Light.ttf, Linefont-Medium.ttf, Linefont-Regular.ttf, Linefont-SemiBold.ttf, Linefont-Thin.ttf, M290.ttf, MetroRetroNF.ttf, Monoton-Regular.ttf, Newyorkcity.ttf, NightAtTheOperaNF.ttf, NotoEmoji-Regular.ttf, ParkLaneNF.ttf, PermanentMarker-Regular.ttf, Plena.otf, Project Space.ttf, Quantum.otf, RacingSansOne-Regular.ttf, RalewayDots-Regular.ttf, Righteous-Regular.ttf, SHADOW60.otf, SantaClausRegular-2OlLW.ttf, SantaClausStandardRegular-vm5aZ.ttf, SedgwickAveDisplay-Regular.ttf, Shape.otf, Skyscraper-Y5Ao.ttf, Super16Bit-Bold.ttf, Super16Bit-BoldOblique.ttf, Ticketing.otf, Warnes-Regular.ttf, Zero-G.otf, dredd.otf, edusong-big5.ttf, terminator real nfi.otf

</details>

**`a<U+FEFF>b`** (no ink): 41 fonts

AKONY.ttf: port `[68] [0] [69]`, HarfBuzz `[68] [3] [69]` (example)

<details><summary>Fonts</summary>

AKONY.ttf, Aldrich-Regular.ttf, Audiowide-Regular.ttf, BONG GIO.ttf, Boldness Outline.otf, COSMO.otf, Codystar-Light.ttf, Codystar-Regular.ttf, Creepster-Regular.ttf, Elianto.ttf, En Garde.ttf, FasterOne-Regular.ttf, Gabana.ttf, LabyrinthNF.ttf, M290.ttf, MetroRetroNF.ttf, Monoton-Regular.ttf, Newyorkcity.ttf, NightAtTheOperaNF.ttf, ParkLaneNF.ttf, PermanentMarker-Regular.ttf, Plena.otf, Project Space.ttf, Quantum.otf, RacingSansOne-Regular.ttf, RalewayDots-Regular.ttf, Righteous-Regular.ttf, SHADOW60.otf, SantaClausRegular-2OlLW.ttf, SantaClausStandardRegular-vm5aZ.ttf, SedgwickAveDisplay-Regular.ttf, Shape.otf, Skyscraper-Y5Ao.ttf, Super16Bit-Bold.ttf, Super16Bit-BoldOblique.ttf, Ticketing.otf, Warnes-Regular.ttf, Zero-G.otf, dredd.otf, edusong-big5.ttf, terminator real nfi.otf

</details>

**`❤<U+FE0F>`** (emoji): 1 font

- NotoEmoji-Regular.ttf: port `[170] [20]`, HarfBuzz `[170] [3]`

**`❤<U+FE0E>`** (emoji): 1 font

- NotoEmoji-Regular.ttf: port `[170] [19]`, HarfBuzz `[170] [3]`

**`☺<U+FE0F>`** (emoji): 1 font

- NotoEmoji-Regular.ttf: port `[81] [20]`, HarfBuzz `[81] [3]`

**`😀 ok ❤<U+FE0F>`** (emoji): 1 font

- NotoEmoji-Regular.ttf: port `[895] [3] [0] [0] [3] [170] [20]`, HarfBuzz `[895] [3] [0] [0] [3] [170] [3]`

#### no ink, HarfBuzz draws ink

**`a<U+2009>b`** (no ink): 2 fonts

- Jersey-10-Charted-Regular.ttf: port `[115] [0] [126]`, HarfBuzz `[115] [256] [126]`
- LibreBarcode-128-Text-Regular.ttf: port `[369] [0] [370]`, HarfBuzz `[369] [400] [370]`

**`a<U+3000>b`** (no ink): 2 fonts

- Jersey-10-Charted-Regular.ttf: port `[115] [0] [126]`, HarfBuzz `[115] [256] [126]`
- LibreBarcode-128-Text-Regular.ttf: port `[369] [0] [370]`, HarfBuzz `[369] [400] [370]`

**`a<U+200B>b`** (no ink): 1 font

- Jersey-10-Charted-Regular.ttf: port `[115] [0] [126]`, HarfBuzz `[115] [256] [126]`

**`f<U+200D>i`** (no ink): 1 font

- Jersey-10-Charted-Regular.ttf: port `[145] [0] [152]`, HarfBuzz `[145] [256] [152]`

**`f<U+200C>i`** (no ink): 1 font

- Jersey-10-Charted-Regular.ttf: port `[145] [0] [152]`, HarfBuzz `[145] [256] [152]`

**`f<U+00AD>i`** (no ink): 1 font

- Jersey-10-Charted-Regular.ttf: port `[145] [0] [152]`, HarfBuzz `[145] [256] [152]`

**`f<U+2060>i`** (no ink): 1 font

- Jersey-10-Charted-Regular.ttf: port `[145] [0] [152]`, HarfBuzz `[145] [256] [152]`

**`f<U+034F>i`** (no ink): 1 font

- Jersey-10-Charted-Regular.ttf: port `[145] [0] [152]`, HarfBuzz `[145] [256] [152]`

**`f<U+200E>i`** (no ink): 1 font

- Jersey-10-Charted-Regular.ttf: port `[145] [0] [152]`, HarfBuzz `[145] [256] [152]`

**`fi<U+FE0F>`** (no ink): 1 font

- Jersey-10-Charted-Regular.ttf: port `[145] [152] [0]`, HarfBuzz `[145] [152] [256]`

**`A<U+FE0E>`** (no ink): 1 font

- Jersey-10-Charted-Regular.ttf: port `[1] [0]`, HarfBuzz `[1] [256]`

**`a<U+FEFF>b`** (no ink): 1 font

- Jersey-10-Charted-Regular.ttf: port `[115] [0] [126]`, HarfBuzz `[115] [256] [126]`

#### normalization

**`e<U+0301>`** (combining marks): 178 fonts

AKONY.ttf: port `[72] [320]`, HarfBuzz `[158] []` (example)

<details><summary>Fonts</summary>

AKONY.ttf, AROW.otf, Albertus MT Std Regular.otf, Aldrich-Regular.ttf, Arizonia-Regular.ttf, Aronder.ttf, Audiowide-Regular.ttf, Azonix.otf, BONG GIO.ttf, BagelFatOne-Regular.ttf, Barlow-Black.ttf, Barlow-BlackItalic.ttf, Barlow-Bold.ttf, Barlow-BoldItalic.ttf, Barlow-ExtraLight.ttf, Barlow-ExtraLightItalic.ttf, Barlow-Extrabold.ttf, Barlow-ExtraboldItalic.ttf, Barlow-Italic.ttf, Barlow-Light.ttf, Barlow-LightItalic.ttf, Barlow-Medium.ttf, Barlow-MediumItalic.ttf, Barlow-Regular.ttf, Barlow-Semibold.ttf, Barlow-SemiboldItalic.ttf, Barlow-Thin.ttf, Barlow-ThinItalic.ttf, BigShoulders-Black.ttf, BigShoulders-Bold.ttf, BigShoulders-ExtraBold.ttf, BigShoulders-ExtraLight.ttf, BigShoulders-Light.ttf, BigShoulders-Medium.ttf, BigShoulders-Regular.ttf, BigShoulders-SemiBold.ttf, BigShoulders-Thin.ttf, BigShouldersInline-Black.ttf, BigShouldersInline-Bold.ttf, BigShouldersInline-ExtraBold.ttf, BigShouldersInline-ExtraLight.ttf, BigShouldersInline-Light.ttf, BigShouldersInline-Medium.ttf, BigShouldersInline-Regular.ttf, BigShouldersInline-SemiBold.ttf, BigShouldersInline-Thin.ttf, BitcountGridSingle-Black.ttf, BitcountGridSingle-Bold.ttf, BitcountGridSingle-ExtraBold.ttf, BitcountGridSingle-ExtraLight.ttf, BitcountGridSingle-Light.ttf, BitcountGridSingle-Medium.ttf, BitcountGridSingle-Regular.ttf, BitcountGridSingle-SemiBold.ttf, BitcountGridSingle-Thin.ttf, BitcountSingle-Black.ttf, BitcountSingle-Bold.ttf, BitcountSingle-ExtraBold.ttf, BitcountSingle-ExtraLight.ttf, BitcountSingle-Light.ttf, BitcountSingle-Medium.ttf, BitcountSingle-Regular.ttf, BitcountSingle-SemiBold.ttf, BitcountSingle-Thin.ttf, BlackOpsOne-Regular.ttf, Boldness Outline.otf, Boldonse-Regular.ttf, Broadway BT.ttf, Broke.otf, BungeeHairline-Regular.ttf, BungeeInline-Regular.ttf, BungeeOutline-Regular.ttf, BungeeShade-Regular.ttf, CalSans-Regular.ttf, Clickuper.ttf, Codystar-Light.ttf, Codystar-Regular.ttf, Creepster-Regular.ttf, DASH-Early.ttf, Draco.otf, Droid.otf, EP-Boxi-Bi.otf, Elianto.ttf, Elite Hacker (Corroded).ttf, En Garde.ttf, FasterOne-Regular.ttf, GajrajOne-Regular.ttf, InstrumentSerif-Italic.ttf, InstrumentSerif-Regular.ttf, JUD.otf, Jersey-10-Charted-Regular.ttf, Kemlyn.ttf, Kodchasan-Bold.ttf, Kodchasan-BoldItalic.ttf, Kodchasan-ExtraLight.ttf, Kodchasan-ExtraLightItalic.ttf, Kodchasan-Italic.ttf, Kodchasan-Light.ttf, Kodchasan-LightItalic.ttf, Kodchasan-Medium.ttf, Kodchasan-MediumItalic.ttf, Kodchasan-Regular.ttf, Kodchasan-Semibold.ttf, Kodchasan-SemiboldItalic.ttf, Kosmos.otf, LabyrinthNF.ttf, Lacquer-Regular.ttf, Lexa.otf, Linefont-Black.ttf, Linefont-Bold.ttf, Linefont-ExtraBlack.ttf, Linefont-ExtraBold.ttf, Linefont-ExtraLight.ttf, Linefont-Light.ttf, Linefont-Medium.ttf, Linefont-Regular.ttf, Linefont-SemiBold.ttf, Linefont-Thin.ttf, MajorMonoDisplay-Regular.ttf, MeowScript-Regular.ttf, MetroRetroNF.ttf, Michroma-Regular.ttf, Mistral Regular.ttf, Modernia.otf, Monobloco.otf, Monofett-Regular.ttf, Monoton-Regular.ttf, Morena.otf, NIKEA.otf, NewRocker-Regular.ttf, NightAtTheOperaNF.ttf, Orbitron-Black.ttf, Orbitron-Bold.ttf, Orbitron-ExtraBold.ttf, Orbitron-Medium.ttf, Orbitron-Regular.ttf, Orbitron-SemiBold.ttf, OverglowFont-Demo.otf, PAPYRUS.ttf, ParkLaneNF.ttf, PermanentMarker-Regular.ttf, PinyonScript-Regular.ttf, Plaster-Regular.ttf, PlayfairDisplaySC-Black.ttf, PlayfairDisplaySC-BlackItalic.ttf, PlayfairDisplaySC-Bold.ttf, PlayfairDisplaySC-BoldItalic.ttf, PlayfairDisplaySC-Italic.ttf, PlayfairDisplaySC-Regular.ttf, Plena.otf, PoiretOne-Regular.ttf, PressStart-2P-Regular.ttf, Quantum.otf, RacingSansOne-Regular.ttf, Rahkshi Font.ttf, RalewayDots-Regular.ttf, Righteous-Regular.ttf, RubikVinyl-Regular.ttf, Sapphiresativa-0vJ9.ttf, Sarina-Regular.ttf, SedgwickAveDisplay-Regular.ttf, Shape.otf, Sixtyfour-Regular.ttf, SulphurPoint-Bold.ttf, SulphurPoint-Light.ttf, SulphurPoint-Regular.ttf, Super16Bit-Bold.ttf, Super16Bit-BoldOblique.ttf, Ticketing.otf, VlaShu.ttf, WAVY.otf, Warnes-Regular.ttf, Workbench-Regular.ttf, ZenDots-Regular.ttf, ZenTokyoZoo-Regular.ttf, comic.ttf, skyer.otf, vector line.ttf

</details>

**`n<U+0303>a`** (combining marks): 177 fonts

AKONY.ttf: port `[81] [0] [68]`, HarfBuzz `[166] [] [68]` (example)

<details><summary>Fonts</summary>

AKONY.ttf, AROW.otf, Albertus MT Std Regular.otf, Aldrich-Regular.ttf, Arizonia-Regular.ttf, Aronder.ttf, Audiowide-Regular.ttf, Azonix.otf, BagelFatOne-Regular.ttf, Barlow-Black.ttf, Barlow-BlackItalic.ttf, Barlow-Bold.ttf, Barlow-BoldItalic.ttf, Barlow-ExtraLight.ttf, Barlow-ExtraLightItalic.ttf, Barlow-Extrabold.ttf, Barlow-ExtraboldItalic.ttf, Barlow-Italic.ttf, Barlow-Light.ttf, Barlow-LightItalic.ttf, Barlow-Medium.ttf, Barlow-MediumItalic.ttf, Barlow-Regular.ttf, Barlow-Semibold.ttf, Barlow-SemiboldItalic.ttf, Barlow-Thin.ttf, Barlow-ThinItalic.ttf, BigShoulders-Black.ttf, BigShoulders-Bold.ttf, BigShoulders-ExtraBold.ttf, BigShoulders-ExtraLight.ttf, BigShoulders-Light.ttf, BigShoulders-Medium.ttf, BigShoulders-Regular.ttf, BigShoulders-SemiBold.ttf, BigShoulders-Thin.ttf, BigShouldersInline-Black.ttf, BigShouldersInline-Bold.ttf, BigShouldersInline-ExtraBold.ttf, BigShouldersInline-ExtraLight.ttf, BigShouldersInline-Light.ttf, BigShouldersInline-Medium.ttf, BigShouldersInline-Regular.ttf, BigShouldersInline-SemiBold.ttf, BigShouldersInline-Thin.ttf, BitcountGridSingle-Black.ttf, BitcountGridSingle-Bold.ttf, BitcountGridSingle-ExtraBold.ttf, BitcountGridSingle-ExtraLight.ttf, BitcountGridSingle-Light.ttf, BitcountGridSingle-Medium.ttf, BitcountGridSingle-Regular.ttf, BitcountGridSingle-SemiBold.ttf, BitcountGridSingle-Thin.ttf, BitcountSingle-Black.ttf, BitcountSingle-Bold.ttf, BitcountSingle-ExtraBold.ttf, BitcountSingle-ExtraLight.ttf, BitcountSingle-Light.ttf, BitcountSingle-Medium.ttf, BitcountSingle-Regular.ttf, BitcountSingle-SemiBold.ttf, BitcountSingle-Thin.ttf, BlackOpsOne-Regular.ttf, Boldness Outline.otf, Boldonse-Regular.ttf, Broadway BT.ttf, Broke.otf, BungeeHairline-Regular.ttf, BungeeInline-Regular.ttf, BungeeOutline-Regular.ttf, BungeeShade-Regular.ttf, CalSans-Regular.ttf, Clickuper.ttf, Codystar-Light.ttf, Codystar-Regular.ttf, Creepster-Regular.ttf, DASH-Early.ttf, Draco.otf, Droid.otf, EP-Boxi-Bi.otf, Elianto.ttf, Elite Hacker (Corroded).ttf, En Garde.ttf, FasterOne-Regular.ttf, GajrajOne-Regular.ttf, InstrumentSerif-Italic.ttf, InstrumentSerif-Regular.ttf, JUD.otf, Jersey-10-Charted-Regular.ttf, Kemlyn.ttf, Kodchasan-Bold.ttf, Kodchasan-BoldItalic.ttf, Kodchasan-ExtraLight.ttf, Kodchasan-ExtraLightItalic.ttf, Kodchasan-Italic.ttf, Kodchasan-Light.ttf, Kodchasan-LightItalic.ttf, Kodchasan-Medium.ttf, Kodchasan-MediumItalic.ttf, Kodchasan-Regular.ttf, Kodchasan-Semibold.ttf, Kodchasan-SemiboldItalic.ttf, Kosmos.otf, LabyrinthNF.ttf, Lacquer-Regular.ttf, Lexa.otf, Linefont-Black.ttf, Linefont-Bold.ttf, Linefont-ExtraBlack.ttf, Linefont-ExtraBold.ttf, Linefont-ExtraLight.ttf, Linefont-Light.ttf, Linefont-Medium.ttf, Linefont-Regular.ttf, Linefont-SemiBold.ttf, Linefont-Thin.ttf, MajorMonoDisplay-Regular.ttf, MeowScript-Regular.ttf, MetroRetroNF.ttf, Michroma-Regular.ttf, Mistral Regular.ttf, Modernia.otf, Monobloco.otf, Monofett-Regular.ttf, Monoton-Regular.ttf, Morena.otf, NIKEA.otf, NewRocker-Regular.ttf, NightAtTheOperaNF.ttf, Orbitron-Black.ttf, Orbitron-Bold.ttf, Orbitron-ExtraBold.ttf, Orbitron-Medium.ttf, Orbitron-Regular.ttf, Orbitron-SemiBold.ttf, OverglowFont-Demo.otf, PAPYRUS.ttf, ParkLaneNF.ttf, PermanentMarker-Regular.ttf, PinyonScript-Regular.ttf, Plaster-Regular.ttf, PlayfairDisplaySC-Black.ttf, PlayfairDisplaySC-BlackItalic.ttf, PlayfairDisplaySC-Bold.ttf, PlayfairDisplaySC-BoldItalic.ttf, PlayfairDisplaySC-Italic.ttf, PlayfairDisplaySC-Regular.ttf, Plena.otf, PoiretOne-Regular.ttf, PressStart-2P-Regular.ttf, Quantum.otf, RacingSansOne-Regular.ttf, Rahkshi Font.ttf, RalewayDots-Regular.ttf, Righteous-Regular.ttf, RubikVinyl-Regular.ttf, Sapphiresativa-0vJ9.ttf, Sarina-Regular.ttf, SedgwickAveDisplay-Regular.ttf, Shape.otf, Sixtyfour-Regular.ttf, SulphurPoint-Bold.ttf, SulphurPoint-Light.ttf, SulphurPoint-Regular.ttf, Super16Bit-Bold.ttf, Super16Bit-BoldOblique.ttf, Ticketing.otf, VlaShu.ttf, WAVY.otf, Warnes-Regular.ttf, Workbench-Regular.ttf, ZenDots-Regular.ttf, ZenTokyoZoo-Regular.ttf, comic.ttf, skyer.otf, vector line.ttf

</details>

**`A<U+030A>ngstro<U+0308>m`** (combining marks): 180 fonts

AKONY.ttf: port `[36] [0] [81] [74] [86] [87] [85] [82] [0] [80]`, HarfBuzz `[122] [] [81] [74] [86] [87] [85] [171] [] [80]` (example)

<details><summary>Fonts</summary>

AKONY.ttf, AROW.otf, Albertus MT Std Regular.otf, Aldrich-Regular.ttf, Arizonia-Regular.ttf, Aronder.ttf, Audiowide-Regular.ttf, Azonix.otf, BagelFatOne-Regular.ttf, Barlow-Black.ttf, Barlow-BlackItalic.ttf, Barlow-Bold.ttf, Barlow-BoldItalic.ttf, Barlow-ExtraLight.ttf, Barlow-ExtraLightItalic.ttf, Barlow-Extrabold.ttf, Barlow-ExtraboldItalic.ttf, Barlow-Italic.ttf, Barlow-Light.ttf, Barlow-LightItalic.ttf, Barlow-Medium.ttf, Barlow-MediumItalic.ttf, Barlow-Regular.ttf, Barlow-Semibold.ttf, Barlow-SemiboldItalic.ttf, Barlow-Thin.ttf, Barlow-ThinItalic.ttf, BigShoulders-Black.ttf, BigShoulders-Bold.ttf, BigShoulders-ExtraBold.ttf, BigShoulders-ExtraLight.ttf, BigShoulders-Light.ttf, BigShoulders-Medium.ttf, BigShoulders-Regular.ttf, BigShoulders-SemiBold.ttf, BigShoulders-Thin.ttf, BigShouldersInline-Black.ttf, BigShouldersInline-Bold.ttf, BigShouldersInline-ExtraBold.ttf, BigShouldersInline-ExtraLight.ttf, BigShouldersInline-Light.ttf, BigShouldersInline-Medium.ttf, BigShouldersInline-Regular.ttf, BigShouldersInline-SemiBold.ttf, BigShouldersInline-Thin.ttf, BitcountGridSingle-Black.ttf, BitcountGridSingle-Bold.ttf, BitcountGridSingle-ExtraBold.ttf, BitcountGridSingle-ExtraLight.ttf, BitcountGridSingle-Light.ttf, BitcountGridSingle-Medium.ttf, BitcountGridSingle-Regular.ttf, BitcountGridSingle-SemiBold.ttf, BitcountGridSingle-Thin.ttf, BitcountSingle-Black.ttf, BitcountSingle-Bold.ttf, BitcountSingle-ExtraBold.ttf, BitcountSingle-ExtraLight.ttf, BitcountSingle-Light.ttf, BitcountSingle-Medium.ttf, BitcountSingle-Regular.ttf, BitcountSingle-SemiBold.ttf, BitcountSingle-Thin.ttf, BlackOpsOne-Regular.ttf, Boldness Outline.otf, Boldonse-Regular.ttf, Broadway BT.ttf, Broke.otf, BungeeHairline-Regular.ttf, BungeeInline-Regular.ttf, BungeeOutline-Regular.ttf, BungeeShade-Regular.ttf, CalSans-Regular.ttf, Clickuper.ttf, Codystar-Light.ttf, Codystar-Regular.ttf, Creepster-Regular.ttf, DASH-Early.ttf, Draco.otf, Droid.otf, EP-Boxi-Bi.otf, Elianto.ttf, Elite Hacker (Corroded).ttf, FasterOne-Regular.ttf, GajrajOne-Regular.ttf, InstrumentSerif-Italic.ttf, InstrumentSerif-Regular.ttf, JUD.otf, Jersey-10-Charted-Regular.ttf, Kemlyn.ttf, Kodchasan-Bold.ttf, Kodchasan-BoldItalic.ttf, Kodchasan-ExtraLight.ttf, Kodchasan-ExtraLightItalic.ttf, Kodchasan-Italic.ttf, Kodchasan-Light.ttf, Kodchasan-LightItalic.ttf, Kodchasan-Medium.ttf, Kodchasan-MediumItalic.ttf, Kodchasan-Regular.ttf, Kodchasan-Semibold.ttf, Kodchasan-SemiboldItalic.ttf, Kosmos.otf, LabyrinthNF.ttf, Lacquer-Regular.ttf, Lexa.otf, LibreBarcode-128-Text-Regular.ttf, Linefont-Black.ttf, Linefont-Bold.ttf, Linefont-ExtraBlack.ttf, Linefont-ExtraBold.ttf, Linefont-ExtraLight.ttf, Linefont-Light.ttf, Linefont-Medium.ttf, Linefont-Regular.ttf, Linefont-SemiBold.ttf, Linefont-Thin.ttf, MajorMonoDisplay-Regular.ttf, MeowScript-Regular.ttf, MetroRetroNF.ttf, Michroma-Regular.ttf, Mistral Regular.ttf, Modernia.otf, Monobloco.otf, Monofett-Regular.ttf, Monoton-Regular.ttf, Morena.otf, NIKEA.otf, NewRocker-Regular.ttf, NightAtTheOperaNF.ttf, Orbitron-Black.ttf, Orbitron-Bold.ttf, Orbitron-ExtraBold.ttf, Orbitron-Medium.ttf, Orbitron-Regular.ttf, Orbitron-SemiBold.ttf, OverglowFont-Demo.otf, PAPYRUS.ttf, ParkLaneNF.ttf, PermanentMarker-Regular.ttf, PinyonScript-Regular.ttf, Piraka.ttf, Plaster-Regular.ttf, PlayfairDisplaySC-Black.ttf, PlayfairDisplaySC-BlackItalic.ttf, PlayfairDisplaySC-Bold.ttf, PlayfairDisplaySC-BoldItalic.ttf, PlayfairDisplaySC-Italic.ttf, PlayfairDisplaySC-Regular.ttf, Plena.otf, PoiretOne-Regular.ttf, PressStart-2P-Regular.ttf, Quantum.otf, RacingSansOne-Regular.ttf, Rahkshi Font.ttf, RalewayDots-Regular.ttf, Righteous-Regular.ttf, RubikVinyl-Regular.ttf, Sapphiresativa-0vJ9.ttf, Sarina-Regular.ttf, SedgwickAveDisplay-Regular.ttf, Shape.otf, Sixtyfour-Regular.ttf, SulphurPoint-Bold.ttf, SulphurPoint-Light.ttf, SulphurPoint-Regular.ttf, Super16Bit-Bold.ttf, Super16Bit-BoldOblique.ttf, Ticketing.otf, VlaShu.ttf, WAVY.otf, Warnes-Regular.ttf, Workbench-Regular.ttf, ZenDots-Regular.ttf, ZenTokyoZoo-Regular.ttf, comic.ttf, dredd.otf, skyer.otf, terminator real nfi.otf, vector line.ttf

</details>

**`fi<U+0301>`** (combining marks): 177 fonts

AKONY.ttf: port `[73] [76] [320]`, HarfBuzz `[73] [162] []` (example)

<details><summary>Fonts</summary>

AKONY.ttf, AROW.otf, Albertus MT Std Regular.otf, Aldrich-Regular.ttf, Arizonia-Regular.ttf, Aronder.ttf, Audiowide-Regular.ttf, Azonix.otf, BONG GIO.ttf, BagelFatOne-Regular.ttf, Barlow-Black.ttf, Barlow-BlackItalic.ttf, Barlow-Bold.ttf, Barlow-BoldItalic.ttf, Barlow-ExtraLight.ttf, Barlow-ExtraLightItalic.ttf, Barlow-Extrabold.ttf, Barlow-ExtraboldItalic.ttf, Barlow-Italic.ttf, Barlow-Light.ttf, Barlow-LightItalic.ttf, Barlow-Medium.ttf, Barlow-MediumItalic.ttf, Barlow-Regular.ttf, Barlow-Semibold.ttf, Barlow-SemiboldItalic.ttf, Barlow-Thin.ttf, Barlow-ThinItalic.ttf, BigShoulders-Black.ttf, BigShoulders-Bold.ttf, BigShoulders-ExtraBold.ttf, BigShoulders-ExtraLight.ttf, BigShoulders-Light.ttf, BigShoulders-Medium.ttf, BigShoulders-Regular.ttf, BigShoulders-SemiBold.ttf, BigShoulders-Thin.ttf, BigShouldersInline-Black.ttf, BigShouldersInline-Bold.ttf, BigShouldersInline-ExtraBold.ttf, BigShouldersInline-ExtraLight.ttf, BigShouldersInline-Light.ttf, BigShouldersInline-Medium.ttf, BigShouldersInline-Regular.ttf, BigShouldersInline-SemiBold.ttf, BigShouldersInline-Thin.ttf, BitcountGridSingle-Black.ttf, BitcountGridSingle-Bold.ttf, BitcountGridSingle-ExtraBold.ttf, BitcountGridSingle-ExtraLight.ttf, BitcountGridSingle-Light.ttf, BitcountGridSingle-Medium.ttf, BitcountGridSingle-Regular.ttf, BitcountGridSingle-SemiBold.ttf, BitcountGridSingle-Thin.ttf, BitcountSingle-Black.ttf, BitcountSingle-Bold.ttf, BitcountSingle-ExtraBold.ttf, BitcountSingle-ExtraLight.ttf, BitcountSingle-Light.ttf, BitcountSingle-Medium.ttf, BitcountSingle-Regular.ttf, BitcountSingle-SemiBold.ttf, BitcountSingle-Thin.ttf, BlackOpsOne-Regular.ttf, Boldness Outline.otf, Boldonse-Regular.ttf, Broadway BT.ttf, Broke.otf, BungeeHairline-Regular.ttf, BungeeInline-Regular.ttf, BungeeOutline-Regular.ttf, BungeeShade-Regular.ttf, CalSans-Regular.ttf, Clickuper.ttf, Codystar-Light.ttf, Codystar-Regular.ttf, Creepster-Regular.ttf, DASH-Early.ttf, Draco.otf, Droid.otf, EP-Boxi-Bi.otf, Elianto.ttf, Elite Hacker (Corroded).ttf, En Garde.ttf, FasterOne-Regular.ttf, GajrajOne-Regular.ttf, InstrumentSerif-Italic.ttf, InstrumentSerif-Regular.ttf, JUD.otf, Jersey-10-Charted-Regular.ttf, Kemlyn.ttf, Kodchasan-Bold.ttf, Kodchasan-BoldItalic.ttf, Kodchasan-ExtraLight.ttf, Kodchasan-ExtraLightItalic.ttf, Kodchasan-Italic.ttf, Kodchasan-Light.ttf, Kodchasan-LightItalic.ttf, Kodchasan-Medium.ttf, Kodchasan-MediumItalic.ttf, Kodchasan-Regular.ttf, Kodchasan-Semibold.ttf, Kodchasan-SemiboldItalic.ttf, Kosmos.otf, LabyrinthNF.ttf, Lacquer-Regular.ttf, Lexa.otf, Linefont-Black.ttf, Linefont-Bold.ttf, Linefont-ExtraBlack.ttf, Linefont-ExtraBold.ttf, Linefont-ExtraLight.ttf, Linefont-Light.ttf, Linefont-Medium.ttf, Linefont-Regular.ttf, Linefont-SemiBold.ttf, Linefont-Thin.ttf, MajorMonoDisplay-Regular.ttf, MeowScript-Regular.ttf, MetroRetroNF.ttf, Michroma-Regular.ttf, Mistral Regular.ttf, Modernia.otf, Monobloco.otf, Monofett-Regular.ttf, Monoton-Regular.ttf, Morena.otf, NIKEA.otf, NewRocker-Regular.ttf, NightAtTheOperaNF.ttf, Orbitron-Black.ttf, Orbitron-Bold.ttf, Orbitron-ExtraBold.ttf, Orbitron-Medium.ttf, Orbitron-Regular.ttf, Orbitron-SemiBold.ttf, OverglowFont-Demo.otf, PAPYRUS.ttf, ParkLaneNF.ttf, PermanentMarker-Regular.ttf, PinyonScript-Regular.ttf, Plaster-Regular.ttf, PlayfairDisplaySC-Black.ttf, PlayfairDisplaySC-BlackItalic.ttf, PlayfairDisplaySC-Bold.ttf, PlayfairDisplaySC-BoldItalic.ttf, PlayfairDisplaySC-Italic.ttf, PlayfairDisplaySC-Regular.ttf, Plena.otf, PoiretOne-Regular.ttf, PressStart-2P-Regular.ttf, Quantum.otf, RacingSansOne-Regular.ttf, Rahkshi Font.ttf, RalewayDots-Regular.ttf, Righteous-Regular.ttf, RubikVinyl-Regular.ttf, Sapphiresativa-0vJ9.ttf, Sarina-Regular.ttf, SedgwickAveDisplay-Regular.ttf, Sixtyfour-Regular.ttf, SulphurPoint-Bold.ttf, SulphurPoint-Light.ttf, SulphurPoint-Regular.ttf, Super16Bit-Bold.ttf, Super16Bit-BoldOblique.ttf, Ticketing.otf, VlaShu.ttf, WAVY.otf, Warnes-Regular.ttf, Workbench-Regular.ttf, ZenDots-Regular.ttf, ZenTokyoZoo-Regular.ttf, comic.ttf, skyer.otf, vector line.ttf

</details>

**`ş ţ Ş Ţ`** (language, language ro): 15 fonts

- InstrumentSerif-Italic.ttf: port `[200] [282] [0] [282] [84] [282] [0]`, HarfBuzz `[200] [282] [202,362] [282] [84] [282] [86,362]`
- InstrumentSerif-Regular.ttf: port `[200] [282] [0] [282] [84] [282] [0]`, HarfBuzz `[200] [282] [202,362] [282] [84] [282] [86,362]`
- Jersey-10-Charted-Regular.ttf: port `[200] [256] [0] [256] [84] [256] [0]`, HarfBuzz `[200] [256] [202,336] [256] [84] [256] [86,336]`
- Lacquer-Regular.ttf: port `[0] [373] [0] [373] [0] [373] [0]`, HarfBuzz `[192,431] [373] [194,431] [373] [45,431] [373] [46,431]`
- Michroma-Regular.ttf: port `[308] [384] [0] [384] [134] [384] [0]`, HarfBuzz `[308] [384] [311,483] [384] [134] [384] [137,483]`
- Modernia.otf: port `[0] [1] [0] [1] [0] [1] [0]`, HarfBuzz `[46,84] [1] [48,84] [1] [46,84] [1] [48,84]`
- Orbitron-Black.ttf: port `[0] [215] [0] [215] [0] [215] [0]`, HarfBuzz `[121,243] [215] [124,243] [215] [42,243] [215] [44,243]`
- Orbitron-Bold.ttf: port `[0] [215] [0] [215] [0] [215] [0]`, HarfBuzz `[121,243] [215] [124,243] [215] [42,243] [215] [44,243]`
- Orbitron-ExtraBold.ttf: port `[0] [215] [0] [215] [0] [215] [0]`, HarfBuzz `[121,243] [215] [124,243] [215] [42,243] [215] [44,243]`
- Orbitron-Medium.ttf: port `[0] [215] [0] [215] [0] [215] [0]`, HarfBuzz `[121,243] [215] [124,243] [215] [42,243] [215] [44,243]`
- Orbitron-Regular.ttf: port `[0] [215] [0] [215] [0] [215] [0]`, HarfBuzz `[121,243] [215] [124,243] [215] [42,243] [215] [44,243]`
- Orbitron-SemiBold.ttf: port `[0] [215] [0] [215] [0] [215] [0]`, HarfBuzz `[121,243] [215] [124,243] [215] [42,243] [215] [44,243]`
- RubikVinyl-Regular.ttf: port `[226] [578] [0] [578] [96] [578] [0]`, HarfBuzz `[226] [578] [229,741] [578] [96] [578] [97,758]`
- ZenDots-Regular.ttf: port `[0] [3] [0] [3] [0] [3] [0]`, HarfBuzz `[86,172] [3] [87,172] [3] [54,172] [3] [55,172]`
- ZenTokyoZoo-Regular.ttf: port `[0] [3] [0] [3] [0] [3] [0]`, HarfBuzz `[86,180] [3] [87,180] [3] [54,181] [3] [55,181]`

#### fewer glyphs from HarfBuzz

**`f<U+034F>i`** (no ink): 94 fonts

Albertus MT Std Regular.otf: port `[71] [0] [74]`, HarfBuzz `[224,1] [] []` (example)

<details><summary>Fonts</summary>

Albertus MT Std Regular.otf, Arizonia-Regular.ttf, Audiowide-Regular.ttf, BagelFatOne-Regular.ttf, Barlow-Black.ttf, Barlow-BlackItalic.ttf, Barlow-Bold.ttf, Barlow-BoldItalic.ttf, Barlow-ExtraLight.ttf, Barlow-ExtraLightItalic.ttf, Barlow-Extrabold.ttf, Barlow-ExtraboldItalic.ttf, Barlow-Italic.ttf, Barlow-Light.ttf, Barlow-LightItalic.ttf, Barlow-Medium.ttf, Barlow-MediumItalic.ttf, Barlow-Regular.ttf, Barlow-Semibold.ttf, Barlow-SemiboldItalic.ttf, Barlow-Thin.ttf, Barlow-ThinItalic.ttf, BigShoulders-Black.ttf, BigShoulders-Bold.ttf, BigShoulders-ExtraBold.ttf, BigShoulders-ExtraLight.ttf, BigShoulders-Light.ttf, BigShoulders-Medium.ttf, BigShoulders-Regular.ttf, BigShoulders-SemiBold.ttf, BigShoulders-Thin.ttf, BigShouldersInline-Black.ttf, BigShouldersInline-Bold.ttf, BigShouldersInline-ExtraBold.ttf, BigShouldersInline-ExtraLight.ttf, BigShouldersInline-Light.ttf, BigShouldersInline-Medium.ttf, BigShouldersInline-Regular.ttf, BigShouldersInline-SemiBold.ttf, BigShouldersInline-Thin.ttf, BitcountGridSingle-Black.ttf, BitcountGridSingle-Bold.ttf, BitcountGridSingle-ExtraBold.ttf, BitcountGridSingle-ExtraLight.ttf, BitcountGridSingle-Light.ttf, BitcountGridSingle-Medium.ttf, BitcountGridSingle-Regular.ttf, BitcountGridSingle-SemiBold.ttf, BitcountGridSingle-Thin.ttf, BitcountSingle-Black.ttf, BitcountSingle-Bold.ttf, BitcountSingle-ExtraBold.ttf, BitcountSingle-ExtraLight.ttf, BitcountSingle-Light.ttf, BitcountSingle-Medium.ttf, BitcountSingle-Regular.ttf, BitcountSingle-SemiBold.ttf, BitcountSingle-Thin.ttf, BlackOpsOne-Regular.ttf, Boldonse-Regular.ttf, DecolmaxRegular-nAZz4.ttf, FasterOne-Regular.ttf, InstrumentSerif-Italic.ttf, InstrumentSerif-Regular.ttf, Kodchasan-Bold.ttf, Kodchasan-BoldItalic.ttf, Kodchasan-ExtraLight.ttf, Kodchasan-ExtraLightItalic.ttf, Kodchasan-Italic.ttf, Kodchasan-Light.ttf, Kodchasan-LightItalic.ttf, Kodchasan-Medium.ttf, Kodchasan-MediumItalic.ttf, Kodchasan-Regular.ttf, Kodchasan-Semibold.ttf, Kodchasan-SemiboldItalic.ttf, MeowScript-Regular.ttf, Michroma-Regular.ttf, NewRocker-Regular.ttf, PinyonScript-Regular.ttf, PlayfairDisplaySC-Black.ttf, PlayfairDisplaySC-BlackItalic.ttf, PlayfairDisplaySC-Bold.ttf, PlayfairDisplaySC-BoldItalic.ttf, PlayfairDisplaySC-Italic.ttf, PlayfairDisplaySC-Regular.ttf, Plena.otf, PoiretOne-Regular.ttf, PressStart-2P-Regular.ttf, RacingSansOne-Regular.ttf, RalewayDots-Regular.ttf, RubikVinyl-Regular.ttf, SedgwickAveDisplay-Regular.ttf, Warnes-Regular.ttf

</details>

#### more glyphs from HarfBuzz

**`f<U+200D>i`** (no ink): 95 fonts

Albertus MT Std Regular.otf: port `[224] [] []`, HarfBuzz `[224,1] [] []` (example)

<details><summary>Fonts</summary>

Albertus MT Std Regular.otf, Arizonia-Regular.ttf, Audiowide-Regular.ttf, BagelFatOne-Regular.ttf, Barlow-Black.ttf, Barlow-BlackItalic.ttf, Barlow-Bold.ttf, Barlow-BoldItalic.ttf, Barlow-ExtraLight.ttf, Barlow-ExtraLightItalic.ttf, Barlow-Extrabold.ttf, Barlow-ExtraboldItalic.ttf, Barlow-Italic.ttf, Barlow-Light.ttf, Barlow-LightItalic.ttf, Barlow-Medium.ttf, Barlow-MediumItalic.ttf, Barlow-Regular.ttf, Barlow-Semibold.ttf, Barlow-SemiboldItalic.ttf, Barlow-Thin.ttf, Barlow-ThinItalic.ttf, BigShoulders-Black.ttf, BigShoulders-Bold.ttf, BigShoulders-ExtraBold.ttf, BigShoulders-ExtraLight.ttf, BigShoulders-Light.ttf, BigShoulders-Medium.ttf, BigShoulders-Regular.ttf, BigShoulders-SemiBold.ttf, BigShoulders-Thin.ttf, BigShouldersInline-Black.ttf, BigShouldersInline-Bold.ttf, BigShouldersInline-ExtraBold.ttf, BigShouldersInline-ExtraLight.ttf, BigShouldersInline-Light.ttf, BigShouldersInline-Medium.ttf, BigShouldersInline-Regular.ttf, BigShouldersInline-SemiBold.ttf, BigShouldersInline-Thin.ttf, BitcountGridSingle-Black.ttf, BitcountGridSingle-Bold.ttf, BitcountGridSingle-ExtraBold.ttf, BitcountGridSingle-ExtraLight.ttf, BitcountGridSingle-Light.ttf, BitcountGridSingle-Medium.ttf, BitcountGridSingle-Regular.ttf, BitcountGridSingle-SemiBold.ttf, BitcountGridSingle-Thin.ttf, BitcountSingle-Black.ttf, BitcountSingle-Bold.ttf, BitcountSingle-ExtraBold.ttf, BitcountSingle-ExtraLight.ttf, BitcountSingle-Light.ttf, BitcountSingle-Medium.ttf, BitcountSingle-Regular.ttf, BitcountSingle-SemiBold.ttf, BitcountSingle-Thin.ttf, BlackOpsOne-Regular.ttf, Boldonse-Regular.ttf, CalSans-Regular.ttf, DecolmaxRegular-nAZz4.ttf, FasterOne-Regular.ttf, InstrumentSerif-Italic.ttf, InstrumentSerif-Regular.ttf, Kodchasan-Bold.ttf, Kodchasan-BoldItalic.ttf, Kodchasan-ExtraLight.ttf, Kodchasan-ExtraLightItalic.ttf, Kodchasan-Italic.ttf, Kodchasan-Light.ttf, Kodchasan-LightItalic.ttf, Kodchasan-Medium.ttf, Kodchasan-MediumItalic.ttf, Kodchasan-Regular.ttf, Kodchasan-Semibold.ttf, Kodchasan-SemiboldItalic.ttf, MeowScript-Regular.ttf, Michroma-Regular.ttf, NewRocker-Regular.ttf, PinyonScript-Regular.ttf, PlayfairDisplaySC-Black.ttf, PlayfairDisplaySC-BlackItalic.ttf, PlayfairDisplaySC-Bold.ttf, PlayfairDisplaySC-BoldItalic.ttf, PlayfairDisplaySC-Italic.ttf, PlayfairDisplaySC-Regular.ttf, Plena.otf, PoiretOne-Regular.ttf, PressStart-2P-Regular.ttf, RacingSansOne-Regular.ttf, RalewayDots-Regular.ttf, RubikVinyl-Regular.ttf, SedgwickAveDisplay-Regular.ttf, Warnes-Regular.ttf

</details>

**`f<U+00AD>i`** (no ink): 95 fonts

Albertus MT Std Regular.otf: port `[224] [] []`, HarfBuzz `[224,1] [] []` (example)

<details><summary>Fonts</summary>

Albertus MT Std Regular.otf, Arizonia-Regular.ttf, Audiowide-Regular.ttf, BagelFatOne-Regular.ttf, Barlow-Black.ttf, Barlow-BlackItalic.ttf, Barlow-Bold.ttf, Barlow-BoldItalic.ttf, Barlow-ExtraLight.ttf, Barlow-ExtraLightItalic.ttf, Barlow-Extrabold.ttf, Barlow-ExtraboldItalic.ttf, Barlow-Italic.ttf, Barlow-Light.ttf, Barlow-LightItalic.ttf, Barlow-Medium.ttf, Barlow-MediumItalic.ttf, Barlow-Regular.ttf, Barlow-Semibold.ttf, Barlow-SemiboldItalic.ttf, Barlow-Thin.ttf, Barlow-ThinItalic.ttf, BigShoulders-Black.ttf, BigShoulders-Bold.ttf, BigShoulders-ExtraBold.ttf, BigShoulders-ExtraLight.ttf, BigShoulders-Light.ttf, BigShoulders-Medium.ttf, BigShoulders-Regular.ttf, BigShoulders-SemiBold.ttf, BigShoulders-Thin.ttf, BigShouldersInline-Black.ttf, BigShouldersInline-Bold.ttf, BigShouldersInline-ExtraBold.ttf, BigShouldersInline-ExtraLight.ttf, BigShouldersInline-Light.ttf, BigShouldersInline-Medium.ttf, BigShouldersInline-Regular.ttf, BigShouldersInline-SemiBold.ttf, BigShouldersInline-Thin.ttf, BitcountGridSingle-Black.ttf, BitcountGridSingle-Bold.ttf, BitcountGridSingle-ExtraBold.ttf, BitcountGridSingle-ExtraLight.ttf, BitcountGridSingle-Light.ttf, BitcountGridSingle-Medium.ttf, BitcountGridSingle-Regular.ttf, BitcountGridSingle-SemiBold.ttf, BitcountGridSingle-Thin.ttf, BitcountSingle-Black.ttf, BitcountSingle-Bold.ttf, BitcountSingle-ExtraBold.ttf, BitcountSingle-ExtraLight.ttf, BitcountSingle-Light.ttf, BitcountSingle-Medium.ttf, BitcountSingle-Regular.ttf, BitcountSingle-SemiBold.ttf, BitcountSingle-Thin.ttf, BlackOpsOne-Regular.ttf, Boldonse-Regular.ttf, CalSans-Regular.ttf, DecolmaxRegular-nAZz4.ttf, FasterOne-Regular.ttf, InstrumentSerif-Italic.ttf, InstrumentSerif-Regular.ttf, Kodchasan-Bold.ttf, Kodchasan-BoldItalic.ttf, Kodchasan-ExtraLight.ttf, Kodchasan-ExtraLightItalic.ttf, Kodchasan-Italic.ttf, Kodchasan-Light.ttf, Kodchasan-LightItalic.ttf, Kodchasan-Medium.ttf, Kodchasan-MediumItalic.ttf, Kodchasan-Regular.ttf, Kodchasan-Semibold.ttf, Kodchasan-SemiboldItalic.ttf, MeowScript-Regular.ttf, Michroma-Regular.ttf, NewRocker-Regular.ttf, PinyonScript-Regular.ttf, PlayfairDisplaySC-Black.ttf, PlayfairDisplaySC-BlackItalic.ttf, PlayfairDisplaySC-Bold.ttf, PlayfairDisplaySC-BoldItalic.ttf, PlayfairDisplaySC-Italic.ttf, PlayfairDisplaySC-Regular.ttf, Plena.otf, PoiretOne-Regular.ttf, PressStart-2P-Regular.ttf, RacingSansOne-Regular.ttf, RalewayDots-Regular.ttf, RubikVinyl-Regular.ttf, SedgwickAveDisplay-Regular.ttf, Warnes-Regular.ttf

</details>

**`f<U+2060>i`** (no ink): 95 fonts

Albertus MT Std Regular.otf: port `[224] [] []`, HarfBuzz `[224,1] [] []` (example)

<details><summary>Fonts</summary>

Albertus MT Std Regular.otf, Arizonia-Regular.ttf, Audiowide-Regular.ttf, BagelFatOne-Regular.ttf, Barlow-Black.ttf, Barlow-BlackItalic.ttf, Barlow-Bold.ttf, Barlow-BoldItalic.ttf, Barlow-ExtraLight.ttf, Barlow-ExtraLightItalic.ttf, Barlow-Extrabold.ttf, Barlow-ExtraboldItalic.ttf, Barlow-Italic.ttf, Barlow-Light.ttf, Barlow-LightItalic.ttf, Barlow-Medium.ttf, Barlow-MediumItalic.ttf, Barlow-Regular.ttf, Barlow-Semibold.ttf, Barlow-SemiboldItalic.ttf, Barlow-Thin.ttf, Barlow-ThinItalic.ttf, BigShoulders-Black.ttf, BigShoulders-Bold.ttf, BigShoulders-ExtraBold.ttf, BigShoulders-ExtraLight.ttf, BigShoulders-Light.ttf, BigShoulders-Medium.ttf, BigShoulders-Regular.ttf, BigShoulders-SemiBold.ttf, BigShoulders-Thin.ttf, BigShouldersInline-Black.ttf, BigShouldersInline-Bold.ttf, BigShouldersInline-ExtraBold.ttf, BigShouldersInline-ExtraLight.ttf, BigShouldersInline-Light.ttf, BigShouldersInline-Medium.ttf, BigShouldersInline-Regular.ttf, BigShouldersInline-SemiBold.ttf, BigShouldersInline-Thin.ttf, BitcountGridSingle-Black.ttf, BitcountGridSingle-Bold.ttf, BitcountGridSingle-ExtraBold.ttf, BitcountGridSingle-ExtraLight.ttf, BitcountGridSingle-Light.ttf, BitcountGridSingle-Medium.ttf, BitcountGridSingle-Regular.ttf, BitcountGridSingle-SemiBold.ttf, BitcountGridSingle-Thin.ttf, BitcountSingle-Black.ttf, BitcountSingle-Bold.ttf, BitcountSingle-ExtraBold.ttf, BitcountSingle-ExtraLight.ttf, BitcountSingle-Light.ttf, BitcountSingle-Medium.ttf, BitcountSingle-Regular.ttf, BitcountSingle-SemiBold.ttf, BitcountSingle-Thin.ttf, BlackOpsOne-Regular.ttf, Boldonse-Regular.ttf, CalSans-Regular.ttf, DecolmaxRegular-nAZz4.ttf, FasterOne-Regular.ttf, InstrumentSerif-Italic.ttf, InstrumentSerif-Regular.ttf, Kodchasan-Bold.ttf, Kodchasan-BoldItalic.ttf, Kodchasan-ExtraLight.ttf, Kodchasan-ExtraLightItalic.ttf, Kodchasan-Italic.ttf, Kodchasan-Light.ttf, Kodchasan-LightItalic.ttf, Kodchasan-Medium.ttf, Kodchasan-MediumItalic.ttf, Kodchasan-Regular.ttf, Kodchasan-Semibold.ttf, Kodchasan-SemiboldItalic.ttf, MeowScript-Regular.ttf, Michroma-Regular.ttf, NewRocker-Regular.ttf, PinyonScript-Regular.ttf, PlayfairDisplaySC-Black.ttf, PlayfairDisplaySC-BlackItalic.ttf, PlayfairDisplaySC-Bold.ttf, PlayfairDisplaySC-BoldItalic.ttf, PlayfairDisplaySC-Italic.ttf, PlayfairDisplaySC-Regular.ttf, Plena.otf, PoiretOne-Regular.ttf, PressStart-2P-Regular.ttf, RacingSansOne-Regular.ttf, RalewayDots-Regular.ttf, RubikVinyl-Regular.ttf, SedgwickAveDisplay-Regular.ttf, Warnes-Regular.ttf

</details>

**`f<U+200E>i`** (no ink): 95 fonts

Albertus MT Std Regular.otf: port `[224] [] []`, HarfBuzz `[224,1] [] []` (example)

<details><summary>Fonts</summary>

Albertus MT Std Regular.otf, Arizonia-Regular.ttf, Audiowide-Regular.ttf, BagelFatOne-Regular.ttf, Barlow-Black.ttf, Barlow-BlackItalic.ttf, Barlow-Bold.ttf, Barlow-BoldItalic.ttf, Barlow-ExtraLight.ttf, Barlow-ExtraLightItalic.ttf, Barlow-Extrabold.ttf, Barlow-ExtraboldItalic.ttf, Barlow-Italic.ttf, Barlow-Light.ttf, Barlow-LightItalic.ttf, Barlow-Medium.ttf, Barlow-MediumItalic.ttf, Barlow-Regular.ttf, Barlow-Semibold.ttf, Barlow-SemiboldItalic.ttf, Barlow-Thin.ttf, Barlow-ThinItalic.ttf, BigShoulders-Black.ttf, BigShoulders-Bold.ttf, BigShoulders-ExtraBold.ttf, BigShoulders-ExtraLight.ttf, BigShoulders-Light.ttf, BigShoulders-Medium.ttf, BigShoulders-Regular.ttf, BigShoulders-SemiBold.ttf, BigShoulders-Thin.ttf, BigShouldersInline-Black.ttf, BigShouldersInline-Bold.ttf, BigShouldersInline-ExtraBold.ttf, BigShouldersInline-ExtraLight.ttf, BigShouldersInline-Light.ttf, BigShouldersInline-Medium.ttf, BigShouldersInline-Regular.ttf, BigShouldersInline-SemiBold.ttf, BigShouldersInline-Thin.ttf, BitcountGridSingle-Black.ttf, BitcountGridSingle-Bold.ttf, BitcountGridSingle-ExtraBold.ttf, BitcountGridSingle-ExtraLight.ttf, BitcountGridSingle-Light.ttf, BitcountGridSingle-Medium.ttf, BitcountGridSingle-Regular.ttf, BitcountGridSingle-SemiBold.ttf, BitcountGridSingle-Thin.ttf, BitcountSingle-Black.ttf, BitcountSingle-Bold.ttf, BitcountSingle-ExtraBold.ttf, BitcountSingle-ExtraLight.ttf, BitcountSingle-Light.ttf, BitcountSingle-Medium.ttf, BitcountSingle-Regular.ttf, BitcountSingle-SemiBold.ttf, BitcountSingle-Thin.ttf, BlackOpsOne-Regular.ttf, Boldonse-Regular.ttf, CalSans-Regular.ttf, DecolmaxRegular-nAZz4.ttf, FasterOne-Regular.ttf, InstrumentSerif-Italic.ttf, InstrumentSerif-Regular.ttf, Kodchasan-Bold.ttf, Kodchasan-BoldItalic.ttf, Kodchasan-ExtraLight.ttf, Kodchasan-ExtraLightItalic.ttf, Kodchasan-Italic.ttf, Kodchasan-Light.ttf, Kodchasan-LightItalic.ttf, Kodchasan-Medium.ttf, Kodchasan-MediumItalic.ttf, Kodchasan-Regular.ttf, Kodchasan-Semibold.ttf, Kodchasan-SemiboldItalic.ttf, MeowScript-Regular.ttf, Michroma-Regular.ttf, NewRocker-Regular.ttf, PinyonScript-Regular.ttf, PlayfairDisplaySC-Black.ttf, PlayfairDisplaySC-BlackItalic.ttf, PlayfairDisplaySC-Bold.ttf, PlayfairDisplaySC-BoldItalic.ttf, PlayfairDisplaySC-Italic.ttf, PlayfairDisplaySC-Regular.ttf, Plena.otf, PoiretOne-Regular.ttf, PressStart-2P-Regular.ttf, RacingSansOne-Regular.ttf, RalewayDots-Regular.ttf, RubikVinyl-Regular.ttf, SedgwickAveDisplay-Regular.ttf, Warnes-Regular.ttf

</details>

**`f<U+034F>i`** (no ink): 10 fonts

- Linefont-Black.ttf: port `[13] [0] [19]`, HarfBuzz `[13] [1] [343,2]`
- Linefont-Bold.ttf: port `[13] [0] [19]`, HarfBuzz `[13] [1] [343,2]`
- Linefont-ExtraBlack.ttf: port `[13] [0] [19]`, HarfBuzz `[13] [1] [343,2]`
- Linefont-ExtraBold.ttf: port `[13] [0] [19]`, HarfBuzz `[13] [1] [343,2]`
- Linefont-ExtraLight.ttf: port `[13] [0] [19]`, HarfBuzz `[13] [1] [343,2]`
- Linefont-Light.ttf: port `[13] [0] [19]`, HarfBuzz `[13] [1] [343,2]`
- Linefont-Medium.ttf: port `[13] [0] [19]`, HarfBuzz `[13] [1] [343,2]`
- Linefont-Regular.ttf: port `[13] [0] [19]`, HarfBuzz `[13] [1] [343,2]`
- Linefont-SemiBold.ttf: port `[13] [0] [19]`, HarfBuzz `[13] [1] [343,2]`
- Linefont-Thin.ttf: port `[13] [0] [19]`, HarfBuzz `[13] [1] [343,2]`

**`🏳<U+FE0F><U+200D>🌈`** (emoji): 1 font

- NotoEmoji-Regular.ttf: port `[1875] [] [] []`, HarfBuzz `[1875,3] [] [] []`

**`1<U+FE0F><U+20E3>`** (keycaps): 1 font

- NotoEmoji-Regular.ttf: port `[1550] [] []`, HarfBuzz `[1550,3] [] []`

**`#<U+FE0F><U+20E3>`** (keycaps): 1 font

- NotoEmoji-Regular.ttf: port `[1548] [] []`, HarfBuzz `[1548,3] [] []`

#### other glyphs

**`f<U+034F>i`** (no ink): 1 font

- CalSans-Regular.ttf: port `[254] [0] [267]`, HarfBuzz `[254,267,475] [] []`

**`бгдпт`** (language, language sh): 1 font

- PoiretOne-Regular.ttf: port `[522] [524] [527] [542] [545]`, HarfBuzz `[643] [524] [527] [542] [545]`

### Agreement per font

Strings that agree, per category; bold where some disagree (agree/shaped). "Chains glyphs" marks the fonts the exporter gives no substitutions at all (`chainsGlyphs`, GPOS cursive attachment); the port is compared on them anyway.

| Font | ligatures | contextual | small caps | kerning | combining marks | scripts | language | emoji | keycaps | no ink | right to left | missing |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| AKONY.ttf | 16 | 12 |  | 4 | **2/6** | 4 | 8 |  |  | **3/16** | 6 | 9 |
| AROW.otf | 16 | 12 |  | 4 | **2/6** |  | 8 |  |  | **4/16** | 6 | 9 |
| Albertus MT Std Regular.otf | 16 | 12 |  | 4 | **2/6** | 1 | 8 |  |  | **4/16** | 6 | 9 |
| Aldrich-Regular.ttf | 16 | 12 |  | 4 | **2/6** | 1 | 8 |  |  | **4/16** | 6 | 9 |
| Arizonia-Regular.ttf | 16 | 12 |  | 4 | **2/6** | 4 | 8 |  |  | **4/16** | 6 | 9 |
| Aronder.ttf | 16 | 12 |  | 4 | **2/6** | 1 | 8 |  |  | **4/16** | 6 | 9 |
| Audiowide-Regular.ttf | 16 | 12 |  | 4 | **2/6** | 3 | 8 |  |  | **4/16** | 6 | 9 |
| Azonix.otf | 16 | 12 |  | 4 | **2/6** |  | 8 |  |  | **4/16** | 6 | 9 |
| BBH-Bartle-Regular.ttf | 16 | 12 |  | 4 | 6 |  | 8 |  |  | **5/16** | 6 | 9 |
| BONG GIO.ttf | 16 | 12 |  | 4 | **4/6** | 1 | 8 |  |  | **4/16** | 6 | 9 |
| BagelFatOne-Regular.ttf | 16 | 12 |  | 4 | **2/6** | 2 | 8 |  |  | **4/16** | 6 | 9 |
| Barlow-Black.ttf | 16 | 12 | 2 | 4 | **2/6** | 4 | 8 |  |  | **4/16** | 6 | 9 |
| Barlow-BlackItalic.ttf | 16 | 12 | 2 | 4 | **2/6** | 4 | 8 |  |  | **4/16** | 6 | 9 |
| Barlow-Bold.ttf | 16 | 12 | 2 | 4 | **2/6** | 4 | 8 |  |  | **4/16** | 6 | 9 |
| Barlow-BoldItalic.ttf | 16 | 12 | 2 | 4 | **2/6** | 4 | 8 |  |  | **4/16** | 6 | 9 |
| Barlow-ExtraLight.ttf | 16 | 12 | 2 | 4 | **2/6** | 4 | 8 |  |  | **4/16** | 6 | 9 |
| Barlow-ExtraLightItalic.ttf | 16 | 12 | 2 | 4 | **2/6** | 4 | 8 |  |  | **4/16** | 6 | 9 |
| Barlow-Extrabold.ttf | 16 | 12 | 2 | 4 | **2/6** | 4 | 8 |  |  | **4/16** | 6 | 9 |
| Barlow-ExtraboldItalic.ttf | 16 | 12 | 2 | 4 | **2/6** | 4 | 8 |  |  | **4/16** | 6 | 9 |
| Barlow-Italic.ttf | 16 | 12 | 2 | 4 | **2/6** | 4 | 8 |  |  | **4/16** | 6 | 9 |
| Barlow-Light.ttf | 16 | 12 | 2 | 4 | **2/6** | 4 | 8 |  |  | **4/16** | 6 | 9 |
| Barlow-LightItalic.ttf | 16 | 12 | 2 | 4 | **2/6** | 4 | 8 |  |  | **4/16** | 6 | 9 |
| Barlow-Medium.ttf | 16 | 12 | 2 | 4 | **2/6** | 4 | 8 |  |  | **4/16** | 6 | 9 |
| Barlow-MediumItalic.ttf | 16 | 12 | 2 | 4 | **2/6** | 4 | 8 |  |  | **4/16** | 6 | 9 |
| Barlow-Regular.ttf | 16 | 12 | 2 | 4 | **2/6** | 4 | 8 |  |  | **4/16** | 6 | 9 |
| Barlow-Semibold.ttf | 16 | 12 | 2 | 4 | **2/6** | 4 | 8 |  |  | **4/16** | 6 | 9 |
| Barlow-SemiboldItalic.ttf | 16 | 12 | 2 | 4 | **2/6** | 4 | 8 |  |  | **4/16** | 6 | 9 |
| Barlow-Thin.ttf | 16 | 12 | 2 | 4 | **2/6** | 4 | 8 |  |  | **4/16** | 6 | 9 |
| Barlow-ThinItalic.ttf | 16 | 12 | 2 | 4 | **2/6** | 4 | 8 |  |  | **4/16** | 6 | 9 |
| BigShoulders-Black.ttf | 16 | 12 | 2 | 4 | **2/6** | 4 | 8 |  |  | **5/16** | 6 | 9 |
| BigShoulders-Bold.ttf | 16 | 12 | 2 | 4 | **2/6** | 4 | 8 |  |  | **5/16** | 6 | 9 |
| BigShoulders-ExtraBold.ttf | 16 | 12 | 2 | 4 | **2/6** | 4 | 8 |  |  | **5/16** | 6 | 9 |
| BigShoulders-ExtraLight.ttf | 16 | 12 | 2 | 4 | **2/6** | 4 | 8 |  |  | **5/16** | 6 | 9 |
| BigShoulders-Light.ttf | 16 | 12 | 2 | 4 | **2/6** | 4 | 8 |  |  | **5/16** | 6 | 9 |
| BigShoulders-Medium.ttf | 16 | 12 | 2 | 4 | **2/6** | 4 | 8 |  |  | **5/16** | 6 | 9 |
| BigShoulders-Regular.ttf | 16 | 12 | 2 | 4 | **2/6** | 4 | 8 |  |  | **5/16** | 6 | 9 |
| BigShoulders-SemiBold.ttf | 16 | 12 | 2 | 4 | **2/6** | 4 | 8 |  |  | **5/16** | 6 | 9 |
| BigShoulders-Thin.ttf | 16 | 12 | 2 | 4 | **2/6** | 4 | 8 |  |  | **5/16** | 6 | 9 |
| BigShouldersInline-Black.ttf | 16 | 12 | 2 | 4 | **2/6** | 4 | 8 |  |  | **5/16** | 6 | 9 |
| BigShouldersInline-Bold.ttf | 16 | 12 | 2 | 4 | **2/6** | 4 | 8 |  |  | **5/16** | 6 | 9 |
| BigShouldersInline-ExtraBold.ttf | 16 | 12 | 2 | 4 | **2/6** | 4 | 8 |  |  | **5/16** | 6 | 9 |
| BigShouldersInline-ExtraLight.ttf | 16 | 12 | 2 | 4 | **2/6** | 4 | 8 |  |  | **5/16** | 6 | 9 |
| BigShouldersInline-Light.ttf | 16 | 12 | 2 | 4 | **2/6** | 4 | 8 |  |  | **5/16** | 6 | 9 |
| BigShouldersInline-Medium.ttf | 16 | 12 | 2 | 4 | **2/6** | 4 | 8 |  |  | **5/16** | 6 | 9 |
| BigShouldersInline-Regular.ttf | 16 | 12 | 2 | 4 | **2/6** | 4 | 8 |  |  | **5/16** | 6 | 9 |
| BigShouldersInline-SemiBold.ttf | 16 | 12 | 2 | 4 | **2/6** | 4 | 8 |  |  | **5/16** | 6 | 9 |
| BigShouldersInline-Thin.ttf | 16 | 12 | 2 | 4 | **2/6** | 4 | 8 |  |  | **5/16** | 6 | 9 |
| Bionicle.ttf | 16 | 12 |  | 4 | 6 |  | 8 |  |  | **4/16** | 6 | 9 |
| BitcountGridSingle-Black.ttf | 16 | 12 | 2 | 4 | **2/6** | 3 | 8 |  |  | **4/16** | 6 | 9 |
| BitcountGridSingle-Bold.ttf | 16 | 12 | 2 | 4 | **2/6** | 3 | 8 |  |  | **4/16** | 6 | 9 |
| BitcountGridSingle-ExtraBold.ttf | 16 | 12 | 2 | 4 | **2/6** | 3 | 8 |  |  | **4/16** | 6 | 9 |
| BitcountGridSingle-ExtraLight.ttf | 16 | 12 | 2 | 4 | **2/6** | 3 | 8 |  |  | **4/16** | 6 | 9 |
| BitcountGridSingle-Light.ttf | 16 | 12 | 2 | 4 | **2/6** | 3 | 8 |  |  | **4/16** | 6 | 9 |
| BitcountGridSingle-Medium.ttf | 16 | 12 | 2 | 4 | **2/6** | 3 | 8 |  |  | **4/16** | 6 | 9 |
| BitcountGridSingle-Regular.ttf | 16 | 12 | 2 | 4 | **2/6** | 3 | 8 |  |  | **4/16** | 6 | 9 |
| BitcountGridSingle-SemiBold.ttf | 16 | 12 | 2 | 4 | **2/6** | 3 | 8 |  |  | **4/16** | 6 | 9 |
| BitcountGridSingle-Thin.ttf | 16 | 12 | 2 | 4 | **2/6** | 3 | 8 |  |  | **4/16** | 6 | 9 |
| BitcountSingle-Black.ttf | 16 | 12 | 2 | 4 | **2/6** | 3 | 8 |  |  | **4/16** | 6 | 9 |
| BitcountSingle-Bold.ttf | 16 | 12 | 2 | 4 | **2/6** | 3 | 8 |  |  | **4/16** | 6 | 9 |
| BitcountSingle-ExtraBold.ttf | 16 | 12 | 2 | 4 | **2/6** | 3 | 8 |  |  | **4/16** | 6 | 9 |
| BitcountSingle-ExtraLight.ttf | 16 | 12 | 2 | 4 | **2/6** | 3 | 8 |  |  | **4/16** | 6 | 9 |
| BitcountSingle-Light.ttf | 16 | 12 | 2 | 4 | **2/6** | 3 | 8 |  |  | **4/16** | 6 | 9 |
| BitcountSingle-Medium.ttf | 16 | 12 | 2 | 4 | **2/6** | 3 | 8 |  |  | **4/16** | 6 | 9 |
| BitcountSingle-Regular.ttf | 16 | 12 | 2 | 4 | **2/6** | 3 | 8 |  |  | **4/16** | 6 | 9 |
| BitcountSingle-SemiBold.ttf | 16 | 12 | 2 | 4 | **2/6** | 3 | 8 |  |  | **4/16** | 6 | 9 |
| BitcountSingle-Thin.ttf | 16 | 12 | 2 | 4 | **2/6** | 3 | 8 |  |  | **4/16** | 6 | 9 |
| BlackOpsOne-Regular.ttf | 16 | 12 |  | 4 | **2/6** | 4 | 8 |  |  | **5/16** | 6 | 9 |
| Boldness Outline.otf | 16 | 12 |  | 4 | **2/6** | 1 | 8 |  |  | **3/16** | 6 | 9 |
| Boldonse-Regular.ttf | 16 | 12 |  | 4 | **2/6** | 3 | 8 |  |  | **4/16** | 6 | 9 |
| Broadway BT.ttf | 16 | 12 |  | 4 | **2/6** | 2 | 8 |  |  | **4/16** | 6 | 9 |
| Broke.otf | 16 | 12 |  | 4 | **2/6** |  | 8 |  |  | **4/16** | 6 | 9 |
| BungeeHairline-Regular.ttf | 16 | 12 |  | 4 | **2/6** | 4 | 8 |  |  | **4/16** | 6 | 9 |
| BungeeInline-Regular.ttf | 16 | 12 |  | 4 | **2/6** | 4 | 8 |  |  | **4/16** | 6 | 9 |
| BungeeOutline-Regular.ttf | 16 | 12 |  | 4 | **2/6** | 4 | 8 |  |  | **4/16** | 6 | 9 |
| BungeeShade-Regular.ttf | 16 | 12 |  | 4 | **2/6** | 4 | 8 |  |  | **4/16** | 6 | 9 |
| COSMO.otf | 16 | 12 |  | 4 | 6 |  | 8 |  |  | **4/16** | 6 | 9 |
| CalSans-Regular.ttf | **9/16** | 12 |  | 4 | **2/6** | 4 | **6/8** |  |  | **5/16** | **4/6** | **6/9** |
| Clickuper.ttf | 16 | 12 |  | 4 | **2/6** | 4 | 8 |  |  | **4/16** | 6 | 9 |
| Codystar-Light.ttf | 16 | 12 |  | 4 | **2/6** | 1 | 8 |  |  | **4/16** | 6 | 9 |
| Codystar-Regular.ttf | 16 | 12 |  | 4 | **2/6** | 1 | 8 |  |  | **4/16** | 6 | 9 |
| Creepster-Regular.ttf | 16 | 12 |  | 4 | **2/6** | 1 | 8 |  |  | **4/16** | 6 | 9 |
| DASH-Early.ttf | 16 | 12 |  | 4 | **2/6** |  | 8 |  |  | **4/16** | 6 | 9 |
| DecolmaxRegular-nAZz4.ttf | 16 | 12 |  | 4 | 6 |  | 8 |  |  | **4/16** | 6 | 9 |
| Draco.otf | 16 | 12 |  | 4 | **2/6** |  | 8 |  |  | **4/16** | 6 | 9 |
| Droid.otf | 16 | 12 |  | 4 | **2/6** |  | 8 |  |  | **4/16** | 6 | 9 |
| Dune_Rise.otf | 16 | 12 |  | 4 | 6 |  | 8 |  |  | **3/16** | 6 | 9 |
| EP-Boxi-Bi.otf | 16 | 12 |  | 4 | **2/6** |  | 8 |  |  | **4/16** | 6 | 9 |
| Elianto.ttf | 16 | 12 |  | 4 | **2/6** |  | 8 |  |  | **3/16** | 6 | 9 |
| Elite Hacker (Corroded).ttf | 16 | 12 |  | 4 | **2/6** |  | 8 |  |  | **4/16** | 6 | 9 |
| En Garde.ttf | 16 | 12 |  | 4 | **3/6** |  | 8 |  |  | **3/16** | 6 | 9 |
| FasterOne-Regular.ttf | 16 | 12 |  | 4 | **2/6** | 3 | 8 |  |  | **4/16** | 6 | 9 |
| GENAU.otf | 16 | 12 |  | 4 | 6 |  | 8 |  |  | **3/16** | 6 | 9 |
| Gabana.ttf | 16 | 12 |  | 4 | 6 |  | 8 |  |  | **3/16** | 6 | 9 |
| GajrajOne-Regular.ttf | 16 | 12 |  | 4 | **2/6** | **3/4** | 8 |  |  | **4/16** | 6 | 9 |
| Halfomania.ttf | 16 | 12 |  | 4 | 6 |  | 8 |  |  | **4/16** | 6 | 9 |
| InstrumentSerif-Italic.ttf | 16 | 12 |  | 4 | **2/6** | 3 | **7/8** |  |  | **4/16** | 6 | 9 |
| InstrumentSerif-Regular.ttf | 16 | 12 |  | 4 | **2/6** | 3 | **7/8** |  |  | **4/16** | 6 | 9 |
| JUD.otf | 16 | 12 |  | 4 | **2/6** |  | 8 |  |  | **4/16** | 6 | 9 |
| Jersey-10-Charted-Regular.ttf | 16 | 12 |  | 4 | **2/6** | 3 | **7/8** |  |  | **4/16** | 6 | 9 |
| Kemlyn.ttf | 16 | 12 |  | 4 | **2/6** | 1 | 8 |  |  | **4/16** | 6 | 9 |
| Kodchasan-Bold.ttf | 16 | 12 |  | 4 | **2/6** | 5 | 8 |  |  | **4/16** | 6 | 9 |
| Kodchasan-BoldItalic.ttf | 16 | 12 |  | 4 | **2/6** | 5 | 8 |  |  | **4/16** | 6 | 9 |
| Kodchasan-ExtraLight.ttf | 16 | 12 |  | 4 | **2/6** | 5 | 8 |  |  | **4/16** | 6 | 9 |
| Kodchasan-ExtraLightItalic.ttf | 16 | 12 |  | 4 | **2/6** | 5 | 8 |  |  | **4/16** | 6 | 9 |
| Kodchasan-Italic.ttf | 16 | 12 |  | 4 | **2/6** | 5 | 8 |  |  | **4/16** | 6 | 9 |
| Kodchasan-Light.ttf | 16 | 12 |  | 4 | **2/6** | 5 | 8 |  |  | **4/16** | 6 | 9 |
| Kodchasan-LightItalic.ttf | 16 | 12 |  | 4 | **2/6** | 5 | 8 |  |  | **4/16** | 6 | 9 |
| Kodchasan-Medium.ttf | 16 | 12 |  | 4 | **2/6** | 5 | 8 |  |  | **4/16** | 6 | 9 |
| Kodchasan-MediumItalic.ttf | 16 | 12 |  | 4 | **2/6** | 5 | 8 |  |  | **4/16** | 6 | 9 |
| Kodchasan-Regular.ttf | 16 | 12 |  | 4 | **2/6** | 5 | 8 |  |  | **4/16** | 6 | 9 |
| Kodchasan-Semibold.ttf | 16 | 12 |  | 4 | **2/6** | 5 | 8 |  |  | **4/16** | 6 | 9 |
| Kodchasan-SemiboldItalic.ttf | 16 | 12 |  | 4 | **2/6** | 5 | 8 |  |  | **4/16** | 6 | 9 |
| Kosmos.otf | 16 | 12 |  | 4 | **2/6** | 1 | 8 |  |  | **4/16** | 6 | 9 |
| LLDEtechnoGlitchGX.ttf | 16 | 12 |  | 4 | 6 |  | 8 |  |  | **3/16** | 6 | 9 |
| LLDEtechnoTwistGX.ttf | 16 | 12 |  | 4 | 6 |  | 8 |  |  | **3/16** | 6 | 9 |
| LabyrinthNF.ttf | 16 | 12 |  | 4 | **2/6** | 1 | 8 |  |  | **3/16** | 6 | 9 |
| Lacquer-Regular.ttf | 16 | 12 |  | 4 | **2/6** | 1 | **7/8** |  |  | **4/16** | 6 | 9 |
| Lexa.otf | 16 | 12 |  | 4 | **2/6** |  | 8 |  |  | **3/16** | 6 | 9 |
| LibreBarcode-128-Text-Regular.ttf | 16 | 12 |  | 4 | **5/6** |  | 8 |  |  | **4/16** | **2/6** | 9 |
| Linefont-Black.ttf (chains glyphs) | 16 | 12 |  | 4 | **2/6** | 3 | 8 |  |  | **12/16** | **4/6** | 9 |
| Linefont-Bold.ttf (chains glyphs) | 16 | 12 |  | 4 | **2/6** | 3 | 8 |  |  | **12/16** | **4/6** | 9 |
| Linefont-ExtraBlack.ttf (chains glyphs) | 16 | 12 |  | 4 | **2/6** | 3 | 8 |  |  | **12/16** | **4/6** | 9 |
| Linefont-ExtraBold.ttf (chains glyphs) | 16 | 12 |  | 4 | **2/6** | 3 | 8 |  |  | **12/16** | **4/6** | 9 |
| Linefont-ExtraLight.ttf (chains glyphs) | 16 | 12 |  | 4 | **2/6** | 3 | 8 |  |  | **12/16** | **4/6** | 9 |
| Linefont-Light.ttf (chains glyphs) | 16 | 12 |  | 4 | **2/6** | 3 | 8 |  |  | **12/16** | **4/6** | 9 |
| Linefont-Medium.ttf (chains glyphs) | 16 | 12 |  | 4 | **2/6** | 3 | 8 |  |  | **12/16** | **4/6** | 9 |
| Linefont-Regular.ttf (chains glyphs) | 16 | 12 |  | 4 | **2/6** | 3 | 8 |  |  | **12/16** | **4/6** | 9 |
| Linefont-SemiBold.ttf (chains glyphs) | 16 | 12 |  | 4 | **2/6** | 3 | 8 |  |  | **12/16** | **4/6** | 9 |
| Linefont-Thin.ttf (chains glyphs) | 16 | 12 |  | 4 | **2/6** | 3 | 8 |  |  | **12/16** | **4/6** | 9 |
| M290.ttf | 16 | 12 |  | 4 | 6 |  | 8 |  |  | **4/16** | 6 | 9 |
| MajorMonoDisplay-Regular.ttf | 16 | 12 |  | 4 | **2/6** | 4 | 8 |  |  | **4/16** | 6 | 9 |
| MeowScript-Regular.ttf | 16 | 12 |  | 4 | **2/6** | 4 | 8 |  |  | **4/16** | 6 | 9 |
| MetroRetroNF.ttf | 16 | 12 |  | 4 | **2/6** | 1 | 8 |  |  | **4/16** | 6 | 9 |
| Michroma-Regular.ttf | 16 | 12 |  | 4 | **2/6** | 3 | **7/8** |  |  | **4/16** | 6 | 9 |
| Mistral Regular.ttf | 16 | 12 |  | 4 | **2/6** | 1 | 8 |  |  | **4/16** | 6 | 9 |
| Modernia.otf | 16 | 12 |  | 4 | **2/6** | 1 | **7/8** |  |  | **3/16** | 6 | 9 |
| Monobloco.otf | 16 | 12 |  | 4 | **2/6** |  | 8 |  |  | **4/16** | 6 | 9 |
| Monofett-Regular.ttf | 16 | 12 |  | 4 | **2/6** | 3 | 8 |  |  | **4/16** | 6 | 9 |
| Monoton-Regular.ttf | 16 | 12 |  | 4 | **2/6** | 3 | 8 |  |  | **4/16** | 6 | 9 |
| Morena.otf | 16 | 12 |  | 4 | **2/6** |  | 8 |  |  | **4/16** | 6 | 9 |
| NIKEA.otf | 16 | 12 |  | 4 | **2/6** |  | 8 |  |  | **4/16** | 6 | 9 |
| NewRocker-Regular.ttf | 16 | 12 |  | 4 | **2/6** | 3 | 8 |  |  | **4/16** | 6 | 9 |
| Newyorkcity.ttf | 16 | 12 |  | 4 | 6 |  | 8 |  |  | **4/16** | 6 | 9 |
| NightAtTheOperaNF.ttf | 16 | 12 |  | 4 | **2/6** | 1 | 8 |  |  | **4/16** | 6 | 9 |
| NotoEmoji-Regular.ttf | 16 | 12 |  | 4 | 6 |  | 8 | **10/15** | **4/6** | **3/16** | 6 | 9 |
| Orbitron-Black.ttf | 16 | 12 | 2 | 4 | **2/6** | 1 | **7/8** |  |  | **4/16** | 6 | 9 |
| Orbitron-Bold.ttf | 16 | 12 | 2 | 4 | **2/6** | 1 | **7/8** |  |  | **4/16** | 6 | 9 |
| Orbitron-ExtraBold.ttf | 16 | 12 | 2 | 4 | **2/6** | 1 | **7/8** |  |  | **4/16** | 6 | 9 |
| Orbitron-Medium.ttf | 16 | 12 | 2 | 4 | **2/6** | 1 | **7/8** |  |  | **4/16** | 6 | 9 |
| Orbitron-Regular.ttf | 16 | 12 | 2 | 4 | **2/6** | 1 | **7/8** |  |  | **4/16** | 6 | 9 |
| Orbitron-SemiBold.ttf | 16 | 12 | 2 | 4 | **2/6** | 1 | **7/8** |  |  | **4/16** | 6 | 9 |
| OverglowFont-Demo.otf | 16 | 12 |  | 4 | **2/6** |  | 8 |  |  | **4/16** | 6 | 9 |
| PAPYRUS.ttf | 16 | 12 |  | 4 | **2/6** | 1 | 8 |  |  | **4/16** | 6 | 9 |
| ParkLaneNF.ttf | 16 | 12 |  | 4 | **2/6** | 1 | 8 |  |  | **3/16** | 6 | 9 |
| PermanentMarker-Regular.ttf | 16 | 12 |  | 4 | **2/6** | 1 | 8 |  |  | **4/16** | 6 | 9 |
| PinyonScript-Regular.ttf | 16 | 12 |  | 4 | **2/6** | 4 | 8 |  |  | **5/16** | 6 | 9 |
| Piraka Theory GF.ttf | 16 | 12 |  | 4 | 6 |  | 8 |  |  | **3/16** | 6 | 9 |
| Piraka.ttf | 16 | 12 |  | 4 | **5/6** |  | 8 |  |  | **4/16** | 6 | 9 |
| Plaster-Regular.ttf | 16 | 12 |  | 4 | **2/6** | 3 | 8 |  |  | **4/16** | 6 | 9 |
| PlayfairDisplaySC-Black.ttf | 16 | 12 | 2 | 4 | **2/6** | 5 | 8 |  |  | **5/16** | 6 | 9 |
| PlayfairDisplaySC-BlackItalic.ttf | 16 | 12 | 2 | 4 | **2/6** | 5 | 8 |  |  | **5/16** | 6 | 9 |
| PlayfairDisplaySC-Bold.ttf | 16 | 12 | 2 | 4 | **2/6** | 5 | 8 |  |  | **5/16** | 6 | 9 |
| PlayfairDisplaySC-BoldItalic.ttf | 16 | 12 | 2 | 4 | **2/6** | 5 | 8 |  |  | **5/16** | 6 | 9 |
| PlayfairDisplaySC-Italic.ttf | 16 | 12 | 2 | 4 | **2/6** | 5 | 8 |  |  | **5/16** | 6 | 9 |
| PlayfairDisplaySC-Regular.ttf | 16 | 12 | 2 | 4 | **2/6** | 5 | 8 |  |  | **5/16** | 6 | 9 |
| Plena.otf | 16 | 12 |  | 4 | **2/6** | 3 | 8 |  |  | **3/16** | 6 | 9 |
| PoiretOne-Regular.ttf | 16 | 12 |  | 4 | **2/6** | 5 | **7/8** |  |  | **4/16** | 6 | 9 |
| PressStart-2P-Regular.ttf | 16 | 12 |  | 4 | **2/6** | 5 | 8 |  |  | **4/16** | 6 | 9 |
| Project Space.ttf | 16 | 12 |  | 4 | 6 | 1 | 8 |  |  | **3/16** | 6 | 9 |
| Quantum.otf | 16 | 12 |  | 4 | **2/6** |  | 8 |  |  | **4/16** | 6 | 9 |
| RacingSansOne-Regular.ttf | 16 | 12 |  | 4 | **2/6** | 3 | 8 |  |  | **4/16** | 6 | 9 |
| Rahkshi Font.ttf | 16 | 12 |  | 4 | **2/6** | 1 | 8 |  |  | **4/16** | 6 | 9 |
| RalewayDots-Regular.ttf | 16 | 12 | 2 | 4 | **2/6** | 3 | 8 |  |  | **4/16** | 6 | 9 |
| Righteous-Regular.ttf | 16 | 12 |  | 4 | **2/6** | 3 | 8 |  |  | **4/16** | 6 | 9 |
| RubikVinyl-Regular.ttf | 16 | 12 |  | 4 | **2/6** | 5 | **7/8** |  |  | **4/16** | 6 | 9 |
| Ryomen.ttf | 16 | 12 |  | 4 | 6 |  | 8 |  |  | **3/16** | 6 | 9 |
| SHADOW60.otf | 16 | 12 |  | 4 | 6 |  | 8 |  |  | **3/16** | 6 | 9 |
| SantaClausRegular-2OlLW.ttf | 16 | 12 |  | 4 | 6 |  | 8 |  |  | **3/16** | 6 | 9 |
| SantaClausStandardRegular-vm5aZ.ttf | 16 | 12 |  | 4 | 6 |  | 8 |  |  | **3/16** | 6 | 9 |
| Sapphiresativa-0vJ9.ttf | 16 | 12 |  | 4 | **2/6** | 1 | 8 |  |  | **3/16** | 6 | 9 |
| Sarina-Regular.ttf | 16 | 12 |  | 4 | **2/6** | 3 | 8 |  |  | **4/16** | 6 | 9 |
| SedgwickAveDisplay-Regular.ttf | 16 | 12 |  | 4 | **2/6** | 4 | 8 |  |  | **4/16** | 6 | 9 |
| Shape.otf | 16 | 12 |  | 4 | **3/6** |  | 8 |  |  | **4/16** | 6 | 9 |
| Showtime-R9Ke.ttf | 16 | 12 |  | 4 | 6 |  | 8 |  |  | **4/16** | 6 | 9 |
| Sixtyfour-Regular.ttf | 16 | 12 |  | 4 | **2/6** | 1 | 8 |  |  | **4/16** | 6 | 9 |
| Skyscraper-Y5Ao.ttf | 16 | 12 |  | 4 | 6 | 1 | 8 |  |  | **3/16** | 6 | 9 |
| Space.otf | 16 | 12 |  | 4 | 6 |  | 8 |  |  | **3/16** | 6 | 9 |
| SquareGlyphs-Regular.ttf | 16 | 12 |  | 4 | 6 |  | 8 |  |  | **4/16** | 6 | 9 |
| SulphurPoint-Bold.ttf | 16 | 12 |  | 4 | **2/6** | 2 | 8 |  |  | **4/16** | 6 | 9 |
| SulphurPoint-Light.ttf | 16 | 12 |  | 4 | **2/6** | 2 | 8 |  |  | **4/16** | 6 | 9 |
| SulphurPoint-Regular.ttf | 16 | 12 |  | 4 | **2/6** | 2 | 8 |  |  | **4/16** | 6 | 9 |
| Super16Bit-Bold.ttf | 16 | 12 |  | 4 | **2/6** | 1 | 8 |  |  | **3/16** | 6 | 9 |
| Super16Bit-BoldOblique.ttf | 16 | 12 |  | 4 | **2/6** | 1 | 8 |  |  | **3/16** | 6 | 9 |
| Ticketing.otf | 16 | 12 |  | 4 | **2/6** | 1 | 8 |  |  | **4/16** | 6 | 9 |
| TrickShot.ttf | 16 | 12 |  | 4 | 6 |  | 8 |  |  | **3/16** | 6 | 9 |
| VlaShu.ttf | 16 | 12 |  | 4 | **2/6** | 1 | 8 |  |  | **4/16** | 6 | 9 |
| Voya Nui.ttf | 16 | 12 |  | 4 | 6 |  | 8 |  |  | **3/16** | 6 | 9 |
| WAVY.otf | 16 | 12 |  | 4 | **2/6** |  | 8 |  |  | **4/16** | 6 | 9 |
| Warnes-Regular.ttf | 16 | 12 |  | 4 | **2/6** | 3 | 8 |  |  | **4/16** | 6 | 9 |
| Workbench-Regular.ttf | 16 | 12 |  | 4 | **2/6** | 1 | 8 |  |  | **4/16** | 6 | 9 |
| ZenDots-Regular.ttf | 16 | 12 |  | 4 | **2/6** | 1 | **7/8** |  |  | **4/16** | 6 | 9 |
| ZenTokyoZoo-Regular.ttf | 16 | 12 |  | 4 | **2/6** | 1 | **7/8** |  |  | **4/16** | 6 | 9 |
| Zero-G.otf | 16 | 12 |  | 4 | 6 |  | 8 |  |  | **4/16** | 6 | 9 |
| comic.ttf | 16 | 12 | 2 | 4 | **2/6** | 5 | 8 |  |  | **4/16** | 6 | 9 |
| dredd.otf | 16 | 12 |  | 4 | **5/6** |  | 8 |  |  | **3/16** | 6 | 9 |
| edusong-big5.ttf | 16 | 12 |  | 4 | 6 | 1 | 8 |  |  | **4/16** | 6 | 9 |
| skyer.otf | 16 | 12 |  | 4 | **2/6** |  | 8 |  |  | **3/16** | 6 | 9 |
| terminator real nfi.otf | 16 | 12 |  | 4 | **5/6** |  | 8 |  |  | **3/16** | 6 | 9 |
| vector line.ttf | 16 | 12 |  | 4 | **2/6** |  | 8 |  |  | **4/16** | 6 | 9 |

### Size and load time

The harfbuzzjs package, the files its main entry loads:

| File | Bytes | gzip | brotli |
|---|---:|---:|---:|
| dist/index.mjs | 83.3 KB | 17.0 KB | 14.2 KB |
| dist/harfbuzz.js | 31.3 KB | 6.6 KB | 5.7 KB |
| dist/harfbuzz.wasm | 434.0 KB | 177.1 KB | 143.9 KB |
| total | 548.6 KB | 200.6 KB | 163.9 KB |

What a lazy `import('harfbuzzjs')` adds to a Vite build (the chunk and the WASM file it fetches):

| File | Bytes | gzip | brotli |
|---|---:|---:|---:|
| assets/harfbuzz-CODTKW78.wasm | 434.0 KB | 177.1 KB | 143.9 KB |
| assets/index-0YeaheaT.js | 41.6 KB | 11.3 KB | 10.0 KB |
| assets/__vite-browser-external_module-AZsYBS-F.js | 0.3 KB | 0.2 KB | 0.2 KB |
| total | 475.8 KB | 188.5 KB | 154.1 KB |

Today's production build (`vite build`), for comparison:

| Kind | Files | Bytes | gzip | brotli |
|---|---:|---:|---:|---:|
| js | 10 | 2124.6 KB | 606.1 KB | 482.3 KB |
| css | 1 | 66.7 KB | 12.0 KB | 10.6 KB |
| fonts | 209 | 35496.6 KB | 16441.0 KB | 13542.3 KB |
| other | 3 | 475.3 KB | 182.8 KB | 148.4 KB |

The lazy chunk is 31% of today's JS and CSS gzipped (188.5 KB against 618.1 KB), 31% brotli.

Load in Node, 7 fresh processes: `import('harfbuzzjs')` (compiles and instantiates the WASM) median 17.3 ms (14.5 to 22.4); then a face, a font and the first shaped string of Barlow Regular median 7.0 ms.

<!-- end of the generated part -->
