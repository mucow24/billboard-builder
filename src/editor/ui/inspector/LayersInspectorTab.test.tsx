import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import {
  createImageItem,
  createRectangleItem,
  createTextItem,
} from '../../document/documentDefaults';
import type { CanvasNode } from '../../document/documentTypes';
import { createGroupNode, flattenLayerRows } from '../../document/sceneGraph';
import { findNestedInteractive } from '../../../test/nestedInteractive';

import { LayersInspectorTab } from './LayersInspectorTab';

describe('LayersInspectorTab', () => {
  it('renders layers in z-index order and deletes a layer via its inline delete button', async () => {
    const user = userEvent.setup();
    const onSelectNode = vi.fn();
    const onDeleteNode = vi.fn();
    const backItem = createRectangleItem({ zIndex: 0 });
    const frontItem = createTextItem({ zIndex: 1 });

    render(
      <LayersInspectorTab
        rows={flattenLayerRows([backItem, frontItem])}
        onDeleteNode={onDeleteNode}
        onOpenProperties={vi.fn()}
        onReorder={vi.fn()}
        onSelectNode={onSelectNode}
        onToggleNode={vi.fn()}
        onToggleNodeLocked={vi.fn()}
        onToggleNodeHidden={vi.fn()}
        collapsedGroupIds={new Set()}
        onToggleGroupCollapse={vi.fn()}
        selectedNodeIds={[frontItem.id]}
      />,
    );

    const layerRows = screen.getAllByRole('button', { name: /^(Rectangle|Text)$/i });
    expect(layerRows[0]).toHaveTextContent('Text');
    expect(layerRows[1]).toHaveTextContent('Rectangle');

    await user.click(layerRows[0]);
    expect(onSelectNode).toHaveBeenCalledWith(frontItem.id);

    const deleteButtons = screen.getAllByRole('button', { name: 'Delete layer' });
    expect(deleteButtons).toHaveLength(2);

    await user.click(deleteButtons[0]);
    expect(onDeleteNode).toHaveBeenCalledWith(frontItem.id);
    expect(onSelectNode).toHaveBeenCalledTimes(1);
  });

  it('opens properties on double-click', () => {
    const onOpenProperties = vi.fn();
    const onSelectNode = vi.fn();
    const item = createRectangleItem();

    render(
      <LayersInspectorTab
        rows={flattenLayerRows([item])}
        onDeleteNode={vi.fn()}
        onOpenProperties={onOpenProperties}
        onReorder={vi.fn()}
        onSelectNode={onSelectNode}
        onToggleNode={vi.fn()}
        onToggleNodeLocked={vi.fn()}
        onToggleNodeHidden={vi.fn()}
        collapsedGroupIds={new Set()}
        onToggleGroupCollapse={vi.fn()}
        selectedNodeIds={[item.id]}
      />,
    );

    fireEvent.doubleClick(screen.getByRole('button', { name: 'Rectangle' }));
    expect(onSelectNode).toHaveBeenCalledWith(item.id);
    expect(onOpenProperties).toHaveBeenCalledTimes(1);
  });

  it('leaves the layer order buttons to the top toolbar', () => {
    const item = createRectangleItem();

    render(
      <LayersInspectorTab
        rows={flattenLayerRows([item])}
        onDeleteNode={vi.fn()}
        onOpenProperties={vi.fn()}
        onReorder={vi.fn()}
        onSelectNode={vi.fn()}
        onToggleNode={vi.fn()}
        onToggleNodeLocked={vi.fn()}
        onToggleNodeHidden={vi.fn()}
        collapsedGroupIds={new Set()}
        onToggleGroupCollapse={vi.fn()}
        selectedNodeIds={[item.id]}
      />,
    );

    expect(screen.queryByRole('button', { name: /^Move / })).not.toBeInTheDocument();
  });

  it('renders an image thumbnail preview for image rows instead of the fallback glyph', () => {
    const item = createImageItem({
      src: 'data:image/png;base64,AAA',
      mimeType: 'image/png',
      originalWidth: 40,
      originalHeight: 20,
    });

    render(
      <LayersInspectorTab
        rows={flattenLayerRows([item])}
        onDeleteNode={vi.fn()}
        onOpenProperties={vi.fn()}
        onReorder={vi.fn()}
        onSelectNode={vi.fn()}
        onToggleNode={vi.fn()}
        onToggleNodeLocked={vi.fn()}
        onToggleNodeHidden={vi.fn()}
        collapsedGroupIds={new Set()}
        onToggleGroupCollapse={vi.fn()}
        selectedNodeIds={[]}
      />,
    );

    const preview = screen.getByTestId(`layers-preview-anchor-${item.id}`);
    const thumbnail = screen.getByTestId(`layers-thumbnail-${item.id}`);

    expect(thumbnail).toHaveAttribute('src', item.src);
    expect(preview).not.toHaveTextContent('▣');
  });

  it('toggles group disclosure inline and allows selecting child rows from layers', async () => {
    const user = userEvent.setup();
    const onSelectNode = vi.fn();
    const onToggleGroupCollapse = vi.fn();
    const child = createRectangleItem({ id: 'child-1' });
    const group = createGroupNode([child], 'Hero Group');
    group.id = 'group-1';

    const { container, rerender } = render(
      <LayersInspectorTab
        rows={flattenLayerRows([group])}
        onDeleteNode={vi.fn()}
        onOpenProperties={vi.fn()}
        onReorder={vi.fn()}
        onSelectNode={onSelectNode}
        onToggleNode={vi.fn()}
        onToggleNodeLocked={vi.fn()}
        onToggleNodeHidden={vi.fn()}
        collapsedGroupIds={new Set()}
        onToggleGroupCollapse={onToggleGroupCollapse}
        selectedNodeIds={[]}
      />,
    );

    expect(screen.getByRole('button', { name: 'Hero Group' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Rectangle' })).toBeInTheDocument();
    expect(container.querySelector('.layer-row-chevron-button')).toBeNull();
    expect(container.querySelector('.layer-row-type-toggle')).not.toBeNull();

    await user.click(screen.getByRole('button', { name: 'Collapse Hero Group' }));
    expect(onToggleGroupCollapse).toHaveBeenCalledWith(group.id);

    rerender(
      <LayersInspectorTab
        rows={flattenLayerRows([group])}
        onDeleteNode={vi.fn()}
        onOpenProperties={vi.fn()}
        onReorder={vi.fn()}
        onSelectNode={onSelectNode}
        onToggleNode={vi.fn()}
        onToggleNodeLocked={vi.fn()}
        onToggleNodeHidden={vi.fn()}
        collapsedGroupIds={new Set([group.id])}
        onToggleGroupCollapse={onToggleGroupCollapse}
        selectedNodeIds={[]}
      />,
    );

    expect(screen.queryByRole('button', { name: 'Rectangle' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Expand Hero Group' })).toBeInTheDocument();

    rerender(
      <LayersInspectorTab
        rows={flattenLayerRows([group])}
        onDeleteNode={vi.fn()}
        onOpenProperties={vi.fn()}
        onReorder={vi.fn()}
        onSelectNode={onSelectNode}
        onToggleNode={vi.fn()}
        onToggleNodeLocked={vi.fn()}
        onToggleNodeHidden={vi.fn()}
        collapsedGroupIds={new Set()}
        onToggleGroupCollapse={onToggleGroupCollapse}
        selectedNodeIds={[child.id]}
      />,
    );

    await user.click(screen.getByRole('button', { name: 'Rectangle' }));
    expect(onSelectNode).toHaveBeenCalledWith(child.id);
  });

  it('calls onToggleNodeLocked when clicking the lock button without selecting the row', async () => {
    const user = userEvent.setup();
    const onSelectNode = vi.fn();
    const onToggleNodeLocked = vi.fn();
    const item = createRectangleItem();

    render(
      <LayersInspectorTab
        rows={flattenLayerRows([item])}
        onDeleteNode={vi.fn()}
        onOpenProperties={vi.fn()}
        onReorder={vi.fn()}
        onSelectNode={onSelectNode}
        onToggleNode={vi.fn()}
        onToggleNodeLocked={onToggleNodeLocked}
        onToggleNodeHidden={vi.fn()}
        collapsedGroupIds={new Set()}
        onToggleGroupCollapse={vi.fn()}
        selectedNodeIds={[]}
      />,
    );

    await user.click(screen.getByRole('button', { name: 'Lock layer' }));
    expect(onToggleNodeLocked).toHaveBeenCalledWith(item.id);
    expect(onSelectNode).not.toHaveBeenCalled();
  });

  it('calls onToggleNodeHidden when clicking the visibility button without selecting the row', async () => {
    const user = userEvent.setup();
    const onSelectNode = vi.fn();
    const onToggleNodeHidden = vi.fn();
    const item = createRectangleItem();

    render(
      <LayersInspectorTab
        rows={flattenLayerRows([item])}
        onDeleteNode={vi.fn()}
        onOpenProperties={vi.fn()}
        onReorder={vi.fn()}
        onSelectNode={onSelectNode}
        onToggleNode={vi.fn()}
        onToggleNodeLocked={vi.fn()}
        onToggleNodeHidden={onToggleNodeHidden}
        collapsedGroupIds={new Set()}
        onToggleGroupCollapse={vi.fn()}
        selectedNodeIds={[]}
      />,
    );

    await user.click(screen.getByRole('button', { name: 'Hide layer' }));
    expect(onToggleNodeHidden).toHaveBeenCalledWith(item.id);
    expect(onSelectNode).not.toHaveBeenCalled();
  });

  it('shows a rename button only on group rows, not on item rows', () => {
    const child = createRectangleItem({ id: 'child-1' });
    const group = createGroupNode([child], 'Hero Group');
    group.id = 'group-1';
    const topLevelItem = createTextItem({ zIndex: 1 });

    render(
      <LayersInspectorTab
        rows={flattenLayerRows([group, topLevelItem])}
        onDeleteNode={vi.fn()}
        onOpenProperties={vi.fn()}
        onReorder={vi.fn()}
        onSelectNode={vi.fn()}
        onToggleNode={vi.fn()}
        onToggleNodeLocked={vi.fn()}
        onToggleNodeHidden={vi.fn()}
        onRenameGroup={vi.fn()}
        collapsedGroupIds={new Set()}
        onToggleGroupCollapse={vi.fn()}
        selectedNodeIds={[]}
      />,
    );

    expect(screen.getAllByRole('button', { name: 'Rename group' })).toHaveLength(1);
  });

  it('shows an input with the current group name when the rename button is clicked', async () => {
    const user = userEvent.setup();
    const child = createRectangleItem({ id: 'child-1' });
    const group = createGroupNode([child], 'Hero Group');
    group.id = 'group-1';

    render(
      <LayersInspectorTab
        rows={flattenLayerRows([group])}
        onDeleteNode={vi.fn()}
        onOpenProperties={vi.fn()}
        onReorder={vi.fn()}
        onSelectNode={vi.fn()}
        onToggleNode={vi.fn()}
        onToggleNodeLocked={vi.fn()}
        onToggleNodeHidden={vi.fn()}
        onRenameGroup={vi.fn()}
        collapsedGroupIds={new Set()}
        onToggleGroupCollapse={vi.fn()}
        selectedNodeIds={[]}
      />,
    );

    await user.click(screen.getByRole('button', { name: 'Rename group' }));
    expect(screen.getByDisplayValue('Hero Group')).toBeInTheDocument();
  });

  it('commits the new name on Enter and calls onRenameGroup', async () => {
    const user = userEvent.setup();
    const onRenameGroup = vi.fn();
    const child = createRectangleItem({ id: 'child-1' });
    const group = createGroupNode([child], 'Hero Group');
    group.id = 'group-1';

    render(
      <LayersInspectorTab
        rows={flattenLayerRows([group])}
        onDeleteNode={vi.fn()}
        onOpenProperties={vi.fn()}
        onReorder={vi.fn()}
        onSelectNode={vi.fn()}
        onToggleNode={vi.fn()}
        onToggleNodeLocked={vi.fn()}
        onToggleNodeHidden={vi.fn()}
        onRenameGroup={onRenameGroup}
        collapsedGroupIds={new Set()}
        onToggleGroupCollapse={vi.fn()}
        selectedNodeIds={[]}
      />,
    );

    await user.click(screen.getByRole('button', { name: 'Rename group' }));
    const input = screen.getByDisplayValue('Hero Group');
    await user.clear(input);
    await user.type(input, 'New Name{Enter}');

    expect(onRenameGroup).toHaveBeenCalledWith('group-1', 'New Name');
  });

  it('cancels rename on Escape without calling onRenameGroup', async () => {
    const user = userEvent.setup();
    const onRenameGroup = vi.fn();
    const child = createRectangleItem({ id: 'child-1' });
    const group = createGroupNode([child], 'Hero Group');
    group.id = 'group-1';

    render(
      <LayersInspectorTab
        rows={flattenLayerRows([group])}
        onDeleteNode={vi.fn()}
        onOpenProperties={vi.fn()}
        onReorder={vi.fn()}
        onSelectNode={vi.fn()}
        onToggleNode={vi.fn()}
        onToggleNodeLocked={vi.fn()}
        onToggleNodeHidden={vi.fn()}
        onRenameGroup={onRenameGroup}
        collapsedGroupIds={new Set()}
        onToggleGroupCollapse={vi.fn()}
        selectedNodeIds={[]}
      />,
    );

    await user.click(screen.getByRole('button', { name: 'Rename group' }));
    await user.type(screen.getByDisplayValue('Hero Group'), 'Changed{Escape}');

    expect(onRenameGroup).not.toHaveBeenCalled();
    expect(screen.getByText('Hero Group')).toBeInTheDocument();
  });

  it('reverts to the previous name when the input is cleared and submitted', async () => {
    const user = userEvent.setup();
    const onRenameGroup = vi.fn();
    const child = createRectangleItem({ id: 'child-1' });
    const group = createGroupNode([child], 'Hero Group');
    group.id = 'group-1';

    render(
      <LayersInspectorTab
        rows={flattenLayerRows([group])}
        onDeleteNode={vi.fn()}
        onOpenProperties={vi.fn()}
        onReorder={vi.fn()}
        onSelectNode={vi.fn()}
        onToggleNode={vi.fn()}
        onToggleNodeLocked={vi.fn()}
        onToggleNodeHidden={vi.fn()}
        onRenameGroup={onRenameGroup}
        collapsedGroupIds={new Set()}
        onToggleGroupCollapse={vi.fn()}
        selectedNodeIds={[]}
      />,
    );

    await user.click(screen.getByRole('button', { name: 'Rename group' }));
    const input = screen.getByDisplayValue('Hero Group');
    await user.clear(input);
    await user.type(input, '{Enter}');

    expect(onRenameGroup).not.toHaveBeenCalled();
    await waitFor(() => {
      expect(screen.getByText('Hero Group')).toBeInTheDocument();
    });
  });

  it('does not select the row when the rename button is clicked', async () => {
    const user = userEvent.setup();
    const onSelectNode = vi.fn();
    const child = createRectangleItem({ id: 'child-1' });
    const group = createGroupNode([child], 'Hero Group');
    group.id = 'group-1';

    render(
      <LayersInspectorTab
        rows={flattenLayerRows([group])}
        onDeleteNode={vi.fn()}
        onOpenProperties={vi.fn()}
        onReorder={vi.fn()}
        onSelectNode={onSelectNode}
        onToggleNode={vi.fn()}
        onToggleNodeLocked={vi.fn()}
        onToggleNodeHidden={vi.fn()}
        onRenameGroup={vi.fn()}
        collapsedGroupIds={new Set()}
        onToggleGroupCollapse={vi.fn()}
        selectedNodeIds={[]}
      />,
    );

    await user.click(screen.getByRole('button', { name: 'Rename group' }));
    expect(onSelectNode).not.toHaveBeenCalled();
  });

  it('renders a drag grip on each non-generator row', () => {
    const a = createRectangleItem({ id: 'a' });
    const b = createTextItem({ id: 'b' });

    render(
      <LayersInspectorTab
        rows={flattenLayerRows([a, b])}
        onDeleteNode={vi.fn()}
        onOpenProperties={vi.fn()}
        onReorder={vi.fn()}
        onMoveNode={vi.fn()}
        onSelectNode={vi.fn()}
        onToggleNode={vi.fn()}
        onToggleNodeLocked={vi.fn()}
        onToggleNodeHidden={vi.fn()}
        collapsedGroupIds={new Set()}
        onToggleGroupCollapse={vi.fn()}
        selectedNodeIds={[]}
      />,
    );

    expect(screen.getByRole('button', { name: 'Reorder Text' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Reorder Rectangle' })).toBeInTheDocument();
  });

  it('renders a draggable grip on generator rows', () => {
    const rect = createRectangleItem({ id: 'rect' });
    // Create a minimal generator-like node for testing
    const gen = { ...createRectangleItem({ id: 'gen' }), kind: 'generator' as const, name: 'Scanlines' };

    render(
      <LayersInspectorTab
        rows={flattenLayerRows([rect, gen as unknown as CanvasNode])}
        onDeleteNode={vi.fn()}
        onOpenProperties={vi.fn()}
        onReorder={vi.fn()}
        onMoveNode={vi.fn()}
        onSelectNode={vi.fn()}
        onToggleNode={vi.fn()}
        onToggleNodeLocked={vi.fn()}
        onToggleNodeHidden={vi.fn()}
        collapsedGroupIds={new Set()}
        onToggleGroupCollapse={vi.fn()}
        selectedNodeIds={[]}
      />,
    );

    const genGrip = screen.getByRole('button', { name: 'Reorder Scanlines' });
    expect(genGrip).not.toHaveAttribute('aria-disabled');
  });

  it('moves the row whose grip has Alt+Arrow, not the selection, and keeps the key from the canvas (#44)', () => {
    const onReorder = vi.fn();
    const onDocumentKeyDown = vi.fn();
    const back = createRectangleItem({ name: 'Back', zIndex: 0 });
    const middle = createRectangleItem({ name: 'Middle', zIndex: 1 });
    const front = createRectangleItem({ name: 'Front', zIndex: 2 });

    render(
      <LayersInspectorTab
        rows={flattenLayerRows([back, middle, front])}
        onDeleteNode={vi.fn()}
        onOpenProperties={vi.fn()}
        onReorder={onReorder}
        onSelectNode={vi.fn()}
        onToggleNode={vi.fn()}
        onToggleNodeLocked={vi.fn()}
        onToggleNodeHidden={vi.fn()}
        collapsedGroupIds={new Set()}
        onToggleGroupCollapse={vi.fn()}
        selectedNodeIds={[back.id]}
      />,
    );
    document.addEventListener('keydown', onDocumentKeyDown);

    try {
      fireEvent.keyDown(screen.getByRole('button', { name: 'Reorder Middle' }), { key: 'ArrowUp', altKey: true });
      fireEvent.keyDown(screen.getByRole('button', { name: 'Reorder Back' }), { key: 'ArrowDown', altKey: true });
      // Already at the top: nothing to move, and still not the canvas's key.
      fireEvent.keyDown(screen.getByRole('button', { name: 'Reorder Front' }), { key: 'ArrowUp', altKey: true });
    } finally {
      document.removeEventListener('keydown', onDocumentKeyDown);
    }

    expect(onReorder.mock.calls).toEqual([
      ['forward', middle.id],
    ]);
    expect(onDocumentKeyDown).not.toHaveBeenCalled();
  });

  describe('row buttons and fields', () => {
    function renderGroupRow(overrides: Partial<React.ComponentProps<typeof LayersInspectorTab>> = {}) {
      const group = createGroupNode([createRectangleItem({ id: 'child' })], 'Hero Group');
      const props = {
        onDeleteNode: vi.fn(),
        onOpenProperties: vi.fn(),
        onReorder: vi.fn(),
        onSelectNode: vi.fn(),
        onToggleNode: vi.fn(),
        onToggleNodeLocked: vi.fn(),
        onToggleNodeHidden: vi.fn(),
        onToggleGroupCollapse: vi.fn(),
        onRenameGroup: vi.fn(),
        ...overrides,
      };
      render(
        <LayersInspectorTab
          rows={flattenLayerRows([group])}
          collapsedGroupIds={new Set()}
          selectedNodeIds={[]}
          {...props}
        />,
      );
      return { ...props, group };
    }

    it.each(['{Enter}', ' '])('does not select the row when %j is pressed on one of its buttons', async (key) => {
      const user = userEvent.setup();
      const props = renderGroupRow();

      for (const name of ['Lock layer', 'Hide layer', 'Delete layer', 'Rename group']) {
        screen.getAllByRole('button', { name })[0].focus();
        await user.keyboard(key);
      }

      expect(props.onSelectNode).not.toHaveBeenCalled();
    });

    it('selects the row when Enter or Space is pressed on its select button', async () => {
      const user = userEvent.setup();
      const props = renderGroupRow();

      screen.getByTestId(`layers-row-select-${props.group.id}`).focus();
      await user.keyboard('{Enter}');
      expect(props.onSelectNode).toHaveBeenCalledTimes(1);

      await user.keyboard(' ');
      expect(props.onSelectNode).toHaveBeenCalledTimes(2);
      expect(props.onToggleNode).not.toHaveBeenCalled();
    });

    it('adds the row to the selection on Shift+Enter, as a shift-click does', async () => {
      const user = userEvent.setup();
      const props = renderGroupRow();

      screen.getByTestId(`layers-row-select-${props.group.id}`).focus();
      await user.keyboard('{Shift>}{Enter}{/Shift}');

      expect(props.onToggleNode).toHaveBeenCalledWith(props.group.id);
      expect(props.onSelectNode).not.toHaveBeenCalled();
    });

    it('leaves Space on a select button the mouse focused to the canvas pan, and still selects on Enter', async () => {
      const user = userEvent.setup();
      const props = renderGroupRow();
      const select = screen.getByTestId(`layers-row-select-${props.group.id}`);

      await user.click(select);
      expect(select).toHaveFocus();
      expect(props.onSelectNode).toHaveBeenCalledTimes(1);

      await user.keyboard(' ');
      expect(props.onSelectNode).toHaveBeenCalledTimes(1);

      // Nor do the auto-repeat keydowns of a held Space arm the button.
      expect(fireEvent.keyDown(select, { key: ' ', repeat: true })).toBe(false);
      expect(props.onSelectNode).toHaveBeenCalledTimes(1);

      await user.keyboard('{Enter}');
      expect(props.onSelectNode).toHaveBeenCalledTimes(2);
    });

    it('selects the row on Space once the keyboard brings focus back to it after a click', async () => {
      const user = userEvent.setup();
      const props = renderGroupRow();
      const select = screen.getByTestId(`layers-row-select-${props.group.id}`);

      await user.click(select);
      await user.tab();
      await user.tab({ shift: true });
      expect(select).toHaveFocus();
      await user.keyboard(' ');

      expect(props.onSelectNode).toHaveBeenCalledTimes(2);
    });

    it('selects the row from a click on it outside every control, and toggles it on a shift-click', async () => {
      const user = userEvent.setup();
      const props = renderGroupRow();
      const row = screen.getByTestId(`layers-row-${props.group.id}`);

      await user.click(row);
      expect(props.onSelectNode).toHaveBeenCalledWith(props.group.id);

      await user.keyboard('{Shift>}');
      await user.click(row);
      await user.keyboard('{/Shift}');
      expect(props.onToggleNode).toHaveBeenCalledWith(props.group.id);
    });

    it('holds no control inside another, renaming or not', async () => {
      const user = userEvent.setup();
      renderGroupRow();
      const list = screen.getByTestId('layers-layer-list');
      expect(findNestedInteractive(list)).toEqual([]);

      await user.click(screen.getByRole('button', { name: 'Rename group' }));
      expect(document.querySelector('.layer-rename-input')).not.toBeNull();
      expect(findNestedInteractive(list)).toEqual([]);
    });

    it('marks the selected row on its select button', () => {
      const group = createGroupNode([], 'Pressed Group');
      render(
        <LayersInspectorTab
          rows={flattenLayerRows([group])}
          collapsedGroupIds={new Set()}
          selectedNodeIds={[group.id]}
          onDeleteNode={vi.fn()}
          onOpenProperties={vi.fn()}
          onReorder={vi.fn()}
          onSelectNode={vi.fn()}
          onToggleNode={vi.fn()}
          onToggleNodeLocked={vi.fn()}
          onToggleNodeHidden={vi.fn()}
          onToggleGroupCollapse={vi.fn()}
        />,
      );

      expect(screen.getByRole('button', { name: 'Pressed Group' })).toHaveAttribute('aria-pressed', 'true');
      expect(screen.getByTestId(`layers-row-${group.id}`)).not.toHaveAttribute('role');
    });

    it('does not open properties when a row button or the rename field is double-clicked', () => {
      const props = renderGroupRow();

      fireEvent.doubleClick(screen.getAllByRole('button', { name: 'Lock layer' })[0]);
      fireEvent.doubleClick(screen.getByRole('button', { name: 'Collapse Hero Group' }));
      fireEvent.click(screen.getByRole('button', { name: 'Rename group' }));
      fireEvent.doubleClick(document.querySelector('.layer-rename-input') as HTMLElement);

      expect(props.onOpenProperties).not.toHaveBeenCalled();
      expect(document.querySelector('.layer-rename-input')).not.toBeNull();
    });

    it('opens properties when the label itself is double-clicked', () => {
      const props = renderGroupRow();

      fireEvent.doubleClick(screen.getByTestId(`layers-primary-label-${props.group.id}`));

      expect(props.onOpenProperties).toHaveBeenCalledTimes(1);
    });

    it('gives a layer label a tooltip with its full text', () => {
      const name = 'A very long group name that the layer row has to cut with an ellipsis';
      const group = createGroupNode([], name);
      render(
        <LayersInspectorTab
          rows={flattenLayerRows([group])}
          collapsedGroupIds={new Set()}
          selectedNodeIds={[]}
          onDeleteNode={vi.fn()}
          onOpenProperties={vi.fn()}
          onReorder={vi.fn()}
          onSelectNode={vi.fn()}
          onToggleNode={vi.fn()}
          onToggleNodeLocked={vi.fn()}
          onToggleNodeHidden={vi.fn()}
          onToggleGroupCollapse={vi.fn()}
        />,
      );

      expect(screen.getByText(name)).toHaveAttribute('title', name);
    });
  });
});
