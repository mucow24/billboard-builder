import { render } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { AlphaFilter } from 'pixi.js';

import { watchFrameRequests } from '../../../../test/frameRequests';
import { createDefaultProjectDocument, createRectangleItem } from '../../../document/documentDefaults';
import type { CanvasNode } from '../../../document/documentTypes';
import { createGroupNode } from '../../../document/sceneGraph';
import { buildRenderableCanvasItems } from '../../interaction/renderAdapter';
import { PixiItemLayer } from './PixiItemLayer';

type ContainerProps = { label: string; alpha?: number; filters?: unknown[] };

function propsOf(element: Element): ContainerProps {
  return Object.entries(element).find(([key]) => key.startsWith('__reactProps'))?.[1] as ContainerProps;
}

function layer(nodes: CanvasNode[]) {
  const items = buildRenderableCanvasItems({ ...createDefaultProjectDocument(), nodes }, []);
  return (
    <PixiItemLayer
      canvasWidth={1000}
      canvasHeight={1000}
      items={items}
      onPress={vi.fn()}
      onItemHoverChange={vi.fn()}
      zoom={1}
      rasterZoom={1}
      devicePixelRatio={1}
    />
  );
}

/** The containers as nested labels: an item's id, or `fade:<group id>(...)` around what a faded group holds. */
function outline(parent: Element): string {
  return [...parent.children]
    .filter((child) => child.tagName.toLowerCase() === 'pixicontainer')
    .map((child) => {
      const { label } = propsOf(child);
      return label.startsWith('group-fade:') ? `fade:${label.slice('group-fade:'.length)}(${outline(child)})` : label;
    })
    .join(' ');
}

function group(id: string, opacity: number, children: CanvasNode[]) {
  return { ...createGroupNode(children), id, opacity };
}

const stroked = (id: string) => createRectangleItem({ id, stroke: '#0000ff', strokeWidth: 8 });

describe('PixiItemLayer', () => {
  it('draws a group at opacity 1 as before: no container of its own', () => {
    const { container } = render(layer([group('g', 1, [stroked('a'), stroked('b')]), stroked('c')]));
    expect(outline(container)).toBe('a b c');
  });

  it('draws the children of a group that fades as one in one fade, nested as the groups are', () => {
    const inner = group('inner', 0.8, [stroked('a'), stroked('b')]);
    const lone = group('lone', 0.5, [stroked('d')]);
    const { container } = render(layer([stroked('x'), group('outer', 0.5, [inner, stroked('c'), lone]), stroked('y')]));
    expect(outline(container)).toBe('x fade:outer(fade:inner(a b) c d) y');
  });

  it("applies the group's opacity once, by one filter, and leaves each child its own", () => {
    const { container } = render(layer([group('g', 0.5, [stroked('a'), stroked('b')])]));
    const [fade, first] = container.querySelectorAll('pixicontainer');
    const { filters } = propsOf(fade);
    expect(filters).toHaveLength(1);
    expect(filters?.[0]).toBeInstanceOf(AlphaFilter);
    expect((filters?.[0] as AlphaFilter).alpha).toBe(0.5);
    // A stroked child at its own opacity 1 takes no fade of its own (fadesAsOne).
    expect(propsOf(first)).toMatchObject({ label: 'a', alpha: 1, filters: undefined });
  });

  it('writes a new group opacity into the same filter and asks for a frame', () => {
    const { container, rerender } = render(layer([group('g', 0.5, [stroked('a'), stroked('b')])]));
    const [fade] = propsOf(container.querySelector('pixicontainer')!).filters ?? [];
    const frameAsked = watchFrameRequests();

    rerender(layer([group('g', 0.7, [stroked('a'), stroked('b')])]));
    expect(propsOf(container.querySelector('pixicontainer')!).filters?.[0]).toBe(fade);
    expect((fade as AlphaFilter).alpha).toBe(0.7);
    expect(frameAsked()).toBe(true);
  });
});
