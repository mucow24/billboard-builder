import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { createGeneratorItem, createRectangleItem } from '../document/documentDefaults';
import type { CanvasNode } from '../document/documentTypes';
import { collectLeafItems } from '../document/sceneGraph';
import { editorNodes, putInEditor } from '../../test/renderInspector';
import { useEditorStore } from '../state/store';
import { ArrangeMenus } from './ArrangeMenus';

const rect = (id: string, x: number, y: number) => createRectangleItem({ id, x, y, width: 100, height: 50 });
const positions = () =>
  Object.fromEntries(editorNodes().flatMap(collectLeafItems).map((item) => [item.id, { x: item.x, y: item.y }]));

function show(nodes: CanvasNode[], selectedNodeIds = nodes.map((node) => node.id)) {
  putInEditor({ nodes, selectedNodeIds, canvasSize: { width: 1000, height: 800 } });
  return render(<ArrangeMenus />);
}

const alignTrigger = () => screen.getByRole('button', { name: 'Align' });
const distributeTrigger = () => screen.getByRole('button', { name: 'Distribute' });
const menu = (name: string) => screen.getByRole('group', { name });

describe('ArrangeMenus', () => {
  it('opens the Align menu: one item aligns to the canvas, with no switch, and the menu closes on the choice', async () => {
    const user = userEvent.setup();
    show([rect('a', 10, 20)]);

    await user.click(alignTrigger());
    expect(within(menu('Align')).getAllByRole('button')).toHaveLength(6);
    expect(screen.queryByRole('checkbox', { name: 'To canvas' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Align right edges to the canvas' }));

    expect(positions()).toEqual({ a: { x: 900, y: 20 } });
    expect(screen.queryByRole('group', { name: 'Align' })).toBeNull();
  });

  it('aligns several to the selection, or to the canvas with the switch in the Align menu on', async () => {
    const user = userEvent.setup();
    show([rect('a', 10, 20), rect('b', 300, 200), rect('c', 120, 400)]);

    await user.click(alignTrigger());
    await user.click(screen.getByRole('button', { name: 'Align top edges to the selection' }));
    expect(positions()).toMatchObject({ a: { y: 20 }, b: { y: 20 }, c: { y: 20 } });

    await user.click(alignTrigger());
    await user.click(screen.getByRole('checkbox', { name: 'To canvas' }));
    // The switch keeps the menu open, and stays on for the next opening.
    await user.click(screen.getByRole('button', { name: 'Align left edges to the canvas' }));
    expect(positions()).toMatchObject({ a: { x: 0 }, b: { x: 0 }, c: { x: 0 } });
    await user.click(alignTrigger());
    expect(screen.getByRole('checkbox', { name: 'To canvas' })).toBeChecked();
  });

  it('distributes three or more from the Distribute menu, and is disabled for fewer', async () => {
    const user = userEvent.setup();
    const { unmount } = show([rect('a', 0, 0), rect('b', 600, 0)]);
    expect(distributeTrigger()).toBeDisabled();
    expect(distributeTrigger()).toHaveAttribute('title', 'Distribute (select three or more)');
    unmount();

    show([rect('a', 0, 0), rect('b', 600, 0), rect('c', 100, 0)]);
    await user.click(distributeTrigger());
    expect(within(menu('Distribute')).getAllByRole('button')).toHaveLength(2);
    await user.click(screen.getByRole('button', { name: /^Distribute horizontally/ }));
    // Span 0 to 700, widths 300: gaps of 200. c goes to 300.
    expect(positions()).toMatchObject({ a: { x: 0 }, b: { x: 600 }, c: { x: 300 } });
  });

  it('disables both with nothing that can move selected', () => {
    show([{ ...createGeneratorItem('scanlines', 1000, 800), id: 'gen' }]);
    expect(alignTrigger()).toBeDisabled();
    expect(distributeTrigger()).toBeDisabled();
  });

  it('closes on Escape, with the focus back on its button', async () => {
    const user = userEvent.setup();
    show([rect('a', 10, 20)]);
    await user.click(alignTrigger());
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('group', { name: 'Align' })).toBeNull();
    expect(alignTrigger()).toHaveFocus();
  });

  it('does not open by itself: a menu the selection took away stays closed when it comes back', async () => {
    const user = userEvent.setup();
    show([rect('a', 10, 20), rect('b', 300, 200), rect('c', 120, 400)], ['a']);
    await user.click(alignTrigger());
    expect(menu('Align')).toBeTruthy();

    // Delete with the focus on the trigger, then pick another item.
    act(() => useEditorStore.getState().deleteSelectedNodes());
    expect(alignTrigger()).toBeDisabled();
    act(() => useEditorStore.getState().selectSingleNode('b'));
    expect(alignTrigger()).toBeEnabled();
    expect(screen.queryByRole('group', { name: 'Align' })).toBeNull();

    // Distribute, its third item deleted, the deletion undone and all selected again.
    act(() => useEditorStore.getState().undo());
    act(() => useEditorStore.getState().selectAllNodes());
    await user.click(distributeTrigger());
    expect(menu('Distribute')).toBeTruthy();
    act(() => useEditorStore.getState().deleteNode('c'));
    expect(distributeTrigger()).toBeDisabled();
    act(() => useEditorStore.getState().undo());
    act(() => useEditorStore.getState().selectAllNodes());
    expect(distributeTrigger()).toBeEnabled();
    expect(screen.queryByRole('group', { name: 'Distribute' })).toBeNull();
  });
});

