// Editing through the App shell's toolbar, inspector, keyboard and clipboard,
// on the real stores, controllers and services: IndexedDB is fake-indexeddb,
// and @pixi/react's Application a stub (see src/test/setup.ts). Pixels and
// pointer gestures on the canvas are not covered here: the local e2e gate
// covers them.
import { act, fireEvent, screen, waitFor, waitForElementToBeRemoved, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { APP_CLIPBOARD_MIME_TYPE } from './app/clipboard';
import {
  createImageItem,
  createRectangleItem,
} from './editor/document/documentDefaults';
import type { CanvasNode } from './editor/document/documentTypes';
import { createGroupNode, DUPLICATE_ITEM_OFFSET } from './editor/document/sceneGraph';
import { defaultFavoriteLibraryService } from './editor/persistence/favoriteLibraryService';
import { failStorage } from './test/fakeIndexedDb';
import { useEditorStore } from './editor/state/store';
import { makeClipboardData } from './test/clipboard';
import { leafItems, renderApp, setUpAppTests, startWith, topLevelIds } from './test/renderApp';

const rectangle = (id: string, x = 0) => createRectangleItem({ id, x, y: 0 });

describe('App toolbar and tools', () => {
  setUpAppTests();

  it('renders the top toolbar controls', async () => {
    await renderApp();

    expect(screen.getByRole('button', { name: /^Export/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Canvas' })).toBeInTheDocument();
    expect(screen.getByRole('toolbar', { name: 'Tools' })).toBeInTheDocument();
  });

  it('switches into rectangle creation mode from the tool palette', async () => {
    const { user } = await renderApp();

    await user.click(screen.getByRole('button', { name: /^Rect/ }));

    expect(screen.getByRole('button', { name: /^Rect/ })).toHaveAttribute('aria-pressed', 'true');
    expect(useEditorStore.getState().editor.session.activeTool).toBe('rectangle');
  });

  it('supports global tool hotkeys', async () => {
    const { user } = await renderApp();

    await user.keyboard('t');
    expect(screen.getByRole('button', { name: /^Text/ })).toHaveAttribute('aria-pressed', 'true');
    expect(useEditorStore.getState().editor.session.activeTool).toBe('text');

    await user.keyboard('{Escape}');
    expect(screen.getByRole('button', { name: /^Select/ })).toHaveAttribute('aria-pressed', 'true');
    expect(useEditorStore.getState().editor.session.activeTool).toBe('select');
  });

  // Each row: the toolbar button, what is in the editor before it is clicked,
  // and what the click changes. A row fails when App.tsx stops wiring its button.
  const toolbarRows: Array<{
    name: string;
    button: RegExp;
    setup: () => void;
    check: () => void;
  }> = [
    {
      name: 'Undo',
      button: /^Undo/,
      setup: () => {
        startWith([rectangle('a'), rectangle('b', 300)], ['a']);
        act(() => useEditorStore.getState().deleteSelectedNodes());
      },
      check: () => expect(topLevelIds()).toEqual(['a', 'b']),
    },
    {
      name: 'Redo',
      button: /^Redo/,
      setup: () => {
        startWith([rectangle('a'), rectangle('b', 300)], ['a']);
        act(() => useEditorStore.getState().deleteSelectedNodes());
        act(() => useEditorStore.getState().undo());
      },
      check: () => expect(topLevelIds()).toEqual(['b']),
    },
    {
      name: 'Delete',
      button: /^Delete/,
      setup: () => startWith([rectangle('a'), rectangle('b', 300)], ['a']),
      check: () => expect(topLevelIds()).toEqual(['b']),
    },
    {
      name: 'Group',
      button: /^Group/,
      setup: () => startWith([rectangle('a'), rectangle('b', 300)], ['a', 'b']),
      check: () => {
        const [group] = useEditorStore.getState().editor.document.nodes;
        expect(group.kind === 'group' ? group.children.map((child) => child.id) : group.kind).toEqual(['a', 'b']);
      },
    },
    {
      name: 'Ungroup',
      button: /^Ungroup/,
      setup: () => {
        const group = createGroupNode([rectangle('a'), rectangle('b', 300)]);
        startWith([group], [group.id]);
      },
      check: () => expect(topLevelIds()).toEqual(['a', 'b']),
    },
    {
      name: 'Move to top',
      button: /^Move to top/,
      setup: () => startWith([rectangle('a'), rectangle('b', 300), rectangle('c', 600)], ['a']),
      check: () => expect(topLevelIds()).toEqual(['b', 'c', 'a']),
    },
    {
      name: 'Move up',
      button: /^Move up/,
      setup: () => startWith([rectangle('a'), rectangle('b', 300), rectangle('c', 600)], ['a']),
      check: () => expect(topLevelIds()).toEqual(['b', 'a', 'c']),
    },
    {
      name: 'Move down',
      button: /^Move down/,
      setup: () => startWith([rectangle('a'), rectangle('b', 300), rectangle('c', 600)], ['c']),
      check: () => expect(topLevelIds()).toEqual(['a', 'c', 'b']),
    },
    {
      name: 'Move to bottom',
      button: /^Move to bottom/,
      setup: () => startWith([rectangle('a'), rectangle('b', 300), rectangle('c', 600)], ['c']),
      check: () => expect(topLevelIds()).toEqual(['c', 'a', 'b']),
    },
    {
      name: 'Layers tab',
      button: /^Layers/,
      setup: () => startWith([rectangle('a')]),
      check: () => {
        expect(screen.getByRole('tab', { name: /^Layers/ })).toHaveAttribute('aria-selected', 'true');
        expect(screen.getByTestId('layers-tab-body')).toBeInTheDocument();
      },
    },
    {
      name: 'Favorites tab',
      button: /^Favorites/,
      setup: () => startWith([rectangle('a')]),
      check: () => {
        expect(screen.getByRole('tab', { name: /^Favorites/ })).toHaveAttribute('aria-selected', 'true');
        expect(screen.getByRole('tab', { name: /^Properties/ })).toHaveAttribute('aria-selected', 'false');
      },
    },
    {
      name: 'Properties tab, open, closes the panel',
      button: /^Properties/,
      setup: () => startWith([rectangle('a')]),
      check: () => {
        expect(screen.getByRole('tab', { name: /^Properties/ })).toHaveAttribute('aria-selected', 'false');
        expect(document.querySelector('.top-toolbar-inspector-panel')).toHaveStyle({ display: 'none' });
      },
    },
    {
      name: 'Canvas focus',
      button: /^Canvas focus/,
      setup: () => startWith([rectangle('a')]),
      check: () => {
        expect(screen.getByRole('button', { name: /^Canvas focus/ })).toHaveAttribute('aria-pressed', 'true');
        expect(screen.getByTestId('canvas-stage-root')).toHaveAttribute('data-export-bounds-cue', 'active');
      },
    },
  ];

  it.each(toolbarRows)('wires the toolbar: $name', async ({ button, setup, check }) => {
    const { user } = await renderApp();
    setup();

    const control = screen.queryByRole('tab', { name: button }) ?? screen.getByRole('button', { name: button });
    await user.click(control);

    check();
  });
});

describe('App keyboard editing', () => {
  setUpAppTests();

  it('nudges the selected item with arrow keys', async () => {
    const { user } = await renderApp();
    startWith([createRectangleItem({ id: 'nudged', x: 40, y: 60 })], ['nudged']);

    await user.keyboard('{ArrowRight}');
    expect(leafItems()[0]).toMatchObject({ x: 41, y: 60 });

    await user.keyboard('{Shift>}{ArrowDown}{/Shift}');
    expect(leafItems()[0]).toMatchObject({ x: 41, y: 65 });
  });

  it('deletes the selected item with Delete, and brings it back with Ctrl+Z', async () => {
    const { user } = await renderApp();
    startWith([rectangle('deleted')], ['deleted']);

    await user.keyboard('{Delete}');
    expect(leafItems()).toEqual([]);

    await user.keyboard('{Control>}z{/Control}');
    expect(leafItems().map((item) => item.id)).toEqual(['deleted']);
  });

  it('enables Group and the layer-order buttons as Ctrl+G and Ctrl+Up act on a group selected with its own child', async () => {
    const { user } = await renderApp();
    const child = rectangle('child');
    const group = createGroupNode([child, rectangle('sibling', 100)], 'Outer');
    // As a shift-click in Layers leaves it: the group and one of its children.
    startWith([group, rectangle('loose', 500)], [group.id, child.id]);

    // The actions work on the group alone: reorder is on, and Group is off.
    expect(screen.getByRole('button', { name: /^Group/ })).toBeDisabled();
    expect(screen.getByRole('button', { name: /^Move up/ })).toBeEnabled();

    await user.keyboard('{Control>}g{/Control}');
    expect(topLevelIds()).toEqual([group.id, 'loose']);

    await user.keyboard('{Control>}{ArrowUp}{/Control}');
    expect(topLevelIds()).toEqual(['loose', group.id]);
  });

  it('shows the group a Ctrl+D made collapsed in Layers, and leaves the original open', async () => {
    const { user } = await renderApp();
    const group = createGroupNode([rectangle('child')], 'Outer');
    startWith([group], [group.id]);
    await user.keyboard('2');

    await user.keyboard('{Control>}d{/Control}');

    const layers = within(screen.getByTestId('layers-tab-body'));
    expect(layers.getAllByRole('button', { name: 'Expand Outer' })).toHaveLength(1);
    expect(layers.getAllByRole('button', { name: 'Collapse Outer' })).toHaveLength(1);
    expect(layers.getAllByRole('button', { name: 'Rectangle' })).toHaveLength(1);
  });
});

describe('App inspector', () => {
  setUpAppTests();

  it('sets the corner radius of the selected rectangle', async () => {
    const { user } = await renderApp();
    startWith([createRectangleItem({ id: 'rounded', cornerRadius: 0 })], ['rounded']);

    const cornerRadius = screen.getByLabelText('Corner radius value');
    await user.clear(cornerRadius);
    await user.type(cornerRadius, '24{Enter}');

    expect(leafItems()[0]).toMatchObject({ kind: 'rectangle', cornerRadius: 24 });
  });

  it('applies an opacity typed for a mixed selection to every selected item', async () => {
    const { user } = await renderApp();
    const image = (id: string, x: number, opacity: number): CanvasNode => ({
      ...createImageItem({ x, src: 'data:image/png;base64,abc', mimeType: 'image/png', originalWidth: 20, originalHeight: 10 }),
      id,
      opacity,
    });
    startWith([image('first', 0, 0.2), image('second', 200, 0.8)], ['first', 'second']);

    expect((await screen.findAllByText('Mixed')).length).toBeGreaterThan(0);
    const opacity = screen
      .getAllByLabelText('Opacity value')
      .find((input) => !input.closest('[hidden]'));
    await user.clear(opacity!);
    await user.type(opacity!, '0.5{Enter}');

    expect(leafItems().map((item) => [item.id, item.opacity])).toEqual([['first', 0.5], ['second', 0.5]]);
  });

  it('applies a shadow change to each selected item without copying the rest of one shadow to another', async () => {
    const { user } = await renderApp();
    const first = createRectangleItem({
      id: 'shadow-first',
      shadow: { color: '#111111', blur: 2, offsetX: 3, offsetY: 4, opacity: 0.2 },
    });
    const second = createRectangleItem({
      id: 'shadow-second',
      x: 200,
      shadow: { color: '#222222', blur: 6, offsetX: 9, offsetY: 10, opacity: 0.8 },
    });
    startWith([first, second], [first.id, second.id]);

    const shadowSection = screen.getByRole('button', { name: 'Shadow' }).closest('section')!;
    await user.click(screen.getByRole('button', { name: 'Shadow' }));
    const blur = within(shadowSection).getByLabelText('Blur Radius value');
    await user.clear(blur);
    await user.type(blur, '12{Enter}');

    expect(leafItems().map((item) => item.shadow)).toEqual([
      { ...first.shadow, blur: 12 },
      { ...second.shadow, blur: 12 },
    ]);
  });

  it('updates the canvas size from the size menu', async () => {
    const { user } = await renderApp();

    await user.click(screen.getByRole('button', { name: 'Canvas' }));
    await user.hover(await screen.findByRole('button', { name: 'Size' }));
    await user.clear(screen.getByLabelText('Canvas width'));
    await user.type(screen.getByLabelText('Canvas width'), '900');
    await user.clear(screen.getByLabelText('Canvas height'));
    await user.type(screen.getByLabelText('Canvas height'), '500');

    expect(useEditorStore.getState().editor.document.canvas).toMatchObject({ width: 900, height: 500 });
  });
});

describe('App clipboard', () => {
  setUpAppTests();

  // user-event dispatches copy and cut only while the page has a text
  // selection, which the canvas never makes: those two are fired directly.
  it('copies, pastes, cuts, and duplicates the selected item with editor shortcuts', async () => {
    const { user } = await renderApp();
    const original = createRectangleItem({ id: 'original', x: 40, y: 60 });
    startWith([original], [original.id]);
    const clipboardData = makeClipboardData();

    fireEvent.copy(document.body, { clipboardData });
    expect(clipboardData.getData(APP_CLIPBOARD_MIME_TYPE)).not.toBe('');

    await user.paste(clipboardData);
    expect(leafItems().map((item) => [item.x, item.y])).toEqual([
      [40, 60],
      [40 + DUPLICATE_ITEM_OFFSET, 60 + DUPLICATE_ITEM_OFFSET],
    ]);

    await user.keyboard('{Control>}d{/Control}');
    expect(leafItems()).toHaveLength(3);
    const cutItem = leafItems()[2];

    fireEvent.cut(document.body, { clipboardData });
    expect(leafItems().map((item) => item.id)).not.toContain(cutItem.id);
    expect(leafItems()).toHaveLength(2);

    await user.paste(clipboardData);
    expect(leafItems()).toHaveLength(3);
    expect(leafItems()[2]).toMatchObject({
      x: cutItem.x + DUPLICATE_ITEM_OFFSET,
      y: cutItem.y + DUPLICATE_ITEM_OFFSET,
    });
  });
});

describe('App favorites', () => {
  setUpAppTests();

  it('stores the selection as a favorite, says so, and lets the message fade and go', async () => {
    const { user } = await renderApp();
    startWith([rectangle('starred')], ['starred']);

    await user.click(screen.getByRole('button', { name: 'Save as favorite' }));

    expect(await screen.findByRole('status')).toHaveTextContent('Added to favorites');
    expect((await defaultFavoriteLibraryService.load()).favorites).toHaveLength(1);
    expect(screen.getByRole('tab', { name: /^Favorites/ })).toHaveTextContent('Favorites1');
    // The message's timing is useStatusToast's (useStatusToast.test.ts).
    await waitFor(() => expect(screen.getByRole('status')).toHaveClass('fading'), { timeout: 2000 });
    await waitForElementToBeRemoved(() => screen.queryByRole('status'), { timeout: 2000 });
  });

  it('says why, and not that it was added, when the favorite cannot be stored', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const storage = failStorage('put', { key: 'favorite:', error: new Error('quota nope') });
    const { user } = await renderApp();
    startWith([rectangle('starred')], ['starred']);

    await user.click(screen.getByRole('button', { name: 'Save as favorite' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Failed to save favorite: quota nope');
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    storage.mockRestore();
    expect((await defaultFavoriteLibraryService.load()).favorites).toEqual([]);
  });

  /** Saves the rectangle `id` as a favorite through the toolbar, and opens the Favorites tab. */
  async function starRectangle(user: Awaited<ReturnType<typeof renderApp>>['user'], id = 'starred') {
    startWith([rectangle(id)], [id]);
    await user.click(screen.getByRole('button', { name: 'Save as favorite' }));
    await waitFor(() => expect(screen.getByRole('tab', { name: /^Favorites/ })).toHaveTextContent('Favorites1'));
    await user.keyboard('3');
    const [favorite] = (await defaultFavoriteLibraryService.load()).favorites;
    return favorite;
  }

  it('deletes a favorite from its row, for good', async () => {
    const { user } = await renderApp();
    const favorite = await starRectangle(user);

    await user.click(screen.getByRole('button', { name: `Delete favorite ${favorite.name}` }));

    await waitFor(() => expect(screen.getByRole('tab', { name: /^Favorites/ })).toHaveTextContent('Favorites0'));
    expect(screen.queryByRole('button', { name: `Insert ${favorite.name}` })).not.toBeInTheDocument();
    expect((await defaultFavoriteLibraryService.load()).favorites).toEqual([]);
  });

  it('renames a favorite from its row, and stores the name', async () => {
    const { user } = await renderApp();
    const favorite = await starRectangle(user);

    await user.click(screen.getByRole('button', { name: `Rename ${favorite.name}` }));
    const name = screen.getByRole('textbox', { name: `Name of ${favorite.name}` });
    await user.clear(name);
    await user.type(name, 'Hero{Enter}');

    expect(await screen.findByRole('button', { name: 'Insert Hero' })).toBeInTheDocument();
    const [stored] = (await defaultFavoriteLibraryService.load()).favorites;
    expect(stored).toMatchObject({ id: favorite.id, name: 'Hero', color: favorite.color });
    expect(stored.updatedAt >= favorite.updatedAt).toBe(true);
  });

  it('recolours a favorite from its colour field, and stores the colour', async () => {
    const { user } = await renderApp();
    const favorite = await starRectangle(user);

    fireEvent.change(screen.getByLabelText(`Color of ${favorite.name}`), { target: { value: '#123456' } });

    await waitFor(async () =>
      expect((await defaultFavoriteLibraryService.load()).favorites[0]).toMatchObject({
        id: favorite.id,
        name: favorite.name,
        color: '#123456',
      }),
    );
    expect(screen.getByRole('button', { name: `Swatch color for ${favorite.name}` })).toHaveStyle({
      background: '#123456',
    });
  });

  it('keeps a favorite as it was, and says why, when a delete, rename or recolour cannot be stored', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { user } = await renderApp();
    const favorite = await starRectangle(user);
    // A delete removes the favorite's record; a rename or recolour writes it.
    const writes = failStorage('put', { key: 'favorite:', error: new Error('quota nope') });
    const deletes = failStorage('delete', { key: 'favorite:', error: new Error('quota nope') });

    await user.click(screen.getByRole('button', { name: `Delete favorite ${favorite.name}` }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Failed to delete favorite: quota nope');

    await user.click(screen.getByRole('button', { name: `Rename ${favorite.name}` }));
    const name = screen.getByRole('textbox', { name: `Name of ${favorite.name}` });
    await user.clear(name);
    await user.type(name, 'Hero{Enter}');
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Failed to rename favorite: quota nope'));

    fireEvent.change(screen.getByLabelText(`Color of ${favorite.name}`), { target: { value: '#123456' } });
    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent('Failed to update favorite color: quota nope'),
    );

    writes.mockRestore();
    deletes.mockRestore();
    expect(screen.getByRole('button', { name: `Insert ${favorite.name}` })).toBeInTheDocument();
    expect((await defaultFavoriteLibraryService.load()).favorites).toEqual([favorite]);
  });
});
