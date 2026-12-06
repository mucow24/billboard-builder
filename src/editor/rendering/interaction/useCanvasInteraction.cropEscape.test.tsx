import { act, renderHook } from '@testing-library/react';
import type { RefObject } from 'react';
import { beforeEach, describe, expect, it } from 'vitest';

import { resetEditorStore } from '../../../test/editorStore';
import { doubleClickThroughHook, IGNORE_EFFECTS, PLAIN_VIEWPORT, runThrough, readPlainPan } from '../../../test/scenePress';
import { createDefaultProjectDocument, createImageItem } from '../../document/documentDefaults';
import type { CanvasItem, ImageCanvasItem } from '../../document/documentTypes';
import { useEditorStore } from '../../state/store';
import type { StageHandle } from './stageTypes';
import { useCanvasInteraction } from './useCanvasInteraction';

// Entering crop mode and leaving it with Escape read no stage.
const stageRef: RefObject<StageHandle | null> = { current: null };

/** The hook wired to the real store, as CanvasStage wires it: an update is one undoable action. */
function useHookOnTheStore() {
  const document = useEditorStore((state) => state.editor.document);
  const selectedNodeIds = useEditorStore((state) => state.editor.session.selectedNodeIds);
  const dispatch = useEditorStore((state) => state.dispatch);
  return useCanvasInteraction({
    tool: 'select',
    document,
    documentId: 'document',
    selectedNodeIds,
    spaceHeld: false,
    altHeld: false,
    vertexSelection: null,
    viewport: PLAIN_VIEWPORT,
    readPan: readPlainPan,
    stageRef,
    run: runThrough({
      ...IGNORE_EFFECTS,
      onUpdateItem: (itemId: string, changes: Partial<CanvasItem>) => dispatch({ type: 'update_node', itemId, changes }),
    }),
  });
}

function pressEscape() {
  act(() => {
    window.document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  });
}

const theImage = () => useEditorStore.getState().editor.document.nodes[0] as ImageCanvasItem;

describe('Escape in crop mode and the undo stack', () => {
  beforeEach(() => {
    const image = {
      ...createImageItem({ src: 'data:,', mimeType: 'image/png', originalWidth: 400, originalHeight: 300 }),
      id: 'picture',
    };
    resetEditorStore({
      document: { ...createDefaultProjectDocument(), nodes: [image] },
      session: { selectedNodeIds: ['picture'] },
    });
  });

  function enterCropMode() {
    const hook = renderHook(() => useHookOnTheStore());
    doubleClickThroughHook(() => hook.result.current.press, { kind: 'item', itemId: theImage().id, nodeId: theImage().id }, { x: 50, y: 50 });
    expect(hook.result.current.view.cropMode?.itemId).toBe('picture');
    return hook;
  }

  it('leaves the undo stack and the document as they were when nothing was changed', () => {
    const { result } = enterCropMode();
    const before = useEditorStore.getState().editor;

    pressEscape();

    expect(result.current.view.cropMode).toBeNull();
    const after = useEditorStore.getState().editor;
    expect(after.history).toEqual(before.history);
    expect(after.document).toBe(before.document);
  });

  // The one case where E7's field-by-field comparison differs from the
  // JSON.stringify one before it: equal geometry with its keys in another
  // order. Before, Escape wrote it back; the reducer saw an equal document and
  // recorded no undo step, but the document became a new object.
  it('writes nothing back for geometry equal value for value but with its keys in another order', () => {
    const { result } = enterCropMode();
    const found = theImage();
    const { crop, sourceTransform } = found;
    const reordered: ImageCanvasItem = {
      ...found,
      crop: { height: crop.height, width: crop.width, y: crop.y, x: crop.x },
      sourceTransform: {
        rotation: sourceTransform.rotation,
        height: sourceTransform.height,
        width: sourceTransform.width,
        y: sourceTransform.y,
        x: sourceTransform.x,
      },
    };
    act(() => {
      useEditorStore.setState((state) => ({
        ...state,
        editor: { ...state.editor, document: { ...state.editor.document, nodes: [reordered] } },
      }));
    });
    const before = useEditorStore.getState().editor;

    pressEscape();

    expect(result.current.view.cropMode).toBeNull();
    const after = useEditorStore.getState().editor;
    expect(after.history).toEqual(before.history);
    expect(after.document).toBe(before.document);
  });
});
