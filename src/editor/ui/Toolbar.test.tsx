import type { ComponentProps } from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, onTestFinished, vi } from 'vitest';

import { copyDocument, newDocument, revertDocument, saveDocument } from '../actions/documentLibrary';
import { resetDocumentLibrarySession, useDocumentLibrarySession } from '../actions/documentLibrarySession';
import { saveSelectionAsFavorite } from '../actions/favorites';
import { exportSvg, saveToJson } from '../actions/fileActions';
import { createDefaultProjectDocument, createRectangleItem } from '../document/documentDefaults';
import type { CanvasNode, ProjectDocument } from '../document/documentTypes';
import { useEditorStore, type EditorStoreState } from '../state/store';
import { putInEditor } from '../../test/renderInspector';
import { Toolbar } from './Toolbar';

vi.mock(import('../actions/documentLibrary'), async (importOriginal) => ({
  ...(await importOriginal()),
  copyDocument: vi.fn(async () => true),
  newDocument: vi.fn(async () => true),
  revertDocument: vi.fn(async () => true),
  saveDocument: vi.fn(async () => true),
}));
vi.mock(import('../actions/favorites'), async (importOriginal) => ({
  ...(await importOriginal()),
  saveSelectionAsFavorite: vi.fn(async () => true),
}));
vi.mock(import('../actions/fileActions'), async (importOriginal) => ({
  ...(await importOriginal()),
  exportSvg: vi.fn(async () => true),
  saveToJson: vi.fn(),
}));

vi.mock(import('@uiw/react-color'), async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    Wheel: (({
      onChange,
      ...props
    }: {
      onChange?: (color: { hexa: string }) => void;
    }) => (
      <button
        type="button"
        {...props}
        onClick={() => onChange?.({ hexa: '#12345678' })}
      >
        Mock wheel
      </button>
    )) as unknown as typeof actual.Wheel,
  };
});

interface ToolbarSetup extends Partial<ComponentProps<typeof Toolbar>> {
  /** The document's nodes, and those selected. */
  nodes?: CanvasNode[];
  selectedNodeIds?: string[];
  canvasName?: string;
  /** How the document stands with the library: never saved, saved as it is, or with changes since. */
  saved?: 'never' | 'as-is' | 'changed';
  /** Store actions replaced by stand-ins until the end of the test. */
  actions?: Partial<EditorStoreState>;
}

/** Renders the toolbar over the stores, set up as `setup` says. */
function renderToolbar({
  nodes = [],
  selectedNodeIds = [],
  canvasName = 'Untitled canvas',
  saved = 'as-is',
  actions = {},
  ...overrides
}: ToolbarSetup = {}) {
  putInEditor({ nodes, selectedNodeIds, canvasSize: { width: 2048, height: 1024, presetId: 'landscape' } });
  const document: ProjectDocument = { ...useEditorStore.getState().editor.document, name: canvasName };
  useEditorStore.setState((state) => ({ ...state, ...actions, editor: { ...state.editor, document } }));
  const savedDocument =
    saved === 'never' ? null : saved === 'as-is' ? document : { ...createDefaultProjectDocument(), nodes: [createRectangleItem()] };
  useDocumentLibrarySession.setState({ savedDocument });
  onTestFinished(() => resetDocumentLibrarySession());
  vi.mocked(copyDocument).mockClear();
  vi.mocked(newDocument).mockClear();
  vi.mocked(revertDocument).mockClear();
  vi.mocked(saveDocument).mockClear();
  vi.mocked(exportSvg).mockClear();
  vi.mocked(saveToJson).mockClear();
  const props: ComponentProps<typeof Toolbar> = {
    canvasFocusActive: false,
    onCanvasFocusToggle: vi.fn(),
    onExportPng: vi.fn(async () => true),
    onExportToClipboard: vi.fn(async () => true),
    onLoadFromJson: vi.fn(),
    onLoadFromLibrary: vi.fn(),
    ...overrides,
  };

  return {
    ...render(<Toolbar {...props} />),
    props,
  };
}

/** Two loose rectangles, the first selected: they can be reordered, and a selection is there to delete or star. */
const twoRectangles = () => ({
  nodes: [createRectangleItem({ id: 'a' }), createRectangleItem({ id: 'b', x: 300 })],
  selectedNodeIds: ['a'],
});

describe('Toolbar', () => {
  it('renders the redesigned toolbar controls and always-visible action icons', () => {
    renderToolbar();

    expect(screen.getByRole('button', { name: /^Export/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Canvas' })).toBeInTheDocument();

    expect(screen.getByRole('button', { name: /^Undo/ })).toBeDisabled();
    expect(screen.getByRole('button', { name: /^Redo/ })).toBeDisabled();
    expect(screen.getByRole('button', { name: /^Delete/ })).toBeDisabled();
    expect(screen.getByRole('button', { name: /^Group/ })).toBeDisabled();
    expect(screen.getByRole('button', { name: /^Ungroup/ })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Save as favorite' })).toBeDisabled();
  });

  it('places the layer order buttons after Save as favorite and routes each to its reorder mode', async () => {
    const user = userEvent.setup();
    const reorderSelectedNode = vi.fn();

    renderToolbar({ ...twoRectangles(), actions: { reorderSelectedNode } });

    const orderControls = screen.getByRole('group', { name: 'Layer order controls' });
    const labels = within(orderControls)
      .getAllByRole('button')
      .map((button) => button.getAttribute('title'));
    expect(labels).toEqual([
      'Move to top (Ctrl+Shift+Up)',
      'Move up (Ctrl+Up)',
      'Move down (Ctrl+Down)',
      'Move to bottom (Ctrl+Shift+Down)',
    ]);

    const saveFavorite = screen.getByRole('button', { name: 'Save as favorite' });
    expect(
      saveFavorite.compareDocumentPosition(orderControls) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(orderControls.previousElementSibling).toHaveClass('top-toolbar-section-divider');

    await user.click(screen.getByRole('button', { name: /^Move to top/ }));
    await user.click(screen.getByRole('button', { name: /^Move up/ }));
    await user.click(screen.getByRole('button', { name: /^Move down/ }));
    await user.click(screen.getByRole('button', { name: /^Move to bottom/ }));
    expect(reorderSelectedNode.mock.calls).toEqual([['front'], ['forward'], ['backward'], ['back']]);
  });

  it('disables the layer order buttons when the selection cannot be reordered', async () => {
    const user = userEvent.setup();
    const reorderSelectedNode = vi.fn();

    renderToolbar({ nodes: twoRectangles().nodes, actions: { reorderSelectedNode } });

    const orderControls = screen.getByRole('group', { name: 'Layer order controls' });
    for (const button of within(orderControls).getAllByRole('button')) {
      expect(button).toBeDisabled();
      await user.click(button);
    }
    expect(reorderSelectedNode).not.toHaveBeenCalled();
  });

  it('lists Make a copy directly under New in the Canvas menu', async () => {
    const user = userEvent.setup();

    renderToolbar();

    await user.click(screen.getByRole('button', { name: 'Canvas' }));
    const menu = screen.getByRole('group', { name: 'Canvas actions' });
    const newButton = within(menu).getByRole('button', { name: 'New' });
    expect(menu.firstElementChild).toBe(newButton);
    expect(newButton.nextElementSibling).toBe(
      within(menu).getByRole('button', { name: 'Make a copy' }),
    );
  });

  it('routes canvas popover actions to the library, the file actions and the app', async () => {
    const user = userEvent.setup();
    const onLoadFromJson = vi.fn();
    const onLoadFromLibrary = vi.fn();

    renderToolbar({ saved: 'changed', onLoadFromJson, onLoadFromLibrary });

    await user.click(screen.getByRole('button', { name: 'Canvas' }));
    await user.click(screen.getByRole('button', { name: 'Load' }));
    await user.click(screen.getByRole('button', { name: 'From library...' }));
    expect(onLoadFromLibrary).toHaveBeenCalledOnce();
    expect(screen.queryByRole('group', { name: 'Canvas actions' })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Canvas' }));
    await user.click(screen.getByRole('button', { name: 'Load' }));
    await user.click(screen.getByRole('button', { name: 'From JSON...' }));
    expect(onLoadFromJson).toHaveBeenCalledOnce();

    await user.click(screen.getByRole('button', { name: 'Canvas' }));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await user.click(screen.getByRole('button', { name: 'To library' }));
    expect(saveDocument).toHaveBeenCalledOnce();
    expect(screen.queryByRole('group', { name: 'Canvas actions' })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Canvas' }));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await user.click(screen.getByRole('button', { name: 'To JSON' }));
    expect(saveToJson).toHaveBeenCalledOnce();

    await user.click(screen.getByRole('button', { name: 'Canvas' }));
    await user.click(screen.getByRole('button', { name: 'Revert' }));
    expect(revertDocument).toHaveBeenCalledOnce();

    await user.click(screen.getByRole('button', { name: 'Canvas' }));
    await user.click(screen.getByRole('button', { name: 'Make a copy' }));
    expect(copyDocument).toHaveBeenCalledOnce();
    expect(screen.queryByRole('group', { name: 'Canvas actions' })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Canvas' }));
    await user.click(screen.getByRole('button', { name: 'New' }));
    expect(newDocument).toHaveBeenCalledOnce();
  });

  it('greys out Save and Revert and hides the unsaved-changes dot when nothing is unsaved', async () => {
    const user = userEvent.setup();
    renderToolbar({ saved: 'as-is' });

    expect(screen.queryByRole('img', { name: 'Unsaved changes' })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Canvas' }));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    const save = screen.getByRole('button', { name: 'To library' });
    const revert = screen.getByRole('button', { name: 'Revert' });
    // Saving to JSON is always possible.
    expect(screen.getByRole('button', { name: 'To JSON' })).toBeEnabled();
    expect(save).toBeDisabled();
    expect(revert).toBeDisabled();
    await user.click(save);
    await user.click(revert);
    expect(saveDocument).not.toHaveBeenCalled();
    expect(revertDocument).not.toHaveBeenCalled();
  });

  it('shows the unsaved-changes dot beside the name, and keeps Revert greyed out for a canvas that was never saved', async () => {
    const user = userEvent.setup();

    renderToolbar({ nodes: [createRectangleItem()], saved: 'never' });

    expect(screen.getByRole('img', { name: 'Unsaved changes' })).toBeVisible();

    await user.click(screen.getByRole('button', { name: 'Canvas' }));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(screen.getByRole('button', { name: 'To library' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Revert' })).toBeDisabled();
  });

  it('offers JSON under Canvas > Save, not in the Export menu', async () => {
    const user = userEvent.setup();

    renderToolbar();

    await user.click(screen.getByRole('button', { name: /^Export/ }));
    expect(screen.getByRole('group', { name: 'Export actions' })).toBeVisible();
    expect(screen.queryByRole('button', { name: /JSON/ })).not.toBeInTheDocument();
  });

  it('publishes export-intent activity on hover and focus for the export trigger', async () => {
    const user = userEvent.setup();
    const onExportIntentChange = vi.fn();

    renderToolbar({ onExportIntentChange });

    const exportButton = screen.getByRole('button', { name: /^Export/ });

    await user.hover(exportButton);
    expect(onExportIntentChange).toHaveBeenLastCalledWith(true);

    await user.unhover(exportButton);
    expect(onExportIntentChange).toHaveBeenLastCalledWith(false);

    fireEvent.focus(exportButton);
    expect(onExportIntentChange).toHaveBeenLastCalledWith(true);

    fireEvent.blur(exportButton);
    expect(onExportIntentChange).toHaveBeenLastCalledWith(false);
  });

  it('does not leave the export-intent cue lit after a click toggles the menu shut', async () => {
    const user = userEvent.setup();
    const onExportIntentChange = vi.fn();

    renderToolbar({ onExportIntentChange });

    const exportButton = screen.getByRole('button', { name: /^Export/ });

    await user.hover(exportButton);
    await user.click(exportButton);
    // Menu open — cue stays.
    expect(onExportIntentChange).toHaveBeenLastCalledWith(true);

    await user.click(exportButton);
    // Menu closed by click. Mouse-leave should clear the cue even though the
    // browser keeps focus on the trigger after the click.
    await user.unhover(exportButton);
    expect(onExportIntentChange).toHaveBeenLastCalledWith(false);
  });

  it('keeps export-intent active while the export menu is open', async () => {
    const user = userEvent.setup();
    const onExportIntentChange = vi.fn();

    renderToolbar({ onExportIntentChange });

    const exportTrigger = screen.getByRole('button', { name: /^Export/ });
    await user.click(exportTrigger);

    expect(onExportIntentChange).toHaveBeenLastCalledWith(true);
  });

  it('routes export menu items through the matching callbacks', async () => {
    const user = userEvent.setup();
    const onExport = vi.fn(async () => true);
    const onExportToClipboard = vi.fn(async () => true);

    renderToolbar({ onExportPng: onExport, onExportToClipboard });

    const exportTrigger = screen.getByRole('button', { name: /^Export/ });

    // Trigger itself does not fire onExport — it opens the menu.
    await user.click(exportTrigger);
    expect(onExport).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'PNG' }));
    expect(onExport).toHaveBeenCalledOnce();
    expect(onExportToClipboard).not.toHaveBeenCalled();

    await user.click(exportTrigger);
    await user.click(screen.getByRole('button', { name: 'To clipboard' }));
    expect(onExportToClipboard).toHaveBeenCalledOnce();

    await user.click(exportTrigger);
    await user.click(screen.getByRole('button', { name: 'SVG' }));
    expect(exportSvg).toHaveBeenCalledOnce();
  });

  it('says next to the export trigger that the canvas was copied, and nothing when it was not', async () => {
    const user = userEvent.setup();
    const onExportToClipboard = vi.fn(async () => false);
    renderToolbar({ onExportToClipboard });

    await user.click(screen.getByRole('button', { name: /^Export/ }));
    await user.click(screen.getByRole('button', { name: 'To clipboard' }));
    expect(screen.queryByText('Copied to clipboard')).not.toBeInTheDocument();

    onExportToClipboard.mockResolvedValue(true);
    await user.click(screen.getByRole('button', { name: /^Export/ }));
    await user.click(screen.getByRole('button', { name: 'To clipboard' }));
    // How the message fades and goes is useStatusToast's (useStatusToast.test.ts).
    const bubble = await screen.findByText('Copied to clipboard');
    expect(bubble).toHaveClass('top-toolbar-status-bubble');
    expect(bubble.closest('.top-toolbar-status-anchor')).toContainElement(
      screen.getByRole('button', { name: /^Export/ }),
    );
  });

  it('updates preset and custom canvas dimensions through the canvas menu size submenu', async () => {
    const user = userEvent.setup();
    const setCanvasSize = vi.fn();

    renderToolbar({ actions: { setCanvasSize } });

    await user.click(screen.getByRole('button', { name: 'Canvas' }));
    await user.hover(await screen.findByRole('button', { name: 'Size' }));

    expect(screen.getByRole('button', { name: '2048 x 1024' })).toHaveAttribute('aria-pressed', 'true');
    await user.click(await screen.findByRole('button', { name: '1024 x 1024' }));

    // Canvas menu and size flyout are still open after preset click
    fireEvent.change(screen.getByLabelText('Canvas width'), {
      target: { value: '640' },
    });
    fireEvent.change(screen.getByLabelText('Canvas height'), {
      target: { value: '480' },
    });

    expect(setCanvasSize).toHaveBeenCalledWith({
      width: 1024,
      height: 1024,
      presetId: 'square-sm',
    });
    expect(setCanvasSize).toHaveBeenCalledWith({
      width: 640,
      height: 1024,
      presetId: undefined,
    });
    expect(setCanvasSize).toHaveBeenCalledWith({
      width: 2048,
      height: 480,
      presetId: undefined,
    });
  });

  it('steps the custom canvas size boxes with the wheel once the size flyout is open', async () => {
    const user = userEvent.setup();
    const setCanvasSize = vi.fn();

    renderToolbar({ actions: { setCanvasSize } });

    await user.click(screen.getByRole('button', { name: 'Canvas' }));
    await user.hover(await screen.findByRole('button', { name: 'Size' }));

    const width = screen.getByLabelText('Canvas width');
    width.focus();
    fireEvent.wheel(width, { deltaY: -100 });
    expect(setCanvasSize).toHaveBeenLastCalledWith({ width: 2049, height: 1024, presetId: undefined });

    // A whole number of pixels: Ctrl moves it by 1, and the page does not zoom.
    const height = screen.getByLabelText('Canvas height');
    height.focus();
    const notCancelled = fireEvent.wheel(height, { deltaY: 100, ctrlKey: true });
    expect(notCancelled).toBe(false);
    expect(setCanvasSize).toHaveBeenLastCalledWith({ width: 2048, height: 1023, presetId: undefined });
  });

  it('shows keyboard shortcuts in action button tooltips', () => {
    renderToolbar();

    expect(screen.getByRole('button', { name: /^Undo/ })).toHaveAttribute('title', 'Undo (Ctrl+Z)');
    expect(screen.getByRole('button', { name: /^Redo/ })).toHaveAttribute('title', 'Redo (Ctrl+Shift+Z)');
    expect(screen.getByRole('button', { name: /^Delete/ })).toHaveAttribute('title', 'Delete (Del)');
    expect(screen.getByRole('button', { name: /^Group/ })).toHaveAttribute('title', 'Group (Ctrl+G)');
    expect(screen.getByRole('button', { name: /^Ungroup/ })).toHaveAttribute('title', 'Ungroup (Ctrl+Shift+G)');
    expect(screen.getByRole('button', { name: 'Save as favorite' })).toHaveAttribute('title', 'Save as favorite');
  });

  it('says beside Save as favorite that the selection was added, and nothing when it was not', async () => {
    const user = userEvent.setup();
    const onSaveFavorite = vi.mocked(saveSelectionAsFavorite).mockResolvedValue(false);
    renderToolbar(twoRectangles());

    await user.click(screen.getByRole('button', { name: 'Save as favorite' }));
    expect(onSaveFavorite).toHaveBeenCalledOnce();
    expect(screen.queryByRole('status')).not.toBeInTheDocument();

    onSaveFavorite.mockResolvedValue(true);
    await user.click(screen.getByRole('button', { name: 'Save as favorite' }));

    expect(await screen.findByRole('status')).toHaveTextContent('Added to favorites');
    expect(screen.getByRole('status')).toHaveClass('top-toolbar-status-bubble');
  });

  it('enables Delete and Save as favorite with a selection, and deletes it', async () => {
    const user = userEvent.setup();
    const deleteSelectedNodes = vi.fn();
    renderToolbar({ ...twoRectangles(), actions: { deleteSelectedNodes } });

    expect(screen.getByRole('button', { name: 'Save as favorite' })).toBeEnabled();
    await user.click(screen.getByRole('button', { name: /^Delete/ }));

    expect(deleteSelectedNodes).toHaveBeenCalledOnce();
  });

  describe('canvas name', () => {
    it('renders the supplied canvas name', () => {
      renderToolbar({ canvasName: 'My Banner' });

      expect(screen.getByTestId('canvas-name-display')).toHaveTextContent('My Banner');
    });

    it('shows the full canvas name as a tooltip, since a long one is cut with an ellipsis', () => {
      const name = 'A very long canvas name that the toolbar has to cut short';
      renderToolbar({ canvasName: name });

      expect(screen.getByTestId('canvas-name-display')).toHaveAttribute('title', name);
    });

    it('reveals an input prefilled with the current name when clicked', async () => {
      const user = userEvent.setup();
      renderToolbar({ canvasName: 'My Banner' });

      await user.click(screen.getByTestId('canvas-name-display'));

      const input = screen.getByTestId('canvas-name-input');
      expect(input).toHaveValue('My Banner');
      expect(input).toHaveFocus();
    });

    it('commits a non-empty value on Enter', async () => {
      const user = userEvent.setup();
      renderToolbar({ canvasName: 'Untitled canvas' });

      await user.click(screen.getByTestId('canvas-name-display'));
      const input = screen.getByTestId('canvas-name-input');
      await user.clear(input);
      await user.type(input, 'My Banner{Enter}');

      expect(useEditorStore.getState().editor.document.name).toBe('My Banner');
    });

    it('falls back to "Untitled canvas" when the user commits an empty value', async () => {
      const user = userEvent.setup();
      renderToolbar({ canvasName: 'My Banner' });

      await user.click(screen.getByTestId('canvas-name-display'));
      const input = screen.getByTestId('canvas-name-input');
      await user.clear(input);
      await user.type(input, '{Enter}');

      expect(useEditorStore.getState().editor.document.name).toBe('Untitled canvas');
    });

    it('does not fire onChange when the committed value matches the current name', async () => {
      const user = userEvent.setup();
      renderToolbar({ canvasName: 'My Banner' });
      const before = useEditorStore.getState().editor;

      await user.click(screen.getByTestId('canvas-name-display'));
      const input = screen.getByTestId('canvas-name-input');
      await user.type(input, '{Enter}');

      expect(useEditorStore.getState().editor).toBe(before);
    });

    it('cancels the edit on Escape without firing onChange', async () => {
      const user = userEvent.setup();
      renderToolbar({ canvasName: 'My Banner' });
      const before = useEditorStore.getState().editor;

      await user.click(screen.getByTestId('canvas-name-display'));
      const input = screen.getByTestId('canvas-name-input');
      await user.clear(input);
      await user.type(input, 'Discarded{Escape}');

      expect(useEditorStore.getState().editor).toBe(before);
      expect(screen.getByTestId('canvas-name-display')).toHaveTextContent('My Banner');
    });
  });

  it('closes popovers on outside click and escape, and Tab on the open trigger enters them', async () => {
    const user = userEvent.setup();
    renderToolbar();

    const canvasTrigger = screen.getByRole('button', { name: 'Canvas' });

    await user.click(canvasTrigger);
    expect(screen.getByRole('button', { name: 'Load' })).toBeVisible();

    fireEvent.pointerDown(document.body);
    expect(screen.queryByRole('button', { name: 'Load' })).not.toBeInTheDocument();

    await user.click(canvasTrigger);
    expect(screen.getByRole('button', { name: 'Load' })).toBeVisible();

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('button', { name: 'Load' })).not.toBeInTheDocument();
    expect(canvasTrigger).toHaveFocus();

    await user.click(canvasTrigger);
    expect(screen.getByRole('button', { name: 'Load' })).toBeVisible();

    await user.tab();
    expect(screen.getByRole('button', { name: 'New' })).toHaveFocus();
    expect(screen.getByRole('button', { name: 'Load' })).toBeVisible();
  });

  it('keeps the canvas menu open while tabbing between size fields and closes it once focus leaves', async () => {
    const user = userEvent.setup();
    renderToolbar();

    await user.click(screen.getByRole('button', { name: 'Canvas' }));
    await user.hover(screen.getByRole('button', { name: 'Size' }));

    await user.click(screen.getByLabelText('Canvas width'));
    await user.tab();
    expect(screen.getByLabelText('Canvas height')).toHaveFocus();
    expect(screen.getByRole('button', { name: 'Load' })).toBeVisible();

    await user.tab();
    expect(screen.queryByRole('button', { name: 'Load' })).not.toBeInTheDocument();
  });

  // A fault found when the popovers were rebuilt: the hover close of a flyout and of the inline colour
  // panel ran while focus was in them, so a size or a hex half typed was lost
  // when the pointer drifted off.
  it.each([
    ['the Size flyout', 'Size', 'Canvas width'],
    ['the inline colour panel', 'Canvas background', 'Canvas background hex'],
  ])('keeps %s open while focus is in it after the pointer leaves', async (_name, itemName, fieldLabel) => {
    const user = userEvent.setup();
    renderToolbar();

    await user.click(screen.getByRole('button', { name: 'Canvas' }));
    await user.hover(screen.getByRole('button', { name: itemName }));
    await user.click(screen.getByLabelText(fieldLabel));
    await user.keyboard('12');
    await user.hover(screen.getByTestId('canvas-name-display'));
    await new Promise((resolve) => setTimeout(resolve, 400));

    expect(screen.getByLabelText(fieldLabel)).toHaveFocus();
  });

  it('shows a background color picker in the canvas menu and sets the background', async () => {
    const user = userEvent.setup();

    renderToolbar();

    await user.click(screen.getByRole('button', { name: 'Canvas' }));
    expect(screen.getByText('Color')).toBeVisible();

    await user.click(screen.getByRole('button', { name: 'Canvas background' }));
    expect(screen.getByLabelText('Canvas background hex')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Load' })).toBeVisible();

    await user.clear(screen.getByLabelText('Canvas background hex'));
    await user.type(screen.getByLabelText('Canvas background hex'), '#11223344{Enter}');
    expect(useEditorStore.getState().editor.document.background).toBe('#11223344');
  });
});
