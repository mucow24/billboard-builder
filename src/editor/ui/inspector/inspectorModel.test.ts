import { describe, expect, it } from 'vitest';

import {
  createGeneratorItem,
  createImageItem,
  createLineItem,
  createPolygonItem,
  createRectangleItem,
  createTextItem,
} from '../../document/documentDefaults';
import type { UploadedFont } from '../../document/documentTypes';
import { parseFontSourceName } from '../../fonts/fontModel';

import {
  buildFontOptions,
  formatDisplayedNumber,
  getInspectorHeadingSubtitle,
  getItemGlyph,
  getLayerPreviewStyle,
  getLayerPrimaryLabel,
  getLayerSecondaryLabel,
} from './inspectorModel';

describe('inspectorModel', () => {
  it('formats displayed numbers', () => {
    expect(formatDisplayedNumber(Number.NaN)).toBe('0');
    expect(formatDisplayedNumber(12.345, 1)).toBe('12.3');
  });

  it('labels an open polygon as a line and a closed one as a polygon', () => {
    const line = createLineItem({ stroke: '#ff0000ff' });
    const polygon = createPolygonItem({ fill: '#00ff00' });

    expect(getLayerPrimaryLabel(line)).toBe('Line');
    expect(getLayerPrimaryLabel(polygon)).toBe('Polygon');
    expect(getLayerPrimaryLabel(createPolygonItem({ closed: false }))).toBe('Line');
    expect(getItemGlyph(line)).toBe(getItemGlyph(createPolygonItem({ closed: false })));
    expect(getItemGlyph(line)).not.toBe(getItemGlyph(polygon));
    // A line has no fill to show: its stroke color on a dark chip.
    expect(getLayerPreviewStyle(line)).toEqual({
      background: 'rgba(12, 19, 32, 0.92)',
      borderColor: 'rgba(147, 168, 201, 0.26)',
      color: '#ff0000ff',
    });
    expect(getLayerPreviewStyle(polygon)).toMatchObject({ background: '#00ff00' });
  });

  it("shows a Scanlines layer's second color in its chip only while its gradient is on", () => {
    const scanlines = createGeneratorItem('scanlines', 1024, 768);
    expect(getLayerPreviewStyle(scanlines)).toEqual({
      background: 'rgba(12, 19, 32, 0.92)',
      borderColor: '#000000',
      color: '#000000',
    });

    const withGradient = { ...scanlines, generatorParams: { ...scanlines.generatorParams, scanlineGradient: true } };
    expect(getLayerPreviewStyle(withGradient)).toMatchObject({ background: '#30f2ff', color: '#000000' });
  });

  it('deduplicates system, session, and document fonts by family and kind, then sorts by family', () => {
    const options = buildFontOptions(
      [
        {
          family: 'Zulu Display',
          sourceName: 'ZuluDisplay.ttf',
          weight: '400',
          style: 'normal',
          kind: 'uploaded',
        },
        {
          family: 'Alpha Sans',
          sourceName: 'AlphaSans.ttf',
          weight: '400',
          style: 'normal',
          kind: 'uploaded',
        },
      ],
      [
        {
          family: 'Zulu Display',
          sourceName: 'ZuluDisplay.ttf',
          kind: 'uploaded',
        },
        {
          family: 'Arial',
          sourceName: 'Arial',
          kind: 'system',
        },
      ],
    );

    expect(options.filter((font) => font.family === 'Zulu Display')).toHaveLength(1);
    expect(options.some((font) => font.family === 'Arial')).toBe(true);
    expect(options.map((font) => font.family)).toEqual([
      'Alpha Sans',
      'Arial',
      'Georgia',
      'Helvetica',
      'Impact',
      'Tahoma',
      'Times New Roman',
      'Trebuchet MS',
      'Verdana',
      'Zulu Display',
    ]);
  });

  it('leaves the emoji fallback out of the available fonts, but not out of the document\'s', () => {
    const notoEmoji: UploadedFont = {
      family: 'Noto Emoji',
      sourceName: 'NotoEmoji-Regular.ttf',
      weight: '400',
      style: 'normal',
      kind: 'bundled',
    };
    const barlow: UploadedFont = { ...notoEmoji, family: 'Barlow', sourceName: 'Barlow-Regular.ttf' };

    const families = (options: ReturnType<typeof buildFontOptions>) => options.map((font) => font.family);
    expect(families(buildFontOptions([notoEmoji, barlow], []))).not.toContain('Noto Emoji');
    expect(families(buildFontOptions([notoEmoji, barlow], []))).toContain('Barlow');
    expect(
      families(
        buildFontOptions([notoEmoji], [{ family: 'Noto Emoji', sourceName: 'NotoEmoji-Regular.ttf', kind: 'bundled' }]),
      ),
    ).toContain('Noto Emoji');
  });

  it('gives fonts uploaded under different non-Latin file names a font menu entry each', () => {
    const first = parseFontSourceName('思源黑体.ttf');
    const second = parseFontSourceName('楷体.otf');

    const uploaded = buildFontOptions([{ ...first, kind: 'uploaded' }, { ...second, kind: 'uploaded' }], []).filter(
      (option) => option.kind === 'uploaded',
    );
    expect(uploaded.map((option) => option.family).sort()).toEqual([first.family, second.family].sort());
  });

  it('lists a Bold file as "<Family> Bold" only, and its family only while it has another file', () => {
    const file = (family: string, sourceName: string, weight: UploadedFont['weight']): UploadedFont => ({
      family,
      sourceName,
      weight,
      style: 'normal',
      kind: 'uploaded',
    });
    // The font list has a Bold file twice: as Foo's bold face and as "Foo Bold".
    const bold = [file('Foo', 'Foo-Bold.ttf', '700'), file('Foo Bold', 'Foo-Bold.ttf', '400')];
    const regular = file('Foo', 'Foo-Regular.ttf', '400');
    const fooFamilies = (options: ReturnType<typeof buildFontOptions>) =>
      options.map((font) => font.family).filter((family) => family.startsWith('Foo'));

    // Bold only: no plain "Foo", which would draw bold with Bold off.
    expect(fooFamilies(buildFontOptions(bold, []))).toEqual(['Foo Bold']);
    // A regular file joins: Foo is back, listed by that file.
    const withRegular = buildFontOptions([...bold, regular], []);
    expect(fooFamilies(withRegular)).toEqual(['Foo', 'Foo Bold']);
    expect(withRegular.find((font) => font.family === 'Foo')?.sourceName).toBe('Foo-Regular.ttf');
    // And gone again with it.
    expect(fooFamilies(buildFontOptions(bold, []))).toEqual(['Foo Bold']);
    // Nor with an Italic beside the Bold: upright text would still draw with the Bold file.
    const italic = { ...file('Foo', 'Foo-Italic.ttf', '400'), style: 'italic' as const };
    expect(fooFamilies(buildFontOptions([...bold, italic], []))).toEqual(['Foo Bold']);
    // A family that is all italic is listed all the same.
    expect(fooFamilies(buildFontOptions([italic], []))).toEqual(['Foo']);
    // A document whose text uses the plain family still lists it.
    expect(
      fooFamilies(buildFontOptions(bold, [{ family: 'Foo', sourceName: 'Foo-Bold.ttf', kind: 'uploaded' }])),
    ).toEqual(['Foo', 'Foo Bold']);
  });

  it('lists a family once however many of its files are available or referenced by the document', () => {
    const options = buildFontOptions(
      [
        {
          family: 'Persist Probe',
          sourceName: 'PersistProbe-Bold.otf',
          weight: '700',
          style: 'normal',
          kind: 'uploaded',
        },
        {
          family: 'Persist Probe',
          sourceName: 'PersistProbe-Regular.otf',
          weight: '400',
          style: 'normal',
          kind: 'uploaded',
        },
      ],
      [
        { family: 'Persist Probe', sourceName: 'PersistProbe-Bold.otf', kind: 'uploaded' },
        { family: 'Persist Probe', sourceName: 'PersistProbe-Regular.otf', kind: 'uploaded' },
        { family: 'Ghost Font', sourceName: 'GhostFont-Bold.ttf', kind: 'uploaded' },
        { family: 'Ghost Font', sourceName: 'GhostFont-Regular.ttf', kind: 'uploaded' },
      ],
    );

    // Listed by its regular file: the bold one is listed as "Persist Probe Bold".
    expect(options.filter((font) => font.family === 'Persist Probe')).toEqual([
      { family: 'Persist Probe', sourceName: 'PersistProbe-Regular.otf', kind: 'uploaded' },
    ]);
    // A family whose files are all missing stays selectable, also just once.
    expect(options.filter((font) => font.family === 'Ghost Font')).toEqual([
      { family: 'Ghost Font', sourceName: 'GhostFont-Bold.ttf', kind: 'uploaded' },
    ]);
  });

  it('derives layer metadata from canvas items', () => {
    const backItem = createRectangleItem({ fill: '#ff0000ff' });
    const frontItem = createTextItem({
      text: 'Headline goes here and keeps going',
    });
    const imageItem = createImageItem({
      src: 'data:image/png;base64,abc',
      mimeType: 'image/png',
      originalWidth: 20,
      originalHeight: 10,
    });

    expect(getLayerPrimaryLabel(backItem)).toBe('Rectangle');
    expect(getLayerSecondaryLabel(frontItem)).toContain('Headline goes here');
    // Rich text tags are not part of what the text says.
    expect(
      getLayerSecondaryLabel({
        ...frontItem,
        text: '<b>Big</b> <color=red>sale</color> <noparse><b></noparse> 1 < 2',
      } as typeof frontItem),
    ).toBe('“Big sale <b> 1 < 2”');
    expect(getLayerPreviewStyle(backItem)).toEqual({
      background: '#ff0000ff',
      borderColor: '#ff0000ff',
      borderWidth: '',
      color: '#ff0000ff',
    });
    expect(getLayerPreviewStyle(imageItem)).toEqual({});
    // A text's outline shows on its chip, as a rectangle's stroke does.
    expect(
      getLayerPreviewStyle({ ...frontItem, stroke: '#00ff00ff', strokeWidth: 4 } as typeof frontItem),
    ).toMatchObject({ borderColor: '#00ff00ff', borderWidth: '2px' });
    expect(getLayerPreviewStyle(frontItem)).toMatchObject({ borderWidth: '' });
  });

  it('returns null subtitle for shapes and text, filename for images, and "Generator" for generators', () => {
    expect(getInspectorHeadingSubtitle(createRectangleItem())).toBeNull();
    expect(getInspectorHeadingSubtitle(createTextItem())).toBeNull();
    expect(getInspectorHeadingSubtitle(createLineItem())).toBeNull();

    const defaultImage = createImageItem({
      src: 'data:image/png;base64,abc',
      mimeType: 'image/png',
      originalWidth: 10,
      originalHeight: 10,
    });
    expect(getInspectorHeadingSubtitle(defaultImage)).toBeNull();

    const namedImage = createImageItem({
      src: 'data:image/png;base64,abc',
      mimeType: 'image/png',
      originalWidth: 10,
      originalHeight: 10,
      name: 'photo.jpg',
    });
    expect(getInspectorHeadingSubtitle(namedImage)).toBe('photo.jpg');

    const generator = createGeneratorItem('noise', 1024, 768);
    expect(getInspectorHeadingSubtitle(generator)).toBe('Generator');
  });
});
