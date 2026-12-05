import { describe, expect, it } from 'vitest';

import {
  clampAlpha,
  hexColorChannels,
  normalizeHexColor,
  parseHexColor,
  toHexColorWithAlpha,
  toStoredHexColor,
} from './hexColor';

describe('the hex colour parser', () => {
  it.each([
    ['#f00', '#ff0000'],
    ['#F08', '#ff0088'],
    ['#f008', '#ff000088'],
    ['#336699', '#336699'],
    ['#AbCdEf', '#abcdef'],
    ['#33669980', '#33669980'],
    ['  #336699  ', '#336699'],
  ])('reads %j as %j', (value, expected) => {
    expect(normalizeHexColor(value)).toBe(expected);
  });

  it.each(['', '#', 'fff', '336699', '#ff', '#fffff', '#fffffff', '#fffffffff', '#ggg', '# fff', 'red', '00#0000'])(
    'reads %j as no colour',
    (value) => {
      expect(normalizeHexColor(value)).toBeNull();
      expect(hexColorChannels(value)).toBeNull();
    },
  );

  it('gives the channels from 0 to 255 and the alpha from 0 to 1', () => {
    expect(hexColorChannels('#f008')).toEqual({ r: 255, g: 0, b: 0, alpha: 0x88 / 255 });
    expect(hexColorChannels('#336699')).toEqual({ r: 0x33, g: 0x66, b: 0x99, alpha: 1 });
    expect(hexColorChannels('#33669900')).toEqual({ r: 0x33, g: 0x66, b: 0x99, alpha: 0 });
  });
});

describe('hexColor', () => {
  it('reads 3- and 4-digit colours as the colour they give, in the long form', () => {
    expect(parseHexColor('#fff')).toEqual({ hex: '#ffffff', alpha: 1 });
    expect(parseHexColor('#f008')).toEqual({ hex: '#ff0000', alpha: 0x88 / 255 });
    expect(toStoredHexColor('#fff')).toBe('#ffffffff');
    expect(toStoredHexColor('#f008')).toBe('#ff000088');
  });

  it('parses opaque and alpha hex colors into a canonical shape', () => {
    expect(parseHexColor('#336699')).toEqual({
      hex: '#336699',
      alpha: 1,
    });
    expect(parseHexColor('#33669980')).toEqual({
      hex: '#336699',
      alpha: 128 / 255,
    });
  });

  it('falls back to black for invalid colors and clamps alpha output', () => {
    expect(parseHexColor('not-a-color')).toEqual({
      hex: '#000000',
      alpha: 1,
    });
    expect(clampAlpha(-1)).toBe(0);
    expect(clampAlpha(2)).toBe(1);
    expect(toHexColorWithAlpha('#336699', 1.5)).toBe('#336699ff');
  });

  it('normalizes stored colors to lowercase eight-digit hex', () => {
    expect(toStoredHexColor('#336699')).toBe('#336699ff');
    expect(toStoredHexColor('#33669980')).toBe('#33669980');
  });
});
