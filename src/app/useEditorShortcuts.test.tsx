import { createEvent, fireEvent, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import {
  APP_CLIPBOARD_MIME_TYPE,
  writeSelectionToClipboardData,
} from './clipboard';
import {
  createDefaultProjectDocument,
  DUPLICATE_ITEM_OFFSET,
  createLineItem,
  createRectangleItem,
  createTextItem,
} from '../editor/document/documentDefaults';
import type { CanvasItem, UploadedFont } from '../editor/document/documentTypes';
import { createGroupNode, getNodeById } from '../editor/document/sceneGraph';
import { useEditorStore } from '../editor/state/store';
import { useEditorShortcuts } from './useEditorShortcuts';
import { resetEditorStore } from '../test/editorStore';

function makeClipboardItem(file: File | null, type = file?.type ?? 'image/png'): DataTransferItem {
  return {
    kind: file ? 'file' : 'string',
    type,
    getAsFile: () => file,
  } as DataTransferItem;
}

function makeClipboardData({
  initialData = {},
  items = [],
  files = [],
}: {
  initialData?: Record<string, string>;
  items?: DataTransferItem[];
  files?: File[];
} = {}): DataTransfer {
  const data = new Map(Object.entries(initialData));

  return {
    items,
    files,
    getData: (type: string) => data.get(type) ?? '',
    setData: (type: string, value: string) => {
      data.set(type, value);
    },
  } as unknown as DataTransfer;
}

function dispatchPaste(target: HTMLElement, clipboardData: DataTransfer) {
  const event = createEvent.paste(target, { clipboardData });
  return fireEvent(target, event);
}

function dispatchCopy(target: HTMLElement, clipboardData?: DataTransfer) {
  const event = createEvent.copy(target, clipboardData ? { clipboardData } : {});
  return fireEvent(target, event);
}

function dispatchCut(target: HTMLElement, clipboardData?: DataTransfer) {
  const event = createEvent.cut(target, clipboardData ? { clipboardData } : {});
  return fireEvent(target, event);
}

function dispatchKeyDown(target: HTMLElement, options: KeyboardEventInit) {
  const event = createEvent.keyDown(target, options);
  return fireEvent(target, event);
}

function selectItemsInStore(items: CanvasItem[]) {
  resetEditorStore({
    document: {
      ...createDefaultProjectDocument(),
      nodes: items,
    },
    session: {
      selectedNodeIds: items.map((item) => item.id),
    },
  });
}

function createShortcutHarness() {
  const applyTransaction = vi.fn();
  const deleteSelectedNodes = vi.fn();
  const duplicateSelectedNodes = vi.fn();
  const groupSelectedNodes = vi.fn();
  const nudgeSelectedNodes = vi.fn();
  const onPasteImageFile = vi.fn();
  const onSave = vi.fn();
  const redo = vi.fn();
  const reorderSelectedNode = vi.fn();
  const selectAllNodes = vi.fn();
  const selectParentNode = vi.fn().mockReturnValue(false);
  const setActiveTool = vi.fn();
  const toggleInspectorTab = vi.fn();
  const toggleSelectionTextStyle = vi.fn();
  const undo = vi.fn();
  const ungroupSelectedNode = vi.fn();

  const args: Parameters<typeof useEditorShortcuts>[0] = {
    applyTransaction,
    deleteSelectedNodes,
    duplicateSelectedNodes,
    groupSelectedNodes,
    nudgeSelectedNodes,
    onPasteImageFile,
    onSave,
    suspended: false,
    redo,
    reorderSelectedNode,
    selectAllNodes,
    selectParentNode,
    setActiveTool,
    toggleInspectorTab,
    toggleSelectionTextStyle,
    undo,
    ungroupSelectedNode,
  };

  return {
    applyTransaction,
    args,
    deleteSelectedNodes,
    duplicateSelectedNodes,
    groupSelectedNodes,
    nudgeSelectedNodes,
    onPasteImageFile,
    onSave,
    suspended: false,
    redo,
    reorderSelectedNode,
    selectAllNodes,
    selectParentNode,
    setActiveTool,
    toggleInspectorTab,
    undo,
    ungroupSelectedNode,
  };
}

describe('useEditorShortcuts', () => {
  it('writes the selected item to the clipboard on copy and prevents default', () => {
    const selectedItem = createRectangleItem({ x: 40, y: 60 });
    const harness = createShortcutHarness();
    const clipboardData = makeClipboardData();
    selectItemsInStore([selectedItem]);

    renderHook(() => useEditorShortcuts(harness.args));

    const wasUnhandled = dispatchCopy(document.body, clipboardData);

    expect(wasUnhandled).toBe(false);
    expect(clipboardData.getData(APP_CLIPBOARD_MIME_TYPE)).not.toBe('');
    expect(harness.applyTransaction).not.toHaveBeenCalled();
    expect(harness.deleteSelectedNodes).not.toHaveBeenCalled();
  });

  it('writes the selected item to the clipboard on cut and deletes after a successful write', () => {
    const selectedItem = createRectangleItem({ x: 40, y: 60 });
    const harness = createShortcutHarness();
    const clipboardData = makeClipboardData();
    selectItemsInStore([selectedItem]);

    renderHook(() => useEditorShortcuts(harness.args));

    const wasUnhandled = dispatchCut(document.body, clipboardData);

    expect(wasUnhandled).toBe(false);
    expect(clipboardData.getData(APP_CLIPBOARD_MIME_TYPE)).not.toBe('');
    expect(harness.deleteSelectedNodes).toHaveBeenCalledOnce();
  });

  it('does not delete on cut when clipboard data is unavailable', () => {
    const harness = createShortcutHarness();
    selectItemsInStore([createRectangleItem({ x: 40, y: 60 })]);

    renderHook(() => useEditorShortcuts(harness.args));

    const wasUnhandled = dispatchCut(document.body);

    expect(wasUnhandled).toBe(true);
    expect(harness.deleteSelectedNodes).not.toHaveBeenCalled();
  });

  it('does not delete on cut when clipboard writing throws', () => {
    const harness = createShortcutHarness();
    selectItemsInStore([createRectangleItem({ x: 40, y: 60 })]);
    const clipboardData = {
      getData: () => '',
      items: [],
      files: [],
      setData: () => {
        throw new Error('write failed');
      },
    } as unknown as DataTransfer;

    renderHook(() => useEditorShortcuts(harness.args));

    const wasUnhandled = dispatchCut(document.body, clipboardData);

    expect(wasUnhandled).toBe(true);
    expect(harness.deleteSelectedNodes).not.toHaveBeenCalled();
  });

  it('imports a clipboard image when the app clipboard is empty', () => {
    const harness = createShortcutHarness();
    const imageFile = new File(['image'], 'clipboard.png', { type: 'image/png' });

    renderHook(() => useEditorShortcuts(harness.args));

    const wasUnhandled = dispatchPaste(
      document.body,
      makeClipboardData({ items: [makeClipboardItem(imageFile)] })
    );

    expect(wasUnhandled).toBe(false);
    expect(harness.onPasteImageFile).toHaveBeenCalledWith(imageFile);
    expect(harness.applyTransaction).not.toHaveBeenCalled();
  });

  it('prefers the app clipboard payload over an image file when both are present', () => {
    const copiedItem = createRectangleItem({ x: 10, y: 20 });
    const imageFile = new File(['image'], 'clipboard.png', { type: 'image/png' });
    const harness = createShortcutHarness();
    const clipboardData = makeClipboardData({
      items: [makeClipboardItem(imageFile)],
    });

    writeSelectionToClipboardData(clipboardData, [copiedItem]);

    renderHook(() => useEditorShortcuts(harness.args));

    const wasUnhandled = dispatchPaste(document.body, clipboardData);

    expect(wasUnhandled).toBe(false);
    expect(harness.onPasteImageFile).not.toHaveBeenCalled();
    expect(harness.applyTransaction).toHaveBeenCalledOnce();
    expect(harness.applyTransaction.mock.calls[0][0]).toEqual([
      {
        family: 'document',
        command: {
          type: 'insert_nodes',
          nodes: [
            expect.objectContaining({
              kind: 'rectangle',
              x: copiedItem.x + DUPLICATE_ITEM_OFFSET,
              y: copiedItem.y + DUPLICATE_ITEM_OFFSET,
            }),
          ],
        },
      },
      {
        family: 'selection',
        command: {
          type: 'select_nodes',
          nodeIds: [expect.any(String)],
        },
      },
    ]);
  });

  it('pastes every item from a valid app clipboard payload in order', () => {
    const firstItem = createRectangleItem({ id: 'first', x: 10, y: 20, zIndex: 0 });
    const secondItem = createRectangleItem({ id: 'second', x: 30, y: 40, zIndex: 1 });
    const harness = createShortcutHarness();
    const clipboardData = makeClipboardData();

    writeSelectionToClipboardData(clipboardData, [firstItem, secondItem]);

    renderHook(() => useEditorShortcuts(harness.args));

    const wasUnhandled = dispatchPaste(document.body, clipboardData);

    expect(wasUnhandled).toBe(false);
    expect(harness.applyTransaction).toHaveBeenCalledOnce();
    expect(harness.applyTransaction.mock.calls[0][0]).toEqual([
      {
        family: 'document',
        command: {
          type: 'insert_nodes',
          nodes: [
            expect.objectContaining({
              kind: 'rectangle',
              x: firstItem.x + DUPLICATE_ITEM_OFFSET,
              y: firstItem.y + DUPLICATE_ITEM_OFFSET,
            }),
            expect.objectContaining({
              kind: 'rectangle',
              x: secondItem.x + DUPLICATE_ITEM_OFFSET,
              y: secondItem.y + DUPLICATE_ITEM_OFFSET,
            }),
          ],
        },
      },
      {
        family: 'selection',
        command: {
          type: 'select_nodes',
          nodeIds: [expect.any(String), expect.any(String)],
        },
      },
    ]);
  });


  describe('copying a multi-selection picked top-first (#52)', () => {
    function setUpTextAboveRectangle() {
      resetEditorStore({
        document: {
          ...createDefaultProjectDocument(),
          nodes: [createRectangleItem({ id: 'bottom' }), createTextItem({ id: 'top' })],
        },
      });
      // Click the text, then Shift-click the rectangle under it.
      useEditorStore.getState().selectSingleNode('top');
      useEditorStore.getState().toggleSelectedNode('bottom');
      const { applyTransaction, deleteSelectedNodes } = useEditorStore.getState();
      renderHook(() =>
        useEditorShortcuts({ ...createShortcutHarness().args, applyTransaction, deleteSelectedNodes }),
      );
    }
    const kinds = () => useEditorStore.getState().editor.document.nodes.map((node) => node.kind);

    it('pastes the copies in layer order', () => {
      setUpTextAboveRectangle();
      const clipboardData = makeClipboardData();
      dispatchCopy(document.body, clipboardData);
      dispatchPaste(document.body, clipboardData);
      expect(kinds()).toEqual(['rectangle', 'text', 'rectangle', 'text']);
    });

    it('pastes cut items back in layer order', () => {
      setUpTextAboveRectangle();
      const clipboardData = makeClipboardData();
      dispatchCut(document.body, clipboardData);
      dispatchPaste(document.body, clipboardData);
      expect(kinds()).toEqual(['rectangle', 'text']);
    });
  });

  it('pastes copies of locked items unlocked, down to the items inside a group', () => {
    const lockedRectangle = createRectangleItem({ id: 'locked-rectangle', locked: true });
    const lockedChild = createTextItem({ id: 'locked-child', locked: true });
    const unlockedChild = createRectangleItem({ id: 'unlocked-child' });
    const lockedGroup = { ...createGroupNode([lockedChild, unlockedChild]), id: 'locked-group', locked: true };
    resetEditorStore({
      document: { ...createDefaultProjectDocument(), nodes: [lockedRectangle, lockedGroup] },
      session: { selectedNodeIds: [lockedRectangle.id, lockedGroup.id] },
    });
    const { applyTransaction, deleteSelectedNodes } = useEditorStore.getState();
    renderHook(() =>
      useEditorShortcuts({ ...createShortcutHarness().args, applyTransaction, deleteSelectedNodes }),
    );
    const clipboardData = makeClipboardData();

    dispatchCopy(document.body, clipboardData);
    dispatchPaste(document.body, clipboardData);

    const { editor } = useEditorStore.getState();
    const [rectangle, group, pastedRectangle, pastedGroup] = editor.document.nodes;
    expect([rectangle!.locked, group!.locked]).toEqual([true, true]);
    expect(editor.session.selectedNodeIds).toEqual([pastedRectangle!.id, pastedGroup!.id]);
    expect(pastedRectangle).toMatchObject({ kind: 'rectangle', locked: false });
    expect(pastedGroup).toMatchObject({
      kind: 'group',
      locked: false,
      children: [
        expect.objectContaining({ kind: 'text', locked: false }),
        expect.objectContaining({ kind: 'rectangle', locked: false }),
      ],
    });
    // The originals inside the copied group keep their locks.
    expect(getNodeById(editor.document.nodes, lockedChild.id)?.locked).toBe(true);
  });

  describe('pasting text into the real store', () => {
    const posterSans: UploadedFont = {
      family: 'Poster Sans',
      sourceName: 'PosterSans-Regular.ttf',
      weight: '400',
      style: 'normal',
      kind: 'uploaded',
    };
    const posterSansReference = {
      family: 'Poster Sans',
      sourceName: 'PosterSans-Regular.ttf',
      kind: 'uploaded' as const,
    };

    /** The shortcuts wired to the store for cut and paste, as in the app. */
    function renderShortcutsOnStore() {
      const { applyTransaction, deleteSelectedNodes } = useEditorStore.getState();
      renderHook(() =>
        useEditorShortcuts({ ...createShortcutHarness().args, applyTransaction, deleteSelectedNodes }),
      );
    }

    function currentDocument() {
      return useEditorStore.getState().editor.document;
    }

    it('keeps the font reference of the only text in a font when it is cut and pasted back', () => {
      const headline = createTextItem({ id: 'headline', fontFamily: 'Poster Sans' });
      resetEditorStore({
        document: {
          ...createDefaultProjectDocument(),
          nodes: [headline],
          fonts: [posterSansReference],
        },
        session: { selectedNodeIds: [headline.id], availableFonts: [posterSans] },
      });
      renderShortcutsOnStore();
      const clipboardData = makeClipboardData();

      dispatchCut(document.body, clipboardData);
      expect(currentDocument().nodes).toEqual([]);
      expect(currentDocument().fonts).toEqual([]);

      dispatchPaste(document.body, clipboardData);

      expect(currentDocument().nodes).toEqual([
        expect.objectContaining({ kind: 'text', fontFamily: 'Poster Sans' }),
      ]);
      expect(currentDocument().fonts).toEqual([posterSansReference]);
    });

    it('references the font of text copied from another canvas', () => {
      const clipboardData = makeClipboardData();
      writeSelectionToClipboardData(clipboardData, [
        createTextItem({ fontFamily: 'Poster Sans' }),
      ]);
      resetEditorStore({ session: { availableFonts: [posterSans] } });
      renderShortcutsOnStore();

      dispatchPaste(document.body, clipboardData);

      expect(currentDocument().fonts).toEqual([posterSansReference]);
    });

    it('pastes text in a font this session does not have without a reference', () => {
      const clipboardData = makeClipboardData();
      writeSelectionToClipboardData(clipboardData, [
        createTextItem({ fontFamily: 'Poster Sans' }),
      ]);
      resetEditorStore();
      renderShortcutsOnStore();

      dispatchPaste(document.body, clipboardData);

      expect(currentDocument().nodes).toHaveLength(1);
      expect(currentDocument().fonts).toEqual([]);
    });
  });

  describe('toggling bold and italic on the real store', () => {
    /** The shortcuts wired to the store's text-style toggle, as in the app. */
    function renderShortcutsOnStore(overrides: Partial<Parameters<typeof useEditorShortcuts>[0]> = {}) {
      const { toggleSelectionTextStyle } = useEditorStore.getState();
      renderHook(() =>
        useEditorShortcuts({ ...createShortcutHarness().args, toggleSelectionTextStyle, ...overrides }),
      );
    }

    function currentNode(id: string) {
      return getNodeById(useEditorStore.getState().editor.document.nodes, id);
    }

    function selectTextItem(text: CanvasItem) {
      resetEditorStore({
        document: { ...createDefaultProjectDocument(), nodes: [text] },
        session: { selectedNodeIds: [text.id] },
      });
    }

    it('toggles bold with Ctrl+B and italic with Cmd+I, one undo step each', () => {
      selectTextItem(createTextItem({ id: 'headline', fontWeight: 'normal', fontStyle: 'normal' }));
      renderShortcutsOnStore();

      const boldUnhandled = dispatchKeyDown(document.body, { key: 'b', ctrlKey: true });
      expect(boldUnhandled).toBe(false);
      expect(currentNode('headline')).toMatchObject({ fontWeight: 'bold', fontStyle: 'normal' });

      const italicUnhandled = dispatchKeyDown(document.body, { key: 'i', metaKey: true });
      expect(italicUnhandled).toBe(false);
      expect(currentNode('headline')).toMatchObject({ fontWeight: 'bold', fontStyle: 'italic' });

      dispatchKeyDown(document.body, { key: 'b', ctrlKey: true });
      expect(currentNode('headline')).toMatchObject({ fontWeight: 'normal', fontStyle: 'italic' });

      useEditorStore.getState().undo();
      expect(currentNode('headline')).toMatchObject({ fontWeight: 'bold', fontStyle: 'italic' });
      useEditorStore.getState().undo();
      expect(currentNode('headline')).toMatchObject({ fontWeight: 'bold', fontStyle: 'normal' });
    });

    it('bolds every selected text, inside groups too, when only some of it is bold, and leaves shapes alone', () => {
      const boldInGroup = createTextItem({ id: 'bold-in-group', fontWeight: 'bold' });
      const shape = createRectangleItem({ id: 'shape' });
      const group = createGroupNode([boldInGroup, shape], 'Group');
      const plain = createTextItem({ id: 'plain', fontWeight: 'normal' });
      resetEditorStore({
        document: { ...createDefaultProjectDocument(), nodes: [group, plain] },
        session: { selectedNodeIds: [group.id, plain.id] },
      });
      const shapeBefore = currentNode('shape');
      renderShortcutsOnStore();

      dispatchKeyDown(document.body, { key: 'b', ctrlKey: true });

      expect(currentNode('bold-in-group')).toMatchObject({ fontWeight: 'bold' });
      expect(currentNode('plain')).toMatchObject({ fontWeight: 'bold' });
      expect(currentNode('shape')).toEqual(shapeBefore);

      useEditorStore.getState().undo();
      expect(currentNode('plain')).toMatchObject({ fontWeight: 'normal' });
    });

    it('takes Ctrl+B and Ctrl+I from the browser even with no text selected, without changing anything', () => {
      selectItemsInStore([createRectangleItem({ id: 'shape' })]);
      const before = useEditorStore.getState().editor;
      renderShortcutsOnStore();

      expect(dispatchKeyDown(document.body, { key: 'b', ctrlKey: true })).toBe(false);
      expect(dispatchKeyDown(document.body, { key: 'i', ctrlKey: true })).toBe(false);

      expect(useEditorStore.getState().editor.document).toBe(before.document);
      expect(useEditorStore.getState().editor.history).toBe(before.history);
    });

    it('toggles once while Ctrl+B is held down', () => {
      selectTextItem(createTextItem({ id: 'headline', fontWeight: 'normal' }));
      renderShortcutsOnStore();

      dispatchKeyDown(document.body, { key: 'b', ctrlKey: true });
      const repeatUnhandled = dispatchKeyDown(document.body, { key: 'b', ctrlKey: true, repeat: true });

      expect(repeatUnhandled).toBe(false);
      expect(currentNode('headline')).toMatchObject({ fontWeight: 'bold' });
    });

    it('leaves Ctrl+Shift+I, AltGr, unmodified keys and text fields to the browser', () => {
      const headline = createTextItem({ id: 'headline', fontWeight: 'normal', fontStyle: 'normal' });
      selectTextItem(headline);
      renderShortcutsOnStore();
      const input = document.createElement('textarea');
      document.body.appendChild(input);

      const unhandled = [
        dispatchKeyDown(document.body, { key: 'I', ctrlKey: true, shiftKey: true }),
        dispatchKeyDown(document.body, { key: 'b', ctrlKey: true, altKey: true }),
        dispatchKeyDown(document.body, { key: 'b' }),
        dispatchKeyDown(document.body, { key: 'i' }),
        dispatchKeyDown(input, { key: 'b', ctrlKey: true }),
        dispatchKeyDown(input, { key: 'i', metaKey: true }),
      ];

      expect(unhandled).toEqual([true, true, true, true, true, true]);
      expect(currentNode('headline')).toEqual(headline);

      input.remove();
    });

    it('does nothing while suspended', () => {
      const headline = createTextItem({ id: 'headline', fontWeight: 'normal', fontStyle: 'normal' });
      selectTextItem(headline);
      renderShortcutsOnStore({ suspended: true });

      dispatchKeyDown(document.body, { key: 'b', ctrlKey: true });
      dispatchKeyDown(document.body, { key: 'i', ctrlKey: true });

      expect(currentNode('headline')).toEqual(headline);
    });
  });

  it('offsets repeated pastes cumulatively for the same clipboard payload', () => {
    const copiedItem = createRectangleItem({ x: 10, y: 20 });
    const harness = createShortcutHarness();
    const clipboardData = makeClipboardData();

    writeSelectionToClipboardData(clipboardData, [copiedItem]);

    renderHook(() => useEditorShortcuts(harness.args));

    dispatchPaste(document.body, clipboardData);
    dispatchPaste(document.body, clipboardData);

    expect(harness.applyTransaction).toHaveBeenCalledTimes(2);
    expect(harness.applyTransaction.mock.calls[0][0][0]).toMatchObject({
      family: 'document',
      command: {
        type: 'insert_nodes',
        nodes: [
          expect.objectContaining({
            x: copiedItem.x + DUPLICATE_ITEM_OFFSET,
            y: copiedItem.y + DUPLICATE_ITEM_OFFSET,
          }),
        ],
      },
    });
    expect(harness.applyTransaction.mock.calls[1][0][0]).toMatchObject({
      family: 'document',
      command: {
        type: 'insert_nodes',
        nodes: [
          expect.objectContaining({
            x: copiedItem.x + DUPLICATE_ITEM_OFFSET * 2,
            y: copiedItem.y + DUPLICATE_ITEM_OFFSET * 2,
          }),
        ],
      },
    });
  });

  it('ignores paste events from editable targets', () => {
    const imageFile = new File(['image'], 'clipboard.png', { type: 'image/png' });
    const harness = createShortcutHarness();
    const clipboardData = makeClipboardData({
      items: [makeClipboardItem(imageFile)],
    });
    writeSelectionToClipboardData(clipboardData, [createRectangleItem({ x: 10, y: 20 })]);

    renderHook(() => useEditorShortcuts(harness.args));

    const input = document.createElement('input');
    document.body.appendChild(input);

    const wasUnhandled = dispatchPaste(input, clipboardData);

    expect(wasUnhandled).toBe(true);
    expect(harness.applyTransaction).not.toHaveBeenCalled();
    expect(harness.onPasteImageFile).not.toHaveBeenCalled();

    input.remove();
  });

  it('leaves unsupported paste content alone', () => {
    const harness = createShortcutHarness();

    renderHook(() => useEditorShortcuts(harness.args));

    const wasUnhandled = dispatchPaste(
      document.body,
      makeClipboardData({ items: [makeClipboardItem(null, 'text/plain')] })
    );

    expect(wasUnhandled).toBe(true);
    expect(harness.applyTransaction).not.toHaveBeenCalled();
    expect(harness.onPasteImageFile).not.toHaveBeenCalled();
  });

  it('handles keyboard shortcuts for history, selection, reordering, tools, and escape', () => {
    const harness = createShortcutHarness();

    renderHook(() => useEditorShortcuts(harness.args));

    dispatchKeyDown(document.body, { key: 'z', ctrlKey: true });
    dispatchKeyDown(document.body, { key: 'z', ctrlKey: true, shiftKey: true });
    dispatchKeyDown(document.body, { key: 'y', ctrlKey: true });
    dispatchKeyDown(document.body, { key: 'a', ctrlKey: true });
    dispatchKeyDown(document.body, { key: 'ArrowUp', ctrlKey: true });
    dispatchKeyDown(document.body, { key: 'ArrowDown', ctrlKey: true, shiftKey: true });
    dispatchKeyDown(document.body, { key: 't' });
    dispatchKeyDown(document.body, { key: 'Escape' });

    expect(harness.undo).toHaveBeenCalledOnce();
    expect(harness.redo).toHaveBeenCalledTimes(2);
    expect(harness.selectAllNodes).toHaveBeenCalledOnce();
    expect(harness.reorderSelectedNode).toHaveBeenNthCalledWith(1, 'forward');
    expect(harness.reorderSelectedNode).toHaveBeenNthCalledWith(2, 'back');
    expect(harness.setActiveTool).toHaveBeenNthCalledWith(1, 'text');
    expect(harness.applyTransaction).toHaveBeenLastCalledWith([
      { family: 'selection', command: { type: 'clear_selection' } },
    ]);
    expect(harness.setActiveTool).toHaveBeenLastCalledWith('select');
  });

  it('nudges selected items through the dedicated store helper', () => {
    const harness = createShortcutHarness();
    selectItemsInStore([createLineItem(), createRectangleItem()]);

    renderHook(() => useEditorShortcuts(harness.args));

    dispatchKeyDown(document.body, { key: 'ArrowRight' });
    dispatchKeyDown(document.body, { key: 'ArrowUp', shiftKey: true });

    expect(harness.nudgeSelectedNodes).toHaveBeenNthCalledWith(1, 1, 0);
    expect(harness.nudgeSelectedNodes).toHaveBeenNthCalledWith(2, 0, -5);
  });

  it('ignores keyboard shortcuts from editable targets', () => {
    const harness = createShortcutHarness();

    renderHook(() => useEditorShortcuts(harness.args));

    const input = document.createElement('input');
    document.body.appendChild(input);

    dispatchKeyDown(input, { key: 'a', ctrlKey: true });
    dispatchKeyDown(input, { key: 'Delete' });
    dispatchKeyDown(input, { key: 'Escape' });

    expect(harness.selectAllNodes).not.toHaveBeenCalled();
    expect(harness.deleteSelectedNodes).not.toHaveBeenCalled();
    expect(harness.setActiveTool).not.toHaveBeenCalled();

    input.remove();
  });

  it('climbs to the parent selection on Escape before clearing the canvas selection', () => {
    const harness = createShortcutHarness();
    harness.selectParentNode.mockReturnValue(true);
    selectItemsInStore([createRectangleItem({ id: 'child' })]);

    renderHook(() => useEditorShortcuts(harness.args));

    dispatchKeyDown(document.body, { key: 'Escape' });

    expect(harness.selectParentNode).toHaveBeenCalledOnce();
    expect(harness.applyTransaction).not.toHaveBeenCalled();
    expect(harness.setActiveTool).not.toHaveBeenCalled();
  });

  it('toggles the inspector tabs with the 1, 2, and 3 digit keys', () => {
    const harness = createShortcutHarness();

    renderHook(() => useEditorShortcuts(harness.args));

    dispatchKeyDown(document.body, { key: '1' });
    dispatchKeyDown(document.body, { key: '2' });
    dispatchKeyDown(document.body, { key: '3' });

    expect(harness.toggleInspectorTab).toHaveBeenNthCalledWith(1, 'properties');
    expect(harness.toggleInspectorTab).toHaveBeenNthCalledWith(2, 'layers');
    expect(harness.toggleInspectorTab).toHaveBeenNthCalledWith(3, 'favorites');
    expect(harness.setActiveTool).not.toHaveBeenCalled();
  });

  it('does not toggle inspector tabs when a modifier key is held', () => {
    const harness = createShortcutHarness();

    renderHook(() => useEditorShortcuts(harness.args));

    dispatchKeyDown(document.body, { key: '1', ctrlKey: true });
    dispatchKeyDown(document.body, { key: '2', metaKey: true });

    expect(harness.toggleInspectorTab).not.toHaveBeenCalled();
  });

  it('does not toggle inspector tabs when typing in an editable target', () => {
    const harness = createShortcutHarness();

    renderHook(() => useEditorShortcuts(harness.args));

    const input = document.createElement('input');
    document.body.appendChild(input);

    dispatchKeyDown(input, { key: '1' });
    dispatchKeyDown(input, { key: '2' });
    dispatchKeyDown(input, { key: '3' });

    expect(harness.toggleInspectorTab).not.toHaveBeenCalled();

    input.remove();
  });

  it('saves on Ctrl+S and Cmd+S, also from a text field, and keeps the browser from saving the page', () => {
    const harness = createShortcutHarness();
    renderHook(() => useEditorShortcuts(harness.args));
    const input = document.createElement('input');
    document.body.appendChild(input);

    const ctrlUnhandled = dispatchKeyDown(document.body, { key: 's', ctrlKey: true });
    const cmdUnhandled = dispatchKeyDown(input, { key: 'S', metaKey: true });
    dispatchKeyDown(document.body, { key: 's' });

    expect(ctrlUnhandled).toBe(false);
    expect(cmdUnhandled).toBe(false);
    expect(harness.onSave).toHaveBeenCalledTimes(2);

    input.remove();
  });

  it('saves once while Ctrl+S is held down', () => {
    const harness = createShortcutHarness();
    renderHook(() => useEditorShortcuts(harness.args));

    dispatchKeyDown(document.body, { key: 's', ctrlKey: true });
    dispatchKeyDown(document.body, { key: 's', ctrlKey: true, repeat: true });

    expect(harness.onSave).toHaveBeenCalledOnce();
  });

  it('does nothing while suspended, but still keeps the browser from saving the page', () => {
    const selectedItem = createRectangleItem({ x: 40, y: 60 });
    const harness = createShortcutHarness();
    const clipboardData = makeClipboardData();
    selectItemsInStore([selectedItem]);
    renderHook(() => useEditorShortcuts({ ...harness.args, suspended: true }));

    const saveUnhandled = dispatchKeyDown(document.body, { key: 's', ctrlKey: true });
    dispatchKeyDown(document.body, { key: 'z', ctrlKey: true });
    dispatchKeyDown(document.body, { key: 'Delete' });
    dispatchKeyDown(document.body, { key: 'ArrowLeft' });
    dispatchKeyDown(document.body, { key: 't' });
    dispatchKeyDown(document.body, { key: 'Escape' });
    const copyUnhandled = dispatchCopy(document.body, clipboardData);

    expect(saveUnhandled).toBe(false);
    expect(harness.onSave).not.toHaveBeenCalled();
    expect(harness.undo).not.toHaveBeenCalled();
    expect(harness.deleteSelectedNodes).not.toHaveBeenCalled();
    expect(harness.nudgeSelectedNodes).not.toHaveBeenCalled();
    expect(harness.setActiveTool).not.toHaveBeenCalled();
    expect(harness.applyTransaction).not.toHaveBeenCalled();
    expect(copyUnhandled).toBe(true);
    expect(clipboardData.getData(APP_CLIPBOARD_MIME_TYPE)).toBe('');
  });

  describe('keys meant for a field, a menu or a dialog', () => {
    it('#53 leaves undo and redo in a text or number field to the field', () => {
      const harness = createShortcutHarness();
      renderHook(() => useEditorShortcuts(harness.args));
      const targets = [
        Object.assign(document.createElement('input'), { type: 'text' }),
        Object.assign(document.createElement('input'), { type: 'number' }),
        document.createElement('textarea'),
      ];

      for (const target of targets) {
        document.body.appendChild(target);
        expect(dispatchKeyDown(target, { key: 'z', ctrlKey: true, cancelable: true })).toBe(true);
        expect(dispatchKeyDown(target, { key: 'Z', metaKey: true, shiftKey: true, cancelable: true })).toBe(true);
        expect(dispatchKeyDown(target, { key: 'y', ctrlKey: true, cancelable: true })).toBe(true);
        target.remove();
      }

      expect(harness.undo).not.toHaveBeenCalled();
      expect(harness.redo).not.toHaveBeenCalled();
    });

    it('#53 still undoes the canvas from a focused slider or button', () => {
      const harness = createShortcutHarness();
      renderHook(() => useEditorShortcuts(harness.args));
      const slider = Object.assign(document.createElement('input'), { type: 'range' });
      const button = document.createElement('button');
      document.body.append(slider, button);

      expect(dispatchKeyDown(slider, { key: 'z', ctrlKey: true, cancelable: true })).toBe(false);
      expect(dispatchKeyDown(button, { key: 'y', ctrlKey: true, cancelable: true })).toBe(false);

      expect(harness.undo).toHaveBeenCalledOnce();
      expect(harness.redo).toHaveBeenCalledOnce();
      slider.remove();
      button.remove();
    });

    it('#54 leaves a key that a menu or dialog already took alone', () => {
      const harness = createShortcutHarness();
      selectItemsInStore([createRectangleItem({ x: 40, y: 60 })]);
      renderHook(() => useEditorShortcuts(harness.args));
      // As the toolbar menus and the Favorites sort menu do on Escape.
      const takeKey = (event: KeyboardEvent) => event.preventDefault();
      document.addEventListener('keydown', takeKey, true);

      try {
        dispatchKeyDown(document.body, { key: 'Escape', cancelable: true });
        dispatchKeyDown(document.body, { key: 'ArrowDown', cancelable: true });
        dispatchKeyDown(document.body, { key: 'Delete', cancelable: true });
        dispatchKeyDown(document.body, { key: 'z', ctrlKey: true, cancelable: true });
        dispatchKeyDown(document.body, { key: 'v', cancelable: true });
      } finally {
        document.removeEventListener('keydown', takeKey, true);
      }

      expect(harness.selectParentNode).not.toHaveBeenCalled();
      expect(harness.applyTransaction).not.toHaveBeenCalled();
      expect(harness.setActiveTool).not.toHaveBeenCalled();
      expect(harness.nudgeSelectedNodes).not.toHaveBeenCalled();
      expect(harness.deleteSelectedNodes).not.toHaveBeenCalled();
      expect(harness.undo).not.toHaveBeenCalled();
    });

    it('#93 ignores undo and redo while a canvas gesture is under way, and keeps the browser from taking them', () => {
      const harness = createShortcutHarness();
      renderHook(() => useEditorShortcuts(harness.args));
      useEditorStore.getState().setCanvasGestureActive(true);

      try {
        expect(dispatchKeyDown(document.body, { key: 'z', ctrlKey: true, cancelable: true })).toBe(false);
        expect(dispatchKeyDown(document.body, { key: 'z', ctrlKey: true, shiftKey: true, cancelable: true })).toBe(false);
        expect(dispatchKeyDown(document.body, { key: 'y', ctrlKey: true, cancelable: true })).toBe(false);
        expect(harness.undo).not.toHaveBeenCalled();
        expect(harness.redo).not.toHaveBeenCalled();
      } finally {
        useEditorStore.getState().setCanvasGestureActive(false);
      }

      dispatchKeyDown(document.body, { key: 'z', ctrlKey: true, cancelable: true });
      expect(harness.undo).toHaveBeenCalledOnce();
    });
  });

  describe('#104 letter shortcuts on other keyboard layouts', () => {
    it('finds a letter by its key on a non-Latin layout', () => {
      const harness = createShortcutHarness();
      renderHook(() => useEditorShortcuts(harness.args));

      // Russian layout: the keys of S, Z, Y, A and R type these letters.
      const saveUnhandled = dispatchKeyDown(document.body, {
        key: '\u044b',
        code: 'KeyS',
        ctrlKey: true,
        cancelable: true,
      });
      dispatchKeyDown(document.body, { key: '\u044f', code: 'KeyZ', ctrlKey: true, cancelable: true });
      dispatchKeyDown(document.body, { key: '\u043d', code: 'KeyY', ctrlKey: true, cancelable: true });
      dispatchKeyDown(document.body, { key: '\u0444', code: 'KeyA', ctrlKey: true, cancelable: true });
      dispatchKeyDown(document.body, { key: '\u043a', code: 'KeyR', cancelable: true });

      expect(saveUnhandled).toBe(false);
      expect(harness.onSave).toHaveBeenCalledOnce();
      expect(harness.undo).toHaveBeenCalledOnce();
      expect(harness.redo).toHaveBeenCalledOnce();
      expect(harness.selectAllNodes).toHaveBeenCalledOnce();
      expect(harness.setActiveTool).toHaveBeenCalledWith('rectangle');
    });

    it('follows the letters of a Latin layout wherever its keys are', () => {
      const harness = createShortcutHarness();
      renderHook(() => useEditorShortcuts(harness.args));

      // AZERTY: Z is on the key of W, A on the key of Q.
      dispatchKeyDown(document.body, { key: 'z', code: 'KeyW', ctrlKey: true, cancelable: true });
      dispatchKeyDown(document.body, { key: 'a', code: 'KeyQ', ctrlKey: true, cancelable: true });
      dispatchKeyDown(document.body, { key: 'w', code: 'KeyZ', ctrlKey: true, cancelable: true });

      expect(harness.undo).toHaveBeenCalledOnce();
      expect(harness.selectAllNodes).toHaveBeenCalledOnce();
    });

    it('leaves a letter typed with AltGr alone', () => {
      const harness = createShortcutHarness();
      renderHook(() => useEditorShortcuts(harness.args));

      // Polish: AltGr+Z types z with a dot above; Windows reports AltGr as Ctrl+Alt.
      const unhandled = dispatchKeyDown(document.body, {
        key: '\u017c',
        code: 'KeyZ',
        ctrlKey: true,
        altKey: true,
        cancelable: true,
      });

      expect(unhandled).toBe(true);
      expect(harness.undo).not.toHaveBeenCalled();
    });
  });
});
