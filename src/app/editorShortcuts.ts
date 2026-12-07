import { reportError, reportFailure } from '../editor/actions/appStatus';
import {
  APP_CLIPBOARD_MIME_TYPE,
  readSelectionFromClipboardData,
  writeSelectionToClipboardData,
} from './clipboard';
import { getShortcutKey } from '../editor/input/shortcutKey';
import { isEditableTarget, isTextEntryTarget } from '../editor/input/domUtils';
import {
  getFirstImageFileFromClipboardData,
  getSvgMarkupFileFromClipboardData,
} from '../editor/io/images';
import { cloneCanvasNode, getNodeIds, unlockCanvasNode } from '../editor/document/sceneGraph';
import { toolForHotkey } from '../editor/core/toolHotkeys';
import { useEditorStore } from '../editor/state/store';
import { selectSelectedNodes } from '../editor/core/selectors';
import type { InspectorTab } from '../editor/ui/inspector/types';

// README's Editing table lists these shortcuts, and src/test/keyboardShortcuts.ts
// holds the same rows for the docs test: change all three together.

/** What a drop of files with no image among them says: it adds nothing. */
const NOT_AN_IMAGE_DROP = 'Only image files can be dropped on the canvas.';

export interface EditorShortcutOptions {
  /**
   * While it returns true no shortcut does anything: a dialog is open, or the
   * document is being switched. Asked at each key, not once.
   */
  isSuspended: () => boolean;
  /** Duplicates the selection (Ctrl/Cmd+D), as the toolbar would. */
  onDuplicate: () => void;
  /** Adds an image file pasted or dropped on the page. */
  onPasteImageFile: (file: File) => void | Promise<void>;
  /** Saves the document to the library (Ctrl/Cmd+S). */
  onSave: () => void;
  toggleInspectorTab: (tab: InspectorTab) => void;
}

/**
 * Listens on the page for the editor's keyboard shortcuts, its cut, copy and
 * paste, and files dropped on it, until the returned function is called. Each
 * handler reads the editor store when the event comes, so nothing here goes
 * stale between renders: install it once, when the editor mounts.
 */
export function installEditorShortcuts({
  isSuspended,
  onDuplicate,
  onPasteImageFile,
  onSave,
  toggleInspectorTab,
}: EditorShortcutOptions): () => void {
  let pasteState: { payload: string; count: number } | null = null;
  const store = () => useEditorStore.getState();

  /**
   * The selected nodes in layer order, bottom first, whatever order they
   * were clicked in, so that copy and cut write them to the clipboard the
   * way they are stacked and paste restores that stacking.
   */
  function getSelectedNodes() {
    const { editor } = store();
    const layerOrder = new Map(getNodeIds(editor.document.nodes).map((id, index) => [id, index]));
    return selectSelectedNodes(editor.document, editor).sort(
      (left, right) => layerOrder.get(left.id)! - layerOrder.get(right.id)!
    );
  }

  function handleKeyDown(event: KeyboardEvent) {
    // A menu, picker or dialog that already took the key (Escape closing
    // the Export menu, an arrow in a list) has used it up.
    if (event.defaultPrevented) {
      return;
    }
    const hasModifier = event.ctrlKey || event.metaKey;
    const isEditable = isEditableTarget(event.target);
    const pressedKey = getShortcutKey(event);

    // Taken even while suspended, so the browser never offers to save the page instead.
    if (hasModifier && pressedKey === 's') {
      event.preventDefault();
      if (!isSuspended() && !event.repeat) {
        onSave();
      }
      return;
    }
    if (isSuspended()) {
      return;
    }

    // Undo and redo in a field undo its typing, not the canvas.
    const isTextEntry = isTextEntryTarget(event.target);
    // A canvas gesture would write the undone state back when it ends.
    const gesturing = store().canvasGestureActive;
    if (hasModifier && !isTextEntry && pressedKey === 'z') {
      event.preventDefault();
      if (gesturing) {
        return;
      }
      if (event.shiftKey) {
        store().redo();
        return;
      }
      store().undo();
      return;
    }
    if (hasModifier && !isTextEntry && pressedKey === 'y') {
      event.preventDefault();
      if (!gesturing) {
        store().redo();
      }
      return;
    }
    if (hasModifier && !isEditable && pressedKey === 'a') {
      event.preventDefault();
      store().selectAllNodes();
      return;
    }
    if (hasModifier && !isEditable && pressedKey === 'd') {
      event.preventDefault();
      onDuplicate();
      return;
    }
    if (hasModifier && !isEditable && pressedKey === 'g') {
      event.preventDefault();
      if (event.shiftKey) {
        store().ungroupSelectedNode();
        return;
      }
      store().groupSelectedNodes();
      return;
    }
    // Shift and Alt are left alone: Ctrl+Shift+I opens the developer tools,
    // and AltGr (Ctrl+Alt on Windows) types characters on some layouts.
    if (
      hasModifier &&
      !isEditable &&
      !event.shiftKey &&
      !event.altKey &&
      (pressedKey === 'b' || pressedKey === 'i')
    ) {
      // Taken even with no text selected, so Firefox never opens its
      // bookmarks sidebar (Ctrl+B) or page info (Ctrl+I) over the editor.
      event.preventDefault();
      if (!event.repeat) {
        store().toggleSelectionTextStyle(pressedKey === 'b' ? 'bold' : 'italic');
      }
      return;
    }
    if (hasModifier && !isEditable && event.key === 'ArrowUp') {
      event.preventDefault();
      store().reorderSelectedNode(event.shiftKey ? 'front' : 'forward');
      return;
    }
    if (hasModifier && !isEditable && event.key === 'ArrowDown') {
      event.preventDefault();
      store().reorderSelectedNode(event.shiftKey ? 'back' : 'backward');
      return;
    }
    if (!hasModifier && !isEditable && getSelectedNodes().length > 0 && ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(event.key)) {
      event.preventDefault();
      const distance = event.shiftKey ? 5 : 1;
      const deltaX = event.key === 'ArrowLeft' ? -distance : event.key === 'ArrowRight' ? distance : 0;
      const deltaY = event.key === 'ArrowUp' ? -distance : event.key === 'ArrowDown' ? distance : 0;
      store().nudgeSelectedNodes(deltaX, deltaY);
      return;
    }
    if (event.key === 'Delete' || event.key === 'Backspace') {
      if (isEditable) {
        return;
      }
      event.preventDefault();
      // A selected polygon vertex takes priority: remove just that vertex
      // (no-op at the 3-vertex floor) and keep the polygon selected so
      // editing can continue.
      if (store().deleteSelectedPolygonVertex()) {
        return;
      }
      store().deleteSelectedNodes();
      return;
    }
    if (event.key === 'Escape') {
      if (isEditable) {
        return;
      }
      event.preventDefault();
      if (store().selectParentNode()) {
        return;
      }
      store().dispatch({ type: 'select_nodes', nodeIds: [] });
      store().setActiveTool('select');
      return;
    }
    if (hasModifier || isEditable) {
      return;
    }
    if (pressedKey === '1' || pressedKey === '2' || pressedKey === '3') {
      event.preventDefault();
      const tab: InspectorTab =
        pressedKey === '1' ? 'properties' : pressedKey === '2' ? 'layers' : 'favorites';
      toggleInspectorTab(tab);
      return;
    }
    const tool = toolForHotkey(pressedKey);
    if (tool) {
      store().setActiveTool(tool);
    }
  }

  function handleCopy(event: ClipboardEvent) {
    const nodes = getSelectedNodes();
    if (isSuspended() || isEditableTarget(event.target) || nodes.length === 0) {
      return;
    }
    if (!writeSelectionToClipboardData(event.clipboardData, nodes)) {
      return;
    }
    pasteState = null;
    event.preventDefault();
  }

  function handleCut(event: ClipboardEvent) {
    const nodes = getSelectedNodes();
    if (isSuspended() || isEditableTarget(event.target) || nodes.length === 0) {
      return;
    }
    if (!writeSelectionToClipboardData(event.clipboardData, nodes)) {
      return;
    }
    pasteState = null;
    event.preventDefault();
    store().deleteSelectedNodes();
  }

  function handlePaste(event: ClipboardEvent) {
    if (isSuspended() || isEditableTarget(event.target)) {
      return;
    }

    const pastedNodes = readSelectionFromClipboardData(event.clipboardData);
    if (pastedNodes && pastedNodes.length > 0) {
      const payload = event.clipboardData?.getData(APP_CLIPBOARD_MIME_TYPE) ?? '';
      const nextPasteCount = pasteState?.payload === payload ? pasteState.count + 1 : 1;
      pasteState = { payload, count: nextPasteCount };
      event.preventDefault();
      const clones = pastedNodes.map((node) =>
        unlockCanvasNode(cloneCanvasNode(node, 24 * nextPasteCount))
      );
      store().dispatch({
        type: 'transaction',
        actions: [
          { type: 'insert_nodes', nodes: clones },
          { type: 'select_nodes', nodeIds: clones.map((node) => node.id) },
        ],
      });
      return;
    }

    // SVG markup goes first: an app that copies it may put a bitmap of the
    // same picture beside it, and the markup stays sharp at any size.
    const imageFile =
      getSvgMarkupFileFromClipboardData(event.clipboardData) ??
      getFirstImageFileFromClipboardData(event.clipboardData);
    if (imageFile) {
      event.preventDefault();
      // It shows its own failures; a rejection is shown all the same.
      Promise.resolve(onPasteImageFile(imageFile)).catch(reportFailure('Failed to import image'));
      return;
    }
  }

  // Files dragged over the page: the browser's own way with a dropped file is
  // to open it in the tab, leaving the editor (B83). Every file drop is
  // taken; an image dropped anywhere is added as a pasted one is.
  function carriesFiles(event: DragEvent) {
    return event.dataTransfer?.types.includes('Files') ?? false;
  }

  function handleDragOver(event: DragEvent) {
    if (!carriesFiles(event)) {
      return;
    }
    event.preventDefault();
    if (event.dataTransfer) {
      event.dataTransfer.dropEffect = isSuspended() ? 'none' : 'copy';
    }
  }

  function handleDrop(event: DragEvent) {
    if (!carriesFiles(event)) {
      return;
    }
    event.preventDefault();
    if (isSuspended()) {
      return;
    }
    const imageFile = getFirstImageFileFromClipboardData(event.dataTransfer);
    if (imageFile) {
      Promise.resolve(onPasteImageFile(imageFile)).catch(reportFailure('Failed to import image'));
    } else {
      reportError(NOT_AN_IMAGE_DROP);
    }
  }

  window.document.addEventListener('keydown', handleKeyDown);
  window.document.addEventListener('copy', handleCopy);
  window.document.addEventListener('cut', handleCut);
  window.document.addEventListener('paste', handlePaste);
  window.document.addEventListener('dragover', handleDragOver);
  window.document.addEventListener('drop', handleDrop);
  return () => {
    window.document.removeEventListener('keydown', handleKeyDown);
    window.document.removeEventListener('copy', handleCopy);
    window.document.removeEventListener('cut', handleCut);
    window.document.removeEventListener('paste', handlePaste);
    window.document.removeEventListener('dragover', handleDragOver);
    window.document.removeEventListener('drop', handleDrop);
  };
}
