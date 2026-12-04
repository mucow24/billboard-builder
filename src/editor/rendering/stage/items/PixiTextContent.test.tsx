import { StrictMode } from 'react';
import { act, render } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { createTextItem } from '../../../document/documentDefaults';
import type { TextCanvasItem } from '../../../document/documentTypes';
import { registerTestFont } from '../../../../test/registerTestFont';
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

// Under the test stub a container's ref is its DOM element: give it the two
// methods of Pixi's cacheAsTexture that the masked text calls.
declare global {
  interface HTMLElement {
    cacheAsTexture(options: { resolution: number }): void;
    updateCacheTexture(): void;
  }
}
beforeAll(() => {
  HTMLElement.prototype.cacheAsTexture = vi.fn();
  HTMLElement.prototype.updateCacheTexture = vi.fn();
});
afterAll(() => {
  delete (HTMLElement.prototype as Partial<HTMLElement>).cacheAsTexture;
  delete (HTMLElement.prototype as Partial<HTMLElement>).updateCacheTexture;
});

describe('PixiTextContent', () => {
  it('draws a plain text as one Pixi text at the zoom times the pixel ratio, wrapped by Pixi', () => {
    const { container } = render(show(item, 2, 1.25));
    const texts = propsOf(container, 'pixitext');
    expect(texts).toHaveLength(1);
    expect(texts[0]).toMatchObject({ text: 'Hello', resolution: 2.5 });
    expect(texts[0].style).toMatchObject({ wordWrap: true, whiteSpace: 'pre' });
  });

  it('draws an outlined text with a shadow as shadow, outline and fill, the lowest first', () => {
    const { container } = render(show({ ...item, stroke: '#ff0000', strokeWidth: 4, shadow }));
    expect(propsOf(container, 'pixitext').map((props) => props.alpha)).toEqual([0.5, 1, 1]);
  });

  it('draws underlines as rectangles of their own, outside any text texture', () => {
    const { container } = render(show({ ...item, underline: true }));
    expect(container.querySelectorAll('pixitext').length).toBeGreaterThan(0);
    expect(container.querySelectorAll('pixigraphics')).toHaveLength(1);
  });

  it('bakes a see-through gradient text anew on an edit, a colour change, a zoom and its font arriving', async () => {
    const fading = { ...item, gradientEnabled: true, fill: '#ff000080', secondaryFill: '#0000ff', gradientAngle: 135 };
    const { rerender } = render(show(fading));
    const baked = vi.mocked(HTMLElement.prototype.cacheAsTexture);
    const updated = vi.mocked(HTMLElement.prototype.updateCacheTexture);
    expect(baked).toHaveBeenLastCalledWith({ resolution: 1 });
    const before = updated.mock.calls.length;
    rerender(show({ ...fading, text: 'Hullo' }));
    expect(updated.mock.calls.length).toBeGreaterThan(before);
    const afterEdit = updated.mock.calls.length;
    rerender(show({ ...fading, text: 'Hullo', secondaryFill: '#00ff00' }));
    expect(updated.mock.calls.length).toBeGreaterThan(afterEdit);
    rerender(show({ ...fading, text: 'Hullo', secondaryFill: '#00ff00' }, 2));
    expect(baked).toHaveBeenLastCalledWith({ resolution: 2 });
    const afterZoom = updated.mock.calls.length;
    await act(async () => {
      registerTestFont('Content Sans');
    });
    expect(updated.mock.calls.length).toBeGreaterThan(afterZoom);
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
    // With an outline: shadow, outline and fill, only the fill masked.
    const outlined = render(show({ ...fading, stroke: '#00ff00', strokeWidth: 4 })).container;
    expect(propsOf(outlined, 'pixitext').map((props) => Boolean(props.mask))).toEqual([false, false, true]);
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
