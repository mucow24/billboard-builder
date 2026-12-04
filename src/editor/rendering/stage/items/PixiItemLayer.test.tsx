import { render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createRectangleItem } from '../../../document/documentDefaults';
import { buildRenderableCanvasItems } from '../../interaction/renderAdapter';
import { PixiItemLayer } from './PixiItemLayer';

afterEach(() => {
  vi.restoreAllMocks();
});

/**
 * What happens today to items that share an id (see core/duplicateItemIds.test.ts),
 * recorded for PR 11's ledger and not yet changed: the layer keys its item views
 * by id, so React is handed two children with one key.
 */
describe('PixiItemLayer with two items that share an id', () => {
  it('hands React two item views with the same key', () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const items = buildRenderableCanvasItems({
      version: 2,
      name: 'Twins',
      canvas: { width: 1024, height: 1024, presetId: 'square-sm' },
      background: '#ffffff',
      nodes: [createRectangleItem({ id: 'twin', x: 10 }), createRectangleItem({ id: 'twin', x: 400 })],
      fonts: [],
    });
    const noop = () => {};
    render(
      <PixiItemLayer
        canvasWidth={1024}
        canvasHeight={1024}
        items={items}
        onItemPointerDown={noop}
        onItemDoubleClick={noop}
        onCanvasPress={noop}
        readItemPressMode={() => 'item'}
        onItemHoverChange={noop}
        startPanDrag={noop}
        toCanvasPointer={(pointer) => pointer}
        zoom={1}
        rasterZoom={1}
        devicePixelRatio={1}
        lastClickRef={{ current: null }}
        pressSerialRef={{ current: 0 }}
      />,
    );
    expect(errors.mock.calls.some(([message]) => String(message).includes('two children with the same key'))).toBe(true);
  });
});
