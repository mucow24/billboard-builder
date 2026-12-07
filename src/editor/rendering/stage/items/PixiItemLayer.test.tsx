import { render } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { AlphaFilter } from 'pixi.js';

import { watchFrameRequests } from '../../../../test/frameRequests';
import { createDefaultProjectDocument, createRectangleItem, createTextItem } from '../../../document/documentDefaults';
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

/**
 * The containers as nested labels: an item's id, or `<group id>(...)` around
 * what a group holds, `fade:<group id>(...)` while it fades as one.
 */
function outline(parent: Element): string {
  return [...parent.children]
    .filter((child) => child.tagName.toLowerCase() === 'pixicontainer')
    .map((child) => {
      const { label, filters } = propsOf(child);
      if (!label.startsWith('group:')) return label;
      return `${filters ? 'fade:' : ''}${label.slice('group:'.length)}(${outline(child)})`;
    })
    .join(' ');
}

function group(id: string, opacity: number, children: CanvasNode[]) {
  return { ...createGroupNode(children), id, opacity };
}

const stroked = (id: string) => createRectangleItem({ id, stroke: '#0000ff', strokeWidth: 8 });

describe('PixiItemLayer', () => {
  it('draws every group in a plain container of its own at opacity 1, with no filter', () => {
    const { container } = render(layer([group('g', 1, [stroked('a'), stroked('b')]), stroked('c')]));
    expect(outline(container)).toBe('g(a b) c');
  });

  it('fades only the groups that fade as one, nested as the groups are', () => {
    const inner = group('inner', 0.8, [stroked('a'), stroked('b')]);
    const lone = group('lone', 0.5, [stroked('d')]);
    const { container } = render(layer([stroked('x'), group('outer', 0.5, [inner, stroked('c'), lone]), stroked('y')]));
    expect(outline(container)).toBe('x fade:outer(fade:inner(a b) c lone(d)) y');
  });

  it("keeps the children's views when the group's opacity crosses 1, and sets and clears its filter in place", () => {
    const at = (opacity: number) => layer([group('g', opacity, [stroked('a'), createTextItem({ id: 't', text: 'Hi' })])]);
    const { container, rerender } = render(at(1));
    const children = () => [...container.querySelectorAll('pixicontainer')].filter((node) => ['a', 't'].includes(propsOf(node).label));
    const before = children();
    expect(before).toHaveLength(2);
    const frameAsked = watchFrameRequests();

    rerender(at(0.5));
    expect(outline(container)).toBe('fade:g(a t)');
    expect(frameAsked()).toBe(true);
    rerender(at(1));
    expect(outline(container)).toBe('g(a t)');
    expect(frameAsked()).toBe(true);
    children().forEach((node, index) => expect(node).toBe(before[index]));
  });

  it("applies the group's opacity once, by one filter, and leaves each child its own", () => {
    const { container } = render(layer([group('g', 0.5, [stroked('a'), stroked('b')])]));
    const [fade, first] = container.querySelectorAll('pixicontainer');
    const { filters } = propsOf(fade);
    expect(filters).toHaveLength(1);
    expect(filters?.[0]).toBeInstanceOf(AlphaFilter);
    expect((filters?.[0] as AlphaFilter).alpha).toBe(0.5);
    // Drawn at the screen's resolution, not Pixi's default of 1.
    expect((filters?.[0] as AlphaFilter).resolution).toBe('inherit');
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
