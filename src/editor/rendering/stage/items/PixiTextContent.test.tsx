import { StrictMode } from 'react';
import { act, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { CanvasTextMetrics, type Texture } from 'pixi.js';

import { watchFrameRequests } from '../../../../test/frameRequests';
import { createTextItem } from '../../../document/documentDefaults';
import { EMOJI_FALLBACK_FAMILY } from '../../../document/emojiFallbackFamily';
import { addRegisteredFont } from '../../../fonts/fontRegistry';
import type { TextCanvasItem } from '../../../document/documentTypes';
import { TextPictureContent } from './combinedTextPicture';
import { PixiTextContent } from './PixiTextContent';
import { rasteriseRichTextShadow } from './richTextShadow';

vi.mock(import('./richTextShadow'), async (importOriginal) => {
  const original = await importOriginal();
  return { ...original, rasteriseRichTextShadow: vi.fn(original.rasteriseRichTextShadow) };
});

const drawn = vi.mocked(rasteriseRichTextShadow);

/** Every shadow canvas drawn so far, in order. */
const shadowCanvases = (): HTMLCanvasElement[] =>
  drawn.mock.results.flatMap((result) => (result.type === 'return' && result.value ? [result.value.canvas] : []));

const freed = (canvas: HTMLCanvasElement) => canvas.width === 0 && canvas.height === 0;

const item = createTextItem({ text: 'Hello', fontFamily: 'Content Sans', fill: '#112233' });
const shadow = { color: '#000000', blur: 4, offsetX: 3, offsetY: 3, opacity: 0.5 };

function show(shown: TextCanvasItem, zoom = 1, devicePixelRatio = 1) {
  return <PixiTextContent item={shown} zoom={zoom} devicePixelRatio={devicePixelRatio} />;
}

/** The props React gave each element of `tag`. */
function propsOf(root: HTMLElement, tag: string) {
  return [...root.querySelectorAll(tag)].map(
    (element) =>
      Object.entries(element).find(([key]) => key.startsWith('__reactProps'))?.[1] as Record<string, unknown>,
  );
}

afterEach(() => {
  drawn.mockClear();
});

describe('PixiTextContent', () => {
  it('draws a plain text as one Pixi text at the zoom times the pixel ratio', () => {
    const { container } = render(show(item, 2, 1.25));
    const texts = propsOf(container, 'pixitext');
    expect(texts).toHaveLength(1);
    expect(texts[0]).toMatchObject({ text: 'Hello', resolution: 2.5 });
    expect(texts[0].style).toMatchObject({ wordWrap: false, whiteSpace: 'pre' });
  });

  // One line breaker: Pixi is given the lines `wrapText` breaks the text into
  // (which the measured height and SVG export use), and wraps nothing itself;
  // centred lines are placed inside the box by the text's place, on whole texels.
  it("hands Pixi the text broken into our line breaker's lines, and centres them in the box", () => {
    // The fake font: 0.6 of the size per character, so 30 px a word of five at 10 px.
    const narrow = { ...item, text: 'aaaaa bbbbb ccccc', fontSize: 10, width: 76, height: 60, align: 'center' as const };
    const padded = { ...narrow, padding: { top: 0, right: 0, bottom: 0, left: 0 } };
    const [text] = propsOf(render(show(padded)).container, 'pixitext');
    expect(text.text).toBe(['aaaaa bbbbb', 'ccccc'].join(String.fromCharCode(10)));
    // The widest line (66 px) centred in 76: 5 px in.
    expect(text.x).toBe(5);
  });

  it('draws an outlined text with a shadow as shadow, outline and fill, the lowest first', () => {
    // The shadow is one image under the outline and the fill, see-through (B23)
    // or opaque (B41): cast from both together, it is no darker where they overlap.
    for (const opacity of [1, 0.5]) {
      const { container } = render(show({ ...item, stroke: '#ff0000', strokeWidth: 4, shadow: { ...shadow, opacity } }));
      expect(propsOf(container, 'pixitext').map((props) => props.alpha)).toEqual([1, 1]);
      expect(propsOf(container, 'pixisprite').map((props) => props.alpha)).toEqual([opacity]);
      expect(container.firstElementChild?.tagName.toLowerCase()).toBe('pixisprite');
    }
  });

  it('draws underlines as rectangles of their own, outside any text texture', () => {
    const { container } = render(show({ ...item, underline: true }));
    expect(container.querySelectorAll('pixitext').length).toBeGreaterThan(0);
    expect(container.querySelectorAll('pixigraphics')).toHaveLength(1);
  });

  it('fades only the fill of a see-through gradient, by a mask, with its shadow and outline in texts of their own', () => {
    const fading = {
      ...item,
      gradientEnabled: true,
      fill: '#ff000080',
      secondaryFill: '#0000ff',
      gradientAngle: 135,
      shadow: { ...shadow, opacity: 1 },
    };
    // Without an outline the fill's text casts the shadow: it moves into an unmasked text of its own.
    const plain = render(show(fading)).container;
    expect(propsOf(plain, 'pixitext').map((props) => [Boolean(props.mask), 'dropShadow' in (props.style as object)])).toEqual([
      [false, true],
      [true, false],
    ]);
    expect(plain.querySelectorAll('pixisprite')).toHaveLength(1);
    // With an outline: outline and fill, only the fill masked, and the shadow one image (B41).
    const outlined = render(show({ ...fading, stroke: '#00ff00', strokeWidth: 4 })).container;
    expect(propsOf(outlined, 'pixitext').map((props) => Boolean(props.mask))).toEqual([false, true]);
    expect(outlined.querySelectorAll('pixisprite')).toHaveLength(2);
  });

  // Importing the module does nothing: Pixi's text metrics follow the fonts
  // only while a text is shown, through one listener for all of them.
  it("drops Pixi's text metrics on a font registration only while texts are mounted", () => {
    const cleared = vi.spyOn(CanvasTextMetrics, 'clearMetrics');
    const register = (n: number) =>
      addRegisteredFont(
        { family: `Late ${n}`, sourceName: `late-${n}.ttf`, weight: '400', style: 'normal', kind: 'uploaded' },
        { bytes: new ArrayBuffer(4) },
      );
    register(1);
    expect(cleared).not.toHaveBeenCalled();
    const first = render(show(item));
    const second = render(show({ ...item, text: 'Other' }));
    register(2);
    expect(cleared).toHaveBeenCalledTimes(1);
    first.unmount();
    register(3);
    expect(cleared).toHaveBeenCalledTimes(2);
    // The last text dropped them as it went: fonts may register while none is shown.
    second.unmount();
    expect(cleared).toHaveBeenCalledTimes(3);
    register(4);
    expect(cleared).toHaveBeenCalledTimes(3);
    cleared.mockRestore();
  });

  // B29: a gradient's colour strip was made anew on every draw and never
  // freed (Pixi's texture GC took it a minute later). Text borrows one strip
  // per pair of colours, as shapes do, freed with the text.
  it('lends every draw of a gradient text one colour strip, and frees it with the text', () => {
    const gradientText = { ...item, gradientEnabled: true, fill: '#ff0000', secondaryFill: '#0000ff', underline: true };
    const stripOf = (root: HTMLElement) => (propsOf(root, 'pixitext')[0].style as { fill: { texture: Texture } }).fill.texture;
    const { container, rerender, unmount } = render(show(gradientText));
    const strip = stripOf(container);
    expect(strip).toBeTruthy();
    rerender(show({ ...gradientText, text: 'Hullo' }));
    rerender(show({ ...gradientText, text: 'Hullo' }, 2));
    expect(stripOf(container)).toBe(strip);
    unmount();
    expect(strip.destroyed).toBe(true);
  });

  // B22: the outline of the glyphs and of an underline are faded once, as a
  // whole, so that a see-through outline is no darker where they cross.
  it('fades a see-through outline of glyphs and lines once, together, and an opaque one not at all', () => {
    const underlined = { ...item, text: 'gyp', underline: true, stroke: '#ff000080', strokeWidth: 4 };
    const { container } = render(show(underlined));
    const groups = propsOf(container, 'pixicontainer');
    expect(groups).toHaveLength(1);
    const [fade] = groups[0].filters as { alpha: number }[];
    expect(fade.alpha).toBeCloseTo(0.5, 2);
    const group = container.querySelector<HTMLElement>('pixicontainer')!;
    expect(propsOf(group, 'pixitext').map((props) => props.alpha)).toEqual([1]);
    expect(propsOf(group, 'pixigraphics').map((props) => props.alpha)).toEqual([1]);
    // The fill and its lines are outside it.
    expect(propsOf(container, 'pixitext')).toHaveLength(2);
    const opaque = render(show({ ...underlined, stroke: '#ff0000' })).container;
    expect(opaque.querySelectorAll('pixicontainer')).toHaveLength(0);
  });

  // Pixi does not record one list of filters given in place of another (`drawOnChange`).
  it('asks the stage for a frame when the outline fades by another amount, and for none when the text only moves', () => {
    const underlined = { ...item, text: 'gyp', underline: true, stroke: '#ff000080', strokeWidth: 4 };
    const { rerender } = render(show(underlined));
    const frameAsked = watchFrameRequests();
    rerender(show({ ...underlined, x: underlined.x + 10 }));
    expect(frameAsked()).toBe(false);

    rerender(show({ ...underlined, stroke: '#ff0000c0' }));
    expect(frameAsked()).toBe(true);
  });

  // Below 100% the text is shown as one picture, drawn again after a frame.
  it('tells the picture of its layers that its content changed, and asks the stage for the frame', () => {
    const content = { changed: false };
    const inPicture = (shown: TextCanvasItem) => <TextPictureContent.Provider value={content}>{show(shown)}</TextPictureContent.Provider>;
    const { rerender } = render(inPicture(item));
    content.changed = false;
    const frameAsked = watchFrameRequests();
    rerender(inPicture({ ...item, x: item.x + 10 }));
    expect([content.changed, frameAsked()]).toEqual([false, false]);

    rerender(inPicture({ ...item, text: 'Hello again' }));
    expect([content.changed, frameAsked()]).toEqual([true, true]);
  });

  // B25: a drag gives the item a new place on every step, which draws nothing
  // new; a new style would have Pixi rasterise the text again.
  it('gives Pixi the same styles when the item is only moved or turned, and new ones when it changes', () => {
    const styles = (root: HTMLElement) => propsOf(root, 'pixitext').map((props) => props.style);
    const outlined = { ...item, stroke: '#ff0000', strokeWidth: 4, shadow };
    const { container, rerender } = render(show(outlined));
    const before = styles(container);
    rerender(show({ ...outlined, x: outlined.x + 13, y: outlined.y - 7, rotation: 30 }));
    expect(styles(container)).toHaveLength(2);
    styles(container).forEach((style, index) => expect(style).toBe(before[index]));
    rerender(show({ ...outlined, x: outlined.x + 13, y: outlined.y - 7, rotation: 30, text: 'Hullo' }));
    styles(container).forEach((style, index) => expect(style).not.toBe(before[index]));
  });

  // PR 5's case: a canvas texture built with a resolution of 1.875 or 3.75
  // could clear its own canvas (canvasTexture.test.ts). The resolution is
  // carried by the sprite instead, whose texture stays at resolution 1.
  it.each([
    [1.875, 1],
    [1.875, 2],
  ])('scales the shadow image of tagged text by 1 / its resolution at zoom %s and pixel ratio %s', (zoom, ratio) => {
    const { container } = render(show({ ...item, text: 'Hel<b>lo</b>', shadow }, zoom, ratio));
    const image = drawn.mock.results.at(-1)?.value;
    expect(image?.resolution).toBeGreaterThan(1);
    const [sprite] = propsOf(container, 'pixisprite');
    expect(sprite.scale).toBe(1 / image.resolution);
    expect((sprite.texture as Texture).source.resolution).toBe(1);
  });

  // FL-15: a text with no character the emoji fallback may draw is not drawn
  // anew when the fallback arrives; edited to have one, it follows the
  // fallback from then on. A new style is a new rasterisation.
  describe('the emoji fallback', () => {
    const styleOf = (root: HTMLElement) => propsOf(root, 'pixitext')[0]?.style;
    let faces = 0;
    const registerEmojiFallback = () =>
      act(() => {
        faces += 1;
        addRegisteredFont(
          {
            family: EMOJI_FALLBACK_FAMILY,
            sourceName: `NotoEmoji-${faces}.ttf`,
            weight: '400',
            style: 'normal',
            kind: 'uploaded',
          },
          { bytes: new ArrayBuffer(4) },
        );
      });
    const withEmoji = { ...item, text: `Hello ${String.fromCodePoint(0x1f389)}` };

    it('redraws a text edited to have an emoji when the fallback arrives after the edit', () => {
      const { container, rerender } = render(show(item));
      rerender(show(withEmoji));
      const edited = styleOf(container);

      registerEmojiFallback();
      expect(styleOf(container)).not.toBe(edited);
    });

    it('draws a text edited to have an emoji at once when the fallback arrived before the edit', () => {
      const { container, rerender } = render(show(item));
      const plain = styleOf(container);
      registerEmojiFallback();
      expect(styleOf(container), 'ASCII text is not drawn anew').toBe(plain);

      rerender(show(withEmoji));
      const edited = styleOf(container);
      expect(edited).not.toBe(plain);
      // From the edit on it follows the fallback.
      registerEmojiFallback();
      expect(styleOf(container)).not.toBe(edited);
    });
  });

  it('casts the shadow of tagged text as one image, and frees every image but the one shown under strict mode', () => {
    const tagged = { ...item, text: 'Hel<b>lo</b>', shadow };
    const strict = (shown: TextCanvasItem, zoom = 1) => <StrictMode>{show(shown, zoom)}</StrictMode>;
    const { container, rerender, unmount } = render(strict(tagged));
    rerender(strict({ ...tagged, text: 'Hul<b>lo</b>' }));
    rerender(strict({ ...tagged, text: 'Hul<b>lo</b>' }, 2));
    expect(container.querySelectorAll('pixisprite')).toHaveLength(1);
    const all = shadowCanvases();
    expect(all.length).toBeGreaterThan(3);
    expect(all.filter((canvas) => !freed(canvas))).toHaveLength(1);

    unmount();
    expect(all.filter((canvas) => !freed(canvas))).toEqual([]);
  });
});
