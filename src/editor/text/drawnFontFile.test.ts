import { describe, expect, it } from 'vitest';

import { createTextItem } from '../document/documentDefaults';
import type { TextCanvasItem, UploadedFont } from '../document/documentTypes';
import { drawnFontFile } from './drawnFontFile';

function file(
  family: string,
  sourceName: string,
  weight: UploadedFont['weight'],
  style: UploadedFont['style'] = 'normal',
  kind: UploadedFont['kind'] = 'bundled',
): UploadedFont {
  return { family, sourceName, weight, style, kind };
}

function textItem(
  fontFamily: string,
  fontWeight: TextCanvasItem['fontWeight'] = 'normal',
  fontStyle: TextCanvasItem['fontStyle'] = 'normal',
): TextCanvasItem {
  return createTextItem({ fontFamily, fontWeight, fontStyle });
}

// Bundled Barlow's regular, bold and italic files, in the order they may register.
const barlow = [
  file('Barlow', 'Barlow-Bold.ttf', '700'),
  file('Barlow', 'Barlow-BoldItalic.ttf', '700', 'italic'),
  file('Barlow', 'Barlow-Italic.ttf', '400', 'italic'),
  file('Barlow', 'Barlow-Regular.ttf', '400'),
];
const notoEmoji = file('Noto Emoji', 'NotoEmoji-Regular.ttf', '400');

const ownSource = (item: TextCanvasItem, fonts: readonly UploadedFont[]) =>
  drawnFontFile(item, 'own', fonts)?.file.sourceName;
const faked = (item: TextCanvasItem, fonts: readonly UploadedFont[]) => drawnFontFile(item, 'own', fonts)?.synthetic;

describe('drawnFontFile', () => {
  it('is nothing for a family without a registered file: the system draws it', () => {
    expect(drawnFontFile(textItem('Arial'), 'own', barlow)).toBeNull();
  });

  it('is a different file for the regular, bold, italic and bold-italic text of one family', () => {
    expect(ownSource(textItem('Barlow'), barlow)).toBe('Barlow-Regular.ttf');
    expect(ownSource(textItem('Barlow', 'bold'), barlow)).toBe('Barlow-Bold.ttf');
    expect(ownSource(textItem('Barlow', 'normal', 'italic'), barlow)).toBe('Barlow-Italic.ttf');
    expect(ownSource(textItem('Barlow', 'bold', 'italic'), barlow)).toBe('Barlow-BoldItalic.ttf');
  });

  it('is the nearest file where the family has none for the variant, and says what the browser fakes', () => {
    const fonts = [
      file('Instrument Serif', 'InstrumentSerif-Italic.ttf', '400', 'italic'),
      file('Instrument Serif', 'InstrumentSerif-Regular.ttf', '400'),
      file('Sulphur Point', 'SulphurPoint-Bold.ttf', '700'),
      file('Sulphur Point', 'SulphurPoint-Regular.ttf', '400'),
      file('Super16Bit', 'Super16Bit-Bold.ttf', '700'),
      file('Audiowide', 'Audiowide-Regular.ttf', '400'),
    ];

    // No bold file: bold text keeps its style and drops to the regular weight, faking bold.
    expect(ownSource(textItem('Instrument Serif', 'bold', 'italic'), fonts)).toBe('InstrumentSerif-Italic.ttf');
    expect(faked(textItem('Instrument Serif', 'bold', 'normal'), fonts)).toEqual({ bold: true, italic: false });
    // No italic file: italic text keeps its weight and drops to the upright style, faking italic.
    expect(ownSource(textItem('Sulphur Point', 'bold', 'italic'), fonts)).toBe('SulphurPoint-Bold.ttf');
    expect(faked(textItem('Sulphur Point', 'bold', 'italic'), fonts)).toEqual({ bold: false, italic: true });
    // A single regular file: both are faked.
    expect(faked(textItem('Audiowide', 'bold', 'italic'), fonts)).toEqual({ bold: true, italic: true });
    // Nothing is faked when the file is what the text asks for, or bolder: the browser never fakes regular.
    expect(faked(textItem('Instrument Serif', 'normal', 'italic'), fonts)).toBeUndefined();
    expect(ownSource(textItem('Super16Bit'), fonts)).toBe('Super16Bit-Bold.ttf');
    expect(faked(textItem('Super16Bit'), fonts)).toBeUndefined();
  });

  it('is the file registered last where two share a weight and style, as in the browser', () => {
    const fonts = [file('Poster', 'Poster Regular.ttf', '400'), file('Poster', 'Poster Book.otf', '400')];
    expect(ownSource(textItem('Poster'), fonts)).toBe('Poster Book.otf');
  });

  it('is an uploaded file that overrides a bundled one of the same family and variant', () => {
    const fonts = [...barlow, file('Barlow', 'Barlow Bold.ttf', '700', 'normal', 'uploaded')];
    expect(drawnFontFile(textItem('Barlow', 'bold'), 'own', fonts)?.file.kind).toBe('uploaded');
    expect(drawnFontFile(textItem('Barlow'), 'own', fonts)?.file.kind).toBe('bundled');
  });

  describe('of the emoji fallback', () => {
    it('is the registered fallback file, whatever family the text is set in', () => {
      expect(drawnFontFile(textItem('Barlow'), 'fallback', [...barlow, notoEmoji])?.file).toBe(notoEmoji);
      expect(drawnFontFile(textItem('Arial'), 'fallback', [notoEmoji])?.file).toBe(notoEmoji);
    });

    // Noto Emoji has one regular file: the browser fakes bold and italic for
    // it even where the text's own family has real ones.
    it('says what the browser fakes for the emoji when the text is bold or italic', () => {
      expect(drawnFontFile(textItem('Barlow', 'bold', 'italic'), 'fallback', [...barlow, notoEmoji])).toMatchObject({
        synthetic: { bold: true, italic: true },
      });
    });

    it('is an uploaded file of the family that overrides the bundled one', () => {
      const uploaded = file('Noto Emoji', 'MyEmoji.ttf', '400', 'normal', 'uploaded');
      expect(drawnFontFile(textItem('Barlow'), 'fallback', [notoEmoji, uploaded])?.file).toBe(uploaded);
    });

    it('is nothing where the fallback is not registered, as the canvas then draws from a system font', () => {
      expect(drawnFontFile(textItem('Barlow'), 'fallback', barlow)).toBeNull();
    });
  });

  describe('of bold text in a typeface with a heavier weight', () => {
    const fonts = [file('Foo Light', 'Foo-Light.ttf', '400'), file('Foo SemiBold', 'Foo-SemiBold.ttf', '400'), notoEmoji];

    it('is the heavier weight, with nothing faked', () => {
      expect(drawnFontFile(textItem('Foo Light', 'bold'), 'own', fonts)).toEqual({ file: fonts[1] });
      expect(drawnFontFile(textItem('Foo Light'), 'own', fonts)).toEqual({ file: fonts[0] });
    });

    it('fakes the bold of the heaviest weight', () => {
      expect(drawnFontFile(textItem('Foo SemiBold', 'bold'), 'own', fonts)).toEqual({
        file: fonts[1],
        synthetic: { bold: true, italic: false },
      });
    });

    // Pins the inference behind the bold-reference bug (fontListReferences.test.ts):
    // bold Barlow text that got a saved reference to Barlow Black because Black
    // loaded first is still outlined from Barlow's Bold file. The file comes from
    // the registered files alone; this function, which SVG export
    // (`loadRunOutline`) and the faked-bold outline (`vectorTextOutline`) both
    // take their file from, is given no document and so no references.
    it("is Barlow's own Bold for bold Barlow, whether or not Barlow Black registered first", () => {
      const black = file('Barlow Black', 'Barlow-Black.ttf', '400');
      const bold = barlow[0];
      const blackFirst = [black, ...barlow, notoEmoji];
      const blackLast = [...barlow, black, notoEmoji];

      expect(drawnFontFile(textItem('Barlow', 'bold'), 'own', blackFirst)).toEqual({ file: bold });
      expect(drawnFontFile(textItem('Barlow', 'bold'), 'own', blackLast)).toEqual({ file: bold });
    });

    it('does not fake the bold of its emoji: the text is asked for in the regular weight', () => {
      expect(drawnFontFile(textItem('Foo Light', 'bold'), 'fallback', fonts)).toEqual({ file: notoEmoji });
    });
  });
});
