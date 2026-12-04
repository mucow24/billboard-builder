# A11: contour equality, HarfBuzz against opentype.js

Written by `node docs/reviews/a11-contour-equality.mjs` (the method is its comment), with harfbuzzjs 1.6.4 (HarfBuzz 15.0.0) and opentype.js 2.0.0, over 209 bundled font files, in 48.4 s in Node.
A measurement only: nothing in the app changed. Coordinates are in font units.

## Totals

| Glyphs compared | Equal | Equal after normalising | Different |
| ---: | ---: | ---: | ---: |
| 135239 | 2507 | 131185 | 1547 |

| Kind of difference | Glyphs |
| --- | ---: |
| moved as a whole | 442 |
| float rounding (at most 0.05) | 1105 |

Of the glyphs moved as a whole, 442 are moved across by exactly their hmtx left side bearing less their glyf xMin: HarfBuzz puts a TrueType glyph where its left side bearing says, opentype.js where its glyf coordinates say. Which of the two the canvas draws is not measured here.

## Examples, three of each kind

- **moved as a whole**
  - AKONY.ttf, glyph 68 (a): largest difference 1: by (-1, 0), the hmtx left side bearing less the glyf xMin
  - AKONY.ttf, glyph 69 (b): largest difference 1: by (-1, 0), the hmtx left side bearing less the glyf xMin
  - AKONY.ttf, glyph 70 (c): largest difference 1: by (-1, 0), the hmtx left side bearing less the glyf xMin
- **float rounding (at most 0.05)**
  - AROW.otf, glyph 6 (plus): largest difference 3.1e-5
  - AROW.otf, glyph 8 (hyphen): largest difference 3.1e-5
  - AROW.otf, glyph 10 (zero): largest difference 3.1e-5

## Per font

| Font | Outlines | Glyphs | Equal | Normalised | Different | Largest difference | Kinds |
| --- | --- | ---: | ---: | ---: | ---: | ---: | --- |
| AKONY.ttf | truetype | 430 | 5 | 157 | 268 | 1 | moved as a whole 268 |
| Albertus MT Std Regular.otf | cff | 253 | 14 | 239 | 0 | 0 |  |
| Aldrich-Regular.ttf | truetype | 259 | 5 | 254 | 0 | 0 |  |
| Arizonia-Regular.ttf | truetype | 652 | 4 | 648 | 0 | 0 |  |
| Aronder.ttf | truetype | 302 | 82 | 217 | 3 | 1 | moved as a whole 3 |
| AROW.otf | cff | 54 | 6 | 4 | 44 | 3.1e-5 | float rounding (at most 0.05) 44 |
| Audiowide-Regular.ttf | truetype | 369 | 5 | 364 | 0 | 0 |  |
| Azonix.otf | cff | 106 | 14 | 92 | 0 | 0 |  |
| BagelFatOne-Regular.ttf | truetype | 3121 | 2 | 3119 | 0 | 0 |  |
| Barlow-Black.ttf | truetype | 694 | 5 | 689 | 0 | 0 |  |
| Barlow-BlackItalic.ttf | truetype | 694 | 5 | 689 | 0 | 0 |  |
| Barlow-Bold.ttf | truetype | 694 | 5 | 689 | 0 | 0 |  |
| Barlow-BoldItalic.ttf | truetype | 694 | 5 | 689 | 0 | 0 |  |
| Barlow-Extrabold.ttf | truetype | 694 | 5 | 689 | 0 | 0 |  |
| Barlow-ExtraboldItalic.ttf | truetype | 694 | 5 | 689 | 0 | 0 |  |
| Barlow-ExtraLight.ttf | truetype | 694 | 5 | 689 | 0 | 0 |  |
| Barlow-ExtraLightItalic.ttf | truetype | 694 | 5 | 689 | 0 | 0 |  |
| Barlow-Italic.ttf | truetype | 694 | 5 | 689 | 0 | 0 |  |
| Barlow-Light.ttf | truetype | 694 | 5 | 689 | 0 | 0 |  |
| Barlow-LightItalic.ttf | truetype | 694 | 5 | 689 | 0 | 0 |  |
| Barlow-Medium.ttf | truetype | 694 | 5 | 689 | 0 | 0 |  |
| Barlow-MediumItalic.ttf | truetype | 694 | 5 | 689 | 0 | 0 |  |
| Barlow-Regular.ttf | truetype | 694 | 5 | 689 | 0 | 0 |  |
| Barlow-Semibold.ttf | truetype | 694 | 5 | 689 | 0 | 0 |  |
| Barlow-SemiboldItalic.ttf | truetype | 694 | 5 | 689 | 0 | 0 |  |
| Barlow-Thin.ttf | truetype | 694 | 5 | 689 | 0 | 0 |  |
| Barlow-ThinItalic.ttf | truetype | 694 | 5 | 689 | 0 | 0 |  |
| BBH-Bartle-Regular.ttf | truetype | 137 | 18 | 119 | 0 | 0 |  |
| BigShoulders-Black.ttf | truetype | 1065 | 7 | 1058 | 0 | 0 |  |
| BigShoulders-Bold.ttf | truetype | 1065 | 7 | 1058 | 0 | 0 |  |
| BigShoulders-ExtraBold.ttf | truetype | 1065 | 7 | 1058 | 0 | 0 |  |
| BigShoulders-ExtraLight.ttf | truetype | 1065 | 7 | 1058 | 0 | 0 |  |
| BigShoulders-Light.ttf | truetype | 1065 | 7 | 1058 | 0 | 0 |  |
| BigShoulders-Medium.ttf | truetype | 1065 | 7 | 1058 | 0 | 0 |  |
| BigShoulders-Regular.ttf | truetype | 1065 | 7 | 1058 | 0 | 0 |  |
| BigShoulders-SemiBold.ttf | truetype | 1065 | 7 | 1058 | 0 | 0 |  |
| BigShoulders-Thin.ttf | truetype | 1065 | 7 | 1058 | 0 | 0 |  |
| BigShouldersInline-Black.ttf | truetype | 1065 | 7 | 1058 | 0 | 0 |  |
| BigShouldersInline-Bold.ttf | truetype | 1065 | 7 | 1058 | 0 | 0 |  |
| BigShouldersInline-ExtraBold.ttf | truetype | 1065 | 7 | 1058 | 0 | 0 |  |
| BigShouldersInline-ExtraLight.ttf | truetype | 1065 | 7 | 1058 | 0 | 0 |  |
| BigShouldersInline-Light.ttf | truetype | 1065 | 7 | 1058 | 0 | 0 |  |
| BigShouldersInline-Medium.ttf | truetype | 1065 | 7 | 1058 | 0 | 0 |  |
| BigShouldersInline-Regular.ttf | truetype | 1065 | 7 | 1058 | 0 | 0 |  |
| BigShouldersInline-SemiBold.ttf | truetype | 1065 | 7 | 1058 | 0 | 0 |  |
| BigShouldersInline-Thin.ttf | truetype | 1065 | 7 | 1058 | 0 | 0 |  |
| Bionicle.ttf | truetype | 94 | 31 | 63 | 0 | 0 |  |
| BitcountGridSingle-Black.ttf | truetype | 1187 | 3 | 1184 | 0 | 0 |  |
| BitcountGridSingle-Bold.ttf | truetype | 1187 | 3 | 1184 | 0 | 0 |  |
| BitcountGridSingle-ExtraBold.ttf | truetype | 1187 | 3 | 1184 | 0 | 0 |  |
| BitcountGridSingle-ExtraLight.ttf | truetype | 1187 | 3 | 1184 | 0 | 0 |  |
| BitcountGridSingle-Light.ttf | truetype | 1187 | 3 | 1184 | 0 | 0 |  |
| BitcountGridSingle-Medium.ttf | truetype | 1187 | 3 | 1184 | 0 | 0 |  |
| BitcountGridSingle-Regular.ttf | truetype | 1187 | 3 | 1184 | 0 | 0 |  |
| BitcountGridSingle-SemiBold.ttf | truetype | 1187 | 3 | 1184 | 0 | 0 |  |
| BitcountGridSingle-Thin.ttf | truetype | 1187 | 3 | 1184 | 0 | 0 |  |
| BitcountSingle-Black.ttf | truetype | 1701 | 2 | 1699 | 0 | 0 |  |
| BitcountSingle-Bold.ttf | truetype | 1701 | 2 | 1699 | 0 | 0 |  |
| BitcountSingle-ExtraBold.ttf | truetype | 1701 | 2 | 1699 | 0 | 0 |  |
| BitcountSingle-ExtraLight.ttf | truetype | 1701 | 2 | 1699 | 0 | 0 |  |
| BitcountSingle-Light.ttf | truetype | 1701 | 2 | 1699 | 0 | 0 |  |
| BitcountSingle-Medium.ttf | truetype | 1701 | 2 | 1699 | 0 | 0 |  |
| BitcountSingle-Regular.ttf | truetype | 1701 | 2 | 1699 | 0 | 0 |  |
| BitcountSingle-SemiBold.ttf | truetype | 1701 | 2 | 1699 | 0 | 0 |  |
| BitcountSingle-Thin.ttf | truetype | 1701 | 2 | 1699 | 0 | 0 |  |
| BlackOpsOne-Regular.ttf | truetype | 749 | 20 | 729 | 0 | 0 |  |
| Boldness Outline.otf | cff | 184 | 5 | 179 | 0 | 0 |  |
| Boldonse-Regular.ttf | truetype | 429 | 2 | 427 | 0 | 0 |  |
| BONG GIO.ttf | truetype | 268 | 5 | 263 | 0 | 0 |  |
| Broadway BT.ttf | truetype | 261 | 4 | 246 | 11 | 1 | moved as a whole 11 |
| Broke.otf | cff | 257 | 176 | 81 | 0 | 0 |  |
| BungeeHairline-Regular.ttf | truetype | 1053 | 41 | 1012 | 0 | 0 |  |
| BungeeInline-Regular.ttf | truetype | 1053 | 5 | 1048 | 0 | 0 |  |
| BungeeOutline-Regular.ttf | truetype | 1053 | 5 | 1048 | 0 | 0 |  |
| BungeeShade-Regular.ttf | truetype | 1049 | 5 | 1044 | 0 | 0 |  |
| CalSans-Regular.ttf | truetype | 644 | 11 | 633 | 0 | 0 |  |
| Clickuper.ttf | truetype | 492 | 5 | 487 | 0 | 0 |  |
| Codystar-Light.ttf | truetype | 230 | 3 | 225 | 2 | 3.1e-5 | float rounding (at most 0.05) 2 |
| Codystar-Regular.ttf | truetype | 230 | 3 | 225 | 2 | 3.1e-5 | float rounding (at most 0.05) 2 |
| comic.ttf | truetype | 1106 | 4 | 1102 | 0 | 0 |  |
| COSMO.otf | cff | 94 | 6 | 1 | 87 | 6.1e-5 | float rounding (at most 0.05) 87 |
| Creepster-Regular.ttf | truetype | 230 | 5 | 223 | 2 | 1 | moved as a whole 2 |
| DASH-Early.ttf | truetype | 34 | 7 | 3 | 24 | 1 | moved as a whole 24 |
| DecolmaxRegular-nAZz4.ttf | truetype | 144 | 2 | 142 | 0 | 0 |  |
| Draco.otf | cff | 58 | 6 | 3 | 49 | 6.1e-5 | float rounding (at most 0.05) 49 |
| dredd.otf | cff | 105 | 4 | 101 | 0 | 0 |  |
| Droid.otf | cff | 43 | 6 | 1 | 36 | 6.1e-5 | float rounding (at most 0.05) 36 |
| Dune_Rise.otf | cff | 98 | 25 | 65 | 8 | 3.1e-5 | float rounding (at most 0.05) 8 |
| edusong-big5.ttf | truetype | 14077 | 429 | 13647 | 1 | 113 | moved as a whole 1 |
| Elianto.ttf | truetype | 201 | 4 | 197 | 0 | 0 |  |
| Elite Hacker (Corroded).ttf | truetype | 236 | 100 | 136 | 0 | 0 |  |
| En Garde.ttf | truetype | 146 | 4 | 142 | 0 | 0 |  |
| EP-Boxi-Bi.otf | cff | 84 | 6 | 1 | 77 | 3.1e-5 | float rounding (at most 0.05) 77 |
| FasterOne-Regular.ttf | truetype | 435 | 5 | 430 | 0 | 0 |  |
| Gabana.ttf | truetype | 87 | 4 | 83 | 0 | 0 |  |
| GajrajOne-Regular.ttf | truetype | 782 | 9 | 773 | 0 | 0 |  |
| GENAU.otf | cff | 58 | 12 | 46 | 0 | 0 |  |
| Halfomania.ttf | truetype | 81 | 5 | 76 | 0 | 0 |  |
| InstrumentSerif-Italic.ttf | truetype | 377 | 2 | 375 | 0 | 0 |  |
| InstrumentSerif-Regular.ttf | truetype | 377 | 2 | 375 | 0 | 0 |  |
| Jersey-10-Charted-Regular.ttf | truetype | 363 | 0 | 363 | 0 | 0 |  |
| JUD.otf | cff | 104 | 7 | 1 | 96 | 3.1e-5 | float rounding (at most 0.05) 96 |
| Kemlyn.ttf | truetype | 216 | 7 | 209 | 0 | 0 |  |
| Kodchasan-Bold.ttf | truetype | 774 | 5 | 769 | 0 | 0 |  |
| Kodchasan-BoldItalic.ttf | truetype | 774 | 5 | 769 | 0 | 0 |  |
| Kodchasan-ExtraLight.ttf | truetype | 774 | 5 | 769 | 0 | 0 |  |
| Kodchasan-ExtraLightItalic.ttf | truetype | 774 | 5 | 769 | 0 | 0 |  |
| Kodchasan-Italic.ttf | truetype | 774 | 5 | 769 | 0 | 0 |  |
| Kodchasan-Light.ttf | truetype | 774 | 5 | 769 | 0 | 0 |  |
| Kodchasan-LightItalic.ttf | truetype | 774 | 5 | 769 | 0 | 0 |  |
| Kodchasan-Medium.ttf | truetype | 774 | 5 | 769 | 0 | 0 |  |
| Kodchasan-MediumItalic.ttf | truetype | 774 | 5 | 769 | 0 | 0 |  |
| Kodchasan-Regular.ttf | truetype | 774 | 5 | 769 | 0 | 0 |  |
| Kodchasan-Semibold.ttf | truetype | 774 | 5 | 769 | 0 | 0 |  |
| Kodchasan-SemiboldItalic.ttf | truetype | 774 | 5 | 769 | 0 | 0 |  |
| Kosmos.otf | cff | 114 | 7 | 2 | 105 | 6.1e-5 | float rounding (at most 0.05) 105 |
| LabyrinthNF.ttf | truetype | 219 | 6 | 213 | 0 | 0 |  |
| Lacquer-Regular.ttf | truetype | 445 | 7 | 438 | 0 | 0 |  |
| Lexa.otf | cff | 193 | 1 | 192 | 0 | 0 |  |
| LibreBarcode-128-Text-Regular.ttf | truetype | 415 | 6 | 409 | 0 | 0 |  |
| Linefont-Black.ttf | truetype | 387 | 2 | 385 | 0 | 0 |  |
| Linefont-Bold.ttf | truetype | 387 | 2 | 385 | 0 | 0 |  |
| Linefont-ExtraBlack.ttf | truetype | 387 | 2 | 385 | 0 | 0 |  |
| Linefont-ExtraBold.ttf | truetype | 387 | 2 | 385 | 0 | 0 |  |
| Linefont-ExtraLight.ttf | truetype | 387 | 2 | 385 | 0 | 0 |  |
| Linefont-Light.ttf | truetype | 387 | 2 | 385 | 0 | 0 |  |
| Linefont-Medium.ttf | truetype | 387 | 2 | 385 | 0 | 0 |  |
| Linefont-Regular.ttf | truetype | 387 | 2 | 385 | 0 | 0 |  |
| Linefont-SemiBold.ttf | truetype | 387 | 2 | 385 | 0 | 0 |  |
| Linefont-Thin.ttf | truetype | 387 | 2 | 385 | 0 | 0 |  |
| LLDEtechnoGlitchGX.ttf | truetype | 86 | 1 | 85 | 0 | 0 |  |
| LLDEtechnoTwistGX.ttf | truetype | 89 | 1 | 88 | 0 | 0 |  |
| M290.ttf | truetype | 85 | 5 | 80 | 0 | 0 |  |
| MajorMonoDisplay-Regular.ttf | truetype | 720 | 4 | 716 | 0 | 0 |  |
| MeowScript-Regular.ttf | truetype | 2368 | 4 | 2364 | 0 | 0 |  |
| MetroRetroNF.ttf | truetype | 226 | 5 | 221 | 0 | 0 |  |
| Michroma-Regular.ttf | truetype | 498 | 2 | 496 | 0 | 0 |  |
| Mistral Regular.ttf | truetype | 252 | 4 | 248 | 0 | 0 |  |
| Modernia.otf | cff | 85 | 9 | 76 | 0 | 0 |  |
| Monobloco.otf | cff | 150 | 6 | 2 | 142 | 4.6e-5 | float rounding (at most 0.05) 142 |
| Monofett-Regular.ttf | truetype | 434 | 3 | 431 | 0 | 0 |  |
| Monoton-Regular.ttf | truetype | 371 | 28 | 343 | 0 | 0 |  |
| Morena.otf | cff | 103 | 6 | 3 | 94 | 6.1e-5 | float rounding (at most 0.05) 94 |
| NewRocker-Regular.ttf | truetype | 442 | 4 | 438 | 0 | 0 |  |
| Newyorkcity.ttf | truetype | 65 | 3 | 62 | 0 | 0 |  |
| NightAtTheOperaNF.ttf | truetype | 220 | 8 | 212 | 0 | 0 |  |
| NIKEA.otf | cff | 109 | 6 | 5 | 98 | 6.1e-5 | float rounding (at most 0.05) 98 |
| NotoEmoji-Regular.ttf | truetype | 1891 | 43 | 1848 | 0 | 0 |  |
| Orbitron-Black.ttf | truetype | 266 | 2 | 264 | 0 | 0 |  |
| Orbitron-Bold.ttf | truetype | 266 | 2 | 264 | 0 | 0 |  |
| Orbitron-ExtraBold.ttf | truetype | 266 | 2 | 264 | 0 | 0 |  |
| Orbitron-Medium.ttf | truetype | 266 | 2 | 264 | 0 | 0 |  |
| Orbitron-Regular.ttf | truetype | 266 | 2 | 264 | 0 | 0 |  |
| Orbitron-SemiBold.ttf | truetype | 266 | 2 | 264 | 0 | 0 |  |
| OverglowFont-Demo.otf | cff | 165 | 124 | 41 | 0 | 0 |  |
| PAPYRUS.ttf | truetype | 255 | 5 | 250 | 0 | 0 |  |
| ParkLaneNF.ttf | truetype | 222 | 10 | 212 | 0 | 0 |  |
| PermanentMarker-Regular.ttf | truetype | 230 | 3 | 227 | 0 | 0 |  |
| PinyonScript-Regular.ttf | truetype | 834 | 18 | 816 | 0 | 0 |  |
| Piraka Theory GF.ttf | truetype | 71 | 3 | 68 | 0 | 0 |  |
| Piraka.ttf | truetype | 95 | 4 | 91 | 0 | 0 |  |
| Plaster-Regular.ttf | truetype | 423 | 24 | 396 | 3 | 5 | moved as a whole 3 |
| PlayfairDisplaySC-Black.ttf | truetype | 1076 | 6 | 1070 | 0 | 0 |  |
| PlayfairDisplaySC-BlackItalic.ttf | truetype | 1074 | 6 | 1068 | 0 | 0 |  |
| PlayfairDisplaySC-Bold.ttf | truetype | 1076 | 6 | 1070 | 0 | 0 |  |
| PlayfairDisplaySC-BoldItalic.ttf | truetype | 1074 | 6 | 1068 | 0 | 0 |  |
| PlayfairDisplaySC-Italic.ttf | truetype | 1074 | 6 | 1068 | 0 | 0 |  |
| PlayfairDisplaySC-Regular.ttf | truetype | 1076 | 6 | 1070 | 0 | 0 |  |
| Plena.otf | cff | 368 | 58 | 310 | 0 | 0 |  |
| PoiretOne-Regular.ttf | truetype | 850 | 6 | 844 | 0 | 0 |  |
| PressStart-2P-Regular.ttf | truetype | 657 | 4 | 653 | 0 | 0 |  |
| Project Space.ttf | truetype | 241 | 4 | 237 | 0 | 0 |  |
| Quantum.otf | cff | 69 | 5 | 0 | 64 | 3.1e-5 | float rounding (at most 0.05) 64 |
| RacingSansOne-Regular.ttf | truetype | 474 | 5 | 469 | 0 | 0 |  |
| Rahkshi Font.ttf | truetype | 247 | 177 | 1 | 69 | 2823 | moved as a whole 69 |
| RalewayDots-Regular.ttf | truetype | 460 | 5 | 455 | 0 | 0 |  |
| Righteous-Regular.ttf | truetype | 372 | 5 | 367 | 0 | 0 |  |
| RubikVinyl-Regular.ttf | truetype | 774 | 2 | 772 | 0 | 0 |  |
| Ryomen.ttf | truetype | 66 | 3 | 63 | 0 | 0 |  |
| SantaClausRegular-2OlLW.ttf | truetype | 57 | 5 | 52 | 0 | 0 |  |
| SantaClausStandardRegular-vm5aZ.ttf | truetype | 57 | 5 | 52 | 0 | 0 |  |
| Sapphiresativa-0vJ9.ttf | truetype | 217 | 3 | 214 | 0 | 0 |  |
| Sarina-Regular.ttf | truetype | 411 | 24 | 354 | 33 | 75 | moved as a whole 33 |
| SedgwickAveDisplay-Regular.ttf | truetype | 622 | 5 | 590 | 27 | 4 | moved as a whole 27 |
| SHADOW60.otf | cff | 48 | 15 | 33 | 0 | 0 |  |
| Shape.otf | cff | 76 | 6 | 2 | 68 | 3.1e-5 | float rounding (at most 0.05) 68 |
| Showtime-R9Ke.ttf | truetype | 100 | 5 | 95 | 0 | 0 |  |
| Sixtyfour-Regular.ttf | truetype | 489 | 4 | 485 | 0 | 0 |  |
| skyer.otf | cff | 160 | 3 | 157 | 0 | 0 |  |
| Skyscraper-Y5Ao.ttf | truetype | 150 | 4 | 146 | 0 | 0 |  |
| Space.otf | cff | 83 | 1 | 82 | 0 | 0 |  |
| SquareGlyphs-Regular.ttf | truetype | 77 | 5 | 72 | 0 | 0 |  |
| SulphurPoint-Bold.ttf | truetype | 382 | 4 | 378 | 0 | 0 |  |
| SulphurPoint-Light.ttf | truetype | 382 | 4 | 378 | 0 | 0 |  |
| SulphurPoint-Regular.ttf | truetype | 382 | 4 | 378 | 0 | 0 |  |
| Super16Bit-Bold.ttf | truetype | 234 | 4 | 230 | 0 | 0 |  |
| Super16Bit-BoldOblique.ttf | truetype | 234 | 4 | 230 | 0 | 0 |  |
| terminator real nfi.otf | cff | 99 | 7 | 92 | 0 | 0 |  |
| Ticketing.otf | cff | 278 | 4 | 274 | 0 | 0 |  |
| TrickShot.ttf | truetype | 72 | 3 | 69 | 0 | 0 |  |
| vector line.ttf | truetype | 236 | 113 | 123 | 0 | 0 |  |
| VlaShu.ttf | truetype | 301 | 85 | 215 | 1 | 117 | moved as a whole 1 |
| Voya Nui.ttf | truetype | 73 | 4 | 69 | 0 | 0 |  |
| Warnes-Regular.ttf | truetype | 467 | 3 | 464 | 0 | 0 |  |
| WAVY.otf | cff | 59 | 6 | 1 | 52 | 3.1e-5 | float rounding (at most 0.05) 52 |
| Workbench-Regular.ttf | truetype | 237 | 4 | 233 | 0 | 0 |  |
| ZenDots-Regular.ttf | truetype | 256 | 4 | 252 | 0 | 0 |  |
| ZenTokyoZoo-Regular.ttf | truetype | 338 | 4 | 334 | 0 | 0 |  |
| Zero-G.otf | cff | 86 | 5 | 0 | 81 | 6.1e-5 | float rounding (at most 0.05) 81 |
