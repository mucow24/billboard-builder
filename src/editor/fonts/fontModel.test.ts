import { describe, expect, it } from 'vitest';

import {
  createBundledFont,
  createUploadedFont,
  fontEntriesForFile,
  fontFamilyFromSourceName,
  parseFontSourceName,
  toFontReference,
} from './fontModel';
import { buildFontOptions } from '../ui/inspector/inspectorModel';

describe('font model', () => {
  describe('fontEntriesForFile', () => {
    it('makes a Bold file its family\'s bold face and a "<Family> Bold" entry at the regular weight', () => {
      expect(fontEntriesForFile(parseFontSourceName('Roboto-BoldItalic.ttf'))).toEqual([
        { family: 'Roboto', sourceName: 'Roboto-BoldItalic.ttf', weight: '700', style: 'italic' },
        { family: 'Roboto Bold', sourceName: 'Roboto-BoldItalic.ttf', weight: '400', style: 'italic' },
      ]);
    });

    it('keeps the fields it does not change, such as the kind of a registered font', () => {
      expect(
        fontEntriesForFile({ ...parseFontSourceName('Roboto-Bold.ttf'), kind: 'uploaded' as const })[1],
      ).toEqual({ family: 'Roboto Bold', sourceName: 'Roboto-Bold.ttf', weight: '400', style: 'normal', kind: 'uploaded' });
    });

    it('leaves every other file as the one entry it is', () => {
      for (const fileName of ['Roboto-Regular.ttf', 'Roboto-Italic.ttf', 'Roboto-SemiBold.ttf', 'Roboto-Black.ttf']) {
        const metadata = parseFontSourceName(fileName);
        expect(fontEntriesForFile(metadata)).toEqual([metadata]);
      }
    });

    it('gives the emoji fallback no second entry', () => {
      const metadata = parseFontSourceName('NotoEmoji-Bold.ttf');
      expect(fontEntriesForFile(metadata)).toEqual([metadata]);
    });
  });

  it('derives a readable font family from a source file name', () => {
    expect(fontFamilyFromSourceName('Acme-Sans_Bold.otf')).toBe('Acme Sans');
  });

  it('parses font family, weight, and style from source names', () => {
    expect(parseFontSourceName('InstrumentSerif-Regular.ttf')).toEqual({
      family: 'Instrument Serif',
      sourceName: 'InstrumentSerif-Regular.ttf',
      weight: '400',
      style: 'normal',
    });
    expect(parseFontSourceName('InstrumentSerif-BoldItalic.ttf')).toEqual({
      family: 'Instrument Serif',
      sourceName: 'InstrumentSerif-BoldItalic.ttf',
      weight: '700',
      style: 'italic',
    });
  });

  it.each([
    ['Roboto-SemiBold.ttf', 'Roboto SemiBold', 'normal'],
    ['Roboto-DemiBold.ttf', 'Roboto DemiBold', 'normal'],
    ['Roboto-ExtraBold.ttf', 'Roboto ExtraBold', 'normal'],
    ['Roboto-UltraBold.ttf', 'Roboto UltraBold', 'normal'],
    ['Roboto-SemiBoldItalic.ttf', 'Roboto SemiBold', 'italic'],
    ['Roboto-ExtraBoldItalic.ttf', 'Roboto ExtraBold', 'italic'],
    ['RobotoCondensed-ExtraBoldItalic.ttf', 'Roboto Condensed ExtraBold', 'italic'],
  ] as const)(
    'reads %s as a regular-weight face of its own entry, not as a bold',
    (sourceName, family, style) => {
      expect(parseFontSourceName(sourceName)).toEqual({
        family,
        sourceName,
        weight: '400',
        style,
      });
    }
  );

  it.each([
    ['Roboto Extra Bold.ttf', 'Roboto ExtraBold', 'normal'],
    ['Roboto-Semi-Bold.ttf', 'Roboto SemiBold', 'normal'],
    ['Roboto_Ultra_Bold_Italic.otf', 'Roboto UltraBold', 'italic'],
    ['roboto demi bold oblique.woff2', 'roboto demibold', 'italic'],
  ] as const)(
    'joins the weight word of %s into one word of the family name',
    (sourceName, family, style) => {
      expect(parseFontSourceName(sourceName)).toEqual({
        family,
        sourceName,
        weight: '400',
        style,
      });
    }
  );

  it('still reads "Bold" as bold when no word before it changes the weight', () => {
    expect(parseFontSourceName('Roboto-Bold.ttf')).toMatchObject({
      family: 'Roboto',
      weight: '700',
    });
    // "Semi" and "Extra" belong to the width here, not to "Bold".
    expect(parseFontSourceName('BarlowSemiCondensed-Bold.ttf')).toMatchObject({
      family: 'Barlow Semi Condensed',
      weight: '700',
    });
    expect(parseFontSourceName('FiraSansExtraCondensed-BoldItalic.ttf')).toMatchObject({
      family: 'Fira Sans Extra Condensed',
      weight: '700',
      style: 'italic',
    });
    expect(parseFontSourceName('BarlowSemiCondensed-SemiBold.ttf')).toMatchObject({
      family: 'Barlow Semi Condensed SemiBold',
      weight: '400',
    });
  });

  it('leaves weight words that are already one word, or do not end in "Bold", as they were', () => {
    expect(parseFontSourceName('Barlow-Extrabold.ttf')).toMatchObject({
      family: 'Barlow Extrabold',
      weight: '400',
    });
    expect(parseFontSourceName('Kodchasan-SemiboldItalic.ttf')).toMatchObject({
      family: 'Kodchasan Semibold',
      weight: '400',
      style: 'italic',
    });
    expect(parseFontSourceName('Barlow-ExtraLight.ttf')).toMatchObject({
      family: 'Barlow Extra Light',
      weight: '400',
    });
  });

  it('creates bundled and uploaded runtime fonts with explicit provenance', () => {
    const metadata = parseFontSourceName('PosterSans-Bold.ttf');

    expect(createBundledFont(metadata)).toEqual({
      family: 'Poster Sans',
      sourceName: 'PosterSans-Bold.ttf',
      weight: '700',
      style: 'normal',
      kind: 'bundled',
    });
    expect(createUploadedFont(metadata)).toEqual({
      family: 'Poster Sans',
      sourceName: 'PosterSans-Bold.ttf',
      weight: '700',
      style: 'normal',
      kind: 'uploaded',
    });
  });

  it('creates document font references that preserve runtime provenance', () => {
    expect(
      toFontReference({
        family: 'Session Sans',
        sourceName: 'SessionSans.ttf',
        weight: '400',
        style: 'normal',
        kind: 'uploaded',
      })
    ).toEqual({
      family: 'Session Sans',
      sourceName: 'SessionSans.ttf',
      kind: 'uploaded',
    });

    expect(
      toFontReference({
        family: 'Arizonia',
        sourceName: 'Arizonia-Regular.ttf',
        weight: '400',
        style: 'normal',
        kind: 'bundled',
      })
    ).toEqual({
      family: 'Arizonia',
      sourceName: 'Arizonia-Regular.ttf',
      kind: 'bundled',
    });
  });
});

describe('parseFontSourceName family names', () => {
  it.each([
    ['Café Script.ttf', 'Café Script', '400'],
    ['Åland Regular.ttf', 'Åland', '400'],
    ['Ünlü-Bold.ttf', 'Ünlü', '700'],
    ['ÜnlüBold.ttf', 'Ünlü', '700'],
    ['思源黑体.ttf', '思源黑体', '400'],
    ['楷体-Bold.otf', '楷体', '700'],
  ])('keeps the letters of %s that are not ASCII', (fileName, family, weight) => {
    expect(parseFontSourceName(fileName)).toMatchObject({ family, weight });
  });

  it('gives different non-Latin file names different families, and each its own font menu entry', () => {
    const first = parseFontSourceName('思源黑体.ttf');
    const second = parseFontSourceName('楷体.otf');
    expect(first.family).not.toBe(second.family);

    const uploaded = buildFontOptions([createUploadedFont(first), createUploadedFont(second)], []).filter(
      (option) => option.kind === 'uploaded',
    );
    expect(uploaded.map((option) => option.family).sort()).toEqual([first.family, second.family].sort());
  });
});
