33486 exports compared, 1950 differ

Both paths shared one fake measurer, so this proves nothing about the positions between characters:
by design those come only from the canvas measure (kernedOffsets), on both paths alike.

| Class | Fonts | Strings | Exports | combining marks | no ink | language | scripts | right to left |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| composed accents | 171 | 5 | 1334 | 1304 | 0 | 30 | 0 | 0 |
| Devanagari | 1 | 1 | 2 | 0 | 0 | 0 | 2 | 0 |
| U+034F | 94 | 1 | 94 | 0 | 94 | 0 | 0 | 0 |
| the language table | 77 | 6 | 262 | 0 | 0 | 262 | 0 | 0 |
| marks now at their anchors | 58 | 3 | 214 | 190 | 0 | 0 | 24 | 0 |
| no ink | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| other scripts | 2 | 5 | 5 | 0 | 0 | 0 | 1 | 4 |
| a mark the font lacks | 1 | 1 | 1 | 1 | 0 | 0 | 0 | 0 |
| own glyphs back at their own characters | 1 | 4 | 4 | 0 | 4 | 0 | 0 | 0 |
| a ligature undone by an accent | 32 | 1 | 32 | 32 | 0 | 0 | 0 | 0 |
| a tab shaped as the space the canvas draws | 1 | 1 | 2 | 0 | 2 | 0 | 0 | 0 |
| UNDECLARED | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |

Undeclared, a mark the font lacks, and own glyphs back at their own characters:
- own glyphs back at their own characters: CalSans-Regular.ttf: f<U+200D>i (no ink, en-US, letter spacing 0)
- own glyphs back at their own characters: CalSans-Regular.ttf: f<U+00AD>i (no ink, en-US, letter spacing 0)
- own glyphs back at their own characters: CalSans-Regular.ttf: f<U+2060>i (no ink, en-US, letter spacing 0)
- own glyphs back at their own characters: CalSans-Regular.ttf: f<U+200E>i (no ink, en-US, letter spacing 0)
- a mark the font lacks: DecolmaxRegular-nAZz4.ttf: fi<U+0301> (combining marks, en-US, letter spacing 0)

## Known looseness

Two of the classes took more than they should have; the review of PR 12 found
both. Neither is fixed: the safety net was deleted with the port.

- "no ink" matched the glyph ids dropped, not the characters they were dropped
  at: a dropped glyph counted if its id was the own glyph of any default
  ignorable in the text (or the box of a space the font lacks), wherever it
  had been. It holds 0 exports in this table.
- "Devanagari" took a change at a neutral character (a space, a digit,
  punctuation) wherever the text had Devanagari anywhere, not only next to
  it. It holds 2 exports, which can be checked by eye: GajrajOne-Regular.ttf,
  the scripts sample "namaste duniya" (U+0928 U+092E U+0938 U+094D U+0924
  U+0947 U+0020 U+0926 U+0941 U+0928 U+093F U+092F U+093E), language en-US,
  at letter spacing 0 and at 3.
