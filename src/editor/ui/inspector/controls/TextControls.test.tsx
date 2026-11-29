import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useEditorShortcuts } from '../../../../app/useEditorShortcuts';
import { createDefaultEditorState } from '../../../core/editorState';
import { selectSelectedItem, selectSelectedItems } from '../../../core/selectors';
import { createTextItem } from '../../../document/documentDefaults';
import { useEditorStore } from '../../../state/store';
import { SelectionInspector } from '../SelectionInspector';
import { TextInput } from './TextControls';

function WiredInspector() {
  const editor = useEditorStore((s) => s.editor);
  const updateSelectionItems = useEditorStore((s) => s.updateSelectionItems);
  const items = selectSelectedItems(editor.document, editor);
  const item = selectSelectedItem(editor.document, editor);
  return (
    <>
      <SelectionInspector
        availableFonts={[]}
        fonts={[]}
        onGroupOpacityChange={vi.fn()}
        onItemChange={updateSelectionItems}
        selectedItem={item ?? undefined}
        selectedNodeCount={items.length}
        selectedItems={items}
      />
      <button type="button">elsewhere</button>
    </>
  );
}

/** The app's real keyboard shortcuts, wired to the store; only undo and redo matter here. */
function Shortcuts() {
  const store = useEditorStore.getState();
  useEditorShortcuts({
    applyTransaction: store.applyTransaction,
    deleteSelectedNodes: vi.fn(),
    duplicateSelectedNodes: vi.fn(),
    groupSelectedNodes: vi.fn(),
    nudgeSelectedNodes: vi.fn(),
    onPasteImageFile: vi.fn(),
    onSave: vi.fn(),
    suspended: false,
    redo: () => useEditorStore.getState().redo(),
    reorderSelectedNode: vi.fn(),
    selectParentNode: vi.fn(),
    selectAllNodes: vi.fn(),
    setActiveTool: vi.fn(),
    toggleInspectorTab: vi.fn(),
    toggleSelectionTextStyle: vi.fn(),
    undo: () => useEditorStore.getState().undo(),
    ungroupSelectedNode: vi.fn(),
  });
  return null;
}

function textOf(id: string): string {
  const node = useEditorStore.getState().editor.document.nodes.find((n) => n.id === id);
  return (node as { text: string }).text;
}

describe('TextInput history', () => {
  beforeEach(() => {
    useEditorStore.setState({ editor: createDefaultEditorState() });
  });

  it('typing into Text content and leaving it is one undo step', async () => {
    const user = userEvent.setup();
    const text = createTextItem({ text: 'Hi' });
    const store = useEditorStore.getState();
    store.dispatch({ type: 'add_node', item: text });
    store.applyTransaction([{ family: 'selection', command: { type: 'select_nodes', nodeIds: [text.id] } }]);
    const before = useEditorStore.getState().editor.history.past.length;

    render(<WiredInspector />);
    await user.click(screen.getByLabelText('Text content'));
    await user.keyboard('{End} there');
    expect(textOf(text.id)).toBe('Hi there');
    await user.click(screen.getByRole('button', { name: 'elsewhere' }));

    expect(useEditorStore.getState().editor.history.past.length - before).toBe(1);
    useEditorStore.getState().undo();
    expect(textOf(text.id)).toBe('Hi');
  });

  it('focusing a text box and leaving it opens no interaction and records nothing', async () => {
    const user = userEvent.setup();
    render(<><TextInput label="Name" value="a" onChange={vi.fn()} /><button type="button">elsewhere</button></>);
    await user.click(screen.getByLabelText('Name'));
    expect(useEditorStore.getState().editor.interactionSnapshot).toBeNull();
    await user.click(screen.getByRole('button', { name: 'elsewhere' }));
    expect(useEditorStore.getState().editor.history.past).toHaveLength(0);
  });

  it('Enter in a single-line box ends the typing step', async () => {
    const user = userEvent.setup();
    render(<TextInput label="Name" value="a" onChange={vi.fn()} />);
    await user.click(screen.getByLabelText('Name'));
    await user.keyboard('b');
    expect(useEditorStore.getState().editor.interactionSnapshot).not.toBeNull();
    await user.keyboard('{Enter}');
    expect(useEditorStore.getState().editor.interactionSnapshot).toBeNull();
  });
  it('Ctrl+Z while the field still has focus undoes the whole typing session, and Ctrl+Y redoes it', async () => {
    const user = userEvent.setup();
    const text = createTextItem({ text: 'Hi' });
    const store = useEditorStore.getState();
    store.dispatch({ type: 'add_node', item: text });
    store.applyTransaction([{ family: 'selection', command: { type: 'select_nodes', nodeIds: [text.id] } }]);

    render(<><Shortcuts /><WiredInspector /></>);
    const field = screen.getByLabelText('Text content');
    await user.click(field);
    await user.keyboard('{End} there');
    expect(textOf(text.id)).toBe('Hi there');

    await user.keyboard('{Control>}z{/Control}');
    expect(textOf(text.id)).toBe('Hi');
    expect(field).toHaveValue('Hi');
    await user.keyboard('{Control>}y{/Control}');
    expect(textOf(text.id)).toBe('Hi there');
  });
});
