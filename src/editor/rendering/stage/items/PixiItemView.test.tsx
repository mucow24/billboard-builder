import { render } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { watchFrameRequests } from '../../../../test/frameRequests';
import { AlphaFilter } from 'pixi.js';

import {
  createDefaultProjectDocument,
  createImageItem,
  createRectangleItem,
  createTextItem,
} from '../../../document/documentDefaults';
import { createGroupNode } from '../../../document/sceneGraph';
import { buildRenderableCanvasItems } from '../../interaction/renderAdapter';
import type { RenderableCanvasItem } from '../../interaction/renderAdapter';
import { ClampingBlurFilter } from '../filters/clampingBlurFilter';
import { useImageBroken, useLoadedImage } from './imageStore';
import { PixiItemView } from './PixiItemView';

vi.mock(import('./imageStore'), async (importOriginal) => ({
  ...(await importOriginal()),
  useImageBroken: vi.fn(),
  useLoadedImage: vi.fn(),
}));

function imageItem(overrides: Partial<RenderableCanvasItem> = {}): RenderableCanvasItem {
  return {
    ...createImageItem({ src: '/logo.png', mimeType: 'image/png', originalWidth: 40, originalHeight: 20 }),
    groupPath: [],
    selectableNodeId: 'logo',
    ...overrides,
  } as RenderableCanvasItem;
}

function setBroken(broken: boolean) {
  vi.mocked(useImageBroken).mockReturnValue(broken);
  vi.mocked(useLoadedImage).mockReturnValue(
    broken ? { status: 'error' } : { status: 'ready', element: document.createElement('img') },
  );
}

const view = (item: RenderableCanvasItem, zoom = 1) => (
  <PixiItemView
    canvasWidth={1000}
    canvasHeight={1000}
    devicePixelRatio={1}
    item={item}
    onPress={vi.fn()}
    onItemHoverChange={vi.fn()}
    rasterZoom={zoom}
    zoom={zoom}
  />
);

/** The props React gave the item's own container. */
function containerProps(root: HTMLElement) {
  const [element] = root.querySelectorAll('pixicontainer');
  return Object.entries(element).find(([key]) => key.startsWith('__reactProps'))?.[1] as {
    alpha: number;
    filters: unknown[] | undefined;
    x: number;
    y: number;
    rotation: number;
    hitArea: { contains(x: number, y: number): boolean };
  };
}

beforeEach(() => {
  vi.mocked(useImageBroken).mockReset();
  vi.mocked(useLoadedImage).mockReset();
});

describe('PixiItemView of a broken image', () => {
  it('draws the marker at full strength whatever the item opacity, where the item is', () => {
    setBroken(true);
    const props = containerProps(render(view(imageItem({ opacity: 0.2, x: 30, y: 40, rotation: 90 }))).container);
    expect(props.alpha).toBe(1);
    expect(props).toMatchObject({ x: 30, y: 40, rotation: Math.PI / 2 });
  });

  it('gives a blurred and shadowed broken image no filter', () => {
    setBroken(true);
    const shadow = { color: '#000000', blur: 8, offsetX: 4, offsetY: 4, opacity: 0.6 };
    const props = containerProps(render(view(imageItem({ blurRadius: 6, shadow }))).container);
    expect(props.filters).toBeUndefined();
  });

  it('shows the marker for an image at opacity 0 (which the exports refuse too: brokenImages.test.ts)', () => {
    setBroken(true);
    expect(containerProps(render(view(imageItem({ opacity: 0 }))).container).alpha).toBe(1);
  });

  it('draws the marker at full strength inside a group at opacity 0: a group at 0 fades nothing as one, its opacity is in the item opacity', () => {
    setBroken(true);
    const group = { ...createGroupNode([createImageItem({ src: '/logo.png', mimeType: 'image/png', originalWidth: 40, originalHeight: 20 })]), opacity: 0 };
    const [item] = buildRenderableCanvasItems({ ...createDefaultProjectDocument(), nodes: [group] }, []);
    expect(item.opacity).toBe(0);
    expect(containerProps(render(view(item)).container).alpha).toBe(1);
  });
  it('takes the item opacity and filters back once the image loads after all', () => {
    setBroken(true);
    const item = imageItem({ opacity: 0.4, blurRadius: 6 });
    const { container, rerender } = render(view(item));
    expect(containerProps(container)).toMatchObject({ alpha: 1, filters: undefined });

    setBroken(false);
    rerender(view({ ...item }));
    const props = containerProps(container);
    expect(props.alpha).toBe(0.4);
    expect(props.filters).toHaveLength(1);
    expect(props.filters?.[0]).toBeInstanceOf(ClampingBlurFilter);
  });

  it('leaves a loaded image its opacity and filters', () => {
    setBroken(false);
    const props = containerProps(render(view(imageItem({ opacity: 0.4, blurRadius: 6 }))).container);
    expect(props.alpha).toBe(0.4);
    expect(props.filters).toHaveLength(1);
  });
});

describe('PixiItemView of an item with filters', () => {
  // Pixi records a first filter and the last one gone, not one list in place
  // of another, nor a filter's settings (`drawOnChange`).
  it('asks the stage for a frame when its filters are others or are set for another zoom, and for none when it only moves', () => {
    setBroken(false);
    const item = imageItem({ blurRadius: 6 });
    const { container, rerender } = render(view(item));
    const [blur] = containerProps(container).filters ?? [];
    const frameAsked = watchFrameRequests();

    rerender(view({ ...item, x: item.x + 10 }));
    expect(containerProps(container).filters?.[0]).toBe(blur);
    expect(frameAsked()).toBe(false);

    rerender(view({ ...item, blurRadius: 12 }));
    expect(containerProps(container).filters?.[0]).not.toBe(blur);
    expect(frameAsked()).toBe(true);

    rerender(view({ ...item, blurRadius: 12 }, 2));
    expect(frameAsked()).toBe(true);
  });
});

describe('PixiItemView of a faded item', () => {
  const rectangle = (overrides: Partial<RenderableCanvasItem> = {}) =>
    ({ ...createRectangleItem({ stroke: '#0000ff', strokeWidth: 8 }), groupPath: [], selectableNodeId: 'r', ...overrides }) as RenderableCanvasItem;

  it('fades an item of more than one layer as one picture: alpha 1 and a fade filter last', () => {
    setBroken(false);
    const props = containerProps(render(view(rectangle({ opacity: 0.4, blurRadius: 6 }))).container);
    expect(props.alpha).toBe(1);
    expect(props.filters).toHaveLength(2);
    expect(props.filters?.[0]).toBeInstanceOf(ClampingBlurFilter);
    expect(props.filters?.[1]).toBeInstanceOf(AlphaFilter);
    expect((props.filters?.[1] as AlphaFilter).alpha).toBe(0.4);
  });

  it('fades an item of one layer by its alpha, with no filter', () => {
    setBroken(false);
    const props = containerProps(render(view(rectangle({ opacity: 0.4, strokeWidth: 0 }))).container);
    expect(props).toMatchObject({ alpha: 0.4, filters: undefined });
  });

  it('writes a new opacity into the same filter and asks for a frame', () => {
    setBroken(false);
    const { container, rerender } = render(view(rectangle({ opacity: 0.4 })));
    const [fade] = containerProps(container).filters ?? [];
    const frameAsked = watchFrameRequests();

    rerender(view(rectangle({ opacity: 0.7 })));
    expect(containerProps(container).filters?.[0]).toBe(fade);
    expect((fade as AlphaFilter).alpha).toBe(0.7);
    expect(frameAsked()).toBe(true);

    rerender(view(rectangle({ opacity: 1 })));
    expect(containerProps(container)).toMatchObject({ alpha: 1, filters: undefined });
  });
});

describe('PixiItemView of a text', () => {
  // B26: fill, outline and shadow shrunk apart look heavier than the text
  // shrunk whole, so below 100% they are shown as one picture of them all.
  it('shows an outlined or shadowed text as one picture of its layers only below 100%', () => {
    const textItem = (overrides: Parameters<typeof createTextItem>[0]) =>
      ({
        ...createTextItem({ text: 'Hello', ...overrides }),
        groupPath: [],
        selectableNodeId: 'text',
        visibleOpacity: 1,
        fadedGroups: [],
      }) as RenderableCanvasItem;
    const pictures = (item: RenderableCanvasItem, zoom: number) =>
      render(view(item, zoom)).container.querySelectorAll('pixisprite').length;
    const outlined = textItem({ stroke: '#ff0000', strokeWidth: 4 });
    const shadowed = textItem({ shadow: { color: '#000000', blur: 4, offsetX: 3, offsetY: 3, opacity: 1 } });
    expect([pictures(outlined, 0.5), pictures(shadowed, 0.25)]).toEqual([1, 1]);
    expect([pictures(outlined, 1), pictures(shadowed, 4)]).toEqual([0, 0]);
    expect(pictures(textItem({}), 0.5)).toBe(0);
  });

  it('takes presses on the lines it draws below a box too short for them, and on its box', () => {
    // Three lines 20 px apart in a box 30 px tall: the third, two characters
    // of the fake context's 6 px, runs from 40 to 60 down and 12 across.
    const item = {
      ...createTextItem({
        text: 'aaaa\nbbbb\ncc',
        width: 100,
        height: 30,
        fontSize: 10,
        lineHeight: 2,
        padding: { top: 0, right: 0, bottom: 0, left: 0 },
      }),
      groupPath: [],
      selectableNodeId: 'text',
      visibleOpacity: 1,
      fadedGroups: [],
    } as RenderableCanvasItem;
    const { hitArea } = containerProps(render(view(item)).container);
    expect([hitArea.contains(5, 50), hitArea.contains(90, 20)]).toEqual([true, true]);
    expect([hitArea.contains(50, 50), hitArea.contains(5, 65)]).toEqual([false, false]);
  });
});
