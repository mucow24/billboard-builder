import { act, createEvent, fireEvent } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  APP_CLIPBOARD_MIME_TYPE,
  writeSelectionToClipboardData,
} from './clipboard';
import {
  createDefaultProjectDocument,
  createLineItem,
  createPolygonItem,
  createRectangleItem,
  createTextItem,
} from '../editor/document/documentDefaults';
import type { CanvasItem, CanvasNode, UploadedFont } from '../editor/document/documentTypes';
import { createGroupNode, DUPLICATE_ITEM_OFFSET, getNodeById } from '../editor/document/sceneGraph';
import { useEditorStore } from '../editor/state/store';
import { installEditorShortcuts, type EditorShortcutOptions } from './editorShortcuts';
import { TOOL_HOTKEYS } from '../editor/core/toolHotkeys';
import { PASTED_SVG_FILE_NAME } from '../editor/io/images';
import { makeClipboardData, makeClipboardItem } from '../test/clipboard';
import { resetEditorStore } from '../test/editorStore';
import { resetAppStatus, useAppStatus } from '../editor/actions/appStatus';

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

/** The store as the app starts it, to undo the stand-ins `createShortcutHarness` puts in it. */
const initialStore = useEditorStore.getState();
const uninstalls: Array<() => void> = [];

afterEach(() => {
  uninstalls.splice(0).forEach((uninstall) => uninstall());
  useEditorStore.setState(initialStore, true);
});

/** Installs the shortcuts, as the editor does when it mounts; they are removed after the test. */
function install(options: EditorShortcutOptions) {
  uninstalls.push(installEditorShortcuts(options));
}

/** What the editor hands the shortcuts, as stand-ins, with nothing suspending them. */
function createShortcutArgs(): EditorShortcutOptions {
  return {
    isSuspended: () => false,
    onDuplicate: vi.fn(),
    onPasteImageFile: vi.fn(),
    onSave: vi.fn(),
    toggleInspectorTab: vi.fn(),
  };
}

/**
 * Stand-ins for the shortcuts' arguments and for the store actions they call,
 * which are put in the store until the end of the test.
 */
function createShortcutHarness() {
  const actions = {
    deleteSelectedNodes: vi.fn(),
    dispatch: vi.fn(),
    groupSelectedNodes: vi.fn(),
    nudgeSelectedNodes: vi.fn(),
    redo: vi.fn(),
    reorderSelectedNode: vi.fn(),
    selectAllNodes: vi.fn(),
    selectParentNode: vi.fn().mockReturnValue(false),
    setActiveTool: vi.fn(),
    toggleSelectionTextStyle: vi.fn(),
    undo: vi.fn(),
    ungroupSelectedNode: vi.fn(),
  };
  useEditorStore.setState(actions);
  const args = createShortcutArgs();

  return {
    ...actions,
    args,
    duplicateSelectedNodes: args.onDuplicate,
    onPasteImageFile: args.onPasteImageFile,
    onSave: args.onSave,
    toggleInspectorTab: args.toggleInspectorTab,
  };
}

/**
 * Puts `nodes` in the real store, nothing selected, and installs the shortcuts
 * on it with stand-ins only for the editor's own arguments (TA/TEST-13: what a
 * shortcut does is read back from the store, not from the actions it called).
 */
function installOnStore(nodes: CanvasNode[] = []) {
  resetEditorStore({ document: { ...createDefaultProjectDocument(), nodes } });
  const args = createShortcutArgs();
  install(args);
  return args;
}

/** The document's items and the selection, as the store holds them. */
function storeContents() {
  const { document, session } = useEditorStore.getState().editor;
  return { nodes: document.nodes, selectedNodeIds: session.selectedNodeIds };
}

describe('installEditorShortcuts', () => {
  it('writes the selected item to the clipboard on copy and prevents default', () => {
    const selectedItem = createRectangleItem({ x: 40, y: 60 });
    const harness = createShortcutHarness();
    const clipboardData = makeClipboardData();
    selectItemsInStore([selectedItem]);

    install(harness.args);

    const wasUnhandled = dispatchCopy(document.body, clipboardData);

    expect(wasUnhandled).toBe(false);
    expect(clipboardData.getData(APP_CLIPBOARD_MIME_TYPE)).not.toBe('');
    expect(harness.dispatch).not.toHaveBeenCalled();
    expect(harness.deleteSelectedNodes).not.toHaveBeenCalled();
  });

  it('writes the selected item to the clipboard on cut and deletes after a successful write', () => {
    const selectedItem = createRectangleItem({ x: 40, y: 60 });
    const harness = createShortcutHarness();
    const clipboardData = makeClipboardData();
    selectItemsInStore([selectedItem]);

    install(harness.args);

    const wasUnhandled = dispatchCut(document.body, clipboardData);

    expect(wasUnhandled).toBe(false);
    expect(clipboardData.getData(APP_CLIPBOARD_MIME_TYPE)).not.toBe('');
    expect(harness.deleteSelectedNodes).toHaveBeenCalledOnce();
  });

  it('does not delete on cut when clipboard data is unavailable', () => {
    const harness = createShortcutHarness();
    selectItemsInStore([createRectangleItem({ x: 40, y: 60 })]);

    install(harness.args);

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

    install(harness.args);

    const wasUnhandled = dispatchCut(document.body, clipboardData);

    expect(wasUnhandled).toBe(true);
    expect(harness.deleteSelectedNodes).not.toHaveBeenCalled();
  });

  it('imports a clipboard image when the app clipboard is empty', () => {
    const harness = createShortcutHarness();
    const imageFile = new File(['image'], 'clipboard.png', { type: 'image/png' });

    install(harness.args);

    const wasUnhandled = dispatchPaste(
      document.body,
      makeClipboardData({ items: [makeClipboardItem(imageFile)] })
    );

    expect(wasUnhandled).toBe(false);
    expect(harness.onPasteImageFile).toHaveBeenCalledWith(imageFile);
    expect(harness.dispatch).not.toHaveBeenCalled();
  });

  describe('SVG markup pasted as text', () => {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20"/>';

    it('imports the markup as an .svg file', async () => {
      const harness = createShortcutHarness();
      install(harness.args);

      const wasUnhandled = dispatchPaste(
        document.body,
        makeClipboardData({ initialData: { 'text/plain': svg } })
      );

      expect(wasUnhandled).toBe(false);
      expect(harness.onPasteImageFile).toHaveBeenCalledOnce();
      const file = vi.mocked(harness.onPasteImageFile).mock.calls[0][0];
      expect([file.name, file.type, await file.text()]).toEqual([PASTED_SVG_FILE_NAME, 'image/svg+xml', svg]);
      expect(harness.dispatch).not.toHaveBeenCalled();
    });

    it('takes the markup over a bitmap of it pasted alongside', () => {
      const harness = createShortcutHarness();
      const bitmap = new File(['image'], 'clipboard.png', { type: 'image/png' });
      install(harness.args);

      dispatchPaste(
        document.body,
        makeClipboardData({ initialData: { 'text/plain': svg }, items: [makeClipboardItem(bitmap)] })
      );

      expect(vi.mocked(harness.onPasteImageFile).mock.calls[0][0].name).toBe(PASTED_SVG_FILE_NAME);
    });

    it('gives way to the app clipboard payload', () => {
      const harness = createShortcutHarness();
      const clipboardData = makeClipboardData({ initialData: { 'text/plain': svg } });
      writeSelectionToClipboardData(clipboardData, [createRectangleItem({ x: 10, y: 20 })]);
      install(harness.args);

      dispatchPaste(document.body, clipboardData);

      expect(harness.onPasteImageFile).not.toHaveBeenCalled();
      expect(harness.dispatch).toHaveBeenCalledOnce();
    });

    it('is left to a text field it is pasted into', () => {
      const harness = createShortcutHarness();
      install(harness.args);
      const input = document.createElement('input');
      document.body.appendChild(input);

      const wasUnhandled = dispatchPaste(input, makeClipboardData({ initialData: { 'text/plain': svg } }));

      expect(wasUnhandled).toBe(true);
      expect(harness.onPasteImageFile).not.toHaveBeenCalled();
      input.remove();
    });

    it('leaves other text alone', () => {
      const harness = createShortcutHarness();
      install(harness.args);

      const wasUnhandled = dispatchPaste(
        document.body,
        makeClipboardData({ initialData: { 'text/plain': 'Grand opening' } })
      );

      expect(wasUnhandled).toBe(true);
      expect(harness.onPasteImageFile).not.toHaveBeenCalled();
    });
  });

  it('prefers the app clipboard payload over an image file when both are present', () => {
    const copiedItem = createRectangleItem({ x: 10, y: 20 });
    const imageFile = new File(['image'], 'clipboard.png', { type: 'image/png' });
    const clipboardData = makeClipboardData({
      items: [makeClipboardItem(imageFile)],
    });
    writeSelectionToClipboardData(clipboardData, [copiedItem]);
    const args = installOnStore();

    const wasUnhandled = dispatchPaste(document.body, clipboardData);

    expect(wasUnhandled).toBe(false);
    expect(args.onPasteImageFile).not.toHaveBeenCalled();
    const { nodes, selectedNodeIds } = storeContents();
    expect(nodes).toEqual([
      expect.objectContaining({
        kind: 'rectangle',
        x: copiedItem.x + DUPLICATE_ITEM_OFFSET,
        y: copiedItem.y + DUPLICATE_ITEM_OFFSET,
      }),
    ]);
    expect(nodes[0].id).not.toBe(copiedItem.id);
    expect(selectedNodeIds).toEqual([nodes[0].id]);
  });

  it('pastes every item from a valid app clipboard payload in order', () => {
    const firstItem = createRectangleItem({ id: 'first', x: 10, y: 20 });
    const secondItem = createRectangleItem({ id: 'second', x: 30, y: 40 });
    const clipboardData = makeClipboardData();
    writeSelectionToClipboardData(clipboardData, [firstItem, secondItem]);
    installOnStore();

    const wasUnhandled = dispatchPaste(document.body, clipboardData);

    expect(wasUnhandled).toBe(false);
    const { nodes, selectedNodeIds } = storeContents();
    expect(nodes).toEqual([
      expect.objectContaining({ x: firstItem.x + DUPLICATE_ITEM_OFFSET, y: firstItem.y + DUPLICATE_ITEM_OFFSET }),
      expect.objectContaining({ x: secondItem.x + DUPLICATE_ITEM_OFFSET, y: secondItem.y + DUPLICATE_ITEM_OFFSET }),
    ]);
    expect(nodes.map((node) => node.id)).not.toContain('first');
    expect(nodes.map((node) => node.id)).not.toContain('second');
    expect(selectedNodeIds).toEqual(nodes.map((node) => node.id));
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
      install(createShortcutArgs());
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
    install(createShortcutArgs());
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
      install(createShortcutArgs());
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

  // F4: the editing branches, each on the real store, asserting the document.
  describe('editing branches on the real store', () => {
    const rect = (id: string, x = 0) => createRectangleItem({ id, x, y: 0 });
    const ids = () => useEditorStore.getState().editor.document.nodes.map((node) => node.id);

    function startWith(nodes: CanvasNode[], selectedNodeIds: string[]) {
      resetEditorStore({
        document: { ...createDefaultProjectDocument(), nodes },
        session: { selectedNodeIds },
      });
      install({
        ...createShortcutArgs(),
        onDuplicate: () => {
          useEditorStore.getState().duplicateSelectedNodes();
        },
      });
    }

    it('Ctrl+D duplicates the selection just above it, and selects the copy', () => {
      startWith([rect('a'), rect('b', 300)], ['a']);

      dispatchKeyDown(document.body, { key: 'd', ctrlKey: true });

      const [, copyId] = ids();
      expect(ids()).toHaveLength(3);
      expect(ids()).toEqual(['a', copyId, 'b']);
      expect(useEditorStore.getState().editor.session.selectedNodeIds).toEqual([copyId]);
    });

    it('Ctrl+G groups the selection, and Ctrl+Shift+G ungroups it again', () => {
      startWith([rect('a'), rect('b', 300)], ['a', 'b']);

      dispatchKeyDown(document.body, { key: 'g', ctrlKey: true });
      const [group] = useEditorStore.getState().editor.document.nodes;
      expect(group).toMatchObject({ kind: 'group', children: [{ id: 'a' }, { id: 'b' }] });

      dispatchKeyDown(document.body, { key: 'g', ctrlKey: true, shiftKey: true });
      expect(ids()).toEqual(['a', 'b']);
    });

    it.each(['Delete', 'Backspace'])('%s deletes the selection', (key) => {
      startWith([rect('a'), rect('b', 300)], ['a']);

      dispatchKeyDown(document.body, { key });

      expect(ids()).toEqual(['b']);
    });

    it('Delete removes a selected polygon vertex first, and keeps the polygon', () => {
      const polygon = createPolygonItem({ id: 'poly' });
      const vertexCount = polygon.vertices.length;
      startWith([polygon], ['poly']);
      act(() => useEditorStore.getState().setSelectedPolygonVertex({ itemId: 'poly', vertexIndex: 0 }));

      dispatchKeyDown(document.body, { key: 'Delete' });

      const [kept] = useEditorStore.getState().editor.document.nodes;
      expect(kept).toMatchObject({ id: 'poly' });
      expect((kept as typeof polygon).vertices).toHaveLength(vertexCount - 1);
    });

    it('Ctrl+Shift+Up brings the selection to the top, and Ctrl+Down moves it one step down', () => {
      startWith([rect('a'), rect('b', 300), rect('c', 600)], ['a']);

      dispatchKeyDown(document.body, { key: 'ArrowUp', ctrlKey: true, shiftKey: true });
      expect(ids()).toEqual(['b', 'c', 'a']);

      dispatchKeyDown(document.body, { key: 'ArrowDown', ctrlKey: true });
      expect(ids()).toEqual(['b', 'a', 'c']);
    });
  });

  describe('toggling bold and italic on the real store', () => {
    /** The shortcuts wired to the store's text-style toggle, as in the app. */
    function renderShortcutsOnStore(overrides: Partial<EditorShortcutOptions> = {}) {
      install({ ...createShortcutArgs(), ...overrides });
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
      renderShortcutsOnStore({ isSuspended: () => true });

      dispatchKeyDown(document.body, { key: 'b', ctrlKey: true });
      dispatchKeyDown(document.body, { key: 'i', ctrlKey: true });

      expect(currentNode('headline')).toEqual(headline);
    });
  });

  it('offsets repeated pastes cumulatively for the same clipboard payload', () => {
    const copiedItem = createRectangleItem({ x: 10, y: 20 });
    const clipboardData = makeClipboardData();
    writeSelectionToClipboardData(clipboardData, [copiedItem]);
    installOnStore();

    dispatchPaste(document.body, clipboardData);
    dispatchPaste(document.body, clipboardData);

    const { nodes, selectedNodeIds } = storeContents();
    expect(nodes).toEqual([
      expect.objectContaining({ x: copiedItem.x + DUPLICATE_ITEM_OFFSET, y: copiedItem.y + DUPLICATE_ITEM_OFFSET }),
      expect.objectContaining({ x: copiedItem.x + DUPLICATE_ITEM_OFFSET * 2, y: copiedItem.y + DUPLICATE_ITEM_OFFSET * 2 }),
    ]);
    expect(selectedNodeIds).toEqual([nodes[1].id]);
  });

  it('ignores paste events from editable targets', () => {
    const imageFile = new File(['image'], 'clipboard.png', { type: 'image/png' });
    const harness = createShortcutHarness();
    const clipboardData = makeClipboardData({
      items: [makeClipboardItem(imageFile)],
    });
    writeSelectionToClipboardData(clipboardData, [createRectangleItem({ x: 10, y: 20 })]);

    install(harness.args);

    const input = document.createElement('input');
    document.body.appendChild(input);

    const wasUnhandled = dispatchPaste(input, clipboardData);

    expect(wasUnhandled).toBe(true);
    expect(harness.dispatch).not.toHaveBeenCalled();
    expect(harness.onPasteImageFile).not.toHaveBeenCalled();

    input.remove();
  });

  it('leaves unsupported paste content alone', () => {
    const harness = createShortcutHarness();

    install(harness.args);

    const wasUnhandled = dispatchPaste(
      document.body,
      makeClipboardData({ items: [makeClipboardItem(null, 'text/plain')] })
    );

    expect(wasUnhandled).toBe(true);
    expect(harness.dispatch).not.toHaveBeenCalled();
    expect(harness.onPasteImageFile).not.toHaveBeenCalled();
  });

  it('handles keyboard shortcuts for history, selection, reordering and tools', () => {
    const harness = createShortcutHarness();

    install(harness.args);

    dispatchKeyDown(document.body, { key: 'z', ctrlKey: true });
    dispatchKeyDown(document.body, { key: 'z', ctrlKey: true, shiftKey: true });
    dispatchKeyDown(document.body, { key: 'y', ctrlKey: true });
    dispatchKeyDown(document.body, { key: 'a', ctrlKey: true });
    dispatchKeyDown(document.body, { key: 'ArrowUp', ctrlKey: true });
    dispatchKeyDown(document.body, { key: 'ArrowDown', ctrlKey: true, shiftKey: true });
    dispatchKeyDown(document.body, { key: 't' });

    expect(harness.undo).toHaveBeenCalledOnce();
    expect(harness.redo).toHaveBeenCalledTimes(2);
    expect(harness.selectAllNodes).toHaveBeenCalledOnce();
    expect(harness.reorderSelectedNode).toHaveBeenNthCalledWith(1, 'forward');
    expect(harness.reorderSelectedNode).toHaveBeenNthCalledWith(2, 'back');
    expect(harness.setActiveTool).toHaveBeenLastCalledWith('text');
  });

  it('clears the selection and goes back to the select tool on Escape', () => {
    const items = [createRectangleItem({ id: 'first' }), createRectangleItem({ id: 'second' })];
    installOnStore(items);
    act(() => {
      useEditorStore.getState().dispatch({ type: 'select_nodes', nodeIds: ['first', 'second'] });
      useEditorStore.getState().setActiveTool('text');
    });

    dispatchKeyDown(document.body, { key: 'Escape' });

    expect(storeContents()).toEqual({ nodes: items, selectedNodeIds: [] });
    expect(useEditorStore.getState().editor.session.activeTool).toBe('select');
  });

  it('nudges selected items through the dedicated store helper', () => {
    const harness = createShortcutHarness();
    selectItemsInStore([createLineItem(), createRectangleItem()]);

    install(harness.args);

    dispatchKeyDown(document.body, { key: 'ArrowRight' });
    dispatchKeyDown(document.body, { key: 'ArrowUp', shiftKey: true });

    expect(harness.nudgeSelectedNodes).toHaveBeenNthCalledWith(1, 1, 0);
    expect(harness.nudgeSelectedNodes).toHaveBeenNthCalledWith(2, 0, -5);
  });

  it('ignores keyboard shortcuts from editable targets', () => {
    const harness = createShortcutHarness();

    install(harness.args);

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

    install(harness.args);

    dispatchKeyDown(document.body, { key: 'Escape' });

    expect(harness.selectParentNode).toHaveBeenCalledOnce();
    expect(harness.dispatch).not.toHaveBeenCalled();
    expect(harness.setActiveTool).not.toHaveBeenCalled();
  });

  it('toggles the inspector tabs with the 1, 2, and 3 digit keys', () => {
    const harness = createShortcutHarness();

    install(harness.args);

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

    install(harness.args);

    dispatchKeyDown(document.body, { key: '1', ctrlKey: true });
    dispatchKeyDown(document.body, { key: '2', metaKey: true });

    expect(harness.toggleInspectorTab).not.toHaveBeenCalled();
  });

  it('does not toggle inspector tabs when typing in an editable target', () => {
    const harness = createShortcutHarness();

    install(harness.args);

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
    install(harness.args);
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
    install(harness.args);

    dispatchKeyDown(document.body, { key: 's', ctrlKey: true });
    dispatchKeyDown(document.body, { key: 's', ctrlKey: true, repeat: true });

    expect(harness.onSave).toHaveBeenCalledOnce();
  });

  it('does nothing while suspended, but still keeps the browser from saving the page', () => {
    const selectedItem = createRectangleItem({ x: 40, y: 60 });
    const harness = createShortcutHarness();
    const clipboardData = makeClipboardData();
    selectItemsInStore([selectedItem]);
    install({ ...harness.args, isSuspended: () => true });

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
    expect(harness.dispatch).not.toHaveBeenCalled();
    expect(copyUnhandled).toBe(true);
    expect(clipboardData.getData(APP_CLIPBOARD_MIME_TYPE)).toBe('');
  });

  it('asks whether it is suspended at each key, not once when installed', () => {
    const harness = createShortcutHarness();
    let suspended = true;
    install({ ...harness.args, isSuspended: () => suspended });

    dispatchKeyDown(document.body, { key: 'z', ctrlKey: true });
    suspended = false;
    dispatchKeyDown(document.body, { key: 'z', ctrlKey: true });

    expect(harness.undo).toHaveBeenCalledOnce();
  });

  it('picks each tool of the hotkey table with its key', () => {
    const harness = createShortcutHarness();
    install(harness.args);

    for (const [tool, key] of Object.entries(TOOL_HOTKEYS)) {
      harness.setActiveTool.mockClear();
      dispatchKeyDown(document.body, { key });
      expect(harness.setActiveTool.mock.calls).toEqual([[tool]]);
    }
  });

  it('takes away every listener it added, and works again when installed again, as on a remount', () => {
    const harness = createShortcutHarness();
    const clipboardData = makeClipboardData();
    selectItemsInStore([createRectangleItem()]);

    installEditorShortcuts(harness.args)();
    dispatchKeyDown(document.body, { key: 'Delete' });
    dispatchKeyDown(document.body, { key: 's', ctrlKey: true });
    const copyUnhandled = dispatchCopy(document.body, clipboardData);
    const pasteUnhandled = dispatchPaste(document.body, clipboardData);
    expect(harness.deleteSelectedNodes).not.toHaveBeenCalled();
    expect(harness.onSave).not.toHaveBeenCalled();
    expect([copyUnhandled, pasteUnhandled]).toEqual([true, true]);

    install(harness.args);
    dispatchKeyDown(document.body, { key: 'Delete' });
    expect(harness.deleteSelectedNodes).toHaveBeenCalledOnce();
  });

  describe('keys meant for a field, a menu or a dialog', () => {
    it('#53 leaves undo and redo in a text or number field to the field', () => {
      const harness = createShortcutHarness();
      install(harness.args);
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
      install(harness.args);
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
      install(harness.args);
      // As the toolbar menus and the colour picker do on Escape.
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
      expect(harness.dispatch).not.toHaveBeenCalled();
      expect(harness.setActiveTool).not.toHaveBeenCalled();
      expect(harness.nudgeSelectedNodes).not.toHaveBeenCalled();
      expect(harness.deleteSelectedNodes).not.toHaveBeenCalled();
      expect(harness.undo).not.toHaveBeenCalled();
    });

    it('#93 ignores undo and redo while a canvas gesture is under way, and keeps the browser from taking them', () => {
      const harness = createShortcutHarness();
      install(harness.args);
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
      install(harness.args);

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
      install(harness.args);

      // AZERTY: Z is on the key of W, A on the key of Q.
      dispatchKeyDown(document.body, { key: 'z', code: 'KeyW', ctrlKey: true, cancelable: true });
      dispatchKeyDown(document.body, { key: 'a', code: 'KeyQ', ctrlKey: true, cancelable: true });
      dispatchKeyDown(document.body, { key: 'w', code: 'KeyZ', ctrlKey: true, cancelable: true });

      expect(harness.undo).toHaveBeenCalledOnce();
      expect(harness.selectAllNodes).toHaveBeenCalledOnce();
    });

    it('leaves a letter typed with AltGr alone', () => {
      const harness = createShortcutHarness();
      install(harness.args);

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

  describe('files dragged over and dropped on the page (B83)', () => {
    function dragData(files: File[], types = ['Files']) {
      return Object.assign(makeClipboardData({ files, items: files.map((file) => makeClipboardItem(file)) }), {
        types,
        dropEffect: 'none',
      });
    }

    function dispatchDragOver(dataTransfer: DataTransfer) {
      return fireEvent(document.body, createEvent.dragOver(document.body, { dataTransfer }));
    }

    function dispatchDrop(dataTransfer: DataTransfer) {
      return fireEvent(document.body, createEvent.drop(document.body, { dataTransfer }));
    }

    const picture = new File(['png'], 'picture.png', { type: 'image/png' });
    const project = new File(['{}'], 'project.json', { type: 'application/json' });

    afterEach(() => resetAppStatus());

    it('takes a drag of files, offering a copy', () => {
      install(createShortcutArgs());
      const data = dragData([picture]);

      expect(dispatchDragOver(data)).toBe(false);
      expect(data.dropEffect).toBe('copy');
    });

    it('takes a drag of files while suspended too, offering nothing', () => {
      install({ ...createShortcutArgs(), isSuspended: () => true });
      const data = dragData([picture]);

      expect(dispatchDragOver(data)).toBe(false);
      expect(data.dropEffect).toBe('none');
    });

    it('leaves a drag of anything but files to the page', () => {
      const args = createShortcutArgs();
      install(args);
      const text = dragData([], ['text/plain']);

      expect(dispatchDragOver(text)).toBe(true);
      expect(dispatchDrop(text)).toBe(true);
      expect(args.onPasteImageFile).not.toHaveBeenCalled();
      expect(useAppStatus.getState().errorMessage).toBeNull();
    });

    it('adds a dropped image as a pasted one', () => {
      const args = createShortcutArgs();
      install(args);

      expect(dispatchDrop(dragData([project, picture]))).toBe(false);
      expect(args.onPasteImageFile).toHaveBeenCalledWith(picture);
      expect(useAppStatus.getState().errorMessage).toBeNull();
    });

    it('says so when a drop holds no image, and adds nothing', () => {
      const args = createShortcutArgs();
      install(args);

      expect(dispatchDrop(dragData([project]))).toBe(false);
      expect(args.onPasteImageFile).not.toHaveBeenCalled();
      expect(useAppStatus.getState().errorMessage).toBe('Only image files can be dropped on the canvas.');
    });

    it('takes a drop while suspended and does nothing with it', () => {
      const args = createShortcutArgs();
      install({ ...args, isSuspended: () => true });

      expect(dispatchDrop(dragData([picture]))).toBe(false);
      expect(dispatchDrop(dragData([project]))).toBe(false);
      expect(args.onPasteImageFile).not.toHaveBeenCalled();
      expect(useAppStatus.getState().errorMessage).toBeNull();
    });
  });
});
