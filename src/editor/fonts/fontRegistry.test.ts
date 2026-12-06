import { describe, expect, it, vi } from 'vitest';

import type { UploadedFont } from '../document/documentTypes';
import { registerTestFont } from '../../test/registerTestFont';
import {
  addFailedFont,
  failedFonts,
  findFontForVariant,
  findMissingFonts,
  fontList,
  isVariantMissing,
  listAvailableFont,
  getFontRegistrationCount,
  getTypefaceRegistrationCount,
  perFontsVersion,
  registeredFonts,
  resetFontRegistry,
  subscribeToFonts,
  subscribeToFontList,
} from './fontRegistry';

describe('the font registry', () => {
  it('lists the registered files in registration order, in a new array each time', () => {
    const before = registeredFonts();
    const regular = registerTestFont('Listed Sans');
    const bold = registerTestFont('Listed Sans', { sourceName: 'ListedSans-Bold.ttf', weight: '700' });

    expect(registeredFonts()).toEqual([regular, bold]);
    expect(before).toEqual([]);
  });

  it('counts registrations per family', () => {
    expect(getFontRegistrationCount('Counted Sans')).toBe(0);

    registerTestFont('Counted Sans');
    registerTestFont('Counted Sans', { weight: '700' });

    expect(getFontRegistrationCount('Counted Sans')).toBe(2);
  });

  it('leaves the count of every other family alone', () => {
    registerTestFont('Arriving Serif');

    expect(getFontRegistrationCount('Bystander Serif')).toBe(0);
  });

  it('treats family names that differ only in case as one family, as the browser does', () => {
    registerTestFont('Mixed Case');

    expect(getFontRegistrationCount('MIXED CASE')).toBe(1);
    expect(getFontRegistrationCount('mixed case')).toBe(1);
  });

  it('counts registrations per typeface, every weight of it together', () => {
    registerTestFont('Weighted Light');
    registerTestFont('Weighted SemiBold');
    registerTestFont('Weighted Extra');

    expect(getTypefaceRegistrationCount('Weighted')).toBe(2);
    expect(getTypefaceRegistrationCount('Weighted Black')).toBe(2);
    expect(getFontRegistrationCount('Weighted Light')).toBe(1);
  });

  it('makes a cached value anew once a font has been registered since, and only then', () => {
    const create = vi.fn(() => new Map<string, number>());
    const cache = perFontsVersion(create);

    cache().set('kept', 1);
    expect(cache().get('kept')).toBe(1);
    expect(create).toHaveBeenCalledTimes(1);

    registerTestFont('Invalidating Sans');
    expect(cache().get('kept')).toBeUndefined();
    expect(create).toHaveBeenCalledTimes(2);
  });

  it('notifies subscribers after the registration, until they unsubscribe', () => {
    const seen: number[] = [];
    const listener = vi.fn(() => seen.push(getFontRegistrationCount('Notified Mono')));
    const unsubscribe = subscribeToFonts(listener);

    registerTestFont('Notified Mono');
    expect(seen).toEqual([1]);

    unsubscribe();
    registerTestFont('Notified Mono');
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('forgets every registration on reset, and every cache with them', () => {
    const cache = perFontsVersion(() => ({ made: Symbol('made') }));
    registerTestFont('Forgotten Sans');
    const made = cache();

    resetFontRegistry();

    expect(registeredFonts()).toEqual([]);
    expect(getFontRegistrationCount('Forgotten Sans')).toBe(0);
    expect(getTypefaceRegistrationCount('Forgotten Sans')).toBe(0);
    expect(cache()).not.toBe(made);
  });
});

function font(
  sourceName: string,
  weight: UploadedFont['weight'],
  style: UploadedFont['style'],
  overrides: Partial<UploadedFont> = {},
): UploadedFont {
  return { family: 'Poster Sans', sourceName, weight, style, kind: 'bundled', ...overrides };
}

const regular = font('PosterSans-Regular.ttf', '400', 'normal');
const bold = font('PosterSans-Bold.ttf', '700', 'normal');
const italic = font('PosterSans-Italic.ttf', '400', 'italic');
const boldItalic = font('PosterSans-BoldItalic.ttf', '700', 'italic');

describe('the font list', () => {
  const regularFile: UploadedFont = {
    family: 'Poster Sans', sourceName: 'PosterSans-Regular.ttf', weight: '400', style: 'normal', kind: 'uploaded',
  };
  const boldFile: UploadedFont = { ...regularFile, sourceName: 'PosterSans-Bold.ttf', weight: '700' };

  it('lists a Bold file as the bold face of its family and as "<Family> Bold", once however often it is listed', () => {
    listAvailableFont(boldFile);
    listAvailableFont(regularFile);
    listAvailableFont(boldFile);

    expect(fontList()).toEqual([
      boldFile,
      { ...boldFile, family: 'Poster Sans Bold', weight: '400' },
      regularFile,
    ]);
  });

  it('is a new array when a file joins it, the same one otherwise, and tells its subscribers then only', () => {
    const listener = vi.fn();
    const unsubscribe = subscribeToFontList(listener);
    listAvailableFont(regularFile);
    const listed = fontList();

    listAvailableFont(regularFile);
    expect(fontList()).toBe(listed);
    expect(listener).toHaveBeenCalledTimes(1);

    unsubscribe();
    listAvailableFont(boldFile);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('holds only what was listed: a registered file waits until it is', () => {
    registerTestFont('Waiting Sans');

    expect(fontList()).toEqual([]);
  });

  it('is emptied by a reset', () => {
    listAvailableFont(regularFile);
    resetFontRegistry();

    expect(fontList()).toEqual([]);
  });
});

describe('findFontForVariant', () => {
  it('picks the file whose weight and style match, whatever order the files registered in', () => {
    // The regular file is rarely the first of its family to register.
    const fonts = [bold, boldItalic, italic, regular];

    expect(findFontForVariant(fonts, 'Poster Sans', '400', 'normal')).toBe(regular);
    expect(findFontForVariant(fonts, 'Poster Sans', '700', 'normal')).toBe(bold);
    expect(findFontForVariant(fonts, 'Poster Sans', '400', 'italic')).toBe(italic);
    expect(findFontForVariant(fonts, 'Poster Sans', '700', 'italic')).toBe(boldItalic);
  });

  it('falls back from bold italic to italic, then bold, then regular', () => {
    expect(findFontForVariant([regular, bold, italic], 'Poster Sans', '700', 'italic')).toBe(italic);
    expect(findFontForVariant([regular, bold], 'Poster Sans', '700', 'italic')).toBe(bold);
    expect(findFontForVariant([regular], 'Poster Sans', '700', 'italic')).toBe(regular);
  });

  it('falls back from a missing bold or italic file to the regular one', () => {
    expect(findFontForVariant([italic, regular], 'Poster Sans', '700', 'normal')).toBe(regular);
    expect(findFontForVariant([bold, regular], 'Poster Sans', '400', 'italic')).toBe(regular);
  });

  it('keeps the requested style ahead of the requested weight, as CSS font matching does', () => {
    // Italic wanted, no regular-weight italic: the bold italic beats the upright regular.
    expect(findFontForVariant([regular, boldItalic], 'Poster Sans', '400', 'italic')).toBe(boldItalic);
    // Upright bold wanted, no upright bold: the upright regular beats the bold italic.
    expect(findFontForVariant([boldItalic, regular], 'Poster Sans', '700', 'normal')).toBe(regular);
  });

  it('uses whatever the family has when nothing shares the requested weight or style', () => {
    // A bold-only family (e.g. Super16Bit) still renders regular-weight text.
    expect(findFontForVariant([bold, boldItalic], 'Poster Sans', '400', 'normal')).toBe(bold);
    expect(findFontForVariant([boldItalic], 'Poster Sans', '400', 'normal')).toBe(boldItalic);
  });

  it('prefers the file registered last when several share a weight and style', () => {
    // Like a family that ships "Poster Book.otf" and "Poster Regular.ttf" as one variant.
    const book = font('Poster Book.otf', '400', 'normal');
    const reupload = font('PosterSans-Regular.ttf', '400', 'normal', { kind: 'uploaded' });

    expect(findFontForVariant([regular, book, bold], 'Poster Sans', '400', 'normal')).toBe(book);
    expect(findFontForVariant([book, regular, bold], 'Poster Sans', '400', 'normal')).toBe(regular);
    expect(findFontForVariant([regular, book, reupload], 'Poster Sans', '400', 'normal')).toBe(reupload);
  });

  it('ignores other families and reports an unregistered family as missing', () => {
    const other = font('SessionSans-Bold.ttf', '700', 'normal', { family: 'Session Sans' });

    expect(findFontForVariant([other, regular], 'Poster Sans', '700', 'normal')).toBe(regular);
    expect(findFontForVariant([other], 'Poster Sans', '400', 'normal')).toBeUndefined();
    expect(findFontForVariant([], 'Poster Sans', '400', 'normal')).toBeUndefined();
  });
});

describe('font registry', () => {
  const availableFonts = [
    {
      family: 'Poster Sans',
      sourceName: 'PosterSans-Regular.ttf',
      weight: '400' as const,
      style: 'normal' as const,
      kind: 'bundled' as const,
    },
    {
      family: 'Poster Sans',
      sourceName: 'PosterSans-BoldItalic.ttf',
      weight: '700' as const,
      style: 'italic' as const,
      kind: 'bundled' as const,
    },
    {
      family: 'Session Sans',
      sourceName: 'SessionSans-Italic.ttf',
      weight: '400' as const,
      style: 'italic' as const,
      kind: 'uploaded' as const,
    },
  ];

  it('finds missing non-system fonts by family and provenance', () => {
    expect(
      findMissingFonts(
        [
          { family: 'Arial', sourceName: 'Arial', kind: 'system' },
          { family: 'Poster Sans', sourceName: 'PosterSans-Regular.ttf', kind: 'bundled' },
          { family: 'Session Sans', sourceName: 'SessionSans-Italic.ttf', kind: 'uploaded' },
          { family: 'Ghost Font', sourceName: 'GhostFont.ttf', kind: 'uploaded' },
          { family: 'Ghost Font', sourceName: 'GhostFont.ttf', kind: 'uploaded' },
          { family: 'Missing Bundle', sourceName: 'MissingBundle.ttf', kind: 'bundled' },
        ],
        availableFonts,
      )
    ).toEqual(['Ghost Font', 'Missing Bundle']);
  });

  it('takes an imported font for a bundled one of its family, and not the other way round', () => {
    const imported: UploadedFont = { ...font('Gone.ttf', '400', 'normal'), family: 'Gone', kind: 'uploaded' };
    const bundled: UploadedFont = { ...font('Kept.ttf', '400', 'normal'), family: 'Kept', kind: 'bundled' };

    expect(
      findMissingFonts(
        [
          { family: 'Gone', sourceName: 'Gone-Regular.otf', kind: 'bundled' },
          { family: 'Kept', sourceName: 'Kept-Custom.ttf', kind: 'uploaded' },
        ],
        [imported, bundled],
      ),
    ).toEqual(['Kept']);
  });

  it('reports a family the document references by several files once, and when any one of them is not available', () => {
    const ghostFiles = [
      { family: 'Ghost Font', sourceName: 'GhostFont-Bold.ttf', kind: 'uploaded' as const },
      { family: 'Ghost Font', sourceName: 'GhostFont-Regular.ttf', kind: 'uploaded' as const },
    ];
    const sessionFiles = [
      { family: 'Session Sans', sourceName: 'SessionSans-Bold.ttf', kind: 'uploaded' as const },
      { family: 'Session Sans', sourceName: 'SessionSans-Italic.ttf', kind: 'uploaded' as const },
    ];

    // Session Sans has its italic file, but not the bold one a reference names:
    // bold text in it would be drawn from the italic, or faked.
    expect(findMissingFonts([...ghostFiles, ...sessionFiles], availableFonts)).toEqual(['Ghost Font', 'Session Sans']);
    expect(findMissingFonts(sessionFiles.slice(1), availableFonts)).toEqual([]);
  });
});

describe('a font whose own file did not load', () => {
  const barlowBold: UploadedFont = { family: 'Barlow', sourceName: 'Barlow-Bold.ttf', weight: '700', style: 'normal', kind: 'bundled' };
  const barlowRegular: UploadedFont = { ...barlowBold, sourceName: 'Barlow-Regular.ttf', weight: '400' };
  const barlowRef = { family: 'Barlow', sourceName: 'Barlow-Bold.ttf', kind: 'bundled' as const };
  const regular = { family: 'Barlow', weight: '400', style: 'normal' } as const;

  // Seen in a proof capture: Barlow-Regular.ttf failed to load, and regular
  // Barlow text was drawn with the Bold file's 700 face.
  it('counts as missing where a bundled file failed although another file of the family loaded', () => {
    expect(isVariantMissing(regular, [barlowRef], [barlowBold], [barlowRegular])).toBe(true);
    expect(isVariantMissing({ ...regular, weight: '700' }, [barlowRef], [barlowBold], [barlowRegular])).toBe(false);
  });

  it('does not count where another file has the failed file\'s weight and style', () => {
    const book: UploadedFont = { ...barlowRegular, sourceName: 'Barlow-Book.ttf' };
    expect(isVariantMissing(regular, [barlowRef], [barlowBold, book], [barlowRegular])).toBe(false);
  });

  it('counts as missing where the file a reference names did not register although another did', () => {
    const regularRef = { ...barlowRef, sourceName: 'Barlow-Regular.ttf' };
    expect(findMissingFonts([regularRef], [barlowBold])).toEqual(['Barlow']);
    expect(isVariantMissing(regular, [regularRef], [barlowBold], [])).toBe(true);
    // A variant nothing names, and nothing failed for, is faked or matched by the browser as ever.
    expect(isVariantMissing({ ...regular, style: 'italic' }, [regularRef], [barlowBold], [])).toBe(false);
  });

  // Seen in review: a failed Barlow-Italic.ttf had a Google Barlow Regular
  // downloaded, registered over the bundled one and stored. The document's
  // missing fonts count only the variants its references name; SVG export
  // checks the failed files for each variant it draws.
  it('does not make the family missing for a failed file of a variant no reference names', () => {
    const regularRef = { ...barlowRef, sourceName: 'Barlow-Regular.ttf' };
    addFailedFont({ ...barlowRegular, sourceName: 'Barlow-Italic.ttf', style: 'italic' });
    addFailedFont(barlowRegular);
    expect(findMissingFonts([regularRef], [barlowRegular, barlowBold])).toEqual([]);
    expect(findMissingFonts([barlowRef], [barlowBold])).toEqual([]);
    expect(isVariantMissing(regular, [barlowRef], [barlowBold])).toBe(true);
  });

  // B58: a Google import names its files with the family's spaces taken out
  // ("PTSans-Light.ttf") and the weight word as Google writes it ("ExtraLight"),
  // which do not parse back to the entry's own name.
  it.each([
    ['Barlow ExtraLight', 'Barlow-ExtraLight.ttf'],
    ['PT Sans Light', 'PTSans-Light.ttf'],
  ])("counts as missing where an imported entry's file did not register, for %s", (family, sourceName) => {
    const reference = { family, sourceName, kind: 'uploaded' as const };
    // The entry's italic file, which did register.
    const italic: UploadedFont = { ...reference, sourceName: sourceName.replace('.ttf', 'Italic.ttf'), weight: '400', style: 'italic' };
    expect(isVariantMissing({ family, weight: '400', style: 'normal' }, [reference], [italic], [])).toBe(true);
    expect(findMissingFonts([reference], [italic])).toEqual([family]);
  });

  it('keeps the bundled files that failed until the registry is reset', () => {
    addFailedFont(barlowRegular);
    expect(failedFonts()).toEqual([barlowRegular]);
    resetFontRegistry();
    expect(failedFonts()).toEqual([]);
  });
});
