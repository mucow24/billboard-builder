import { render } from '@testing-library/react';
import { Texture } from 'pixi.js';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { watchFrameRequests } from '../../../../test/frameRequests';
import { createImageItem } from '../../../document/documentDefaults';
import { canvasTexture } from './canvasTexture';
import { drawImagePlaceholder } from './imagePlaceholder';
import { imageTextureOf, useLoadedImage, type LoadedImage } from './imageStore';
import { PixiImageContent } from './PixiImageContent';

vi.mock(import('./imageStore'), async (importOriginal) => ({
  ...(await importOriginal()),
  useLoadedImage: vi.fn(),
  imageTextureOf: vi.fn(),
}));
vi.mock(import('./canvasTexture'), async (importOriginal) => {
  const original = await importOriginal();
  return { ...original, canvasTexture: vi.fn(original.canvasTexture) };
});
vi.mock(import('./imagePlaceholder'), async (importOriginal) => {
  const original = await importOriginal();
  return { ...original, drawImagePlaceholder: vi.fn(original.drawImagePlaceholder) };
});

const item = createImageItem({ src: '/photo.png', mimeType: 'image/png', originalWidth: 40, originalHeight: 20 });
const texture = new Texture();

function show(image: LoadedImage) {
  vi.mocked(useLoadedImage).mockReturnValue(image);
  return render(<PixiImageContent item={item} zoom={1} devicePixelRatio={1} adjustmentsOnItem={false} />);
}

/** The status each placeholder drawn so far was drawn for. */
const placeholders = () => vi.mocked(drawImagePlaceholder).mock.calls.map(([, status]) => status);

/** The draw callback of the only Pixi Graphics rendered, run on a Graphics of its own. */
function runDraw(container: HTMLElement) {
  const [element] = container.querySelectorAll('pixigraphics');
  const draw = Object.entries(element).find(([key]) => key.startsWith('__reactProps'))?.[1] as { draw: (g: unknown) => void };
  draw.draw({ clear: vi.fn(), rect: vi.fn(), fill: vi.fn(), stroke: vi.fn(), moveTo: () => ({ lineTo: () => ({ moveTo: () => ({ lineTo: vi.fn() }) }) }) });
}

beforeEach(() => {
  vi.mocked(drawImagePlaceholder).mockClear();
  vi.mocked(imageTextureOf).mockReturnValue(texture);
});

describe('PixiImageContent', () => {
  it('shows a loaded image as its picture, with no placeholder: the screen and an export of a healthy document alike', () => {
    const element = document.createElement('img');
    const { container } = show({ status: 'ready', element });
    expect(container.querySelectorAll('pixisprite')).toHaveLength(1);
    // The one Graphics is the clip mask.
    runDraw(container);
    expect(placeholders()).toEqual([]);
  });

  // Pixi does not record one list of filters given in place of another (`drawOnChange`).
  it('asks the stage for a frame when its colour adjustments are others, and for none while they stay', () => {
    vi.mocked(useLoadedImage).mockReturnValue({ status: 'ready', element: document.createElement('img') });
    const tinted = (tintStrength: number) => ({ ...item, adjustments: { ...item.adjustments, tintColor: '#ff0000', tintStrength } });
    const showTinted = (shown: typeof item) => <PixiImageContent item={shown} zoom={1} devicePixelRatio={1} adjustmentsOnItem={false} />;
    const strong = tinted(100);
    const { rerender } = render(showTinted(strong));
    const frameAsked = watchFrameRequests();
    rerender(showTinted({ ...strong, x: strong.x + 10 }));
    expect(frameAsked()).toBe(false);

    rerender(showTinted(tinted(20)));
    expect(frameAsked()).toBe(true);
  });

  it('shows the loading box while the image loads', () => {
    const { container } = show({ status: 'loading' });
    expect(container.querySelectorAll('pixisprite')).toHaveLength(0);
    runDraw(container);
    expect(placeholders()).toEqual(['loading']);
  });

  it('shows the broken-image marker once the image has failed', () => {
    const { container } = show({ status: 'error' });
    expect(container.querySelectorAll('pixisprite')).toHaveLength(0);
    runDraw(container);
    expect(placeholders()).toEqual(['error']);
  });
});

describe('PixiImageContent with an SVG source', () => {
  const svg = createImageItem({ src: 'data:image/svg+xml,<svg/>', mimeType: 'image/svg+xml', originalWidth: 40, originalHeight: 20 });
  const made = vi.mocked(canvasTexture);
  /** Every raster texture made so far, with its canvas. */
  const rasters = () =>
    made.mock.results.flatMap((result, index) =>
      result.type === 'return' ? [{ texture: result.value, canvas: made.mock.calls[index][0] }] : [],
    );
  const freed = ({ texture, canvas }: { texture: Texture; canvas: HTMLCanvasElement }) =>
    texture.destroyed && canvas.width === 0;

  function showSvg(shown: typeof svg) {
    vi.mocked(useLoadedImage).mockReturnValue({ status: 'ready', element: document.createElement('img') });
    return <PixiImageContent item={shown} zoom={1} devicePixelRatio={1} adjustmentsOnItem={false} />;
  }

  beforeEach(() => {
    made.mockClear();
    vi.mocked(imageTextureOf).mockClear();
  });

  it('shows a raster of its own, not the store texture, and frees it on unmount', () => {
    const { container, unmount } = render(showSvg(svg));
    expect(container.querySelectorAll('pixisprite')).toHaveLength(1);
    expect(rasters()).toHaveLength(1);
    expect(imageTextureOf).not.toHaveBeenCalled();
    const [raster] = rasters();
    expect(freed(raster)).toBe(false);

    unmount();
    expect(freed(raster)).toBe(true);
  });

  it('draws a new raster for a new source, and frees the old one', () => {
    const { rerender } = render(showSvg(svg));
    rerender(showSvg({ ...svg, src: 'data:image/svg+xml,<svg id="b"/>' }));
    const all = rasters();
    expect(all.length).toBeGreaterThanOrEqual(2);
    expect(all.filter((raster) => !freed(raster))).toHaveLength(1);
  });
});