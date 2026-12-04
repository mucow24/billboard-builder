import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { PropertiesPanel } from './PropertiesPanel';
import {
  createRectangleItem,
  createTextItem,
} from '../document/documentDefaults';
import { createGroupNode } from '../document/sceneGraph';
import { useEditorStore } from '../state/store';
import { putInEditor } from '../../test/renderInspector';
import { collapseGroups } from './shellStore';

describe('PropertiesPanel', () => {
  it('shows the missing font warning on the properties tab', () => {
    putInEditor({ nodes: [createRectangleItem()], missingFontFamilies: ['Ghost Sans'] });

    render(<PropertiesPanel activeTab="properties" />);

    expect(screen.getByText('Ghost Sans')).toBeInTheDocument();
    expect(screen.getByTestId('properties-tab-body')).toHaveClass('rail-tab-body');
  });

  it('renders the layers tab body when activeTab is layers', () => {
    putInEditor({ nodes: [createRectangleItem()] });

    render(<PropertiesPanel activeTab="layers" />);

    expect(screen.getByTestId('layers-tab-body')).toHaveClass('rail-tab-body');
  });

  it('renders the favorites tab body when activeTab is favorites', () => {
    putInEditor({ nodes: [] });

    render(<PropertiesPanel activeTab="favorites" />);

    expect(screen.getByTestId('favorites-tab-body')).toHaveClass('rail-tab-body');
    expect(screen.getByText('No favorites yet')).toBeInTheDocument();
  });

  it('calls onOpenProperties when a layer is double-clicked', () => {
    const item = createTextItem();
    const onOpenProperties = vi.fn();
    putInEditor({ nodes: [item], selectedNodeIds: [item.id] });

    render(<PropertiesPanel activeTab="layers" onOpenProperties={onOpenProperties} />);

    fireEvent.doubleClick(screen.getByRole('button', { name: 'Text' }));
    expect(onOpenProperties).toHaveBeenCalled();
  });

  it('passes the properties tab through to the selection inspector', () => {
    putInEditor({
      nodes: [],
      availableFonts: [
        {
          family: 'Session Sans',
          sourceName: 'SessionSans.ttf',
          weight: '400',
          style: 'normal',
          kind: 'uploaded',
        },
      ],
    });

    render(<PropertiesPanel activeTab="properties" />);

    expect(screen.getByText('Nothing selected')).toBeInTheDocument();
    expect(screen.getByText('1 uploaded font(s) ready in this session.')).toBeInTheDocument();
  });

  it('derives the properties lock button state from the selected nodes', async () => {
    const user = userEvent.setup();
    const free = createRectangleItem({ id: 'free' });
    const pinned = createRectangleItem({ id: 'pinned', locked: true });
    const group = createGroupNode([free, pinned], 'Content Group');
    group.id = 'group-1';
    const other = createRectangleItem({ id: 'other' });
    const nodes = [group, other];
    putInEditor({ nodes, selectedNodeIds: [other.id] });
    const onSelectionLockedChange = vi.fn();
    useEditorStore.setState({ setSelectionLocked: onSelectionLockedChange });

    render(<PropertiesPanel activeTab="properties" />);

    expect(screen.getByRole('button', { name: 'Lock selection' })).toHaveAttribute(
      'aria-pressed',
      'false',
    );

    // A group holding one locked and one free item is only partly locked.
    act(() => useEditorStore.getState().dispatch({ type: 'select_nodes', nodeIds: [group.id] }));

    const mixedButton = screen.getByRole('button', { name: 'Lock selection' });
    expect(mixedButton).toHaveAttribute('aria-pressed', 'mixed');

    await user.click(mixedButton);
    expect(onSelectionLockedChange).toHaveBeenLastCalledWith(true);

    act(() => useEditorStore.getState().dispatch({ type: 'select_nodes', nodeIds: [pinned.id] }));

    await user.click(screen.getByRole('button', { name: 'Unlock selection' }));
    expect(onSelectionLockedChange).toHaveBeenLastCalledWith(false);
  });

  it('preserves collapsed layer groups when switching tabs and re-expands ancestors of the selection', () => {
    const child = createRectangleItem({ id: 'child-1' });
    const group = createGroupNode([child], 'Content Group');
    group.id = 'group-1';
    putInEditor({ nodes: [group] });

    const { rerender } = render(<PropertiesPanel activeTab="layers" />);

    // Collapse the group
    fireEvent.click(screen.getByRole('button', { name: 'Collapse Content Group' }));
    expect(screen.queryByRole('button', { name: 'Rectangle' })).not.toBeInTheDocument();

    // Switch away and back — group should stay collapsed
    rerender(<PropertiesPanel activeTab="properties" />);
    rerender(<PropertiesPanel activeTab="layers" />);
    expect(screen.queryByRole('button', { name: 'Rectangle' })).not.toBeInTheDocument();

    // Select the child — ancestor group should auto-expand
    act(() => useEditorStore.getState().dispatch({ type: 'select_nodes', nodeIds: [child.id] }));
    expect(screen.getByRole('button', { name: 'Rectangle' })).toBeInTheDocument();
  });

  it('shows the groups a duplicate collapsed folded away', () => {
    const child = createRectangleItem({ id: 'child-1' });
    const group = createGroupNode([child], 'Poster Group');
    group.id = 'group-dup';
    putInEditor({ nodes: [group] });

    render(<PropertiesPanel activeTab="layers" />);
    expect(screen.getByRole('button', { name: 'Rectangle' })).toBeInTheDocument();

    act(() => collapseGroups([group.id]));

    // Group should be collapsed — child should not be visible
    expect(screen.queryByRole('button', { name: 'Rectangle' })).not.toBeInTheDocument();
  });

  it('preserves per-tab scroll positions across tab switches', () => {
    const item = createTextItem();
    putInEditor({ nodes: [item], selectedNodeIds: [item.id] });

    const { rerender } = render(<PropertiesPanel activeTab="properties" />);

    const propertiesBody = screen.getByTestId('properties-tab-body');
    Object.defineProperty(propertiesBody, 'scrollTop', {
      configurable: true,
      writable: true,
      value: 140,
    });

    // Switch to layers
    rerender(<PropertiesPanel activeTab="layers" />);

    const layersBody = screen.getByTestId('layers-tab-body');
    Object.defineProperty(layersBody, 'scrollTop', {
      configurable: true,
      writable: true,
      value: 84,
    });

    // Switch to favorites
    rerender(<PropertiesPanel activeTab="favorites" />);

    // Switch back to properties — scroll should be restored
    rerender(<PropertiesPanel activeTab="properties" />);
    expect(screen.getByTestId('properties-tab-body').scrollTop).toBe(140);

    // Switch back to layers
    rerender(<PropertiesPanel activeTab="layers" />);
    expect(screen.getByTestId('layers-tab-body').scrollTop).toBe(84);
  });

  it('renders favorites as thin rows with swatch, name, count, and action buttons', () => {
    const rect = createRectangleItem({ fill: '#ef4444' });
    const text = createTextItem();
    const favorite = {
      id: 'fav-1',
      name: 'Hero banner',
      color: '#ef4444',
      nodes: [rect, text],
      fonts: [],
      createdAt: '2026-03-25T12:00:00.000Z',
      updatedAt: '2026-03-25T12:00:00.000Z',
    };

    render(
      <PropertiesPanel
        activeTab="favorites"
        favorites={[favorite]}
      />,
    );

    expect(screen.getByText('Hero banner')).toBeInTheDocument();
    expect(screen.getByText('2 items')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Rename Hero banner' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Delete favorite Hero banner' })).toBeInTheDocument();
  });

  it('enters edit mode when pencil button is clicked and saves on Enter', async () => {
    const user = userEvent.setup();
    const rect = createRectangleItem();
    const onRenameFavorite = vi.fn();
    const favorite = {
      id: 'fav-1',
      name: 'Old name',
      color: '#3b82f6',
      nodes: [rect],
      fonts: [],
      createdAt: '2026-03-25T12:00:00.000Z',
      updatedAt: '2026-03-25T12:00:00.000Z',
    };

    render(
      <PropertiesPanel
        activeTab="favorites"
        favorites={[favorite]}
        onRenameFavorite={onRenameFavorite}
      />,
    );

    await user.click(screen.getByRole('button', { name: 'Rename Old name' }));

    const input = screen.getByDisplayValue('Old name');
    expect(input).toBeInTheDocument();

    await user.clear(input);
    await user.type(input, 'New name{Enter}');

    expect(onRenameFavorite).toHaveBeenCalledWith('fav-1', 'New name');
  });

  it('cancels rename on Escape without calling onRenameFavorite', async () => {
    const user = userEvent.setup();
    const rect = createRectangleItem();
    const onRenameFavorite = vi.fn();
    const favorite = {
      id: 'fav-1',
      name: 'Keep this',
      color: '#22c55e',
      nodes: [rect],
      fonts: [],
      createdAt: '2026-03-25T12:00:00.000Z',
      updatedAt: '2026-03-25T12:00:00.000Z',
    };

    render(
      <PropertiesPanel
        activeTab="favorites"
        favorites={[favorite]}
        onRenameFavorite={onRenameFavorite}
      />,
    );

    await user.click(screen.getByRole('button', { name: 'Rename Keep this' }));
    await user.type(screen.getByDisplayValue('Keep this'), 'Changed{Escape}');

    expect(onRenameFavorite).not.toHaveBeenCalled();
    expect(screen.getByText('Keep this')).toBeInTheDocument();
  });

  it('reverts to the original name when the input is cleared and blurred', async () => {
    const user = userEvent.setup();
    const rect = createRectangleItem();
    const onRenameFavorite = vi.fn();
    const favorite = {
      id: 'fav-1',
      name: 'Do not lose',
      color: '#f59e0b',
      nodes: [rect],
      fonts: [],
      createdAt: '2026-03-25T12:00:00.000Z',
      updatedAt: '2026-03-25T12:00:00.000Z',
    };

    render(
      <PropertiesPanel
        activeTab="favorites"
        favorites={[favorite]}
        onRenameFavorite={onRenameFavorite}
      />,
    );

    await user.click(screen.getByRole('button', { name: 'Rename Do not lose' }));

    const input = screen.getByDisplayValue('Do not lose');
    await user.clear(input);
    await user.tab(); // blur

    expect(onRenameFavorite).not.toHaveBeenCalled();
    await waitFor(() => {
      expect(screen.getByText('Do not lose')).toBeInTheDocument();
    });
  });

  it('calls onDeleteFavorite when the delete button is clicked', async () => {
    const user = userEvent.setup();
    const rect = createRectangleItem();
    const onDeleteFavorite = vi.fn();
    const onInsertFavorite = vi.fn();
    const favorite = {
      id: 'fav-1',
      name: 'Doomed',
      color: '#ef4444',
      nodes: [rect],
      fonts: [],
      createdAt: '2026-03-25T12:00:00.000Z',
      updatedAt: '2026-03-25T12:00:00.000Z',
    };

    render(
      <PropertiesPanel
        activeTab="favorites"
        favorites={[favorite]}
        onDeleteFavorite={onDeleteFavorite}
        onInsertFavorite={onInsertFavorite}
      />,
    );

    await user.click(screen.getByRole('button', { name: 'Delete favorite Doomed' }));

    expect(onDeleteFavorite).toHaveBeenCalledWith('fav-1');
    expect(onInsertFavorite).not.toHaveBeenCalled();
  });
});
