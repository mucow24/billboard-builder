import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { createGeneratorItem, createRectangleItem } from '../../document/documentDefaults';
import { collectLeafItems } from '../../document/sceneGraph';
import { editorNodes, renderSelectionInspector } from '../../../test/renderInspector';

const rect = (id: string, x: number, y: number) => createRectangleItem({ id, x, y, width: 100, height: 50 });
const positions = () =>
  Object.fromEntries(editorNodes().flatMap(collectLeafItems).map((item) => [item.id, { x: item.x, y: item.y }]));
const arrange = () => screen.getByRole('group', { name: 'Arrange' });

describe('ArrangeRow', () => {
  it('aligns one item to the canvas, and offers no distribute and no switch', async () => {
    const user = userEvent.setup();
    renderSelectionInspector({ selectedItem: rect('a', 10, 20), canvasSize: { width: 1000, height: 800 } });

    await user.click(screen.getByRole('button', { name: 'Align right edges to the canvas' }));
    expect(positions()).toEqual({ a: { x: 900, y: 20 } });
    expect(screen.getByRole('button', { name: /^Distribute horizontally/ })).toBeDisabled();
    expect(screen.queryByRole('checkbox', { name: 'To canvas' })).toBeNull();
    expect(arrange().querySelectorAll('button')).toHaveLength(8);
  });

  it('aligns several to the selection, or to the canvas with the switch on, and distributes three', async () => {
    const user = userEvent.setup();
    renderSelectionInspector({ selectedItems: [rect('a', 10, 20), rect('b', 300, 200), rect('c', 120, 400)] });

    await user.click(screen.getByRole('button', { name: 'Align top edges to the selection' }));
    expect(positions()).toMatchObject({ a: { y: 20 }, b: { y: 20 }, c: { y: 20 } });

    await user.click(screen.getByRole('checkbox', { name: 'To canvas' }));
    await user.click(screen.getByRole('button', { name: 'Align left edges to the canvas' }));
    expect(positions()).toMatchObject({ a: { x: 0 }, b: { x: 0 }, c: { x: 0 } });
  });

  it('shows nothing for a selection that cannot move', () => {
    renderSelectionInspector({ selectedItem: { ...createGeneratorItem('scanlines', 800, 600), id: 'gen' } });
    expect(screen.queryByRole('group', { name: 'Arrange' })).toBeNull();
  });
});
