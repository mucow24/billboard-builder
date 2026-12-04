import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { createGeneratorItem } from '../../../document/documentDefaults';
import type { CanvasItem, GeneratorCanvasItem } from '../../../document/documentTypes';
import type { ShapesGeneratorParams, ShapeTypeKey } from '../../../generators/shapesGenerator';

import { SelectionInspector } from '../SelectionInspector';

function createShapesLayer(shapeTypes: Record<ShapeTypeKey, boolean>): GeneratorCanvasItem {
  const layer = createGeneratorItem('shapes', 1024, 1024);
  return {
    ...layer,
    generatorParams: { ...(layer.generatorParams as ShapesGeneratorParams), shapeTypes },
  };
}

function shapeTypesOf(item: CanvasItem): unknown {
  return item.kind === 'generator'
    ? (item.generatorParams as ShapesGeneratorParams).shapeTypes
    : undefined;
}

/** Applies the latest inspector change to the item, as the store's update does: a shallow merge. */
function applyLatestChange(onItemChange: ReturnType<typeof vi.fn>, item: CanvasItem): CanvasItem {
  const buildPatch = onItemChange.mock.calls.at(-1)?.[0] as (item: CanvasItem) => Partial<CanvasItem>;
  return { ...item, ...buildPatch(item) } as CanvasItem;
}

function renderInspector(selectedItems: CanvasItem[], onItemChange = vi.fn()) {
  render(
    <SelectionInspector
      availableFonts={[]}
      fonts={[]}
      onGroupOpacityChange={vi.fn()}
      onItemChange={onItemChange}
      selectedNodeCount={selectedItems.length}
      selectedItems={selectedItems}
    />
  );
  return onItemChange;
}

describe('Shape Types toggles', () => {
  const first = createShapesLayer({ rect: true, diamond: true, triangle: true, circle: false, bar: true });
  const second = createShapesLayer({ rect: true, diamond: false, triangle: false, circle: false, bar: false });

  it('turn one type on in each of two Shapes layers with different sets and leave the other types as they were', () => {
    const onItemChange = renderInspector([first, second]);

    fireEvent.click(screen.getByRole('button', { name: 'Circle' }));

    expect(shapeTypesOf(applyLatestChange(onItemChange, first))).toEqual({
      rect: true, diamond: true, triangle: true, circle: true, bar: true,
    });
    expect(shapeTypesOf(applyLatestChange(onItemChange, second))).toEqual({
      rect: true, diamond: false, triangle: false, circle: true, bar: false,
    });
  });

  it('show each type on, off or mixed by itself, and turn a mixed type on in every layer', () => {
    const onItemChange = renderInspector([first, second]);

    const button = (name: string) => screen.getByRole('button', { name });
    expect(button('Rect')).toHaveAttribute('aria-pressed', 'true');
    expect(button('Rect')).not.toHaveClass('mixed');
    expect(button('Circle')).toHaveAttribute('aria-pressed', 'false');
    expect(button('Circle')).not.toHaveClass('mixed');
    expect(button('Diamond')).toHaveAttribute('aria-pressed', 'false');
    expect(button('Diamond')).toHaveClass('mixed');
    expect(screen.getByText('Mixed')).toBeInTheDocument();

    fireEvent.click(button('Diamond'));

    expect(shapeTypesOf(applyLatestChange(onItemChange, first))).toMatchObject({ diamond: true, bar: true });
    expect(shapeTypesOf(applyLatestChange(onItemChange, second))).toMatchObject({ diamond: true, bar: false });
  });

  it('turn a type off in a single Shapes layer', () => {
    const onItemChange = renderInspector([first]);

    fireEvent.click(screen.getByRole('button', { name: 'Rect' }));

    expect(shapeTypesOf(applyLatestChange(onItemChange, first))).toEqual({
      rect: false, diamond: true, triangle: true, circle: false, bar: true,
    });
  });
});
