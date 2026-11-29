Put `.ttf`, `.otf`, `.woff`, or `.woff2` files in this folder.

When the app starts, it will automatically load every supported font file here
and add it to the editor font list.

The editor takes each font's family, weight and style from its file name, not
from the file itself: "Bold" makes it bold, "Italic" or "Oblique" makes it
italic, and "Regular" and "Book" are dropped. These style words count only at
the end of the name (`Example Sans Bold Italic.ttf`) or when joined to the word
before them by a hyphen, an underscore or a change of case (`Example-Bold.ttf`,
`ExampleBold.ttf`). Anywhere else they are part of the family name: "Bold
Barlow.ttf" is the family "Bold Barlow", and `Acme Bold Condensed.ttf` is the
family "Acme Bold Condensed" at the regular weight. "Roman" is dropped only
after the one hyphen or underscore of the `Family-Style` form
(`Palatino-Roman.ttf`), since it is as often a family word:
`Times New Roman.ttf` and `Times-New-Roman.ttf` keep it. Two files that come out
the same, such as `Example Book.otf` and `Example Regular.ttf`, cannot both be
used: text renders with the one whose file name sorts last.

A Bold file is listed twice: it is the bold face of its family, which the Bold
button uses, and also an entry of its own, "Example Bold", among the family's
weights in the font menu. A family whose only upright file is its Bold one
(such as Super16Bit, which has Bold and Bold Oblique only) is listed only as
"Example Bold": a plain "Example" would draw bold with Bold off.

A variable font is one file, so it gets one entry at one weight, and SVG
export draws only the weight the file opens at. Bundle a family that has
several weights as one static file per weight instead (`Example-Thin.ttf` to
`Example-Black.ttf`). Cut them from the variable file with fontTools
(`fonttools varLib.instancer Example[wght].ttf wght=300 --update-name-table`),
every other axis left at its default: the static files Google serves for such a
family have lost its alternates and ligatures. Big Shoulders, Big Shoulders
Inline, Bitcount Single, Bitcount Grid Single, Linefont and Orbitron were made
this way.

"Bold" straight after "Semi", "Demi", "Extra" or "Ultra" is not bold but a
weight of its own, however the two are joined ("SemiBold", "Semi Bold",
"Semi-Bold"). Like every weight other than regular, it gets its own entry in
the font list, with the weight written as one word:
`Example-SemiBold.ttf` and `Example-SemiBoldItalic.ttf` are the regular and
italic of "Example SemiBold", not bold faces of "Example Semi".

Entries whose names differ only in the weight word are the weights of one
typeface, and bold text is drawn with them: text set in "Example Light" and
made bold is drawn with the file of the weight nearest to 300 above its own
("Example SemiBold"), as bold "Example" is drawn with `Example-Bold.ttf`. The
browser fakes the bold only where the typeface has no heavier file.
