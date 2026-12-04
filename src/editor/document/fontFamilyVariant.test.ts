import { describe, expect, it } from 'vitest';

import { splitFontFamilyVariant } from './fontFamilyVariant';

describe('splitFontFamilyVariant', () => {
  it('leaves a name without a weight word whole', () => {
    expect(splitFontFamilyVariant('Playfair Display')).toEqual({
      base: 'Playfair Display',
      variant: null,
      weight: 400,
    });
  });

  it('takes the weight word off the end, however it is spaced or cased', () => {
    expect(splitFontFamilyVariant('Barlow Extra Light')).toEqual({
      base: 'Barlow',
      variant: 'Extra Light',
      weight: 200,
    });
    expect(splitFontFamilyVariant('Roboto ExtraLight')).toMatchObject({
      base: 'Roboto',
      variant: 'ExtraLight',
      weight: 200,
    });
    expect(splitFontFamilyVariant('Barlow Extrabold')).toMatchObject({
      base: 'Barlow',
      variant: 'Extrabold',
      weight: 800,
    });
    expect(splitFontFamilyVariant('Playfair Display SC Black')).toMatchObject({
      base: 'Playfair Display SC',
      variant: 'Black',
      weight: 900,
    });
  });

  it('only reads a weight word that is the last word of the name', () => {
    expect(splitFontFamilyVariant('Black Ops One').variant).toBeNull();
    expect(splitFontFamilyVariant('Zilla Slab Highlight').variant).toBeNull();
    expect(splitFontFamilyVariant('Light').variant).toBeNull();
    expect(splitFontFamilyVariant('Barlow Condensed').variant).toBeNull();
  });

  it('treats bold as a weight of its own, apart from the other bold words', () => {
    expect(splitFontFamilyVariant('Example Bold')).toEqual({
      base: 'Example',
      variant: 'Bold',
      weight: 700,
    });
    expect(splitFontFamilyVariant('Example Semi Bold')).toEqual({
      base: 'Example',
      variant: 'Semi Bold',
      weight: 600,
    });
    expect(splitFontFamilyVariant('Example ExtraBold').weight).toBe(800);
    expect(splitFontFamilyVariant('Boldonse').variant).toBeNull();
  });
});
