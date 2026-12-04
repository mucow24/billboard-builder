import { render } from '@testing-library/react';
import { Texture } from 'pixi.js';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { createImageItem } from '../../../document/documentDefaults';
import { drawImagePlaceholder } from './imagePlaceholder';
import { imageTextureOf, useLoadedImage, type LoadedImage } from './imageStore';
import { PixiImageContent } from './PixiImageContent';

vi.mock(import('./imageStore'), async (importOriginal) => ({
  ...(await importOriginal()),
  useLoadedImage: vi.fn(),
  imageTextureOf: vi.fn(),
}));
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

  it('shows the loading box while the image loads', () => {
    const { container } = show({ status: 'loading' });
    expect(container.querySelectorAll('pixisprite')).toHaveLength(0);
    runDraw(container);
    expect(placeholders()).toEqual(['loading']);
  });

  it('shows the red crossed box once the image has failed', () => {
    const { container } = show({ status: 'error' });
    expect(container.querySelectorAll('pixisprite')).toHaveLength(0);
    runDraw(container);
    expect(placeholders()).toEqual(['error']);
  });
});
